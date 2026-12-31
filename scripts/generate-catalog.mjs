#!/usr/bin/env node
'use strict';

import { availableToV1, retainHistory, projectCatalogEntry } from './compatibility.mjs';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pluginsDirectory = path.join(root, 'plugins');
const v1CatalogPath = path.join(root, 'catalog.v1.json');
const v2CatalogPath = path.join(root, 'catalog.v2.json');
const check = process.argv.includes('--check');

/**
 * Exact platform tokens, tiers, and runtime modes accepted by released
 * Serpent v0.2.0 – v0.3.12 clients (`z.strictObject` in commit 425f73f8).
 * `catalog.v1.json` must never emit unknown keys (`icon`, `sizeBytes`, etc.)
 * or unknown enum values so older Serpent versions can always fetch the pool.
 */
const V1_PLATFORM_TOKENS = new Set([
  'darwin-arm64',
  'darwin-x64',
  'win32-x64',
  'win32-arm64',
  'win32-ia32',
  'linux-x64',
  'linux-arm64',
  'any',
]);
const V1_TIERS = new Set(['first-party', 'certified']);

function normalizeV1RuntimeMode(mode) {
  if (mode === 'restricted' || mode === 'standard') return 'restricted';
  if (mode === 'unrestricted' || mode === 'trusted') return 'unrestricted';
  return undefined;
}

function projectV1LocalizedText(record, maxLength) {
  if (!record || typeof record !== 'object') return undefined;
  const zh = typeof record['zh-CN'] === 'string' && record['zh-CN'].length > 0
    ? record['zh-CN'].slice(0, maxLength)
    : typeof record.en === 'string' && record.en.length > 0
      ? record.en.slice(0, maxLength)
      : undefined;
  const en = typeof record.en === 'string' && record.en.length > 0
    ? record.en.slice(0, maxLength)
    : zh;
  if (zh === undefined || en === undefined) return undefined;
  return { 'zh-CN': zh, en };
}

function projectV1Entry(source) {
  const fallback = source.releases?.find(item => item.v1Fallback);
  const entry = fallback ? { ...source, ...fallback } : source;
  if (!V1_TIERS.has(entry.tier) || !availableToV1(entry.minSerpent)) return undefined;
  const runtimeMode = normalizeV1RuntimeMode(entry.runtimeMode);
  if (runtimeMode === undefined) return undefined;
  const name = projectV1LocalizedText(entry.name, 160);
  const description = projectV1LocalizedText(entry.description, 2000);
  if (name === undefined || description === undefined) return undefined;
  const assets = (Array.isArray(entry.assets) ? entry.assets : [])
    .filter((asset) => asset
      && V1_PLATFORM_TOKENS.has(asset.platform)
      && typeof asset.fileName === 'string'
      && asset.fileName.length >= 1
      && asset.fileName.length <= 512
      && typeof asset.sha256 === 'string'
      && /^[a-f0-9]{64}$/u.test(asset.sha256))
    .slice(0, 16)
    .map((asset) => ({
      platform: asset.platform,
      fileName: asset.fileName,
      sha256: asset.sha256,
    }));
  if (assets.length === 0) return undefined;

  const projected = {
    id: entry.id,
    tier: entry.tier,
    repo: entry.repo,
    releaseTag: entry.releaseTag,
    version: entry.version,
    runtimeMode,
  };
  if (typeof entry.minSerpent === 'string' && entry.minSerpent.length >= 1 && entry.minSerpent.length <= 64) {
    projected.minSerpent = entry.minSerpent;
  }
  if (typeof entry.author === 'string' && entry.author.length >= 1 && entry.author.length <= 160) {
    projected.author = entry.author;
  }
  // Older clients show only the description, so make exceptional minimums visible.
  const bounds = /^>=(\d+\.\d+\.\d+)\s+<=(\d+\.\d+\.\d+)$/u.exec(entry.minSerpent);
  if (bounds) {
    const range = 'Serpent ' + bounds[1] + '–' + bounds[2];
    description['zh-CN'] = (description['zh-CN'].replace(/。$/u, '') + '（适用于 ' + range + '）').slice(0, 2000);
    description.en = (description.en + ' Supports ' + range + '.').slice(0, 2000);
  }
  projected.name = name;
  projected.description = description;
  projected.assets = assets;
  return projected;
}

function projectV1Removed(entry) {
  if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string') return undefined;
  const reason = projectV1LocalizedText(entry.reason, 2000);
  if (reason === undefined) return undefined;
  return {
    id: entry.id,
    reason,
  };
}

// Match Serpent's manifest grammar, including prerelease and build identifiers.
const semverPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;
function validVersion(value) {
  const match = typeof value === 'string' && semverPattern.exec(value);
  return Boolean(match && !match[4]?.split('.').some(id => /^0[0-9]+$/u.test(id)));
}

const pluginFiles = readdirSync(pluginsDirectory)
  .filter((name) => name.endsWith('.json'))
  .sort();

const previous = new Map();
if (existsSync(v2CatalogPath)) {
  const bytes = readFileSync(v2CatalogPath);
  const digest = readFileSync(v2CatalogPath + '.sha256', 'utf8').trim().split(/\s+/u)[0];
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error('Previous catalog digest mismatch.');
  for (const item of JSON.parse(bytes).plugins) previous.set(item.id, item);
}
const updates = new Map();
const plugins = pluginFiles.map((fileName) => {
  const source = path.join(pluginsDirectory, fileName);
  const input = JSON.parse(readFileSync(source, 'utf8'));
  const entry = retainHistory(input, previous.get(input.id), !check && process.argv.includes('--correct-range'));
  if (JSON.stringify(entry) !== JSON.stringify(input)) {
    if (check) throw new Error(entry.id + ' is missing previous compatibility pins. Run npm run catalog.');
    updates.set(source, JSON.stringify(entry, null, 2) + '\n');
  }
  const expected = `${entry.id}.json`;
  if (fileName !== expected) {
    throw new Error(`${fileName} must be named ${expected}`);
  }
  if (!Array.isArray(entry.assets) || entry.assets.length === 0) {
    throw new Error(`${entry.id} must declare at least one Release asset.`);
  }
  const releases = entry.releases ?? [];
  if (!Array.isArray(releases) || releases.length > 64) {
    throw new Error(entry.id + ' may specify up to 64 alternate releases.');
  }
  if (releases.filter(r => r.v1Fallback).length > 1 || entry.v1Fallback !== undefined) {
    throw new Error(entry.id + ' may only mark one historical release as a V1 fallback.');
  }
  const versions = new Set();
  const releaseTags = new Set();
  for (const pin of [entry, ...releases]) {
    const range = pin === entry ? pin.minSerpent ?? '*' : pin.minSerpent;
    if (!validVersion(pin.version) || versions.has(pin.version) || releaseTags.has(pin.releaseTag)
      || typeof pin.releaseTag !== 'string' || !pin.releaseTag.trim() || pin.releaseTag.length > 255
      || !['restricted', 'unrestricted'].includes(pin.runtimeMode)
      || typeof range !== 'string' || range.length > 64
      || (range !== '*' && !range.split('||').every(part => part.trim().split(/\s+/u)
        .every(term => validVersion(term.replace(/^(?:>=|<=|>|<|=)/u, '')))))) {
      throw new Error(entry.id + ' has an invalid or duplicate release pin ' + pin.version);
    }
    versions.add(pin.version);
    releaseTags.add(pin.releaseTag);
    if (!Array.isArray(pin.assets) || pin.assets.length === 0 || pin.assets.length > 16
      || new Set(pin.assets.map(asset => asset.platform)).size !== pin.assets.length
      || pin.assets.some(asset => !V1_PLATFORM_TOKENS.has(asset.platform)
        || asset.fileName !== entry.id + '-' + pin.version + '-' + asset.platform + '.zip'
        || !/^[a-f0-9]{64}$/u.test(asset.sha256)
        || (asset.sizeBytes !== undefined && !(Number.isSafeInteger(asset.sizeBytes) && asset.sizeBytes > 0)))) {
      throw new Error(entry.id + ' has invalid assets for ' + pin.version);
    }
  }
  return projectCatalogEntry(entry);
});

const ids = plugins.map((entry) => entry.id);
if (new Set(ids).size !== ids.length) {
  throw new Error('Plugin ids must be unique.');
}

const removed = JSON.parse(readFileSync(path.join(root, 'removed.json'), 'utf8'));
const generatedAt = new Date().toISOString();

const v1Plugins = plugins
  .map(projectV1Entry)
  .filter((entry) => entry !== undefined);
const v1Removed = (Array.isArray(removed) ? removed : [])
  .map(projectV1Removed)
  .filter((entry) => entry !== undefined);

const snapshots = [
  {
    catalogPath: v1CatalogPath,
    catalog: {
      schemaVersion: 1,
      generatedAt,
      plugins: v1Plugins,
      removed: v1Removed,
    },
  },
  {
    catalogPath: v2CatalogPath,
    catalog: {
      schemaVersion: 2,
      generatedAt,
      plugins,
      removed,
    },
  },
];

function serializeCatalog(catalog) {
  const serialized = `${JSON.stringify(catalog, null, 2)}\n`.replace(/\r\n/g, '\n');
  const digest = createHash('sha256').update(serialized, 'utf8').digest('hex');
  return { serialized, digest };
}

if (check) {
  for (const { catalogPath, catalog } of snapshots) {
    const label = path.basename(catalogPath);
    const digestPath = `${catalogPath}.sha256`;
    if (!existsSync(catalogPath) || !existsSync(digestPath)) {
      console.error(`${label} or ${path.basename(digestPath)} is missing. Run node scripts/generate-catalog.mjs`);
      process.exit(1);
    }
    const currentBytes = readFileSync(catalogPath);
    const currentText = currentBytes.toString('utf8');
    const currentDigest = readFileSync(digestPath, 'utf8').trim().split(/\s+/u)[0]?.toLowerCase();
    const actualFileDigest = createHash('sha256').update(currentBytes).digest('hex');
    if (currentDigest !== actualFileDigest) {
      console.error(`${path.basename(digestPath)} does not match ${label}. Run node scripts/generate-catalog.mjs`);
      process.exit(1);
    }
    const currentParsed = JSON.parse(currentText);
    const expectedComparable = {
      schemaVersion: catalog.schemaVersion,
      plugins: catalog.plugins,
      removed: catalog.removed,
    };
    const currentComparable = {
      schemaVersion: currentParsed.schemaVersion,
      plugins: currentParsed.plugins,
      removed: currentParsed.removed,
    };
    if (JSON.stringify(currentComparable) !== JSON.stringify(expectedComparable)) {
      console.error(`${label} is stale. Run node scripts/generate-catalog.mjs`);
      process.exit(1);
    }
    console.log(`${label} is current`);
  }
  process.exit(0);
}

for (const [file, contents] of updates) writeFileSync(file, contents, 'utf8');
for (const { catalogPath, catalog } of snapshots) {
  const { serialized, digest } = serializeCatalog(catalog);
  const digestPath = `${catalogPath}.sha256`;
  writeFileSync(catalogPath, Buffer.from(serialized, 'utf8'));
  writeFileSync(digestPath, Buffer.from(`${digest}\n`, 'utf8'));
  console.log(`wrote ${path.basename(catalogPath)} (${catalog.plugins.length} plugins)`);
}
