# 三期验收报告：移动端专辑封面匹配（独立 QA）

> 验收角色：独立 QA（不参与实现；未修改任何产品代码，只写 `docs/qa/**`）
> 工作目录：`E:\WorkSpace\LXMusic`（Windows 11 / PowerShell / Node v24.16.0 / npm 11.13.0）
> 被测仓库：`lx-music-mobile`，基线 HEAD `7eece7f5`（工作区 14 项未提交实现改动）
> 验收日期：2026-11-13（Asia/Shanghai）
> 验收契约：`docs/phase3-mobile-cover-contract.md`（§4 验收矩阵、§5 门禁、§3 i18n）
> 结论：**通过（Pass）**。阻断 0 / P1 0 / P2 0；A1–A9 全部独立复核通过，门禁全绿；build-test 产物已清理，`git status` 恰为 14 项预期改动。

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 独立验证 A1–A4（图片/评分/路径/文件规则） | **通过**，190 项断言 0 失败 |
| 独立验证 A5–A6/A8/A9 + UI 走查（静态 + 运行时） | **通过**，159 项断言 0 失败 |
| 静态门禁 `tsc` / `lint` / `build-test` | **exit 0 / 0 / 0**（build-test 后已删除 `index.android.bundle`、`res/`） |
| 开发自测 `node tests/cover-match.test.mjs` | **212 passed, 0 failed**（与开发自报一致） |
| i18n（37 key × 三语 + 代码引用 + check-i18n 前缀扩展） | **通过** |
| 工作区 | `git status` **恰为 14 项预期改动**；无 build 产物、无 QA 临时脚本、无新依赖 |
| 问题 | **0 阻断；2 个 P3 + 1 个观察项**（见 §5） |
| 通过条件 | 无（真机 A10 清单见 §8，由用户执行） |

---

## 1. 验收快照

完整快照（HEAD / git status / 逐文件 SHA256 / 门禁退出码汇总 / 证据文件 SHA256）见
[`evidence/phase3-snapshot.log`](../../qa/evidence/phase3-snapshot.log)。

- HEAD：`7eece7f5c7f3e046b4988d3102fcd8b8a880151e`
- git status：**14 项**（8 modified + 6 untracked 条目，展开为 10 个新文件）
  - modified：`src/core/music/local.ts`、`src/lang/{zh-cn,zh-tw,en-us}.json`、`src/utils/lrcFile.ts`、`src/types/music.d.ts`、`MusicList/{ListMenu.tsx,index.tsx}`
  - untracked：`src/components/CoverMatchModal/`、`src/core/coverMatch/`、`src/utils/coverFile.ts`、`src/utils/coverMatch/`、`src/utils/localPathCheck.ts`、`tests/`
- 产品文件 SHA256：**18 个**（8 modified + 10 新增）均已记录在快照中。
- build 产物检查：仓库根 `index.android.bundle`、`res/` **均为 absent**。

---

## 2. 门禁复跑（原始输出已落盘）

| 命令（`cd lx-music-mobile`） | 结果 | 证据 |
|---|---|---|
| `npm run tsc` | **exit 0**（无输出） | [`evidence/phase3-tsc.log`](../../qa/evidence/phase3-tsc.log) |
| `npm run lint` | **exit 0**（无 warning/error） | [`evidence/phase3-lint.log`](../../qa/evidence/phase3-lint.log) |
| `node tests/cover-match.test.mjs` | **212 passed, 0 failed** | [`evidence/phase3-test-cover-match.log`](../../qa/evidence/phase3-test-cover-match.log) |
| `npm run build-test` | **exit 0**；Metro `Done writing bundle output` + `Copying 12 asset files`；产物已删除 | [`evidence/phase3-buildtest.log`](../../qa/evidence/phase3-buildtest.log) |
| `node docs/qa/tests/check-i18n.mjs`（前缀已加 `cover_match`） | **全部通过**；mobile 新增功能 key 87（37 cover + 50 一期歌词），代码引用 87 | [`evidence/phase3-i18n.log`](../../qa/evidence/phase3-i18n.log) |

> build-test 清理后已再次确认 `git status` 仍为 14 项（快照 `snapshot: ok`）。

---

## 3. 独立验证明细（A1–A4）

> 原则：**不复用开发测试 `tests/cover-match.test.mjs` 的夹具与断言**。图片夹具、评分对照、路径用例矩阵、
> 文件规则断言均由 QA 脚本独立构造；用 node:fs 适配器 mock 产品 `@/utils/fs`，驱动**真实产品源码**。
> Node 24 原生类型剥离直接 import 源码，无新增依赖。

脚本：[`evidence/phase3-verify-cover.mjs`](../../qa/evidence/phase3-verify-cover.mjs) / 日志：[`evidence/phase3-verify-cover.log`](../../qa/evidence/phase3-verify-cover.log)（exit 0）

### A1 图片 magic / 尺寸 / 体积（33 项，全 ok）

- 自建 JPEG（SOI + APP1/EXIF + APP14 + DQT + SOF0/SOF2 + 扫描段）与 PNG（签名 + IHDR + tEXt + 尾块）；
- magic：JPEG/PNG 正常解析；SOF2 渐进式可解析；webp、GIF、无 SOF 的 JPEG、截断 JPEG/PNG（3/12/20/23 字节）、空数据、随机文本全部返回 `null`；
- 尺寸：200×200、4000×4000、200×4000 通过；199×500、500×199、4001×500、500×4001、200×4001 → `image_invalid`；
- 体积：恰好 8MB（内容非法）→ `image_invalid`（体积边界放行）；8MB+1 → `image_too_large`；空数据 → `image_invalid`；
- `CoverImageError` 为 `Error` 子类且 `code` 正确。

### A2 评分 / 去重 / 排序（24 项，全 ok）

- **独立对照实现**：按契约手写 `normalize/bigramDice/title/artist/duration/albumBonus/伴奏惩罚/封顶/4 位小数`，
  先验证产品 `normalizeText` 在样本上与独立实现一致，再对 **8 组查询 × 15 个候选 = 120 组**逐值比较 `scoreCoverCandidate`，
  分项函数与 `isInstrumentalQuery` 另用 15+10 组用例逐值比较，**全部一致**；
- 权重/加分/封顶：完全相同且专辑相同 = 1；歌手不同专辑相同 = 0.75；专辑不同 = 0.7；`专辑包含` +0.05；空专辑不加分；
- 伴奏：候选带符号且查询不带 → `0.4875`（减半）；查询本身带标记时候选带标记 → 1（不扣分）；空歌手/空时长 → 中性 0.5；
- 去重：`source:id` 保留最高分、不同源同 id 不去重、乱序输入仍保留高者；
- 排序：分数非递增、默认 ≤20、`limit` 参数生效、空输入返回 `[]`；所有分数在 0..1 且均为 4 位小数。

### A3 路径判定复用与一期回归（15 项，全 ok）

- 25 条用例覆盖四类：空/相对路径/Windows 盘符 → 判定、`content://`/`file://`/`http://`/`android.resource://` → `uri`、
  `/app/cache`（含目录自身、尾斜杠、子路径）与 `/app/private` → `app_private`、同前缀目录（`/app/cachex`、`/app/privatex`）→ `ok`、
  `/app/cache/../Music` 按词汇前缀仍判 `app_private`（与 HEAD 一致）；
- **HEAD 基线对照**：用 `git show HEAD:src/utils/lrcFile.ts` 还原上一版模块并逐用例调用 `checkLrcMatchablePath`，
  与当前实现 **25/25 一致**；当前 `checkLrcMatchablePath`、`checkWritableLocalPath`、`checkCoverMatchablePath` 三者逐用例一致；
- 目录注入：`temporaryDirectoryPath` / `privateStorageDirectoryPath` 可单独注入、目录自身判定、同前缀不误伤、缺省用平台常量；
- 代码复用静态确认：`lrcFile.ts` 已 import `checkWritableLocalPath`，删除本地 `uriSchemeRxp/isUnderDir` 与目录常量 import，
  `LrcPathCheckResult = WritablePathCheckResult`；`coverFile.ts` 复用同一函数。

### A4 文件规则全矩阵（118 项，全 ok）

用 node:fs 适配器 mock `existsFile/stat/rename/writeFile/readFile/unlink/copyFile` 与目录常量，驱动真实 `src/utils/coverFile.ts`：

| 场景 | 关键断言 |
|---|---|
| 首次写 jpg | 生成 `<stem>.jpg`、无 `.bak`、内容正确、无 `.tmp`、音频 sha256 与 mtime 不变 |
| 同格式覆盖 | 首次建 `.bak` 且保存旧内容；再次覆盖保留旧 `.bak`、更新当前图；回退恢复最早 `.bak` 并删除备份；无备份回退返回 false |
| 跨扩展名 jpg↔png | 两个方向都正确处理旧图：旧图备份、旧图不可见、新图可见/可读、状态格式正确；回退清理新图并恢复旧图 |
| `.bak` 已存在的跨扩展名 | 旧图暂存为 `<image>.bak.replaced.tmp`，写成功后暂存清理；旧 `.bak` 原样保留；状态显示新格式；回退恢复最早 `.bak`、清理新图与暂存 |
| 写入失败恢复 | 注入 `ENOSPC` → `disk_full`、注入 `EPERM` → `no_permission`；原图恢复、无 `.bak`/`.tmp` 残留 |
| 暂存后写入失败 | 注入 `.png.tmp` 写失败 → 旧 jpg 改回原名、旧 `.bak` 不动、无新 png/暂存残留 |
| 暂存 rename 失败 | 注入 `.bak.replaced.tmp` rename `EPERM` → 旧图保持可见且内容不变、无新图/无暂存残留 |
| 回退（新图无备份） | 应用 png（jpg→jpg.bak）后回退：先把新 png 暂存为 `.rollback.tmp`，恢复 jpg 后清理暂存；仅 jpg 可见、`.bak` 删除、无 `.tmp` |
| 仅有 `.bak` | 状态 `imageExists=false/backupExists=true`；回退可恢复并删除备份 |
| 回退失败安全 | 注入 rename `EPERM` → `no_permission`，当前图不丢、备份保留、无 `.tmp`、可重试成功 |
| rename 不可覆盖 | 模拟平台 rename 返回 false：unlink 后重试一次成功（写入与回退两条路径），旧 `.bak` 不动 |
| 非法输入 | 不存在/相对路径/`.lrc` 音频路径 → `invalid_file`；199px/4001px/webp → `image_invalid`；>8MB → `image_too_large`；不产生图片、无 `.tmp` |
| 读取优先级 | 仅 png 返回 png；jpg/png 同时存在返回 jpg；仅读取不改内容 |
| 全局 | 所有场景结束后整个虚拟文件系统 **0 个 `.tmp` 残留** |

---

## 4. 独立验证明细（A5–A6 / A8 / A9 + UI）

脚本：[`evidence/phase3-verify-static.mjs`](../../qa/evidence/phase3-verify-static.mjs) / 日志：[`evidence/phase3-verify-static.log`](../../qa/evidence/phase3-verify-static.log)（exit 0）

> provider / 编排 / `getPicUrl` 均**拷贝真实产品源码**到临时目录，只把平台依赖替换为可控替身；
> `globalThis.fetch` 用 stub 驱动，编排/读链路用 node:fs mock 驱动。

### A5 provider 与编排（75 项，全 ok）

- **URL/白名单**：QQ `T002R500/R150x...M000<albummid>.jpg` 精确构造；12 条正反例（http、`y.qq.com.evil.com`、R1000、
  换 albummid、非法/空 albummid、`.png`、路径注入）全部符合预期；iTunes `100x100bb → 600x600bb` 与非 100 尺寸原样返回；
  9 条 mzstatic 正反例（`mzstatic.com.evil.com`、`evil.com`、http、file://、非 thumb 路径）全部拒绝；
- **QQ 运行时**：字段映射（`albummid/songname/singer/albumname/interval`）、空/非法 albummid 跳过、同 albummid 去重、
  HTML 实体反转义、多歌手拼接、`code!=0` 后换 variant、命中即停、最多 2 个 variant、全 0 返回 `[]`、全失败抛错、
  预中止 signal 返回 `[]` 且不发请求、body >2MB 抛错、URL 参数与 `Referer/Accept`、**不发 Cookie**；
- **iTunes 运行时**：CJK（假名/汉字/韩文）→ jp、ASCII/全角标点 → us、字段映射（collectionId/trackName/artistName/
  collectionName/trackTimeMillis→秒/artworkUrl100）、`limit=15&entity=song&country=…`、0 结果换另一 store、
  jp↔us 双向 fallback、最多 2 variant × 2 store、单 store 异常后 fallback 成功、全失败抛错、同 collectionId 去重、
  非法条目跳过、不发 Cookie；
- **编排 search**：两源合并、降序、≤20；单源失败 `allSettled` 降级保留另一源；两源都失败且 0 条 → 抛
  `all cover sources failed`；两源成功但 0 条 → `[]` 不抛错；预中止 signal → `[]`；
- **编排 apply**：非绝对路径/不存在音频/非白名单 QQ URL/未知来源 → `invalid_file` 且**不发起下载**；QQ 用 albummid
  重建 R500（忽略候选 URL 中的尺寸）；下载参数 `binary:true, timeout:10000, Accept:image/jpeg,image/png`；
  Content-Type 非图片 → 重试 1 次后 `download_failed`（共 2 次请求）；首次 500 重试后成功；>8MB → `image_too_large`
  且**不重试**（1 次请求）；100px → `image_invalid`；iTunes 使用候选 `coverUrl`；成功路径真实写盘内容正确；
- **状态/刷新**：`getCoverState` 对 `content://`、`rollbackCover` 对缓存目录路径直接返回空/false（不碰 fs）；
  `refreshPlayingCover` 命中当前播放 → 重新 `getPicPath`、`setMusicInfo({pic})`、`picUpdated()` 一次、返回 true；
  非当前播放 → false 且不刷新；取不到封面 → false。

### A6 读链路 / 刷新（28 项，全 ok）

- **真实 `src/core/music/local.ts` 运行时**：同名 jpg 优先并返回 `file://…jpg?v=<round(mtime)>`；覆盖 jpg 后
  `?v=` 随 mtime 变化；无 jpg 时读 png；无同名图回退内嵌 `readPic`（本地路径转 URL / 远程 URL 原样）；
  无内嵌回退 `meta.picUrl`；`readPic` 抛错也回退 `meta.picUrl`；`isRefresh=true` 返回空；命中同名图时不读内嵌；
- **静态**：`getPicUrl` 顺序 = 同名图（`getCoverImagePathIfExists`，带 catch 兜底）→ `readPic` → `meta.picUrl`；
  `?v=` 由 `Math.round(cover.mtime)` 生成；
- **刷新链路**：`refreshPlayingCover` 仅当 id 命中当前播放才刷新，`setMusicInfo({ pic })` + `global.app_event.picUpdated()`，
  源码内无 restart/stop/pause/play 调用（不断播）；已核对 `setMusicInfo` 为浅合并 partial 并触发
  `playerMusicInfoChanged`，`pic` 可真正更新。

### A8 i18n（14 项，全 ok）

- `cover_match_*`：zh-cn / zh-tw / en-us **各 37 个，集合完全一致**（无缺失、无多出）；
- 占位符三语齐全：`apply_success {file}`、`result_title {num}`、`duration_diff {diff,candidate,current}`、
  `error_other/rollback_failed {message}`；
- 代码实际引用 **37 个**（UI 35 + 来源动态 `cover_match_source_qq/itunes`），全部属于 37 个，无拼写错误/未预置 key；
  UI 仅额外复用公共 key `cancel`（非 cover_match 前缀，已有）；
- `docs/qa/tests/check-i18n.mjs` 的 `prefixes` 已增加 `cover_match` 并复跑：桌面/移动均**全部通过**。

### A9 回归（15 项，全 ok）

- `src/core/music/local.ts`：`git diff --numstat = 7/0`；新增行**只有 1 行 import + getPicUrl 同名图分支（6 行）**，无删除；
- `parseLyric` 与 HEAD **逐字节一致**（CRLF 归一后比较），`[awlrc:]` 标签剥离/只读兼容逻辑未动；
  行为复刻：含 `[awlrc:…]` 的 `.lrc` 回读正文不含标签、行级正文不变、`lxlyric` 可解码；
- 扫 `core/coverMatch/**` 与 `coverFile.ts`：**无直接对音频 `filePath` 的 write/rename/unlink/copy 调用**；
  写盘目标不出现音频扩展名；抽查 `applyCoverImage/rollbackCover` 的全部写操作目标均为 `<image>.jpg/.png`、
  `.bak`、`.tmp`、`.rollback.tmp`、`.bak.replaced.tmp`；
- 新代码无 SAF / `content://` / `AndroidScoped` / `openDocumentTree` / `persistableUri` 写回逻辑；
- 无新增 npm 依赖：`package.json`/`package-lock.json` 无 diff，dependencies/devDependencies 与 HEAD 深比较一致。

### UI / 代码走查（19 项，全 ok）

- 打开前顺序：非 local 拒绝 → `checkCoverMatchablePath`（uri/invalid/app_private 三类 toast 且 return）→ `existsFile`
  → 才 `setVisible(true)`；**路径拦截在打开前**；
- 应用：已有封面 `confirmDialog` → applying → `applyCoverCandidate` → toast 文件名 → **await** `refreshPlayingCover` → 关闭；
- 回退：`confirmDialog` → `rollbackCover` → 成功/无备份/失败三类 toast → **await** `refreshPlayingCover` → 刷新状态；
- 错误码映射：`permission/no_permission`、`no_space/disk_full`、`image_invalid`、`image_too_large`、`download_failed`、
  其它 → `error_other {message}`，映射目标 key 全部存在；
- 列表高度：`maxHeight = 屏幕 * 0.30`、初始占位 `* 0.32`（30–32%）；缩略图 64dp（56–72 区间）；
- 列表菜单：仅 `isLocal` 插入 `matchCover`（`cover_match_title`），`case 'matchCover'` 分发；
  `MusicList/index.tsx` 挂载 modal + `handleMatchCover`（仅 local）+ 透传 `onMatchCover`；
- 弹窗卸载/关闭时 abort 搜索；候选显示来源与匹配度。

---

## 5. 问题清单

| ID | 级别 | 状态 | 位置 | 描述 / 复现 / 建议 |
|---|---|---|---|---|
| C1 | **P3** | 待处理（非阻断） | `CoverMatchModal/index.tsx:117-135` | `applyCoverCandidate` 对非法候选/音频消失抛 `CoverFileError('invalid_file')`，UI 未映射该码，落到 `cover_match_error_other {message}`，会把英文技术信息（如 `invalid cover candidate`）直接展示给用户。正常流程候选来自搜索结果、触发概率低。建议把 `invalid_file` 映射到 `cover_match_file_missing` 或新增「候选不可用」文案。 |
| C2 | **P3** | 待处理（非阻断） | `providers/qq.ts:204`、`providers/itunes.ts:174` | 契约要求失败日志"只记 source/cost/count/code"，实现额外记录了 `error.message`（不含图片内容/URL 本体，风险低）。建议失败分支只记错误类别/code。 |
| C3 | **P3** | 观察项 | `core/coverMatch/index.ts:40,231-232` | `CoverMatchErrorCode` 中的 `invalid_candidate` 实际从未抛出（候选错误统一 `invalid_file`，与契约"错误码统一 invalid_file"一致）；且 `applyCoverCandidate` 先 `validateImageData(data)` 再由 `applyCoverImage` 内部重复校验一次（8MB 内多一次扫描，无功能影响）。可清理/合并。 |

> 未发现 P0/P1/P2。C1–C3 均不影响主流程与数据安全，建议后续迭代顺手处理。

---

## 6. 契约偏差确认（与任务给出的已知偏差逐条核对）

| # | 偏差 | 结论 | 证据 |
|---|---|---|---|
| 1 | `score.ts` 使用一期伴奏标记语义 | **确认**：复用 `@/utils/mediaMatch/query.hasInstrumentalMarker`；查询带标记时不扣分、候选带标记减半，行为与桌面一致 | `score.ts:8-9,68-89`；A2 逐值对照 |
| 2 | `checkWritableLocalPath` 的 `dirs` 可选（默认平台目录） | **确认**：签名比契约更宽松，但 `checkLrcMatchablePath`/`checkCoverMatchablePath` 均以缺省目录调用，判定与 HEAD 25/25 一致 | `localPathCheck.ts:31-43`；A3 |
| 3 | rename 不可覆盖时 unlink 重试一次 | **确认**：`renameWithOverwriteRetry` 先 rename，失败且目标存在则 unlink 后重试一次；写入/回退两路径均已验证 | `coverFile.ts:125-132`；A4 |
| 4 | 错误文本兜底 | **确认**：`classifyError` 同时看 errno code 与 message 正则，未知归 `unknown`，UI `error_other {message}` | `coverFile.ts:78-101`；C1 |
| 5 | `CoverImageError → CoverFileError` 透传 | **确认**：`toCoverFileError` 原样保留 `image_invalid/image_too_large` 码，A4 运行时验证 | `coverFile.ts:96-101`；A4 |
| 6 | 候选非法统一 `invalid_file`（不用 `invalid_candidate`） | **确认**：白名单/来源校验失败抛 `CoverFileError('invalid_file')`；`CoverMatchErrorCode.invalid_candidate` 未被使用（C3） | `core/coverMatch/index.ts:164-175` |
| 7 | 回退恢复"最早 `.bak`"（单备份语义） | **确认**：目标/另一扩展名均只保留第一次 `.bak`；Q1 暂存场景回退恢复到最早 `.bak` | `coverFile.ts:252-298,314-366`；A4 |
| 8 | 下载不走缓存 / 预览用远程 URL | **确认**（契约明确本轮不做 LRU） | `CoverMatchModal/index.tsx:348`；`core/coverMatch/index.ts` 无缓存 |
| 9 | `refreshPlayingCover` 只刷新不重启 | **确认**：无 restart/pause/stop/play 调用 | `core/coverMatch/index.ts:258-274`；A6 |

---

## 7. 残余风险

1. **真机运行期未验证**：本轮为纯逻辑/静态/源码运行时验证，未启动 Android 设备/模拟器；写盘、Fresco 封面刷新、只读目录
   与 SAF 拦截需按 §8 手测。
2. **`?v=mtime` 缓存击穿**：实现与桌面一致（`file://…jpg?v=<mtime>`），但 Android Fresco 是否认可 file URL 查询串
   需真机确认；契约 §5 已给退路（缓存目录复制新文件名）。
3. **故障注入 ≠ 真实环境**：ENOSPC/EPERM/rename 不可覆盖均为 fs 层打桩；Android scoped storage/真实满盘/ACL 未覆盖。
4. **QQ 非官方接口**：`client_search_cp` 可能改版/限流；失败静默降级，本轮未做长期稳定性验证。
5. **iTunes 国内可达性**：移动网络可能超时，失败降级 QQ；仅验证逻辑降级，未验证真机网络耗时。
6. **只读目录/无权限的提示路径**：逻辑上错误码到文案已覆盖，真机实际错误码（如 RNFS 返回字符串 message）可能归类为
   `unknown` → `error_other`；手测时请关注提示是否可读。
7. **iOS 未验证**：同一实现理论可用，路径/权限未验证。
8. **删除歌曲的连带清理**：本轮未实现（计划 §4 待定），同名封面/`.bak` 会保留；非本轮验收项。

---

## 8. A10 真机手测清单（交付前由用户执行）

> 环境建议：Android 11+ 与 Android 10 各一台（验证 scoped storage 差异），准备 1 首本地 MP3/FLAC（可写目录）。

### 8.1 写盘与显示

- [ ] 列表长按本地歌曲 → 出现「在线匹配封面」，与「在线匹配歌词」相邻；远程/非本地歌曲不出现。
- [ ] 弹窗默认关键词「歌名 歌手」；可改关键词重搜；缩略图/预览正常；断网显示错误+重试；空结果显示空态。
- [ ] 应用 JPEG 候选：同目录生成 `<stem>.jpg`；应用前若已有封面 → 二次确认「替换并备份 .bak」。
- [ ] 应用 PNG 候选：同目录生成 `<stem>.png`；若已有旧 `.jpg`，确认新 png 显示、旧 jpg 不遮挡。
- [ ] 应用后 toast 显示文件名；**应用期间音频不断**；文件管理器可见同名图与 `.bak`。
- [ ] 音频文件 mtime/大小不变（对比应用前后）。

### 8.2 刷新

- [ ] 当前正在播放该曲：应用封面后播放页大图/播放条**立即**显示新封面，无需重启/重播。
- [ ] 非当前播放歌曲应用封面：切到该曲时显示新封面。
- [ ] 应用后杀掉 App 重开：同名图仍显示（不依赖缓存）。

### 8.3 回退

- [ ] 有 `.bak` 时显示「恢复原封面」；确认后恢复原图、`.bak` 删除、当前播放立即刷新。
- [ ] 无 `.bak` 时按钮不显示。
- [ ] 「已有 `.bak` 时再次应用」：旧 `.bak` 保留（第一次原图），当前图被覆盖；回退恢复最早 `.bak`。
- [ ] Q1 场景手测：`Song.jpg` + `Song.jpg.bak` 存在时应用 PNG → 仅 png 可见、无 `.bak.replaced.tmp` 残留；
      回退恢复最早 `.bak`、png 清理、无 `.rollback.tmp`。

### 8.4 只读目录 / SAF 拦截

- [ ] 歌曲位于只读目录/无写权限：提示「目录不可写」，原图不变，无 `.tmp/.bak` 残留。
- [ ] 磁盘满（可用小容量分区/工具模拟）：提示「磁盘空间不足」，原图恢复、无残留。
- [ ] 通过 SAF/`content://` 导入或 App 私有缓存副本的歌曲：入口仍显示菜单，但点击提示
      「路径不支持写入同名封面」/「位于应用缓存/私有目录」，**不打开弹窗**、不写盘。
- [ ] 文件被移走后点击菜单：提示「歌曲文件不存在或已被移动」，不打开弹窗。

### 8.5 卸载/重装

- [ ] 应用封面后卸载 App、重装并重新扫描同一目录：同名 `.jpg/.png` 仍被读取显示（不依赖 App 缓存）。
- [ ] 重装后 `.bak` 仍存在时，「恢复原封面」可用。

### 8.6 回归

- [ ] 用移动端打开桌面二期写入的含 `[awlrc:]` 的 `.lrc`：不显示标签、行级歌词正常滚动。
- [ ] 原有在线歌词匹配/播放/切歌无回归（本次 local.ts 仅 getPicUrl 变化）。

---

## 9. 复跑命令

```powershell
cd E:\WorkSpace\LXMusic\lx-music-mobile

# 门禁
npm run tsc
npm run lint
node tests/cover-match.test.mjs
npm run build-test
Remove-Item -LiteralPath .\index.android.bundle -Force
Remove-Item -LiteralPath .\res -Recurse -Force
git status --porcelain=v1          # 应恰为 14 项预期改动

# i18n（已把 cover_match 前缀加入 docs/qa/tests/check-i18n.mjs）
cd E:\WorkSpace\LXMusic
node docs/qa/tests/check-i18n.mjs

# 独立验证（A1–A4 / A5–A6/A8/A9/UI）
node docs/qa/evidence/phase3-verify-cover.mjs
node docs/qa/evidence/phase3-verify-static.mjs

# 快照（HEAD / status / 逐文件 SHA256 / 门禁退出码）
node docs/qa/evidence/phase3-snapshot.mjs
```

> 脚本只依赖 Node 内置模块与产品源码（Node 24 原生类型剥离），**不新增任何依赖**；临时目录在脚本结束时自动清理。

---

## 10. 结论

- **通过**：A1–A9 全部独立复核 0 失败；tsc/lint/build-test 全 exit 0；开发自测 212 passed；i18n 37 key 三语齐全且
  check-i18n 前缀已覆盖 `cover_match`；无音频写入、无 SAF 写回、无新依赖、`local.ts` 回归面干净。
- **问题**：0 阻断；2 个 P3（C1 错误码文案兜底、C2 provider 日志字段）+ 1 个观察项（C3 未使用的错误码/重复校验），
  均不影响本期交付。
- **总体建议**：按 **通过** 处理，可进入打包与 §8 真机手测；真机重点确认「应用后立即刷新」「只读目录/SAF 拦截」
  「卸载重装后仍显示」三项运行期行为。

---

## 11. 交付冻结说明（Lead 追加，2026-11-13）

QA 验收快照对应提交前工作区（HEAD `7eece7f5` + 14 项改动）。QA 通过后，Lead 只做了以下**非运行时代码**变更并提交：

- `package.json` 版本 `1.9.1/78 → 1.9.2/79`（release APK 命名/versionCode）；
- `.ai/{API,MODULES,DATA_FLOW,DEVELOPMENT}.md` 文档更新（新模块/命令说明）；
- 移动仓库提交：`c16c5695 feat(mobile): 在线匹配专辑封面（同目录同名图，QQ 主源 + iTunes 回退）`。

提交前已在 `1.9.2` 上复跑 `npm run tsc` / `npm run lint`，均 exit 0；`git status` 干净。
QA 快照中的产品文件 SHA256 不含以上版本/文档文件，其余 18 个产品文件与 QA 验收时一致。
C1–C3 三个 P3 未在提交前修复（按 QA 建议留待后续迭代，见 §5）。

