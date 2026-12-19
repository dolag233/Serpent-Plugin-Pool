# Serpent Plugin Pool

Official directory for Serpent community plugins.

新版 Serpent Host 优先从本仓库 `main` 上的 `catalog.v2.json`（及同名 `.sha256`）拉取扩展目录（包含图标 `icon`、安装包体积 `sizeBytes` 及后续扩展字段）；旧版 Serpent（`v0.2.0`–`v0.4.0`）继续读取严格兼容 V1 字段集合的 `catalog.v1.json`（及 `.sha256`）。目录里的每一条都视为**已认证**：目前只有仓库所有者能合并。

Newer Serpent versions read `catalog.v2.json` (+ `catalog.v2.json.sha256`) from `main`, while older Serpent releases (`v0.2.0`–`v0.4.0`) continue reading the strict V1 projection `catalog.v1.json` (+ `catalog.v1.json.sha256`). Every listed plugin is certified because only the repository owner can merge.

## Layout

```text
plugins/<pluginId>.json   # single source of truth per listed plugin
removed.json              # withdrawn ids (not uninstalled automatically)
catalog.v1.json           # generated strict V1 snapshot for legacy Serpent hosts
catalog.v1.json.sha256    # SHA-256 of catalog.v1.json (digest only)
catalog.v2.json           # generated extended V2 snapshot for newer Serpent hosts
catalog.v2.json.sha256    # SHA-256 of catalog.v2.json (digest only)
```

## Pinning

Each entry pins `releaseTag`, `version`, and per-platform `fileName` + `sha256`.
Serpent downloads that exact GitHub Release ZIP and refuses the bytes if the hash does not match. Changing a published asset without updating this catalog makes installation fail.

## Add or update a plugin

1. Publish a GitHub Release whose assets are named `{pluginId}-{version}-{platform}.zip` (or `-any.zip`).
2. Add or edit `plugins/<pluginId>.json`.
3. Run `node scripts/generate-catalog.mjs` (updates both `catalog.v1.json` and `catalog.v2.json`).
4. Open a pull request. Merging to `main` is the certification step.

Do not preinstall plugins inside Serpent. The Host only fetches this directory when the user opens the plugin community.
