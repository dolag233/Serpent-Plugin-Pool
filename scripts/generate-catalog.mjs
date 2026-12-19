#!/usr/bin/env node
'use strict';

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

function projectV1Entry(entry) {
  if (!V1_TIERS.has(entry.tier)) return undefined;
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

const pluginFiles = readdirSync(pluginsDirectory)
  .filter((name) => name.endsWith('.json'))
  .sort();

const plugins = pluginFiles.map((fileName) => {
  const entry = JSON.parse(readFileSync(path.join(pluginsDirectory, fileName), 'utf8'));
  const expected = `${entry.id}.json`;
  if (fileName !== expected) {
    throw new Error(`${fileName} must be named ${expected}`);
  }
  if (!Array.isArray(entry.assets) || entry.assets.length === 0) {
    throw new Error(`${entry.id} must declare at least one Release asset.`);
  }
  return entry;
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

for (const { catalogPath, catalog } of snapshots) {
  const { serialized, digest } = serializeCatalog(catalog);
  const digestPath = `${catalogPath}.sha256`;
  writeFileSync(catalogPath, Buffer.from(serialized, 'utf8'));
  writeFileSync(digestPath, Buffer.from(`${digest}\n`, 'utf8'));
  console.log(`wrote ${path.basename(catalogPath)} (${catalog.plugins.length} plugins)`);
}
