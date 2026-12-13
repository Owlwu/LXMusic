# 下一轮（Phase 3）计划：移动端专辑封面匹配

> 状态：**已交付（2026-11-13，移动仓库提交 `c16c5695`，release APK v1.9.2）**；静态门禁 + 纯逻辑测试 + 独立 QA
> 全部通过，真机手测按 §8 由用户执行。交付记录见 §11。
> 目标仓库：`lx-music-mobile`（Android 优先；iOS 未验证）
> 前置基线：移动一期已提交 `c3095eb1`（在线歌词匹配/外挂 LRC）；移动端当前有与本轮无关的播放卡死看门狗未提交改动，开工前先确认 `git status`，不要误改/误提交。
> 关联文档：`docs/phase2-design.md`（桌面封面匹配实现，可参考）、`docs/archive/handoffs/phase2-handoff.md`、`docs/archive/qa/phase2-qa.md`。

---

## 0. 目标与范围

给移动端本地歌曲增加「在线匹配封面」：搜索候选 → 预览 → 选中后把图片写成歌曲**同目录同名** `Song.jpg` / `Song.png`（**不内嵌音频、不改音频文件**），播放页与状态栏能显示新封面。

范围（v1）：
1. 列表右键/长按菜单「匹配封面」，仅当歌曲是本地真实文件路径且目录可写时启用。
2. QQ 音乐主源 + iTunes 回退，候选缩略图/预览/来源/匹配度，应用前可确认。
3. 同名图读取：`getPicUrl` 优先读同名 `.jpg`（再 `.png`），读不到再走现有内嵌封面。
4. 同名图写入：JPEG/PNG magic + 尺寸校验，旧图备份 `.bak`（只保留首次），`.tmp` + rename 原子写；失败不破坏原图。
5. 应用/恢复后刷新当前播放封面（含缓存击穿）。
6. 三语 i18n（zh-cn / zh-tw / en-us）。

非目标（v1 不做）：
- SAF / `content://` 目录写回（检测到就禁用入口并提示）；
- 内嵌封面、封面裁剪/压缩/转码、webp 支持；
- 批量匹配、自动应用、封面云同步；
- iOS 专门适配（沿用同一实现，未验证前不承诺）。

---

## 1. 移动端现状（开工前事实）

| 能力 | 现状 | 位置 |
|---|---|---|
| 封面读取 | 只读**内嵌**（native 复制到缓存），失败回退 `meta.picUrl` | `src/core/music/local.ts getPicUrl`；`src/utils/localMediaMetadata.ts readPic` |
| 外挂封面 | **没有** | — |
| 歌词匹配 | 一期已完成（LRCLIB + QQ、候选弹窗、写 `.lrc`） | `src/core/mediaMatch/`、`src/components/LyricsMatchModal/`、`src/utils/lrcFile.ts` |
| 文件系统 | `react-native-file-system`（FileSystem）+ RNFS；`writeFile` 支持 base64 | `src/utils/fs.ts` |
| 路径校验 | 已有「真实路径可写」判定：`content://`/App 缓存/私有目录 → 禁用 | `src/utils/lrcFile.ts checkLrcMatchablePath` |
| 菜单入口 | 本地歌曲已有「编辑标签 / 在线匹配歌词」 | `src/screens/Home/Views/Mylist/MusicList/ListMenu.tsx` |
| 封面显示 | `getPicPath` 在切歌时取；播放页/状态栏使用 player pic | `src/core/player/player.ts`（L227/L260） |
| 权限 | Manifest 有 `READ/WRITE_EXTERNAL_STORAGE`；Android 11+ scoped storage 仍可能失败 | `android/app/src/main/AndroidManifest.xml` |

结论：移动端具备写同名 `.lrc` 的完整文件规则与路径判定，**同名封面可以复用同一套模式**；主要新增是「读同名图 + 封面 provider + 候选 UI + 图片校验」。

---

## 2. 架构与新增/修改文件

### 2.1 新增
```
src/core/coverMatch/index.ts              # 编排：查询 → 双源聚合 → 评分/去重 → 下载/写图/回退/状态
src/core/coverMatch/providers/qq.ts       # QQ 封面（albummid → R500/R150）
src/core/coverMatch/providers/itunes.ts   # iTunes（country=jp/us，100x100bb→600x600bb）
src/utils/coverMatch/score.ts             # 纯逻辑评分（可单测）
src/utils/coverMatch/image.ts             # JPEG/PNG magic + 尺寸解析 + 体积/尺寸校验
src/utils/coverFile.ts                    # 同名图路径/状态/备份/原子写/回退
src/utils/coverMatch/index.ts             # 查询清洗复用 mediaMatch/query（或直接 import）
src/components/CoverMatchModal/index.tsx  # 候选弹窗（照 LyricsMatchModal 结构）
src/components/CoverMatchModal/CandidateItem.tsx
```
### 2.2 修改
```
src/core/music/local.ts        # getPicUrl：优先同名 jpg/png，再内嵌，再 meta.picUrl
src/utils/localMediaMetadata.ts# 可选：readPic 前先探同名图（也可只在 getPicUrl 做）
src/screens/Home/Views/Mylist/MusicList/ListMenu.tsx   # 新增 matchCover 菜单 + 回调
src/screens/Home/Views/Mylist/MusicList/index.tsx      # 挂 CoverMatchModal + 刷新
src/core/player/player.ts      # 可选：暴露 refreshPlayCover（应用/回退后刷新）
src/types/music.d.ts           # 封面候选类型（LX.Music.CoverCandidate）或新 d.ts
src/lang/{zh-cn,zh-tw,en-us}.json
```
> 不新增 npm 依赖：网络用现有 fetch（一期 provider 已有节流/超时封装），图片校验手写头解析，写盘用 `utils/fs.ts`。

### 2.3 数据模型
```ts
type CoverSource = 'qq' | 'itunes'

interface CoverCandidate {
  source: CoverSource
  id: string            // QQ albummid / iTunes collectionId
  name: string
  singer: string
  albumName: string
  durationSec: number | null
  coverUrl: string      // 大图 URL
  thumbnailUrl: string  // 缩略图 URL
  score: number
}
```
与桌面 `LX.CoverMatch.CoverCandidate` 字段保持一致（便于跨端复用纯逻辑/文案）。

---

## 3. 数据源（与桌面同一套结论）

- **QQ（主源）**：复用一期 QQ 搜索 `client_search_cp`（n=10），取 `albummid` → `https://y.qq.com/music/photo_new/T002R500x500M000<albummid>.jpg`（缩略图 R150）；下载请求 `Accept: image/jpeg,image/png`，避免 WebP；albummid 为空跳过；同 albummid 去重。
- **iTunes（回退）**：`https://itunes.apple.com/search?term=<kw>&entity=song&limit=15&country=<jp|us>`；查询含 CJK → jp，否则 us；0 结果换另一 store 一次；`artworkUrl100` → `600x600bb`；按 collectionId 去重。
- **不接**：MusicBrainz（CAA 图片在本机大面积超时）、Deezer（国内网络不可达）；如移动网络环境不同，先实测再决定是否加。
- 查询变体复用 `src/utils/mediaMatch/query.ts createMatchQuery`；评分移植桌面 `coverMatch/score.ts`（0.5 标题 + 0.3 歌手 + 0.2 时长 + 专辑 +0.05，伴奏 *0.5，≤20 条）。
- 网络日志只记 source/耗时/数量/失败码，不打印图片内容。

---

## 4. 文件规则（复用 `lrcFile.ts` 模式）

```
imageJpg      = 歌曲路径去扩展名 + '.jpg'
imagePng      = 歌曲路径去扩展名 + '.png'
backup        = image + '.bak'
tmp           = image + '.tmp'
```
- **路径门槛**：`checkLrcMatchablePath(filePath) === 'ok'` 才允许；`uri`（content://）、`app_private`（缓存/私有副本）、`invalid` 一律禁用入口并 toast。
- **格式**：只接受 JPEG（`FF D8 FF`）/ PNG（`89 50 4E 47 0D 0A 1A 0A`）；宽高 200–4000px；≤8MB；JPEG→`.jpg`、PNG→`.png`；webp 直接拒绝（读取链路只认 jpg/png）。
- **备份/覆盖**：
  - 目标图存在且 `.bak` 不存在 → 先 rename 为 `.bak`（只保留第一次原始备份）；
  - `.bak` 已存在 → 保留旧 `.bak`，直接覆盖当前图；
  - 另一扩展名旧图存在且其 `.bak` 已存在 → 先暂存为 `<image>.bak.replaced.tmp`，写入成功后删除、失败恢复（与桌面二期 Q1 修复一致）。
- **写盘**：base64 写 `.tmp` → rename；rename 不能覆盖时按 `lrcFile.ts` 的做法先 unlink 再重试；失败清理 tmp 并恢复本次备份。
- **回退**：`.bak` 读 base64 → 写 `.rollback.tmp` → rename 覆盖；成功后删除 `.bak`；失败不丢当前图。
- 删除歌曲时是否同时删同名封面：**已确认（2026-11-14）**：仅在设置「从列表移除本地歌曲时同时删除本地文件」
  开启时，连带删除同名歌词 `.lrc/.LRC`（含 `.bak`/临时）与封面 `.jpg/.png`（含 `.bak`/临时）；
  默认只从列表移除不动磁盘。实现见 `v1.9.5` / `docs/archive/handoffs/post-acceptance-fixes.md`。

---

## 5. 读取与显示

`src/core/music/local.ts getPicUrl` 改为：
```
1) 同名图存在（jpg 优先，png 其次）→ formatLocalFilePathToUrl(imagePath + '?v=' + mtime)
2) 内嵌 readPic（现有逻辑）
3) meta.picUrl（历史缓存/其他来源）
```
- 用 mtime 查询串击穿 RN Image（Fresco）缓存；若真机验证查询串无效，退化方案：把同名图复制到 `picCachePath` 下带 mtime 的新文件名再显示（代价是多一次拷贝）。
- 应用/回退后，若当前播放歌曲命中：重新 `getPicPath` → `setMusicInfo({ pic })`（参考 `core/player/player.ts` L227/L260 的刷新方式），不打断播放。
- `readPic` 的内嵌缓存逻辑不动，避免影响一期行为。

---

## 6. UI 与文案

- 列表菜单：在「在线匹配歌词」旁加「匹配封面」（`ListMenu.tsx`），`isLocal` 时插入；点击前用 `checkLrcMatchablePath` 判断，不可写时 toast 提示并禁用。
- 弹窗：照 `LyricsMatchModal` 结构（顶部搜索框 → 候选列表 → 预览 → 底部应用/取消/恢复）。候选卡片显示缩略图、歌名/歌手/专辑/时长、来源、匹配度；右侧/下方预览大图。
- 应用前若已有封面 → `Dialog` 二次确认「将替换并备份为 .bak」。
- 成功 toast；失败按错误码提示（目录不可写、空间不足、下载失败、图片不可用）。
- i18n 复用桌面 key 命名：`list__match_cover`、`cover_match__title/search_placeholder/search_btn/loading/empty/retry/source_qq/source_itunes/preview/preview_empty/apply/applying/rolling_back/apply_success/replace_confirm/rollback/rollback_confirm/rollback_success/rollback_none/err_*`；移动端三语。
- 跨端说明：图片不随 musicFile 同步搬迁；换设备/换目录后需重新匹配（写入 UI 提示或文档）。

---

## 7. 任务拆分与预估（3–5 人日）

| 任务 | 内容 | 预估 |
|---|---|---|
| T1 纯逻辑 | `coverMatch/score.ts`、`coverMatch/image.ts`（magic/尺寸）、单测夹具 | 0.5d |
| T2 文件规则 | `coverFile.ts`（路径/状态/备份/原子写/回退/跨扩展名暂存） | 1d |
| T3 数据源 | QQ/iTunes provider + 编排（节流/超时/去重/缓存） | 1d |
| T4 UI/接线 | CoverMatchModal、ListMenu、MusicList 接线、i18n、刷新封面 | 1d |
| T5 验证 | tsc/lint/build-test、纯逻辑测试、真机手测（写盘/显示/回退/SAF 拦截） | 0.5–1d |
| T6 QA/打包 | 独立复核 + release APK | 0.5d |

---

## 8. 验收标准

> 标记说明：`[x]` = 本轮静态/单测/独立 QA 已验证；`[ ]（待真机）` = 需用户按 `docs/archive/qa/phase3-qa.md` §8 手测。

- [x] `npm run tsc` / `npm run lint` / `npm run build-test` 全过（build-test 后清理 `index.android.bundle`、`res/`）。
- [x] 本地真实路径歌曲：菜单可用；`content://`/缓存副本：入口禁用并提示。（静态/UI 走查）
- [x] 搜索多候选；缩略图/预览正常；可改关键词。（provider/编排单测 + UI 走查）
- [x] 应用后生成同名 `.jpg`（或 png）；已有图变 `.bak`；音频 mtime/hash 不变。（文件规则 118 项断言 + 音频 hash 对照）
- [x] 当前播放歌曲应用后封面立即刷新；「恢复原封面」可用且生效。（刷新链路静态/运行时验证；视觉刷新待真机）
- [x] 只读目录/磁盘满：提示且不破坏原图。（ENOSPC/EPERM 故障注入）
- [ ] 卸载/重装后同名图仍能显示（不依赖缓存）。（待真机）
- [x] 移动端读取桌面二期写入的含 `[awlrc:]` 的 `.lrc` 仍只显示行级、不露标签（回归）。（parseLyric 与基线逐字节一致）
- [x] 三语 key 完整。

---

## 9. 风险与开放问题

1. **Android scoped storage**：Android 11+ 写 `/storage/emulated/0/...` 可能失败；一期 `.lrc` 已踩过，沿用「失败提示目录不可写」；必要时引导用户把音乐放在 App 可写目录或后续接 SAF。
2. **SAF/content:// 不支持**：v1 明确禁用；后续若要做，需要 `AndroidScoped.openDocumentTree` + 持久化 URI 权限，成本另算。
3. **图片缓存**：`?v=mtime` 是否被 Fresco 认可需真机验证；退化方案是缓存目录拷贝（见 §5）。
4. **iTunes 可达性**：移动网络（尤其国内）可能超时；失败静默降级 QQ，不影响主流程。
5. **删除歌曲的连带清理**：**已确认并实现（2026-11-14，v1.9.5）**：开启「移除时同时删除本地文件」后，
   连带删除同名歌词（含 `.bak`/临时）与封面（含 `.bak`/临时）；默认移除列表时不动磁盘。
6. **iOS**：同一实现理论可用，但路径/相册权限未验证，不承诺。
7. **跨端同步**：同名图不在 musicFile 同步范围内，换端需重新匹配。
8. **QQ 非官方接口**：长期稳定性风险，失败降级，不做批量预取。

---

## 10. 下一轮起步动作（可直接执行）

1. `cd lx-music-mobile && git status`，确认只有既有的播放卡死遗留改动（不要动）。
2. 读本文件 + `docs/phase2-design.md` §2（桌面封面实现）+ `docs/archive/qa/phase2-qa.md`（Q1 跨扩展名备份修复）。
3. 先做 T1/T2（纯逻辑 + 文件规则）+ 单测夹具，再接 provider，最后 UI；每步跑 `tsc/lint`。
4. 真机验证写盘/显示/回退（本环境无 Android 设备时，由用户按 §8 手测）。
5. 完成后独立 QA + 重新打 release APK，更新本文状态与 `docs/archive/handoffs/phase2-handoff.md`。

---

## 11. 交付记录（2026-11-13）

### 11.1 代码与提交

- 移动仓库 `lx-music-mobile`：`c16c5695 feat(mobile): 在线匹配专辑封面（同目录同名图，QQ 主源 + iTunes 回退）`
  （基线 `7eece7f5`；23 files changed, 2777 insertions(+), 24 deletions(-)；未 push）。
- 桌面仓库 `lx-music-desktop`：无改动（保持 `84b108e5`）。
- 实施契约：`docs/phase3-mobile-cover-contract.md`；QA 报告：`docs/archive/qa/phase3-qa.md`（Pass，0 阻断，2 个 P3 + 1 观察项）。

### 11.2 交付内容

| 层 | 文件 |
|---|---|
| 纯逻辑 | `src/utils/coverMatch/score.ts`、`src/utils/coverMatch/image.ts`、`src/utils/localPathCheck.ts` |
| 文件规则 | `src/utils/coverFile.ts`（同名 jpg/png、`.bak` 只留首次、`.tmp`+rename、跨扩展名暂存、回退） |
| 数据源/编排 | `src/core/coverMatch/{index.ts,providers/qq.ts,providers/itunes.ts}` |
| 读链路/刷新 | `src/core/music/local.ts getPicUrl`（同名图带 `?v=mtime`）、`core/coverMatch refreshPlayingCover` |
| UI/接线 | `src/components/CoverMatchModal/`、`ListMenu.tsx`、`MusicList/index.tsx` |
| i18n/类型 | `src/lang/{zh-cn,zh-tw,en-us}.json`（37 个 `cover_match_*`）、`src/types/music.d.ts` |
| 测试/文档 | `tests/cover-match.test.mjs`（212 断言）、`.ai/{API,MODULES,DATA_FLOW,DEVELOPMENT}.md` |

### 11.3 门禁与 QA

| 项 | 结果 |
|---|---|
| `npm run tsc` | exit 0（提交前复跑于 1.9.2） |
| `npm run lint` | exit 0（提交前复跑于 1.9.2） |
| `npm run build-test` | exit 0（Metro 打包 + 12 assets），产物已清理 |
| `node tests/cover-match.test.mjs` | **212 passed, 0 failed** |
| 独立 QA A1–A4（图片/评分/路径/文件规则） | 190 项断言 0 失败 |
| 独立 QA A5–A6/A8/A9/UI | 159 项断言 0 失败 |
| i18n | 37 key 三语齐全；`check-i18n.mjs` 前缀已加 `cover_match`，全部通过 |
| 回归 | `local.ts` 仅 7 行增量；`parseLyric` 与基线逐字节一致；无音频写入、无 SAF 写回、无新依赖 |

QA 问题：0 阻断；C1（`invalid_file` 未映射文案）、C2（provider 日志多记 message）、C3（未使用错误码/重复校验）均为 P3，
已记录在 `docs/archive/qa/phase3-qa.md` §5，留待后续迭代。

### 11.4 交付物

- release APK（v1.9.2，`versionCode 79`）：
  `lx-music-mobile/android/app/build/outputs/apk/release/lx-music-mobile-v1.9.2-{universal,arm64-v8a,armeabi-v7a,x86,x86_64}.apk`
  - universal SHA256：`8FC181FA4AF0FD7189091972B4885A7A7A29264EDC7ED7389B115D957EBA5AD3`（26,649,761 B）
  - arm64-v8a SHA256：`D854D43AB14AB230D2A60D501C7284C89C834C63F4F675D17B31E7148DA9611B`（13,367,282 B）
  - Gradle `BUILD SUCCESSFUL in 1m 8s`（`--release` 签名走 `android/keystore.properties` 既有配置）
- 真机手测（用户执行）：`docs/archive/qa/phase3-qa.md` §8，重点「应用后立即刷新」「只读目录/SAF 拦截」「卸载重装后仍显示」。

