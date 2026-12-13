# 二期历史交接：封面匹配与桌面端逐字歌词

> 本文记录二期启动和交付时的状态。当前工作区和构建入口见 [项目首页](../../../README.md)。

## 0. 二期启动时的仓库状态

- 一期（在线歌词匹配 / 外挂 LRC / 来源切换）已完成并在两端交付，**代码全部处于未提交的工作区改动**：
  - `lx-music-mobile`：22 个文件改动（含新增 `src/core/mediaMatch/`、`src/utils/mediaMatch/`、`src/utils/lrcFile.ts`、`src/components/LyricsMatchModal/` 等）。
  - `lx-music-desktop`：30 个文件改动（含新增 `src/main/modules/mediaMatch/`、`src/common/utils/mediaMatch/`、`src/renderer/components/common/LyricsMatchModal.vue`、`tests/media-match.test.ts` 等）。
- 一期产物：
  - 桌面安装包：`lx-music-desktop/build/lx-music-desktop-v2.12.6-x64-Setup.exe`
  - 移动 release APK：`lx-music-mobile/android/app/build/outputs/apk/release/lx-music-mobile-v1.9.1-*.apk`
- 一期文档：`docs/online-lyrics-match-design.md`、`docs/source/`、`docs/qa/`、`docs/archive/handoffs/post-acceptance-fixes.md`。
- **不要**在新会话里重新实现一期；先 `git status` / 读上述文档确认现状。

## 1. 一期留下的可复用基础

- 两端已有「在线匹配歌词」：LRCLIB + QQ 音乐双源、多候选、`.lrc` 写入、`.lrc.bak` 备份、回退、播放页「内嵌 / LRC」来源切换（默认内嵌）。
- Provider 结构：
  - 桌面：`src/main/modules/mediaMatch/providers/{lrclib,qq}.ts`，IPC 合同见 `.ai/API.md` / `docs/online-lyrics-match-design.md`。
  - 移动：`src/core/mediaMatch/providers/{lrclib,qq}.ts`。
- 公共纯逻辑：`query/normalize/score/lrcText`（两端各一份，逻辑对齐）。
- 关键教训（已写进 `docs/archive/handoffs/post-acceptance-fixes.md`）：
  1. Electron IPC 不能直接传 Vue 响应式 Proxy（structured clone 失败），必须先转普通对象。
  2. 查询清洗要覆盖 `< >`（如 `<TVサイズ>`），否则匹配率骤降。
  3. 自动选词要跨源回退 + `score >= 0.6` 阈值，避免低分错配。
  4. `.lrc` 预览/写入要剔除 `[ti:]/[ar:]/[al:]/[by:]` 与 `<0,300>` 词级标签。

## 2. 二期目标

### 2.1 专辑封面匹配（优先桌面端）

用户目标：对本地歌曲在线搜索封面，多候选可选，选中后**外挂**保存（不内嵌音频），播放/列表能显示。

设计要求（待新会话确认后细化）：
- 仍以「不写音频文件」为前提：封面写成歌曲同目录同名图片，如 `Song.jpg` / `Song.png`。
- 候选列表：封面缩略图、来源、尺寸、匹配度；选中可预览大图再应用。
- 覆盖策略：已有同名图片时先确认/备份（如 `Song.jpg.bak` 或保留原图不覆盖）。
- 不支持的路径（移动端 SAF/content://、缓存副本）禁用入口。
- 跨端同步限制：图片不会被现有 musicFile 同步搬运，需在 UI/文档说明。

技术现状：
- 桌面端 `src/renderer/utils/music.ts` 的 `getLocalMusicFilePic` **已经优先读取同名 `.jpg`/`.png`**，所以桌面只需「搜索候选 + 下载写图」，显示链路已通。
- 移动端 `readPic` 只读内嵌封面（`react-native-local-media-metadata`），`getPicUrl` 另有 `meta.picUrl`；**移动端需要新增同名图片读取 + 写图**（真实路径可用 `FileSystem.writeFile`；SAF 目录受限）。
- 可能的数据源（需实测）：
  - iTunes Search API：`https://itunes.apple.com/search?term=...&entity=song&limit=...`，返回 `artworkUrl100`（可替换为 600x600），免 key。
  - Deezer API：`https://api.deezer.com/search?q=...`，返回 `album.cover_xl`，免 key。
  - MusicBrainz + Cover Art Archive：需 UA、限流严格。
  - QQ 音乐：搜索响应里的 `albummid` 可拼封面 URL（如 `https://y.qq.com/music/photo_new/T002R500x500M000<albummid>.jpg`），需实测可用性。
- 架构建议：新增 `cover` provider（与歌词 provider 分离），桌面主进程负责网络与写盘；移动端同样独立模块。先桌面交付，再移动。

风险/开放问题：
1. 用哪个/哪些封面源？中文/日文 ACG 覆盖率需实测。
2. 同名图片命名：`Song.jpg` 还是 `Song.cover.jpg`？桌面现有读取只认同名 `.jpg/.png`，建议同名。
3. 已有同名图片：覆盖前备份、跳过、还是弹窗选择？
4. 是否允许写 `.webp`/`.png`？桌面 `getLocalMusicFilePic` 只探测 jpg/png，写其他格式会读不到。
5. 移动端是否值得做（SAF、权限、目录污染）；建议移动只在真实路径可用时开放。
6. 是否需要「无封面时用占位/主题图」逻辑（已有）。

### 2.2 桌面端逐字歌词

用户目标：匹配到的逐字歌词在桌面端能逐字显示（卡拉 OK 式）。

已知现状：
- 桌面端支持 `lxlyric`（LX 逐字格式）：`player.isPlayLxlrc` 开启时 `renderer/core/lyric.ts` 使用 `lxlrc`；`worker/main/music.ts` 的 `parseLyric` 会解析 `.lrc` 文本中的 `[awlrc:...]` 标签并还原 `tlyric/rlyric/lxlyric`。
- 所以**不需要内嵌音频**：把行级 LRC + `[awlrc:...]` 追加到 `.lrc`，桌面就能读到逐字数据。
- 移动端歌词渲染只用行级 `lrc-file-parser`（不消费 `lxlrc`），逐字在移动端会退化为行级。
- **当前两个源（LRCLIB / QQ fcg_query_lyric_new）只返回行级歌词**，所以一期不会遇到逐字；要做逐字必须接入逐字源。

建议方案（待确认）：
1. 新增逐字源（QQ QRC / 酷狗 KRC / 其他）并验证请求与解码；或用户提供源。
2. 把逐字数据转换为 LX `lxlyric` 格式（每行 `[mm:ss.xx]<start,dur>字<start,dur>字...`）。
3. `.lrc` 内容 = 行级 LRC 正文（兼容所有播放器） + 末尾 `[awlrc:lrc:<base64>,awlrc:<base64 lxlyric>]`。
4. 桌面端开启「卡拉 OK 式歌词」后逐字显示；移动端仍显示行级。
5. 兜底：如果没有逐字源，至少写行级（现状）。

开放问题：
1. 逐字源选哪个（QQ QRC 需要额外接口，稳定性/合规风险；用户可提供源）。
2. 若源返回 QRC/KRC，转换器放哪：桌面主进程/公共纯逻辑；是否需要单测夹具。
3. `.lrc` 内 `[awlrc:]` 对第三方播放器是未知标签，是否接受（通常忽略）。
4. 是否要同时支持「逐字开关」：匹配结果标注「逐字/行级」，用户可选。
5. 移动端是否后续补逐字渲染（成本较高，需改歌词渲染层）。

## 3. 建议的二期拆分

| 任务 | 范围 | 依赖 | 预估 |
|---|---|---|---|
| 封面源勘察 | 实测 iTunes/Deezer/MusicBrainz/QQ 封面覆盖率与 URL 规则 | — | 1–2 人日 |
| 桌面封面匹配 | 主进程 cover provider + 候选 IPC + 预览 Modal + 同名图写入/备份 | 源勘察 | 3–5 人日 |
| 移动封面匹配 | 同名图读取 + 写图 + 候选 UI + 路径限制 | 桌面验证后 | 3–5 人日 |
| 逐字源/转换器 | QRC/KRC → lxlyric + 夹具测试 | 源确认 | 2–4 人日 |
| 桌面逐字接入 | `.lrc` 追加 `[awlrc:]` + 设置/提示 + 验证 | 转换器 | 2–3 人日 |
| QA/打包 | 两端门禁、运行期手测、安装包/APK | 全部 | 2–3 人日 |

## 4. 新会话建议起步动作

1. `git status` 两端确认一期未提交改动；先决定是否先提交/打 tag（建议先提交一期，避免二期混在一起）。
2. 读 `docs/online-lyrics-match-design.md`、`docs/archive/handoffs/post-acceptance-fixes.md`、`docs/archive/qa/qa-report.md`。
3. 先做封面源勘察（实测 URL/覆盖率/限流），再定数据模型与 UI。
4. 逐字歌词先确认源与格式样本，再写转换器与 `.lrc` 拼装测试。
5. 两端改动仍遵循：不内嵌音频、失败不破坏原文件、i18n 三/四语、tsc/lint/build（mobile build-test，desktop tests）门禁。

## 5. 给新会话的第一句话（可直接粘贴）

> 继续 LXMusic 二期：先读 `docs/archive/handoffs/phase2-handoff.md`，然后按里面的「新会话建议起步动作」开始。一期代码未提交，先确认 git 状态；二期目标是桌面端专辑封面匹配（外挂同名图片）+ 桌面端逐字歌词（逐字源转 lxlyric，写入 `.lrc` 的 `[awlrc:]`，不内嵌音频）。先做封面源与逐字源勘察，再出详细设计并组织开发验收。

---

## 6. 二期交付记录（2026-11-12，供后续会话）

- 状态：**已交付并通过 QA**。设计契约 `docs/phase2-design.md`；QA 报告 `docs/archive/qa/phase2-qa.md`（通过）。
- 提交：
  - 移动一期 `c3095eb1`、桌面一期 `23cb3100`
  - 桌面二期 `84b108e5`（封面匹配 + 逐字歌词 + 测试 + `.ai` 文档，45 files）
- 关键结论（详见设计文档与勘察报告）：
  - 封面：QQ 主源（17/17，500²）+ iTunes 回退（16/17，600²，`country=jp/us`）；MusicBrainz/Deezer 不接；
    同名 `.jpg/.png` 备份 + 原子写，`?v=mtime` 击穿缓存；不改音频。
  - 逐字：只接 QQ QRC（9/10）；`musicu.fcg` + `qrc:1&crypt:1` → 非标准 3DES + zlib → `lxlyric`（3 位毫秒、词级相对行首）；
    写入 `正文 + "\n\n" + [awlrc:lrc:<b64>,awlrc:<b64>]`；失败静默降级行级；酷狗 KRC 与 QQ 同源、暂不接。
- 门禁：lint/build 0；单测 87 + 90 + 77；四语 i18n 通过；安装包
  `lx-music-desktop/build/lx-music-desktop-v2.12.6-x64-Setup.exe`。
- 未做/待人工：GUI 运行期手测（应用后即时刷新、恢复、只读目录、逐字开关、移动端只读兼容），清单见设计 §7 与 QA §7。
- 移动端仓库仍有 2026-11-12 的「播放进度卡死看门狗」未提交改动（`playbackStallGuard.ts` 等，文档
  `.diagnosis/playback-progress-stall-2026-11-12.md`），与二期无关，勿误提交。

## 7. 下一轮：移动端封面匹配（已排期，未开工）

用户已确认把「移动端专辑封面匹配」排入下一轮，完整计划见 **`docs/archive/handoffs/phase3-mobile-cover-plan.md`**（含范围、
现状、文件规则、数据源、UI、任务拆分 3–5 人日、验收清单、风险）；下一轮的完整交接与「新对话提示词」见
**`docs/archive/handoffs/phase3-handoff.md`**。下一轮直接从 phase3-handoff 的 §6「起步动作」开始。
移动端逐字歌词仍不在计划内（移动只有行级渲染；桌面 `.lrc` 的 `[awlrc:]` 会被移动端剥掉）。
