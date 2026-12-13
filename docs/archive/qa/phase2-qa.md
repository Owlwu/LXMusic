# 二期验收报告：桌面端封面匹配 + 桌面端逐字歌词

> 验收角色：独立 QA（不参与实现；不改产品源码）
> 工作目录：`E:\WorkSpace\LXMusic`（Windows 11 / PowerShell / Node v24.16.0 / npm 11.13.0）
> 桌面仓库：`lx-music-desktop`，一期基线 `23cb3100`；移动仓库：`lx-music-mobile`
> 验收日期：2026-11-12（Asia/Shanghai）
> 验收契约：`docs/phase2-design.md`（§4 验收标准）
> 结论：**通过（Pass）**——阻断 0；原 Q1（P1，封面跨扩展名 + `.bak` 已存在的边界）已由 cover-dev 修复并复验，Q2–Q4 已修复、Q5–Q7 已作为二期已知取舍写入设计文档。主流程（JPEG 封面、QQ 逐字歌词、行级回退、移动端只读兼容）全部通过独立验证。

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 静态门禁（lint / build / 3 个测试文件） | 全部通过（87 / **90** / 77），修复后已复跑 |
| 独立纯逻辑验证（A1–A5） | 通过；用独立实现 + scout 夹具 + 真实 `line-player`/`font-player` 交叉验证 |
| 代码走查（IPC / 错误码 / i18n / 写盘面 / 移动端） | 通过；无音频写入、无移动端二期改动、四语 key 齐全 |
| 阻断问题 | **0** |
| 非阻断问题 | 原 1 个 P1（Q1）+ 6 个 P3；Q1–Q4 已修复并复验，Q5–Q7 已记录为二期取舍 |
| 通过条件 | 无（Q1 已复验通过；见 §11） |

**Q1（已修复）**：原问题是「已有 `Song.jpg` 且 `Song.jpg.bak` 已存在时应用 PNG，旧 jpg 未移走、遮住新 png，回退还会覆盖当前 jpg」。修复方案：应用前把无法再备份的另一扩展名旧图暂存为 `<image>.bak.replaced.tmp`，目标图写入成功后删除暂存、失败则改回原名；并新增回归测试。QA 已独立复验：应用后仅 png 可见、暂存清理；回退后仅 jpg（最早 `.bak`）可见、png 清理；写入失败/暂存失败均能恢复旧 jpg。详见 §11。

---

## 1. 验收快照

完整快照（含逐文件 SHA256）见 [`evidence/phase2-snapshot.log`](../../qa/evidence/phase2-snapshot.log)。

### 1.1 git 状态

- desktop HEAD：`23cb310035e9d68139c29317d655d27fedfc60e4`（`23cb3100`）
- 二期代码改动（不含 `.ai` 文档）：**20 files changed, 628 insertions(+), 22 deletions(-)**（含 Q2 新增四语 `cover_match__rolling_back`；Q1 修复在新增未跟踪文件 `coverFile.ts` 内）
- 新增未跟踪文件（产品代码/测试/夹具）：**22 个**
  - 封面：`src/main/modules/coverMatch/**`（6）、`src/common/utils/coverMatch/score.ts`、`src/common/types/cover_match.d.ts`、`CoverMatchModal.vue`、`useCoverMatch.js`、`cover.ts`、`utils/coverMatch.ts`
  - 逐字：`src/common/utils/lyricUtils/qrc.js`、`src/common/utils/mediaMatch/qrcLyric.ts`
  - 测试：`tests/cover-match.test.ts`、`tests/word-sync.test.ts`、`tests/fixtures/wordsync/**`（6）
- 工作区 `git status` 中有 **3 个 `.ai` 文档改动**（`.ai/API.md`、`.ai/DATA_FLOW.md`、`.ai/MODULES.md`，mtime 22:14，QA 开始后由 Lead 并行写入）。**非 QA 改动、非二期功能代码**，不计入代码验收；但最终提交前请 Lead 一并复核其内容（抽查与实现一致：IPC 名、错误码、逐字拼装规则、封面文件规则均与代码相符）。
- 移动端 `lx-music-mobile`：仅原有 playback stall 遗留
  - modified：`src/app.ts`、`src/plugins/player/service.ts`、`src/utils/diagnostics.ts`、`src/utils/playbackHeartbeat.ts`
  - untracked：`.diagnosis/playback-progress-stall-2026-11-12.md`、`src/utils/playbackStallGuard.ts`
  - `git diff` 全文不含 `awlrc|qrc|cover_match|wordSync|lxlyric`（脚本断言），**二期零改动**。
- QA 自身只写了 `docs/archive/qa/phase2-qa.md` 与 `docs/qa/evidence/phase2-*`；未触碰 `lx-music-desktop` / `lx-music-mobile` 任何产品文件。

### 1.2 快照使用说明

`phase2-snapshot.log` 记录当时点的文件 SHA256。由于 Lead 仍在并行更新文档/可能提交，**最终合并前应以 `git diff` 与快照 hash 复核一次**；本报告的代码结论对应上述 hash 状态。

---

## 2. 门禁复跑（原始输出已落盘）

| 命令 | 结果 | 证据 |
|---|---|---|
| `cd lx-music-desktop && npm run lint` | **exit 0**（无告警/错误） | [`evidence/phase2-lint.log`](../../qa/evidence/phase2-lint.log) |
| `npm run build` | **exit 0**；main / renderer / renderer-lyric 三个 bundle 均 `compiled successfully`，`build: 13.228s`（修复后复跑） | [`evidence/phase2-build.log`](../../qa/evidence/phase2-build.log) |
| `node tests/media-match.test.ts` | **87 passed, 0 failed** | [`evidence/phase2-test-media-match.log`](../../qa/evidence/phase2-test-media-match.log) |
| `node tests/cover-match.test.ts` | **90 passed, 0 failed**（含 Q1 新增 3 组回归） | [`evidence/phase2-test-cover-match.log`](../../qa/evidence/phase2-test-cover-match.log) |
| `node tests/word-sync.test.ts` | **77 passed, 0 failed** | [`evidence/phase2-test-word-sync.log`](../../qa/evidence/phase2-test-word-sync.log) |
| `node docs/qa/tests/check-i18n.mjs` | **全部通过**（desktop/mobile 语言包齐全） | [`evidence/phase2-i18n.log`](../../qa/evidence/phase2-i18n.log) |

说明：
- 三者数字与 Lead 自测完全一致；`node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON` 用于消除 Node 对 `.ts` 的模块类型告警，不影响测试逻辑。
- `check-i18n.mjs` 的阶段前缀是宽口径（`lyrics_match*` 等），**不覆盖 `cover_match__*`**；二期新增 key 的专项核对见 §4.3 与 [`evidence/phase2-verify-static.log`](../../qa/evidence/phase2-verify-static.log)。

---

## 3. 独立纯逻辑验证（A1–A5）

> 原则：不直接复用开发测试的断言；独立实现契约、用 scout 勘察产物（`docs/source/wordsync/fixtures`，与开发自测夹具 `tests/fixtures` 不同来源）逐字节对照，并跑桌面真实解析代码。

### A1. QRC → 行级 LRC + lxlyric（11 份真实样本）

脚本：[`evidence/phase2-verify-qrc.mjs`](../../qa/evidence/phase2-verify-qrc.mjs) / 日志：[`evidence/phase2-verify-qrc.log`](../../qa/evidence/phase2-verify-qrc.log)

做法：
1. 用本脚本内置的**独立实现**（按设计 §3.3 手写切行/切词/绝对→相对/3 位小数）从 QRC 明文推导期望值；
2. 与产品 `parseQrcLyric` 输出逐字节比较；
3. 与 scout 产物 `*.line.lrc`（去源头部标签）、`*.lxlyric.txt` 逐字节比较；
4. 解析 scout `*.full.lrc` 的 `[awlrc:]` 双段，比较 `lrc:` 段时间行、`awlrc:` 段内容、词标签数与 offset；
5. 校验设计不变量。

样本：晴天、打上花火（含 `[kana:]`）+ `coverage/` 9 首 QQ（华语 2、粤语 1、日系 4、欧美 2），共 **11 份**。

结果（全部 `ok`，退出码 0）：
- 行级 / 逐字均与独立实现**逐字节一致**；`lineCount` / `wordLineCount` / `wordTagCount` 全部一致；
- 行级（去源头部）与 scout `.line.lrc` 一致；逐字与 scout `.lxlyric.txt` 逐字节一致；
- `.full.lrc`：两段 payload、`lrc:` 段时间行 = 产品行级时间行、`awlrc:` 段 = 产品逐字、词标签数一致、offset 保留 1 行；
- 不变量：所有时间标签 3 位小数；首个时间行以 `<a,b>` 开头；每个逐字行首词 `start=0`；无负时间；行级正文无 `(a,b)`；行级/逐字时间标签序列一一对应；输出无 `[kana:`/`[language:`；
- 含 `[kana:]` 的样本实际命中了该行（脚本确认源样本含 kana，排除「样本恰好没有 kana」的假阴性）。

### A2. `buildAwlrcLrcText` → 桌面/移动端 `parseLyric` 回读

脚本：[`evidence/phase2-verify-awlrc.mjs`](../../qa/evidence/phase2-verify-awlrc.mjs) / 日志：[`evidence/phase2-verify-awlrc.log`](../../qa/evidence/phase2-verify-awlrc.log)

做法：按 `src/renderer/worker/main/music.ts` L40–86 逐行复刻 `parseLyric`（脚本断言源码中仍存在 `tagRxp`/`lrcRxp`/两个 verify 正则/`name: 'lxlyric'`/`name: 'lyric'`，防止漂移）；对 11 份真实 QRC 用产品 `parseQrcLyric` + `buildLrcText` + `buildAwlrcLrcText` 生成完整 `.lrc` 再回读；同时按移动端 `lx-music-mobile/src/core/music/local.ts` 复刻移动端解析做只读兼容检查。

结果（全部 `ok`）：
- 布局：单个结尾 `\n`、UTF-8 无 BOM、正文/标签之间恰好一个空行、标签独占一行、正文不含 `[awlrc:`；
- 双段：payload 恰好 2 段（`lrc:` + `awlrc:`），两段 base64 解码分别与正文 / lxlyric 完全一致；
- 回读：`out.lyric === 正文`、`out.lxlyric === 逐字`、正文无 `[awlrc:]`/无 `<a,b>`、行级与逐字时间标签序列一致（切换不跳行）；
- 移动端复刻：同一文件剥掉标签后正文与桌面一致、不含 `[awlrc:]`（移动端只消费行级正文，符合设计 §0.2）；
- 边界：**只解析第一个** `[awlrc:]`（`replace` 非 global）；标签**必须独占一行**（同行内联不会剥离）；单段必须写成 `[awlrc:awlrc:<b64>]`（裸 `[awlrc:<b64>]` 会被静默丢弃）；verify 不通过的分段被静默丢弃；UTF-8/emoji/CRLF 往返正确。

### A3. 桌面真实 `line-player` / `font-player` 逐字判定

脚本：[`evidence/phase2-verify-lineplayer.mjs`](../../qa/evidence/phase2-verify-lineplayer.mjs) / 日志：[`evidence/phase2-verify-lineplayer.log`](../../qa/evidence/phase2-verify-lineplayer.log)

做法：把 `src/common/utils/lyric-font-player/{line-player,font-player,utils}.js` 原样复制到临时目录（仅把 `from './utils'` 改为 `./utils.mjs`），补最小 `window`/`document` shim 后真实 import；对 11 份 lxlyric 逐行跑 `LinePlayer` 与 `FontPlayer`。

结果（全部 `ok`）：
- `line-player` 行数/行时间与源标签一致（3 位小数按毫秒直读）；
- 首行以 `<a,b>` 开头 → 桌面 `index.js` 的 `isLineMode = false`（整份逐字）；
- 每个时间行都含词标签，`font-player` 无一行退化为行模式；每行首词 `startTime=0`（相对行首）；
- 对照实验：3 位小数=毫秒、单独 2 位=百分秒、**混用会把 `.34` 读成 34ms**；首行无词标签整份退化；绝对毫秒写法首词 `startTime=22180`（永远等不到高亮），相对写法 `0` + 行时间 22180 = 源绝对时间。

### A4. 封面文件规则（独立构造图片 + 故障注入）

脚本：[`evidence/phase2-verify-coverfile.mjs`](../../qa/evidence/phase2-verify-coverfile.mjs) / 日志：[`evidence/phase2-verify-coverfile.log`](../../qa/evidence/phase2-verify-coverfile.log)

覆盖（除明确标注外全部 `ok`）：
- magic/尺寸/体积：JPEG/PNG 解析；webp/GIF/截断/199px/4001px/>8MB 全部拒绝；200/4000px 边界通过；
- 音频路径校验：真实存在、绝对路径、非 `.lrc/.bak/.tmp/.jpg/.png`；
- 首次写 jpg、无备份；已有 jpg 覆盖 → 先 `.bak`；`.bak` 已存在 → 保留第一次备份、覆盖目标图（设计 §2.3 行为）；
- `getCoverState`：格式/大小/mtime/backup 正确；
- 跨扩展名 `jpg → png`（无 jpg.bak）：旧 jpg 备份、新 png 可见；回退删除新 png、恢复 jpg、删除 `.bak`；
- **跨扩展名 `jpg → png`（jpg.bak 已存在，原 Q1 场景，已修复）**：旧 jpg 暂存为 `<image>.bak.replaced.tmp`，新 png 写成功后暂存删除；应用后仅 png 可见、旧 `.bak` 保留、`getCoverState.imageFormat='png'`；回退后仅 jpg（最早 `.bak`）可见、png 已清理、`.bak` 删除、无 `.bak.replaced.tmp`/`.rollback.tmp` 残留；
- 暂存后写入失败（注入 `ENOSPC`）：旧 jpg 改回原名、旧 `.bak` 不动、无新 png/tmp/`.bak.replaced.tmp` 残留；
- 暂存 rename 失败（注入 `EPERM`）：旧 jpg 保持可见且内容不变、无新图/暂存残留；
- 跨扩展名失败：注入 `ENOSPC` 后旧 jpg 从 `.bak` 恢复、无残留 png/tmp/`.bak`；
- 回退失败：注入 `EPERM` 后当前图未丢、`.bak` 保留、无 `.rollback.tmp`、可重试成功；
- 仅有 `.bak`（当前图缺失）：状态正确，回退可恢复；
- 非法输入：不存在/`.lrc`/相对路径 → `invalid_file`；像素过小 → `image_invalid`；
- 所有场景音频文件内容未变（hash 对比）。

> **Q1 已关闭**：修复前该场景会复现 3 条 `ISSUE`（旧 jpg 遮挡新 png、`getCoverState` 仍报 jpg、回退覆盖当前 jpg）。修复后脚本 `A4 result: 0 failure(s), 0 design deviation(s)`、退出码 0。开发测试也从 74 → **90 passed**（新增 3 组 Q1 回归）。QA 独立复验明细见 §11。

### A5. 封面白名单 / 路径校验 / 逐字降级（静态 + 运行时正则）

脚本：[`evidence/phase2-verify-static.mjs`](../../qa/evidence/phase2-verify-static.mjs) / 日志：[`evidence/phase2-verify-static.log`](../../qa/evidence/phase2-verify-static.log)

- QQ URL 白名单：只接受 `https://y.qq.com/music/photo_new/T002R{150,500}x{150,500}M000<alnum>.{jpg,png}`；`http`、异域、R1000、`../` 注入全部拒绝；albummid 仅字母数字；**apply 用 albummid 重建 URL**（渲染层传入的 coverUrl 不被直接采用）。
- iTunes URL 白名单：仅 `https://*.mzstatic.com/image/thumb/...`；`http`、异域、`mzstatic.com.evil.com`、`file://` 拒绝。
- 路径校验：search/apply 前 `checkPath(musicInfo.meta.filePath)`；`get_state/rollback` 校验 `filePath` 存在；`coverFile.isAudioFilePath` 做绝对路径/存在性/扩展名三重校验。
- 逐字降级：provider 只在 `isUsableWordSync` 通过后缓存/返回；解码失败返回 null；`matcher.getCandidateWordSync` try/catch → null；`apply_lrc` 先试 QQ QRC，失败/不可用则完全走一期行级且不写 `[awlrc:]`；`musicu` 外层 `code` + `req.code` 两级判定；`decodeQrc` 异常返回 `''`。

---

## 4. 代码走查（B）

### 4.1 IPC 参数必须是普通对象

| 调用点 | 参数 | 结果 |
|---|---|---|
| `CoverMatchModal` `coverMatchSearch` | `musicInfo: this.toPlainMusicInfo()` | PASS |
| `CoverMatchModal` `coverMatchApply` | `musicInfo` 普通对象 + `candidate: this.toPlainCandidate(candidate)` | PASS |
| `LyricsMatchModal` `mediaMatchSearch` / `ApplyLrc` | 同上 | PASS |
| `LyricsMatchModal` `mediaMatchGetLyric` / `GetWordSync` | `candidate: this.toPlainCandidate(candidate)` | PASS |
| 其它 | `coverMatchGetState/Rollback` 只传字符串路径 | PASS |

- `toPlainCandidate` 显式列出字段（含 `trackId`），不会把 Vue Proxy 传过 structured clone；
- `toPlainMusicInfo` 重建 `{ id, name, singer, source, interval, meta: {...} }`；
- 脚本断言：未发现 `musicInfo: this.musicInfo` / `candidate: candidate` 直接跨 IPC。

### 4.2 错误码 → i18n key

- 封面主进程错误码：`invalid_music / file_not_found / invalid_candidate / download_failed / image_invalid / image_too_large / no_permission / disk_full / unknown`，`invalid_file → invalid_music`，`unknown` 走 default；渲染层 `renderer/utils/coverMatch.ts` 全部有 case，`cover_match__err_*` 9 个 key 在 zh-cn 存在。
- 歌词主进程：`invalid_music / file_not_found / invalid_candidate / no_lyric` + `lrcFile` 的 `no_permission / disk_full / invalid_file / unknown`；渲染层映射齐全，映射出的 `lyrics_match__*` key 全部存在。

### 4.3 i18n 四语（只核对二期新 key）

- 二期 key（`cover_match__*` + `lyrics_match__word_sync_*` + `list__match_cover`）：zh-cn 基准 **33 个**（含 Q2 新增 `cover_match__rolling_back`），zh-tw / en-us / ko-kr 集合**完全一致**；
- 代码实际引用的 24 个二期 key 四语齐全；动态 key `cover_match__source_qq/itunes` 四语齐全；`cover_match__apply_success` 四语均含 `{file}` 占位符；
- ko-kr 历史缺 key 与二期无关（`check-i18n.mjs` 宽口径亦通过）。

### 4.4 写盘面（不写音频 / 只写同目录同名文件）

- 扫 `coverMatch/**`、`mediaMatch/**` 的 write/rename/unlink/rm：**没有任何** `meta.filePath`/音频扩展名作为写目标；
- 封面内容写入只有 `*.tmp`（tmpPath / rollback.tmp）；rename 目标均来自 `getImagePath`（同目录同名 jpg/png）与 `.bak`；
- 歌词写入只有 `<stem>.lrc` / `.lrc.bak` / `.lrc.tmp` / `.rollback.tmp`；运行时临时目录验证「只新增同名 `.lrc`、音频内容不变」；
- `coverFile.isAudioFilePath` 拒绝 `.lrc/.bak/.tmp/.jpg/.jpeg/.png/.webp` 作为「音频路径」，避免把图片/备份当歌曲写。

### 4.5 移动端零改动

- 移动端 diff 不含二期关键字（脚本断言）且改动文件均为 playback stall 遗留；
- 移动端 `parseLyric` 仍保留 `[awlrc:]` 剥离逻辑（只读兼容），与设计 §0.2 一致；
- QA 未修改移动端。

### 4.6 其它走查

- 主进程注册：`main/modules/index.ts` 调用 `registerCoverMatch()`；`coverMatch/index.ts` 幂等注册。
- 封面刷新：`worker/main/music.ts` 对同名图返回 `<path>?v=<mtimeMs>`；`core/music/cover.ts` 仅当当前播放歌曲 id 匹配时重新 `getPicPath()` + `setMusicInfo({ pic })` + `picUpdated()`（不打断音频）。
- 菜单：`useMenu.js` 中 `matchCover` 与 `matchLyrics` 共用 `source === 'local' + filePath + checkPath` 的可用性判断，行为一致；`useMusicActions.handleMatchCover` 只对 local 打开弹窗。
- 无新增 npm 依赖；未做自动应用（符合设计「封面始终由用户选择」）；无 git commit/push。

---

## 5. 问题清单

| ID | 级别 | 状态 | 位置 | 描述与处理 |
|---|---|---|---|---|
| **Q1** | P1（非阻断） | **已修复并复验** | `coverFile.ts` apply 备份循环 | 已有 jpg + 已有 jpg.bak 时应用 PNG：旧 jpg 被暂存为 `<image>.bak.replaced.tmp`，写成功后删除、失败改回；新增 3 组回归。QA 独立复验 0 failure / 0 deviation（§11）。 |
| Q2 | P3 | **已修复** | `CoverMatchModal.vue:48` + 四语 lang | 新增 `cover_match__rolling_back`，回退按钮不再复用「保存中」。 |
| Q3 | P3 | **已修复（文档）** | 设计 §3.5 | 设计文档 key 名已改为实现实际使用的 `lyrics_match__word_sync_line_only`。 |
| Q4 | P3 | **已修复（文档）** | `docs/source/wordsync/README.md` §6.2 | 单段写法已更正为 `[awlrc:awlrc:<b64-lxlyric>]`，并注明裸 base64 段会被 `lrcRxp` 丢弃。 |
| Q5 | P3 | **已记录取舍** | `LyricsMatchModal.vue:254-261` | QQ 候选选中后才探测逐字；设计 §3.5 已注明「未探测候选不显示逐字标签，避免预取」。 |
| Q6 | P3 | **已记录取舍** | `providers/qq.ts` + `LyricsMatchModal.vue` | 逐字请求无整体超时、弱网下预览会等待；设计 §6 已注明二期接受，后续可优化「先显示行级」。 |
| Q7 | P3 | **已记录取舍** | `mediaMatch/rendererEvent.ts` + `providers/qq.ts` | 预览/应用一致性依赖 `wordSyncCache`（LRU 50）；设计 §6 已注明概率极低、二期接受。 |

> Q1–Q4 已由 cover-dev/Lead 修复并复验（证据见 §11）；Q5–Q7 为已写入设计文档的二期已知取舍，不再作为待修问题。

---

## 6. 残余风险

1. **Q1 修复的验证深度**：文件规则层已由开发测试（90 项）+ QA 独立脚本（含失败注入）复验；但 GUI 里真实的「PNG 候选 + 已有 `.bak`」路径仍需按 §7 手测一次（含刷新与回退）。
2. **QQ 非官方接口**：QRC 依赖固定密钥 + 非标准 3DES，接口可能随时改版/加签/限流；设计已按“实验性、失败静默降级”处理，本次未做长期稳定性验证。
3. **运行期未实测**：本轮 QA 为纯逻辑/静态/真实解析库验证，未启动 Electron 做 GUI 手测（无桌面自动化）；「应用后立即刷新封面」「只读目录/磁盘满」「真实移动端读取」需按 §7 清单人工验证。
4. **`?v=mtime` 缓存击穿**：仅静态确认实现（worker 返回 mtime 查询串 + 刷新链路）；Electron/Chromium 实际加载需运行期确认（设计称已实测）。
5. **故障注入 ≠ 真实环境**：磁盘满/无权限用 fs 打桩模拟（ENOSPC/EPERM），Windows ACL/真实满盘未覆盖。
6. **逐字网络延迟**（Q6）与预览/应用缓存一致性（Q7）。
7. **搜索/下载重定向**：候选 URL 白名单只校验初始 URL，下载允许跟随 ≤4 次重定向；QQ/iTunes CDN 正常不跳转，但理论上存在跳转到其他主机的空间（低风险，未列为缺陷）。
8. **平台**：只在 Windows 11 / Node 24.16 验证；macOS/Linux 未验证。
9. **安装包**：本轮未重新打包/安装验证（设计 §4.3 要求验证通过后重新生成 Setup.exe）；Q1 已修复，可进入打包与运行期手测。
10. **`.ai/*` 文档于 QA 期间被 Lead 并行更新**：内容抽查与实现一致，但最终提交前需随代码一起复核。

---

## 7. 运行期手测清单（交付前人工）

### 7.1 封面（桌面）

- [ ] 列表右键：本地且文件存在 →「匹配封面」可用；远程/文件被移走/非本地 → 禁用。
- [ ] 弹窗默认关键词为「歌名 歌手」；可改关键词重搜；缩略图/大图预览正常；空结果/断网有提示且可重试。
- [ ] 应用 JPEG 候选：生成同目录 `<stem>.jpg`；已有旧图 → 旧图变 `<stem>.jpg.bak`；音频文件 mtime/hash 不变。
- [ ] 当前正在播放该曲：应用后播放详图/播放条缩略图**立即**显示新封面，无需重启/重播，音频不断。
- [ ] 「恢复原封面」：存在 `.bak` 时可用；恢复后 `.bak` 删除、封面回退、当前播放立即刷新。
- [ ] 已有 `.bak` 时再次应用同格式：旧 `.bak` 保留（第一次原图），当前图被覆盖。
- [ ] **Q1 修复验证（桌面手测）**：准备 `Song.jpg` + `Song.jpg.bak`，应用一个 PNG 候选；预期仅新 png 可见、无 `.bak.replaced.tmp` 残留、旧 `.bak` 保留；点「恢复原封面」→ 恢复最早 `.bak` 内容、png 清理、`.bak` 删除。
- [ ] 只读目录 / 无写权限：提示「目录不可写」，原图保持不变。
- [ ] 磁盘满（可用小容量分区/工具模拟）：提示「磁盘空间不足」，原图恢复、无残留 `.tmp/.bak`。
- [ ] 目录中旧图扩展名与目标不同（jpg vs png）：确认不出现「新图被旧图遮住」。

### 7.2 逐字歌词（桌面）

- [ ] 在线匹配歌词：QQ 候选显示「逐字」；LRCLIB 候选显示「仅行级」；选中候选时检测中→结果标签正确。
- [ ] 对《打上花火》《晴天》《夜に駆ける》应用：`.lrc` 末行出现 `[awlrc:lrc:...,awlrc:...]`；正文与 `lrc:` 段一致；文件 UTF-8 无 BOM。
- [ ] 桌面「设置 → 播放 → 卡拉OK式歌词」开启：逐字高亮、首词从行首开始；关闭：行级滚动且**不跳行**。
- [ ] 无逐字候选（LRCLIB / QQ 无 QRC）：应用后与一期完全一致（无 `[awlrc:]`、无错误提示）。
- [ ] 断网/QQ 失败：预览仍可用行级；应用静默降级，不阻断。
- [ ] 歌词来源切到 LRC 后重新进入播放：能读到 `lxlyric`（`musicInfo.lxlrc`）并逐字显示。

### 7.3 移动端（只读，不改代码）

- [ ] 用移动端打开同一份由桌面写入的 `.lrc`：不显示 `[awlrc:]` 文本，行级歌词正常滚动（现有 `parseLyric` 已兼容）。
- [ ] 移动端不触发封面匹配、不写封面；UI 无二期入口。

---

## 8. 证据文件

| 文件 | 内容 |
|---|---|
| [`evidence/phase2-snapshot.log`](../../qa/evidence/phase2-snapshot.log) | HEAD、git status/diff --stat、逐文件 SHA256、门禁退出码汇总、证据文件 hash |
| [`evidence/phase2-lint.log`](../../qa/evidence/phase2-lint.log) | `npm run lint` 原始输出 + `LINT_EXIT=0` |
| [`evidence/phase2-build.log`](../../qa/evidence/phase2-build.log) | `npm run build` 原始输出（三 bundle）+ `BUILD_EXIT=0` |
| [`evidence/phase2-test-media-match.log`](../../qa/evidence/phase2-test-media-match.log) | 87 passed + `TEST_EXIT=0` |
| [`evidence/phase2-test-cover-match.log`](../../qa/evidence/phase2-test-cover-match.log) | **90 passed** + `TEST_EXIT=0`（含 Q1 回归） |
| [`evidence/phase2-test-word-sync.log`](../../qa/evidence/phase2-test-word-sync.log) | 77 passed + `TEST_EXIT=0` |
| [`evidence/phase2-i18n.log`](../../qa/evidence/phase2-i18n.log) | `docs/qa/tests/check-i18n.mjs` 输出（修复后复跑） |
| [`evidence/phase2-verify-qrc.mjs`](../../qa/evidence/phase2-verify-qrc.mjs) / [`.log`](../../qa/evidence/phase2-verify-qrc.log) | A1：独立实现 + 11 份真实 QRC + scout `line/lx/full` 对照 + 不变量 |
| [`evidence/phase2-verify-awlrc.mjs`](../../qa/evidence/phase2-verify-awlrc.mjs) / [`.log`](../../qa/evidence/phase2-verify-awlrc.log) | A2：`buildAwlrcLrcText` → 桌面/移动端 `parseLyric` 回读 + 边界 |
| [`evidence/phase2-verify-lineplayer.mjs`](../../qa/evidence/phase2-verify-lineplayer.mjs) / [`.log`](../../qa/evidence/phase2-verify-lineplayer.log) | A3：真实 `line-player`/`font-player` 逐字模式与相对时间 |
| [`evidence/phase2-verify-coverfile.mjs`](../../qa/evidence/phase2-verify-coverfile.mjs) / [`.log`](../../qa/evidence/phase2-verify-coverfile.log) | A4：封面 magic/尺寸/备份/回退/故障注入 + Q1 修复后复验（仅 png 可见/暂存清理/回退恢复/失败恢复） |
| [`evidence/phase2-verify-static.mjs`](../../qa/evidence/phase2-verify-static.mjs) / [`.log`](../../qa/evidence/phase2-verify-static.log) | A5/B：白名单/路径/降级/IPC/i18n/写盘面/移动端静态与运行时断言 |

QA 脚本只依赖 Node 内置模块与产品源码（通过 Node 24 原生 TS type-stripping import 纯逻辑模块），无新增依赖。

---

## 9. 复跑方式

```powershell
cd E:\WorkSpace\LXMusic

# 门禁
cd lx-music-desktop
npm run lint
npm run build
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/media-match.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/cover-match.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/word-sync.test.ts
cd ..

# i18n
node docs/qa/tests/check-i18n.mjs

# 独立验证（A1–A5）
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON docs/qa/evidence/phase2-verify-qrc.mjs
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON docs/qa/evidence/phase2-verify-awlrc.mjs
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON docs/qa/evidence/phase2-verify-lineplayer.mjs
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON docs/qa/evidence/phase2-verify-coverfile.mjs
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON docs/qa/evidence/phase2-verify-static.mjs
```

> `phase2-verify-coverfile.mjs` 修复后已 **exit 0**（`A4 result: 0 failure(s), 0 design deviation(s)`）；其余脚本退出码均为 0。

---

## 10. 结论

- **通过**：lint/build/87+90+77 全绿；QRC→lxlyric 的 3 位毫秒、相对行首、`[kana:]` 过滤、首行词标签、行级/逐字对齐全部用独立实现与 11 份真实样本验证；`[awlrc:]` 拼装/回读/移动端只读、真实 `line-player`/`font-player` 逐字模式均通过；封面 magic/尺寸/备份/回退/失败恢复、IPC 普通对象、错误码、四语 i18n、无音频写入、移动端零改动均通过。
- **Q1 已修复并复验**：跨扩展名 + `.bak` 已存在的 PNG 场景按设计 §2.3 暂存替换；QA 独立脚本 0 failure / 0 design deviation，开发测试 90 passed；仅 png 可见、暂存清理、回退恢复最早 `.bak`、写入/暂存失败均能恢复旧图。
- **Q2–Q4 已修复**（回退文案、key 命名、勘案 README），Q5–Q7 已作为二期已知取舍写入设计文档。
- **总体建议**：按 **通过** 处理；可进入重新打包与 §7 运行期手测。提交前请 Lead 复核 `.ai/*` 文档、把本报告与证据一并归档。

---

## 11. 修复后复验（2026-11-12 22:28，Asia/Shanghai）

### 11.1 本轮变更

- **cover-dev（Q1）**：`coverFile.ts` apply 备份循环新增暂存逻辑——另一扩展名旧图存在且其 `.bak` 已存在时，先 rename 为 `<image>.bak.replaced.tmp`；目标图写入成功后删除暂存，失败则改回原名。`tests/cover-match.test.ts` 从 74 → **90 passed**（新增 3 组：应用后仅 png 可见/暂存清理、回退恢复/清理、暂存后写入失败恢复）。
- **Lead（Q2–Q4）**：新增四语 `cover_match__rolling_back` 并用于回退按钮；设计 §3.5 key 名改为 `lyrics_match__word_sync_line_only`；勘案 README 单段写法更正为 `[awlrc:awlrc:<b64>]`；设计 §6 增补 Q5（选中后探测）/Q6（弱网等待）/Q7（缓存一致性）为二期已知取舍。
- **QA**：更新 `phase2-verify-coverfile.mjs`——删除「回退后 png 仍存在」的旧断言，改为「仅 png 可见 / 暂存已清理 / 回退后仅 jpg / png 清理 / `.bak` 删除 / 无临时残留」，并新增「暂存后写入失败（ENOSPC）」「暂存 rename 失败（EPERM）」两组；更新 `phase2-verify-static.mjs` 的写盘路径白名单以覆盖 `stagedPath`；更新报告与快照。

### 11.2 复验命令与结果

| 命令 | 结果 | 证据 |
|---|---|---|
| `node --disable-warning=... docs/qa/evidence/phase2-verify-coverfile.mjs` | **exit 0**，`A4 result: 0 failure(s), 0 design deviation(s)`；Q1 专项 25 项断言全 `ok` | [`evidence/phase2-verify-coverfile.log`](../../qa/evidence/phase2-verify-coverfile.log) |
| `node docs/qa/evidence/phase2-verify-static.mjs` | **exit 0**，A5/B 全部通过；二期 key 33 个、代码引用 24 个 | [`evidence/phase2-verify-static.log`](../../qa/evidence/phase2-verify-static.log) |
| `npm run lint` | **exit 0** | [`evidence/phase2-lint.log`](../../qa/evidence/phase2-lint.log) |
| `node tests/media-match.test.ts` | **87 passed, 0 failed** | [`evidence/phase2-test-media-match.log`](../../qa/evidence/phase2-test-media-match.log) |
| `node tests/cover-match.test.ts` | **90 passed, 0 failed** | [`evidence/phase2-test-cover-match.log`](../../qa/evidence/phase2-test-cover-match.log) |
| `node tests/word-sync.test.ts` | **77 passed, 0 failed** | [`evidence/phase2-test-word-sync.log`](../../qa/evidence/phase2-test-word-sync.log) |
| `npm run build` | **exit 0**，三 bundle `compiled successfully`，`build: 13.228s` | [`evidence/phase2-build.log`](../../qa/evidence/phase2-build.log) |
| `node docs/qa/tests/check-i18n.mjs` | **全部通过** | [`evidence/phase2-i18n.log`](../../qa/evidence/phase2-i18n.log) |

### 11.3 Q1 复验断言（独立构造图片 + fs 故障注入）

应用 `Song.jpg`（A）+ `Song.jpg.bak`（B）+ 新 PNG：
- `apply` 返回 `{ imagePath: Song.png, format: 'png', backupCreated: false }`；
- 应用后：`Song.jpg` 不存在（仅 png 可见）、`Song.png` 内容正确、`Song.jpg.bak` 仍为 B、`Song.jpg.bak.replaced.tmp` 已清理、`getCoverState.imageFormat='png'` 且 `imagePath` 指向 png；
- 回退后：`Song.png` 被清理、`Song.jpg` 内容恢复为最早的 B、`Song.jpg.bak` 被删除、无 `.bak.replaced.tmp`/`.rollback.tmp` 残留、状态为 jpg 且无备份；
- 注入 `ENOSPC`（暂存后写 png 失败）：`Song.jpg` 改回 A、`Song.jpg.bak` 保持 B、无 png/tmp/暂存残留；
- 注入 `EPERM`（暂存 rename 失败）：`Song.jpg` 保持 A 且可见、`Song.jpg.bak` 保持 B、无 png/暂存残留。

结论：Q1 修复行为与设计 §2.3（含新增的 `<image>.bak.replaced.tmp` 说明）一致，**Q1 关闭**。GUI 层的「应用后立即刷新 + 回退」仍列入 §7 手测清单做最终确认。
