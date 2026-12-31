import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availableToV1, retainHistory, projectCatalogEntry } from './compatibility.mjs';

function release(version, minSerpent, platform = 'any') {
  return { id: 'example.plugin', repo: 'example/plugin', version, minSerpent,
    releaseTag: 'v' + version, runtimeMode: 'restricted',
    assets: [{ fileName: 'example.plugin-' + version + '-' + platform + '.zip', platform, sha256: 'a'.repeat(64) }] };
}

test('retains only the last release before each support change across repeated builds', () => {
  let published;
  for (const [version, range] of [['1.0.0','>=0.1.0'], ['1.1.0','>=0.1.0'], ['1.2.0','>=0.2.0'],
    ['1.3.0','>=0.2.0'], ['1.4.0','>=0.3.0']]) {
    const source = retainHistory(release(version, range), published);
    published = projectCatalogEntry(source);
    assert.deepEqual(retainHistory(source, published), source);
  }
  assert.equal(published.version, '1.1.0');
  assert.deepEqual(published.releases.map(r => r.version), ['1.3.0', '1.4.0']);
  assert.equal(published.releases[0].assets[0].fileName, 'example.plugin-1.3.0-any.zip');
});

test('platform changes preserve the previous package without importing pins from another repository', () => {
  const base = release('1.0.0', '*');
  const next = release('1.1.0', '*', 'darwin-arm64');
  assert.equal(retainHistory(next, base).releases[0].version, base.version);
  assert.equal(retainHistory(next, { ...base, repo: 'other/plugin' }).releases, undefined);
});

test('the generator writes history to the source and keeps legacy snapshots usable', async t => {
  const { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'pool-history-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'plugins'));
  mkdirSync(join(dir, 'scripts'));
  for (const script of ['generate-catalog.mjs', 'compatibility.mjs']) {
    cpSync(join(import.meta.dirname, script), join(dir, 'scripts', script));
  }
  writeFileSync(join(dir, 'removed.json'), '[]');
  const read = file => JSON.parse(readFileSync(join(dir, file), 'utf8'));
  const run = (...args) => execFileSync(process.execPath, ['scripts/generate-catalog.mjs', ...args], { cwd: dir });
  const source = 'plugins/example.plugin.json';
  const copy = { en: 'Example', 'zh-CN': '示例' };
  function publish(version, minSerpent) {
    writeFileSync(join(dir, source), JSON.stringify({
      ...release(version, minSerpent), tier: 'first-party', name: copy, description: copy,
    }));
    run();
    run('--check');
  }
  publish('1.0.0', '>=0.1.0');
  publish('1.0.1', '>=0.1.0');
  publish('1.1.0', '>=0.2.0');
  publish('1.1.1', '>=0.2.0');
  publish('1.2.0', '>=0.3.0');
  assert.deepEqual(read(source).releases.map(r => r.version), ['1.0.1', '1.1.1']);
  const old = read('catalog.v1.json').plugins[0];
  assert.equal(old.version, '1.0.1');
  assert.equal(old.releases, undefined);
  const current = read('catalog.v2.json').plugins[0];
  assert.equal(current.version, old.version);
  assert.deepEqual(current.releases.map(r => r.version), ['1.1.1', '1.2.0']);
  const latest = read(source);
  latest.icon = 'icon.svg';
  latest.releases[0].assets[0].sizeBytes = 1024;
  writeFileSync(join(dir, source), JSON.stringify(latest));
  const modernOnly = { ...release('1.0.0', '>=0.4.3'), id: 'example.new', repo: 'example/new',
    tier: 'first-party', name: copy, description: copy };
  modernOnly.assets[0].fileName = 'example.new-1.0.0-any.zip';
  writeFileSync(join(dir, 'plugins/example.new.json'), JSON.stringify(modernOnly));
  run();
  run('--check');
  const strict = read('catalog.v1.json');
  assert.equal(strict.schemaVersion, 1);
  assert.equal(strict.plugins.length, 1);
  assert.deepEqual(Object.keys(strict.plugins[0]).sort(), [
    'assets', 'description', 'id', 'minSerpent', 'name', 'releaseTag', 'repo', 'runtimeMode', 'tier', 'version',
  ]);
  assert.deepEqual(Object.keys(strict.plugins[0].assets[0]).sort(), ['fileName', 'platform', 'sha256']);
  assert.equal(read('catalog.v2.json').plugins.length, 2);
});

test('rejects changing bytes, tags or support for a published version but allows metadata corrections', () => {
  const old = release('1.0.0', '>=0.1.0');
  const next = release('1.1.0', '>=0.2.0');
  const published = projectCatalogEntry(retainHistory(next, old));
  assert.equal(retainHistory(next, published).releases[0].version, old.version);
  assert.deepEqual(retainHistory({ ...next, releases: [] }, published).releases, []);
  assert.throws(() => retainHistory({ ...next, minSerpent: '>=0.3.0' }, published), /new version/);
  assert.throws(() => retainHistory({ ...next, releaseTag: old.releaseTag }, published), /new version/);
  const changed = { ...old, assets: [{ ...old.assets[0], sha256: 'b'.repeat(64) }] };
  assert.throws(() => retainHistory({ ...next, releases: [changed] }, published), /new version/);
  assert.throws(() => retainHistory(old, published), /historical version/);
  const corrected = { ...next, assets: [{ ...next.assets[0], sizeBytes: 1024 }], releases: [old] };
  assert.deepEqual(retainHistory(corrected, published), corrected);
});

test('explicit catalog corrections keep the original tag, runtime, platform and digest pinned', () => {
  const published = release('1.0.0', '>=0.2.0');
  const corrected = { ...published, minSerpent: '>=0.2.1 <=0.4.2' };
  assert.deepEqual(retainHistory(corrected, published, true), corrected);
  const replaced = { ...corrected, assets: [{ ...corrected.assets[0], sha256: 'b'.repeat(64) }] };
  assert.throws(() => retainHistory(replaced, published, true), /new version/);
  const next = projectCatalogEntry(retainHistory(release('1.0.1', '>=0.4.3'), corrected));
  assert.equal(next.minSerpent, corrected.minSerpent);
  assert.equal(next.releases[0].minSerpent, '>=0.4.3');
});

test('a V1-specific fallback does not replace the package seen by older V2 readers', () => {
  const old = { ...release('1.0.0', '>=0.3.12'), v1Fallback: true };
  const entry = { ...release('1.1.0', '>=0.3.13'), releases: [old] };
  const published = projectCatalogEntry(entry);
  assert.equal(published.version, '1.1.0');
  const next = projectCatalogEntry(retainHistory(release('1.2.0', '>=0.4.3'), published));
  assert.equal(next.version, '1.1.0');
  assert.equal(next.releases.find(r => r.v1Fallback).version, '1.0.0');
  assert.equal(next.releases.at(-1).version, '1.2.0');
});

test('V1 omits new-only entries but accepts older compatible branches', () => {
  assert.equal(availableToV1('>=0.4.3 <1.0.0'), false);
  assert.equal(availableToV1('>0.4.0'), false);
  assert.equal(availableToV1('>=0.4.0'), true);
  assert.equal(availableToV1('>=0.2.1 <=0.4.2'), true);
  assert.equal(availableToV1('>=0.4.3 || >=0.3.0 <0.4.0'), true);
});
