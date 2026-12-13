# Phase 3 移动端封面匹配：实施契约（Lead 预置，2026-11-13）

> 本文件是 T1–T6 的共享契约。实现以自己的任务说明 + 本契约为准；与 `docs/archive/handoffs/phase3-mobile-cover-plan.md`
> 冲突时以本文件为准（本文件把桌面二期已验证的行为平移到移动端）。
> 仓库：`lx-music-mobile`。基线：`7eece7f5`（工作区已干净，播放卡死修复已提交，不要再动）。
> 真机手测由用户配合；本轮门禁 = `tsc` / `lint` / `build-test` + 纯逻辑测试。

## 0. 已由 Lead 预置（不要重复写）

- `src/types/music.d.ts`：`LX.Music.CoverSource / CoverCandidate / CoverState / CoverApplyResult`。
- `src/lang/{zh-cn,zh-tw,en-us}.json`：`cover_match_*` 共 37 个 key（移动端单下划线命名，与一期 `lyrics_match_*` 一致）。
  代码里**只能**引用这 37 个 key；新增 key 必须三语同时加。
- 本文档。

## 1. 架构与文件所有权

| 模块 | 文件 | 负责人 |
|---|---|---|
| 纯逻辑评分 | `src/utils/coverMatch/score.ts` | mobile-core（T1） |
| 图片 magic/尺寸 | `src/utils/coverMatch/image.ts` | mobile-core（T1） |
| 路径判定复用 | `src/utils/localPathCheck.ts` + 改造 `src/utils/lrcFile.ts` | mobile-core（T2） |
| 文件规则 | `src/utils/coverFile.ts` | mobile-core（T2） |
| 数据源 | `src/core/coverMatch/providers/{qq,itunes}.ts`、`src/core/coverMatch/index.ts` | mobile-core（T3） |
| 读链路 | `src/core/music/local.ts` `getPicUrl` | mobile-core（T3） |
| 纯逻辑测试 | `tests/cover-match.test.mjs` | mobile-core（T5 自测） |
| 候选弹窗 | `src/components/CoverMatchModal/{index.tsx,CandidateItem.tsx}` | mobile-ui（T4） |
| 入口接线 | `ListMenu.tsx`、`MusicList/index.tsx` | mobile-ui（T4） |
| 独立 QA | `docs/archive/qa/phase3-qa.md`、`docs/qa/evidence/phase3-*` | qa |
| 版本/提交/APK/文档 | `package.json`、`docs/*` | Lead |

不新增 npm 依赖。不改音频、不内嵌封面、不转码、不支持 webp、不做 SAF 写回。

## 2. 接口契约（mobile-ui 按此编码，不要改签名）

### `src/utils/coverMatch/image.ts`（纯函数，无平台依赖）
```ts
export type ImageFormat = 'jpg' | 'png'
export interface ImageInfo { format: ImageFormat, width: number, height: number }
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024
export const MIN_IMAGE_DIMENSION = 200
export const MAX_IMAGE_DIMENSION = 4000
export type CoverImageErrorCode = 'image_invalid' | 'image_too_large'
export class CoverImageError extends Error { code: CoverImageErrorCode }
export const parseImageInfo: (data: Uint8Array) => ImageInfo | null
export const isImageSizeAllowed: (width: number, height: number) => boolean
export const validateImageData: (data: Uint8Array) => ImageInfo // 失败抛 CoverImageError
```
- JPEG 仅认 `FF D8 FF` 且能扫到 SOF；PNG 仅认 8 字节签名 + IHDR；其它（webp/gif/截断）返回 null。
- 尺寸 200–4000（含边界）；体积 > 8MB → `image_too_large`。

### `src/utils/coverMatch/score.ts`（纯函数）
```ts
export const titleScore: (queryName: string, candidateName: string) => number
export const artistScore: (querySinger: string, candidateSinger: string) => number
export const durationScore: (querySec: number | null, candidateSec: number | null) => number
export const albumBonus: (queryAlbum: string, candidateAlbum: string) => number // 相同/包含 +0.05
export const isInstrumentalQuery: (query: LX.Music.MatchQuery) => boolean
export const scoreCoverCandidate: (query: LX.Music.MatchQuery, candidate: LX.Music.CoverCandidate) => number // 0..1，4 位小数
export const getCoverDedupeKey: (candidate: LX.Music.CoverCandidate) => string // `${source}:${id}`
export const mergeCoverCandidates: (candidates: LX.Music.CoverCandidate[]) => LX.Music.CoverCandidate[]
export const rankCoverCandidates: (query, candidates, limit = 20) => LX.Music.CoverCandidate[]
```
- 权重 0.5 标题 + 0.3 歌手 + 0.2 时长 + 专辑加分；总分封顶 1。
- 查询本身无伴奏标记、候选标题有标记 → `score *= 0.5`；归一化用一期 `src/utils/mediaMatch/normalize.ts`。
- 专辑维度去重（同 `source:id` 保留高分）；排序降序截断 20。

### `src/utils/localPathCheck.ts`（纯函数）
```ts
export type WritablePathCheckResult = 'ok' | 'invalid' | 'uri' | 'app_private'
export const checkWritableLocalPath = (
  filePath: string | null | undefined,
  dirs: { temporaryDirectoryPath?: string, privateStorageDirectoryPath?: string },
) => WritablePathCheckResult
```
- 规则必须与一期 `lrcFile.checkLrcMatchablePath` **逐字一致**：空/非 `/` 开头 → `invalid`；`^[a-z][a-z0-9+.-]*:` → `uri`；
  位于缓存/私有目录（含目录自身）→ `app_private`；否则 `ok`。
- `lrcFile.ts` 改为调用它并保持 `checkLrcMatchablePath` 导出与行为不变（`LrcPathCheckResult` 别名到 `WritablePathCheckResult`；其余导出不动）。

### `src/utils/coverFile.ts`（文件规则；可被 Node 测试用 fs mock 驱动）
```ts
export type CoverFileErrorCode = 'invalid_file' | 'image_invalid' | 'image_too_large' | 'no_permission' | 'disk_full' | 'unknown'
export class CoverFileError extends Error { code: CoverFileErrorCode }
export const checkCoverMatchablePath: (filePath?: string | null) => WritablePathCheckResult
export const getImagePath: (filePath: string, format: ImageFormat) => string
export const getCoverBackupPath: (filePath: string, format: ImageFormat) => string
export const getCoverImagePathIfExists: (filePath: string) => Promise<{ path: string, format: ImageFormat, mtime: number } | null>
export const isAudioFilePath: (filePath: string) => Promise<boolean>
export const getCoverState: (filePath: string) => Promise<LX.Music.CoverState>
export const applyCoverImage: (filePath: string, data: Uint8Array) => Promise<LX.Music.CoverApplyResult>
export const rollbackCover: (filePath: string) => Promise<boolean>
```
- 路径：`<stem>.jpg` / `<stem>.png`；备份 `<image>.bak`；临时 `<image>.tmp` / `<image>.rollback.tmp` / `<image>.bak.replaced.tmp`。
- 读优先 jpg、再 png（小写扩展名，不探测大写）。
- 只允许真实存在、绝对路径、非 `.lrc/.bak/.tmp/.jpg/.jpeg/.png/.webp` 的音频文件；失败 `invalid_file`。
- 写入严格照搬桌面 `coverFile.ts`（已过 90 项单测 + 二期 QA Q1）：
  - 目标扩展名旧图 + 另一扩展名旧图都处理；旧图存在且无 `.bak` → rename 成 `.bak`（只保留第一次）；
  - 目标图已有 `.bak` → 保留旧 `.bak` 直接覆盖；另一扩展名已有 `.bak` → 先暂存 `<image>.bak.replaced.tmp`，写成功后删、失败改回；
  - `writeFile(.tmp, base64)` → `rename(tmp, targetName)`；rename 不能覆盖时按 `lrcFile.ts` 方式 unlink 后重试一次；失败清理 tmp、把本次新建的 `.bak` 改回、暂存改回；
  - 回退：读 `.bak` base64 → 写 `<image>.rollback.tmp` → rename 覆盖；若当前可见图是本次新生成且该扩展名没有备份，先 rename 成 `<image>.rollback.tmp` 暂存，成功后删除、失败恢复；
  - 错误分类：`EACCES/EPERM/EROFS/permission/read-only`→`no_permission`；`ENOSPC/no space/disk full/空间不足`→`disk_full`；图片错误码原样抛。
- fs 只能通过 `@/utils/fs`（`existsFile/stat/rename/writeFile/readFile/unlink/copyFile`）与 `@/utils/log`；`rename(path, name)` 是**同目录改名**语义。
- 音频文件任何场景不得写/删/改名。

### `src/core/coverMatch/providers/qq.ts` / `itunes.ts`
```ts
export const id = 'qq' as const // / 'itunes'
export const buildQqCoverUrl: (albummid: string, size: 150 | 500) => string
export const isAllowedQqCoverUrl: (url: string, albummid: string) => boolean
export const search: (query: LX.Music.MatchQuery, signal?: AbortSignal) => Promise<LX.Music.CoverCandidate[]>
// itunes:
export const getItunesStore: (query: LX.Music.MatchQuery) => 'jp' | 'us'
export const buildItunesCoverUrl: (artworkUrl100: string) => string
export const isAllowedItunesCoverUrl: (url: string) => boolean
```
- QQ：`client_search_cp?format=json&n=10&p=1&w=<kw>&cr=1&g_tk=5381`；取 `albummid`（空跳过）、songname、singer[].name、albumname、interval；
  大图 `T002R500x500M000<albummid>.jpg`、缩略图 `T002R150x150M000<albummid>.jpg`；最多 2 个 query variant；间隔 ≥300ms、超时 10s、body ≤2MB；
  失败/非 0 code 记日志（只记 source/cost/count/code）并返回 [] 或抛错由上层 allSettled 降级。
- iTunes：`/search?term=<kw>&entity=song&limit=15&country=<jp|us>`；含 CJK（`/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/`）→ jp 否则 us；
  0 结果换另一 store 重试一次；`artworkUrl100` 的 `100x100bb`→`600x600bb`；最多 2 个 variant；间隔 ≥300ms、超时 10s、body ≤4MB。
- 网络用 `fetch` + `BackgroundTimer` 超时（照一期 provider 写法）；**不发送登录 Cookie**。

### `src/core/coverMatch/index.ts`
```ts
export const searchCoverCandidates: (opts: {
  musicInfo: LX.Music.MusicInfoLocal
  keyword?: string
  signal?: AbortSignal
}) => Promise<LX.Music.CoverCandidate[]>
export const applyCoverCandidate: (opts: {
  musicInfo: LX.Music.MusicInfoLocal
  candidate: LX.Music.CoverCandidate
}) => Promise<LX.Music.CoverApplyResult>
export const getCoverState: (musicInfo: LX.Music.MusicInfoLocal) => Promise<LX.Music.CoverState>
export const rollbackCover: (musicInfo: LX.Music.MusicInfoLocal) => Promise<boolean>
export const refreshPlayingCover: (musicInfo?: LX.Music.MusicInfoLocal) => Promise<boolean>
```
- 搜索：`createMatchQuery`（复用一期 `@/utils/mediaMatch/query`）→ 两源 `Promise.allSettled` 并行 → `rankCoverCandidates` 20 条；
  整体超时 15s（AbortController + BackgroundTimer，照 `core/mediaMatch/index.ts`）；两源都抛错且 0 条 → 抛 `Error` 供 UI 显示 error 态。
- 应用：
  1. `checkCoverMatchablePath` + `existsFile(filePath)` 校验（失败抛 `CoverFileError('invalid_file')` 或 UI 侧已拦截）；
  2. 校验 candidate 的 `coverUrl` 与来源白名单（QQ 用 `isAllowedQqCoverUrl(url, candidate.id)`，iTunes 用 `isAllowedItunesCoverUrl`），不合法 → `CoverFileError('invalid_file')`（错误码统一 `invalid_file`，UI 显示 invalid candidate 文案可复用 file_missing）；
  3. 下载：`httpFetch(url, { binary: true, timeout: 10000, headers: { Accept: 'image/jpeg,image/png' } })`（`@/utils/request`），
     校验 HTTP 200、Content-Type（去 `;` 后小写，`image/jpeg|image/jpg|image/png`）、body 非空且 ≤8MB；失败重试 1 次（间隔 300ms），`image_too_large` 不重试；
     失败抛 `CoverFileError('download_failed'|'unknown')`——**注意**：`CoverFileErrorCode` 不含 `download_failed`，下载错误用 `new Error` + `code: 'download_failed'`（自定义 `CoverMatchError`，code = 'download_failed' | 'image_too_large' | 'invalid_candidate'）；
  4. `validateImageData` → `applyCoverImage(filePath, data)`；
  5. 成功后 UI 负责 `refreshPlayingCover(musicInfo)`。
- `getCoverState`/`rollbackCover`：先 `checkCoverMatchablePath`，非 ok 直接返回空状态 / `false`（不碰 fs）。
- `refreshPlayingCover`：当前播放命中（`playerState.playMusicInfo.musicInfo.id`）时重新 `getPicPath` → `setMusicInfo({ pic })` → `global.app_event.picUpdated()`，返回是否刷新；不打断音频。
- 下载缓存（LRU）本轮不做；预览直接用远程 URL。

### `src/core/music/local.ts`
`getPicUrl` 读取顺序改为：同名 jpg（`getCoverImagePathIfExists`）→ 内嵌 `readPic` → `meta.picUrl`；同名图 URL 用
`formatLocalFilePathToUrl(path) + '?v=' + Math.round(mtime)`（mtime 查询串击穿 Fresco 缓存）。其余逻辑不动。

### UI 契约（mobile-ui）
- `CoverMatchModal`：`export interface CoverMatchModalType { show: (info: { musicInfo: LX.Music.MusicInfo, listId: string }) => void }`，默认导出 `forwardRef`。
- 打开前：非 local → `cover_match_only_local`；`checkCoverMatchablePath` = `uri`/`invalid` → `cover_match_path_uri`，`app_private` → `cover_match_path_cache`；
  `existsFile` 失败 → `cover_match_file_missing`；均 toast 且**不打开**弹窗（与一期歌词一致，入口不置灰）。
- 弹窗结构照 `LyricsMatchModal`：搜索行（默认 `name singer`，可改可重搜）→ 结果数 → 候选列表（56–72px 缩略图 + 歌名/歌手/专辑/时长/来源/匹配度）→ 预览大图 → 底部「取消 / 恢复原封面（仅有 `.bak` 时显示）/ 应用」。
- 应用前 `getCoverState` 有 `imageExists` → `confirmDialog(cover_match_replace_confirm)`；应用成功 toast `cover_match_apply_success {file}`（文件名）+ `refreshPlayingCover` + 关闭弹窗。
- 回退：`confirmDialog(cover_match_rollback_confirm)` → `rollbackCover` → `cover_match_rollback_success` / `cover_match_rollback_none` / `rollback_failed {message}` + `refreshPlayingCover`。
- 错误码 → 文案：`permission`→`cover_match_error_permission`、`no_space`→`cover_match_error_no_space`、`image_invalid`→`cover_match_image_invalid`、
  `image_too_large`→`cover_match_image_too_large`、`download_failed`→`cover_match_download_failed`、其它→`cover_match_error_other {message}`。
- 候选列表高度按屏幕 30–32% 收缩（复用一期 `LyricsMatchModal` 的列表高度处理，避免顶出弹窗）。
- 列表菜单：「编辑标签 / 在线匹配歌词」旁补「匹配封面」（`t('cover_match_title')`），仅 `source == 'local'` 插入；点击回调 `onMatchCover`。
- `MusicList/index.tsx`：挂 modal、`handleMatchCover`，`ListMenu` 透传 `onMatchCover`。

## 3. i18n key（37 个，已预置）

`cover_match_title / search_placeholder / search / loading / empty / error / retry / result_title / source_qq / source_itunes /
preview / preview_empty / select_tip / apply / applying / apply_tip / apply_success / replace_confirm / rollback / rolling_back /
rollback_confirm / rollback_success / rollback_none / rollback_failed / path_uri / path_cache / only_local / file_missing /
image_invalid / image_too_large / download_failed / error_permission / error_no_space / error_other / duration_diff /
inst_warning / suspect_instrumental`

## 4. 验收矩阵（qa 独立复核）

| # | 场景 | 期望 |
|---|---|---|
| A1 | 图片 magic/尺寸/体积 | JPEG/PNG 200/4000 边界通过；199/4001、webp/GIF、截断、>8MB 拒绝且错误码正确 |
| A2 | 评分/去重/排序 | 权重、专辑 +0.05、伴奏 *0.5、同专辑去重、≤20、降序 |
| A3 | 路径判定复用 | `uri`/`app_private`/`invalid`/`ok` 四类与一期一致；`checkLrcMatchablePath` 行为零变化 |
| A4 | 文件规则 | 首次写 jpg 无备份；覆盖建 `.bak` 且只留第一次；跨扩展名 jpg↔png；`.bak` 已存在的暂存替换；失败注入恢复；回退恢复最早 `.bak` 并清理；无残留 tmp；**音频内容/mtime 不变** |
| A5 | provider/白名单 | QQ albummid URL、iTunes 600x600bb；URL 白名单拒绝异域；query 变体 ≤2；失败降级 |
| A6 | 读链路/刷新 | getPicUrl 优先同名图带 `?v=`；无同名图回退内嵌/picUrl；refreshPlayingCover 命中才刷新且不断播 |
| A7 | 静态门禁 | tsc 0 / lint 0 / build-test 0（清理产物）；`node tests/cover-match.test.mjs` 全过 |
| A8 | 三语/i18n | 37 key 三语齐全；代码引用全部存在；`check-i18n.mjs` 覆盖 `cover_match` |
| A9 | 回归 | `.lrc`（含 `[awlrc:]`）仍只显示行级；不做 SAF 写回；无音频写入 API 调用 |
| A10 | 真机（用户） | 写盘/显示/刷新/回退/只读目录/SAF 拦截/卸载重装后仍显示 |

## 5. 门禁命令

```powershell
cd E:\WorkSpace\LXMusic\lx-music-mobile
npm run tsc
npm run lint
npm run build-test    # 结束后删除 根/index.android.bundle 与 根/res/，确认 git status 干净
node tests/cover-match.test.mjs
node ..\docs\qa\tests\check-i18n.mjs
```

## 6. 写范围纪律

- mobile-core 只写 §1 表中自己的文件；mobile-ui 只写弹窗与两个列表文件；qa 只写 `docs/qa/**`；Lead 只写 `package.json`/`docs/**`/共享契约。
- 任何跨范围改动先告知 Lead。不要碰播放卡死相关文件（`src/app.ts`、`src/plugins/player/service.ts`、`src/utils/diagnostics.ts`、
  `src/utils/playbackHeartbeat.ts`、`src/utils/playbackStallGuard.ts`、`src/utils/stallWatchdog.ts`）与 `src/core/mediaMatch/**`。
