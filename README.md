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

## 多版本兼容 / Compatible releases

在 `plugins/` 中修改顶层最新版本，保持已有 `releases`，运行 `npm run catalog`。生成器会先校验上次目录，再对比 Serpent 版本范围及平台。支持范围变化时，自动把上一版的标签、版本范围、运行模式及带摘要的安装包写入历史。范围不变时只更新最新版。历史按从旧到新排列。提交时包含生成器写回的插件记录和两份目录。撤回历史包时单独删除对应历史项并重新生成目录。撤回全部历史包时保留空数组 `releases: []`，省略字段会自动补回。已发布的版本不能换包、复用标签。通常需要新版本才能更改支持范围。

The source entry holds the current version. A change in host range or platforms archives the last release before that change. V1 and older V2 clients see the oldest retained compatibility branch. Version-aware clients choose the highest compatible version and download one verified ZIP. Keep each range consistent with the packaged manifest.

### 旧版客户端

V1 只输出旧字段。仅支持 0.4.0 之后宿主的插件不进入 V1。若早期客户端不认识新版包内的字段，可在一条历史记录上设置 `v1Fallback: true`，专供 V1 使用。V2 的顶层仍为 0.4.1、0.4.2 保留可用版本。已发布 ZIP 的实际兼容范围有误时，经验证可用 `node scripts/generate-catalog.mjs --correct-range` 纠正目录范围。版本、标签、平台、运行模式和摘要仍须一致。不要替换已发布的 ZIP。

## Pinning

Each entry pins `releaseTag`, `version`, and per-platform `fileName` + `sha256`.
Serpent downloads that exact GitHub Release ZIP and refuses the bytes if the hash does not match. Changing a published asset without updating this catalog makes installation fail.

## Add or update a plugin

1. Publish a GitHub Release whose assets are named `{pluginId}-{version}-{platform}.zip` (or `-any.zip`).
2. Add or edit `plugins/<pluginId>.json`.
3. Run `node scripts/generate-catalog.mjs` (updates both `catalog.v1.json` and `catalog.v2.json`).
4. Open a pull request. Merging to `main` is the certification step.

Do not preinstall plugins inside Serpent. The Host only fetches this directory when the user opens the plugin community.
