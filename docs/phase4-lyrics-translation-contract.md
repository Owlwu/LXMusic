# Phase 4 契约：在线歌词匹配支持中文翻译 / 罗马音（两端）

> **状态：已交付（2026-11-13）**——desktop `e66f689b`（v2.12.7）、mobile `4bcca4bd`（v1.9.3/80）；
> 独立 QA 383 断言 0 失败（报告 `docs/archive/qa/phase4-qa.md`）；交付记录见 `docs/archive/handoffs/phase4-handoff.md`。
>
> 用户需求（2026-11-13）：匹配歌词目前只有主歌词，要补中文翻译（主要）和罗马音；**两端都做**，
> **只默认打开翻译**（罗马音默认仍关）。本文是 T1–T6 的共享契约，实现以本文为准。
> 仓库：`lx-music-desktop`（基线 `84b108e5`，version 2.12.6）、`lx-music-mobile`（基线 `c16c5695`，version 1.9.2）。
> 不新增 npm 依赖；不写音频；不改封面/逐字现有行为。

## 0. 背景与结论

- 现状：匹配只写主歌词。播放器本身支持翻译/罗马音（`.lrc` 扩展段 `[awlrc:lrc:<b64>,tlrc:<b64>,rlrc:<b64>]`，
  两端 `parseLyric` 都解析；显示开关 `player.isShowLyricTranslation` / `player.isShowLyricRoma` 默认关）。
- 一期/二期把翻译/罗马音列为非目标：QQ `trans` 恒空或 `//` 占位（2026-11-13 复测仍为空）。
- **新来源实测可用（2026-11-13）**：网易云 `music.163.com/api/song/lyric`（`tv=-1&rv=-1`）返回行级
  `tlyric`（中文翻译）+ `romalrc`（罗马音）。样本：打上花火 / Lemon / 夜に駆ける / 残酷な天使のテーゼ
  （翻译+罗马音）、Shape of You（翻译）；晴天等中文歌无翻译（正常）。
- 方案：新增**网易云歌词源**（第三方非官方、无 key），作为带翻译/罗马音的候选；应用时把
  `tlrc/rlrc` 写进同名 `.lrc` 扩展段。QQ/LRCLIB 行为不变（无翻译）。
- 默认：`player.isShowLyricTranslation` 默认改 `true`（新装 + 老配置迁移各一次）；`isShowLyricRoma` 保持 `false`。

## 1. 文件与所有权

| 端 | 文件 | 负责人 |
|---|---|---|
| desktop | `src/main/modules/mediaMatch/providers/netease.ts`（新） | desktop-dev |
| desktop | `src/main/modules/mediaMatch/{matcher,rendererEvent}.ts`、`src/common/types/media_match.d.ts` | desktop-dev |
| desktop | `src/common/utils/mediaMatch/lrcText.ts`、`qrcLyric.ts`（扩展段拼装） | desktop-dev |
| desktop | `src/renderer/components/common/LyricsMatchModal.vue`、`src/lang/{zh-cn,zh-tw,en-us,ko-kr}.json` | desktop-dev |
| desktop | `src/common/defaultSetting.ts`、`src/common/utils/migrateSetting.ts`、`tests/lyrics-translation.test.ts`（新） | desktop-dev |
| mobile | `src/core/mediaMatch/providers/netease.ts`（新）、`src/core/mediaMatch/index.ts`、`src/types/music.d.ts` | mobile-dev |
| mobile | `src/utils/mediaMatch/lrcText.ts`、`src/components/LyricsMatchModal/{index.tsx,CandidateItem.tsx}` | mobile-dev |
| mobile | `src/lang/{zh-cn,zh-tw,en-us}.json`、`src/config/{defaultSetting,migrateSetting}.ts`、`tests/lyrics-translation.test.mjs`（新） | mobile-dev |
| 两端 | 版本号、提交、打包、`docs/**` | Lead |
| 两端 | 独立 QA、`docs/archive/qa/phase4-qa.md` | qa |

## 2. 网易云 provider 契约

### 2.1 搜索（只返回候选元数据）
```
GET https://music.163.com/api/search/get/web?csrf_token=&s=<keyword>&type=1&offset=0&limit=10
Headers: User-Agent: <桌面 UA>；Referer: https://music.163.com/；Accept: application/json
```
- 响应：`{ code: 200, result: { songs: [{ id, name, artists:[{name}], album:{name}, duration }] } }`
  （`duration` 毫秒；无 `result.songs` 视为 0 条；`code != 200` 视为失败）。
- 映射：`source:'netease'`、`id:String(id)`、`name`（去 HTML 实体/trim）、`singer`（artists 用 ` / ` join）、
  `albumName`、`durationSec = duration/1000`（无效 null）、`hasSynced: null`、`instrumental`（复用一期
  `hasInstrumentalMark`/`isInstrumentalName`）、`score: 0`；同 id 去重。
- 关键词：`query.variants.slice(0, 2)`，按顺序；某关键词有结果即返回（不再请求后续）。
- 串行间隔 ≥300ms、单请求超时 10s、响应体 ≤4MB；失败/0 条继续下一个关键词；全部请求失败且 0 条时
  抛错（由编排层 allSettled 降级）；日志只记 source/cost/count/code（不打印歌词/URL 正文）。
- 不发送任何 Cookie。

### 2.2 取词
```
GET https://music.163.com/api/song/lyric?id=<id>&lv=-1&kv=-1&tv=-1&rv=-1
```
- 响应：`{ code:200, lrc:{lyric}, tlyric?:{lyric}, romalrc?:{lyric}, yromalrc?:{lyric}, nolyric?, uncollected? }`
- 主歌词 = `lrc.lyric`；用一期 `validateLyricText`（mobile）/`validateLyric`（desktop）校验，
  无效/纯音乐/占位 → 返回 null。
- `tlyric` = `tlyric?.lyric`；`rlyric` = `romalrc?.lyric`，为空再取 `yromalrc?.lyric`（两者都行级）。
- 扩展行清洗（`sanitizeExtendedLyric`）：CRLF→LF、trim；只保留以 `[mm:ss]` / `[mm:ss.xx]` / `[mm:ss.xxx]`
  开头且正文非空的行；丢弃 `[ti:]/[ar:]/[al:]/[by:]/[offset:]/[kana:]/[language:]` 等非时间行；
  丢弃正文为 `//` 或纯空白的行；保留原时间标签与顺序；空结果返回 `''`。
- 返回 `{ lyric, isSynced, tlyric, rlyric }`（后两者可为 `''`/省略）。无主歌词但只有翻译 → null。

### 2.3 编排
- mobile `src/core/mediaMatch/index.ts`：`providers = [lrclib, qq, netease]`；`getLyric` 返回类型加
  `tlyric?: string, rlyric?: string`；应用时把翻译/罗马音传给 `buildLrcText`。**三源并行 + 单源预算 8s**，
  整体兜底 12s（可被弹窗关闭 abort；原串行 20s 已废弃）。
- desktop `matcher.ts`：`providers = [lrclib, qq, netease]`（并行 + 单源预算 6s，不再等最慢源）；
  `LyricResult` 加 `tlyric?: string | null, rlyric?: string | null`。
- 两端失败语义一致：聚合结果非空即返回；候选为空且 ≥1 个源失败/超时 → 抛错让 UI 显示可重试
  （桌面端错误码 `MEDIA_MATCH_ERR:search_failed` → `lyrics_match__err_search_failed`）；
  只有全部源都成功且 0 条时才返回空结果。
- desktop `rendererEvent.ts`：`assertCandidate` 允许 `netease`；`applyLyricFile`：
  - QQ 逐字路径：行为不变（不合并翻译，避免时间轴错位；文档注明）。
  - 普通路径：`buildLrcText(...)` 后用 `buildExtendedLrcText(text, { tlyric, rlyric })`（没有扩展数据时输出
    与现 `buildLrcText` 完全一致）。
- mobile `applyLrcToMusic` 同理：`buildLrcText` 新增可选 `tlyric/rlyric`，无扩展数据时输出不变。

## 3. `.lrc` 扩展段格式（两端一致）

```
[ti:...]
[ar:...]
[al:...]
[mm:ss.xxx]正文行
...

[awlrc:lrc:<base64(完整正文,去尾部空白)>,tlrc:<base64(翻译)>,rlrc:<base64(罗马音)>]
```
- 标签独占一行；只写非空段；顺序固定 `lrc → tlrc → rlrc`；逐字（desktop）在末尾追加 `awlrc:` 段，
  即 `[awlrc:lrc:…,tlrc:…,rlrc:…,awlrc:…]`。
- 没有翻译/罗马音时**不写** `[awlrc:]` 标签（与现状完全一致）。
- mobile `buildLrcText` 的 `LrcTextCandidate` 增加 `tlyric?: string`、`rlyric?: string`；
  desktop 新增 `buildExtendedLrcText(body, { tlyric?, rlyric?, lxlyric? })`（`buildAwlrcLrcText` 改为其薄封装，
  保持原有调用/输出兼容）。
- 两个端的 `parseLyric` 已支持这些段，不得修改解析行为。

## 4. UI

### 4.1 两端共同
- 候选来源标签：新增网易云（`lyrics_match__source_netease` / `lyrics_match_source_netease`）。
- 预览：主行后**插入**对应的翻译行（再罗马音，若有），扩展行用小一号、弱色显示；最多 30 行（含扩展行）。
  时间轴对齐用时间标签归一（`mm:ss.xx`/`.xxx` 都按毫秒比较，取主行同时间/同顺序）；无对应翻译的行不插。
  实现为纯函数，便于单测：mobile `getLyricPreviewEntries(lyric, tlyric, rlyric, maxLines)`；
  desktop 同名纯函数放 `src/common/utils/mediaMatch/lrcText.ts`。
- 预览标题/选中态显示「含翻译」「含罗马音」小标签（仅当当前预览数据非空）。
- 预览自动选中首条候选的逻辑不变；翻译只影响展示与应用，不改变评分/排序。
- 应用成功 toast/提示不变；应用后当前播放歌词刷新逻辑沿用一期（`refreshPlayingLyric` / 桌面 apply 后事件）。

### 4.2 mobile 细节
- `LyricsMatchModal` 的 `FetchedLyric` 增加 `tlyric/rlyric`；`getLyricPreviewEntries` 输出
  `{ text, type: 'main' | 'translation' | 'roma' }[]`，UI 对后两类用 `size=11 color=c-font-label`。
- `CandidateItem` 无需改（翻译标签放预览区）。
- i18n 新增（3 语）：`lyrics_match_source_netease`、`lyrics_match_translation_available`（含中文翻译）、
  `lyrics_match_roma_available`（含罗马音）。

### 4.3 desktop 细节
- `LyricsMatchModal.vue`：`preview` 增加 `tlyric/rlyric`；`previewEntries` computed 用纯函数；
  `previewLine` 增加弱色样式类；预览标题旁显示 tag。
- `toPlainCandidate` 仍只传现有字段（不需要新字段）。
- i18n 新增（4 语 zh-cn/zh-tw/en-us/ko-kr）：`lyrics_match__source_netease`、
  `lyrics_match__translation_available`、`lyrics_match__roma_available`。
- `header` 中原有 `lyrics_match__word_sync_*` 标签保留；netease 候选 `wordSyncTag` 显示「仅行级」不变。

## 5. 显示开关默认值 + 迁移

- desktop `src/common/defaultSetting.ts`：`version: '2.1.0' → '2.1.1'`；
  `'player.isShowLyricTranslation': false → true`；`isShowLyricRoma` 保持 false。
- desktop `src/common/utils/migrateSetting.ts`：在现有 `<2.1.0` 块之后追加
  ```
  if (compareVer(setting.version, '2.1.1') < 0) {
    setting['player.isShowLyricTranslation'] = true
    setting.version = '2.1.1'
  }
  ```
- mobile `src/config/defaultSetting.ts`：`version: '2.0' → '2.1'`；
  `'player.isShowLyricTranslation': false → true`；`isShowLyricRoma` 保持 false。
- mobile `src/config/migrateSetting.ts`：在现有 `<2.0` 块之后追加同样逻辑（`compareVer(...,'2.1')`，
  设 `true` 并写 version `'2.1'`）。
- 说明：迁移会覆盖老用户已存的 `false`（本 fork 明确要求默认打开翻译）；罗马音不动。

## 6. 测试与验收

### 6.1 开发测试
- mobile `tests/lyrics-translation.test.mjs`（Node 24，拷源码 + stub fetch/BackgroundTimer/log）：
  - `buildLrcText` 无扩展数据时输出与旧版逐字节一致；有翻译/罗马音时扩展段存在、base64 解码正确、
    段顺序正确、`//`/元信息行被清洗；空翻译不写 tlrc；
  - `getLyricPreviewEntries` 插行/上限/无翻译不插/时间标签归一；
  - netease provider：搜索映射、去重、关键词上限 2、code!=200、取词映射、nolyric、只有翻译→null、
    romalrc→yromalrc 回退。
- desktop `tests/lyrics-translation.test.ts`（同套路，`node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON`）：
  - `buildLrcText` 回归、`buildExtendedLrcText` 段拼装、`buildAwlrcLrcText` 兼容（无翻译时输出不变）；
  - `getLyricPreviewEntries`；
  - netease provider 映射/取词/清洗；
  - **真实 `parseLyric` 回读**：从 `src/renderer/worker/main/music.ts` 拷出解析函数（或复用 QA 脚本）；
    断言 `[awlrc:lrc,tlrc,rlrc]` 回读得到 tlyric/rlyric，纯正文仍正确。
- 现有测试必须继续全过（desktop `media-match` 87 / `word-sync` 77 / `cover-match` 90；mobile `cover-match` 212）。

### 6.2 门禁
- desktop：`npm run lint`、`npm run build`（main/renderer/renderer-lyric）、全部 tests 0 failed。
- mobile：`npm run tsc`、`npm run lint`、`npm run build-test`（清理产物）、全部 tests 0 failed。
- i18n：`node docs/qa/tests/check-i18n.mjs`（prefix `lyrics_match` 已覆盖新 key；desktop 4 语、mobile 3 语）。

### 6.3 独立 QA（A1–A8）
| # | 场景 | 期望 |
|---|---|---|
| A1 | provider 搜索/取词映射 | 网易云字段、去重、变体上限、nolyric、romalrc/yromalrc、失败降级（stub fetch） |
| A2 | 扩展段拼装/回读 | 两端真实 `parseLyric` 回读 tlyric/rlyric；无扩展数据时与旧输出一致；跨端交叉回读（mobile 写 → desktop 解析，反之） |
| A3 | 清洗 | 元信息行/`//`/空行/非时间行剔除；时间标签保留 |
| A4 | 预览插行 | 翻译/罗马音插入对应主行、上限、无对应不插 |
| A5 | 默认/迁移 | 默认翻译 true、罗马音 false；旧配置（2.0/2.1.0）迁移后翻译 true、version 正确；新装不重复迁移 |
| A6 | UI/i18n | 新来源标签、含翻译/罗马音标签、4/3 语 key 齐全、代码引用存在 |
| A7 | 门禁 | 两端 lint/tsc/build 全 0；旧测试全过；无新依赖；无音频写入 |
| A8 | 真机/运行期（用户） | 移动端选网易云候选→应用→播放页显示翻译（罗马音开 switch 后显示）；桌面同理；`.lrc` 扩展段可分享 |

### 6.4 真机手测清单（用户）
- 日文歌（如 打上花火 / Lemon / 夜に駆ける）：选「网易云音乐」候选 → 应用 → 播放页显示主歌词+中文翻译；
  设置里打开「显示歌词罗马音」后显示罗马音；关掉翻译开关后只显示主歌词。
- 英文歌（Shape of You）：翻译显示、无罗马音。
- 中文歌（晴天）：无翻译，不应出现空行/`//`。
- 已有 `.lrc`/`.bak` 的歌曲再次应用：旧文件备份、扩展段正确、回退可用。
- 断网/网易云不可达：候选列表仍能出 QQ/LRCLIB，选它们应用后无翻译（行为同现状），不报错。
- 桌面与移动交叉：一端写入的含 `[tlrc:]` 的 `.lrc`，另一端能显示翻译。

## 7. 门禁命令

```powershell
# desktop
cd E:\WorkSpace\LXMusic\lx-music-desktop
npm run lint
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/media-match.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/word-sync.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/cover-match.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/lyrics-translation.test.ts
npm run build

# mobile
cd E:\WorkSpace\LXMusic\lx-music-mobile
npm run tsc
npm run lint
node tests/cover-match.test.mjs
node tests/lyrics-translation.test.mjs
npm run build-test   # 之后删除根 index.android.bundle 与 res/
```

## 8. 版本与打包（Lead）
- desktop `package.json`：`2.12.6 → 2.12.7`；`npm run build` 后 `npm run pack:win:setup:x64`
  → `build/lx-music-desktop-v2.12.7-x64-Setup.exe`。
- mobile `package.json`：`1.9.2/79 → 1.9.3/80`；`npm run pack:android` → v1.9.3 APK（5 ABI）。
- 两端各自提交（不 push），更新 `docs/archive/handoffs/phase4-handoff.md`（交付记录）。
