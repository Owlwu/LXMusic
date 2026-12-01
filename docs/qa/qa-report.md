# 在线歌词匹配（外挂 LRC）QA 验收报告

- 验收人：qa（独立验收，只读源码）
- 初验：2026-11-11 22:50–23:00；复验：2026-11-11 23:05–23:15（Asia/Shanghai）
- 契约：`docs/online-lyrics-match-design.md`（含 2026-11-11 源勘察修正）
- 交付物：本报告 + `docs/qa/tests/`（可复跑脚本）+ `docs/qa/evidence/`（原始输出）
- QA 改动范围：仅 `docs/qa/`，未修改两端仓库任何源码；未 commit/push

## 0. 验收快照

| 阶段 | 触发 | 移动端指纹（SHA256） | 桌面端指纹（SHA256） |
|---|---|---|---|
| 初验 | task-6（两端实现完成） | `3FAD1BD8E5052DB9975D755F6EC880544AB2B32C18F4374880C229F149D355EC` | `37AF9A06FF529299BB932AD1E1CD381C8A651AAE836DE0227640F897B2DB6E6E` |
| 复验 1 | task-11（task-9/task-10 修复后） | `0CF99596A5EA2A378123B75BD116C5D157FE92B213C816924F005C8CB5B394B3` | `6D9942140BA444E3B4853FB5D0A76705F270B93C0BA1FCBA6D5B90A03D2CF717` |
| **复验 2（本报告结论依据）** | task-13（task-12 修复 R-1 后） | `E31FA2AE59E1CE68F90BD97D661069E9B1A4700070106BCFE2052E8FE2EDE386` | `6D9942140BA444E3B4853FB5D0A76705F270B93C0BA1FCBA6D5B90A03D2CF717`（未改动） |

复验前记录指纹、跑完全部门禁/脚本后再次计算，两端指纹完全一致（未发生并发改动），结论对复验快照有效。初验时两端的收尾改动（`buildLrcText` 剔除源歌词头部行、移动端删除 `MetadataEditModal` 旧在线匹配入口）已包含在快照内；后者经 Lead 确认属于 task-7 范围。

## 1. 结论

**通过（最终复验）。**

- 门禁：移动端 tsc / lint / build-test、桌面端 lint / build / 单测（85 passed）**全部通过**。
- 独立验证：
  - `run-pure-logic.mjs`：**61 checks 全部通过**（两端纯逻辑、文件规则、两端 rollback 失败注入、移动 instrumental 标记）。
  - `run-reverify.mjs`：**20 checks 全部通过**（M-1 q 回退 mock、retry 解析/放弃阈值、桌面 QQ base64、移动 LRCLIB instrumental 禁应用、移动 QQ base64/-1901，以及 **R-1 移动/桌面一致性对照 5 项**）。
  - i18n key 比对、真实网络冒烟（LRCLIB / QQ）全部通过。
- task-9/task-10/task-12 修复项 **M-1、L-1、L-3、L-4、L-5、L-6、R-1 全部复验通过**；无阻断缺陷。
- 残余风险：仅剩未列入本轮修复的提示项（L-2、L-7~L-14，见 §6.2），无功能性缺陷。

## 2. 门禁结果（复验快照）

| 端 | 命令 | 结果 |
|---|---|---|
| 移动 | `npm run tsc` | **exit 0**（0 error） |
| 移动 | `npm run lint` | **exit 0**（全量 eslint 0 error） |
| 移动 | `npm run build-test` | **成功**（Metro 写 bundle、复制 12 个 assets）；产物 `index.android.bundle`、`res/` 已删除 |
| 桌面 | `npm run lint` | **exit 0** |
| 桌面 | `npm run build` | **exit 0**（main / renderer / renderer-lyric 三 bundle） |
| 桌面 | `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/media-match.test.ts` | **exit 0，85 passed / 0 failed** |
| 两端 | `node docs/qa/tests/check-i18n.mjs` | **通过**（桌面 55 个新前缀 key / 4 语；移动 49 个 / 3 语；代码引用 key 全部存在） |

补充检查（沿用初验结论，复验未发现变化）：

| 项 | 结果 |
|---|---|
| 新增 npm 依赖 | 无（两端 `package.json` 无改动） |
| tsc/lint 豁免 hack | 无 `@ts-ignore/@ts-nocheck/@ts-expect-error`；仅 3 处规则级 `eslint-disable`（移动端 2×`require-atomic-updates`、1×`react-hooks/exhaustive-deps`） |
| console 泄漏歌词正文 | 未发现（provider 只记 source/耗时/code/候选数） |
| 音频文件绝不修改 | 未发现任何音频写入路径；两端 lrcFile 测试音频 SHA-256 前后一致 |

## 3. 独立验证（不依赖开发者自测）

脚本均用 `typescript.transpileModule` 复制真实源码到临时目录后直接调用（桌面 provider / 移动 provider 通过 mock shim 注入网络与 RN 依赖），**不修改源码**。

### 3.1 `docs/qa/tests/run-pure-logic.mjs` — 61 checks 全过

覆盖：query 变体、评分（含伴奏 ±0.5 负信号、两端交叉一致）、LRC 文本（头部剔除/`[offset:]` 保留）、取词校验、QQ 解析 + `docs/source/fixtures` 真实样本、来源解析、两端 lrcFile：
- 新建/先备份（仅首次）/已有 bak 保留/写失败恢复/rename 失败恢复；
- **回退（rollback）新实现成功路径**：恢复 bak 内容、成功后删除 bak、清理 tmp；
- **回退失败注入（本次修复重点）**：
  - 桌面：读备份失败、rename 失败、删除备份失败 → 当前 `.lrc` 与 `.bak` 均保留、无残留 tmp、可重试成功（删除备份失败时歌词已恢复、备份保留，不丢数据）；
  - 移动：读备份失败、写临时文件失败、rename+copy 均失败、删除备份失败 → 同上；
- 移动 `isInstrumentalName`：`Instant Crush` / `Instrument` / `Instagram` 等不再误判；`(inst)` / `(Inst_)` / `(Off Vocal)` / `(Instrumental)` / `纯音乐` / `[カラオケ]` / `- Instrumental` 均命中。

### 3.2 `docs/qa/tests/run-reverify.mjs` — 20 checks 全过（含 R-1 修复对照）

| 复验点 | 方法 | 结果 |
|---|---|---|
| M-1：桌面 LRCLIB 结构化 0 条时**实际发出** `q=name singer` | mock `@common/utils/request`，断言第 2 次请求 `query.q === '夜に駆ける YOASOBI'`，且首项来自 `buildLrclibKeywordFallbacks` | ✅ |
| M-1 回退列表行为 | `buildLrclibKeywordFallbacks`：首项固定 `name singer`；无歌手退化为 name；清洗名作为后续项 | ✅ |
| Retry-After>30s 不提前重试 | mock 429 + `retry-after: 31`：抛 `rate limited`、只发 1 次请求、耗时 <2s | ✅ |
| Retry-After 解析/退避边界 | `parseRetryAfterMs`（秒/HTTP-date/非法值）、`resolveRetryDelayMs`（>30s→null、30s→30000、无头→500×(attempt+1)） | ✅ |
| 关闭 undici 内建重试 | 断言请求选项 `retryNum === 0`、`maxRedirect === 4`（LRCLIB/QQ 均如此） | ✅ |
| 桌面 QQ base64 兜底 | fixtures `copyrightOnly_instrumental` → `lyric=null, placeholder=true`；base64 明文 LRC → 解码可用且 `isSynced=true`；普通明文不受影响 | ✅ |
| 移动 LRCLIB instrumental=true 禁应用 | mock 搜索返回 instrumental=true/false 双候选：前者 `getLyric → null`，后者正常返回；缓存未命中走 `/api/get` 仍 `null` | ✅ |
| 移动 QQ base64 歌词 / -1901 | base64 明文 LRC → 解码并 `isSynced=true`；`-1901` → `null` | ✅ |
| **R-1：base64 版权占位文本** | 同一输入对照：移动 `getLyric` → `null`；桌面 `parseQqLyricResponse` → `lyric=null, placeholder=true` | ✅ |
| **R-1：base64 同步 LRC** | 移动/桌面都正常解码，`isSynced=true`、保留 `[00:01.00]` | ✅ |
| **R-1：明文同步歌词** | 移动/桌面都不受影响（移动仅做首尾 trim，内容一致） | ✅ |
| **R-1：明文版权占位文本** | 移动/桌面都返回 `null` | ✅ |
| **R-1：明文无时间轴长歌词** | 移动/桌面都允许，`isSynced=false`（符合设计 §2.5） | ✅ |

## 4. 真实网络冒烟（复验重跑）

| 请求 | 结果 |
|---|---|
| LRCLIB `/api/search`（打上花火 / DAOKO×米津玄師，带 UA） | HTTP 200，20 条候选，20 条带 synced |
| QQ `client_search_cp`（w=打上花火） | HTTP 200，code=0，10 条候选 |
| QQ `fcg_query_lyric_new`（songmid=001p3V4c0PQdmd，nobase64=1，带 Referer） | HTTP 200，code=0，1384 字符 / 57 个时间标签 |

## 5. 代码走查（复验补充）

### 5.1 修复项实现确认

| 修复 | 实现位置 | QA 确认 |
|---|---|---|
| M-1 桌面 LRCLIB q 回退 | `desktop/src/common/utils/mediaMatch/query.ts:103-116`（`buildLrclibKeywordFallbacks`）+ `providers/lrclib.ts:180-188` | 首项 `name singer`，不再排除；mock 验证真实发出请求 |
| Retry-After 策略 | 新增 `desktop/src/main/modules/mediaMatch/retry.ts`；`providers/lrclib.ts:60-113` | >30s 直接放弃该源；未给值指数退避；抖动只加不减；请求显式 `retryNum:0/maxRedirect:4` 关闭 undici 内建重试（QQ 同步关闭） |
| 桌面 QQ base64 | `common/utils/mediaMatch/qqParse.ts:84-143` | 无时间标签且 base64 形态时解码；解码结果需含 `[`/`]` 或非 ASCII；再走占位/长度校验 |
| 桌面 rollback 不丢数据 | `main/modules/mediaMatch/lrcFile.ts:135-160` | 读 bak → 写 `.rollback.tmp` → rename 覆盖 lrc → 成功后删 bak；失败保留当前 lrc 与 bak、清理 tmp、可重试 |
| 移动 instrumental 标记 | `mobile/src/utils/mediaMatch/query.ts:12-57` | 复用带括号/分隔符上下文的 marker 正则，不再裸匹配 `inst` |
| 移动 LRCLIB instrumental 禁应用 | `mobile/src/core/mediaMatch/providers/lrclib.ts:261-263` | `candidate.instrumental === true` 时 `getLyric` 立即返回 null |
| 移动 rollback 不丢数据 | `mobile/src/utils/lrcFile.ts:191-226` | 以 base64 读 bak → 写 `.restore.tmp` → rename/copy 覆盖 → 成功后删 bak；失败保留 lrc/bak、清理 tmp |
| **R-1 移动 QQ base64 判定** | `mobile/src/core/mediaMatch/providers/qq.ts:120-140`（`decodeLyricRaw`） | base64 采纳条件改为“解码结果含 `[`/`]` 或含任意非 ASCII 字符”，之后仍走 `htmlUnescape` + 占位/长度/时间轴校验；与桌面 `qqParse` 同输入对照 5 项一致 |
| `buildLrcText` 头部去重 | 两端 `lrcText.ts` | 剔除源 `[ti:]`/`[ar:]`/`[al:]`/`[by:]` 行、保留 `[offset:]`（初验期间已确认） |
| 移动 MetadataEditModal 清理 | `MetadataForm/PicItem/TextAreaItem.tsx` | Lead 确认为 task-7 范围；死 key/`buildLyrics` 见 §6.2 |

### 5.2 契约符合性结论（复验后）

默认来源 `embedded`、单曲 `meta.lyricSource` 覆盖与落库、缺失自动回退、当前播放刷新、只写同目录、备份仅首次、临时文件清理、音频零改动、路径校验、网络超时/降级/Abort、i18n 齐全、无新增依赖、无日志泄漏——均维持初验的通过结论；本轮 7 项修复均按契约落地并有独立测试佐证。

## 6. 问题清单

### 6.1 已修复并复验通过

| ID | 严重度 | 问题 | 复验证据 |
|---|---|---|---|
| M-1 | 中 | 桌面 LRCLIB 结构化 0 条时 q 回退被排除，多数场景不发 `q=` 请求 | `run-reverify`：mock 断言 `q='夜に駆ける YOASOBI'` 实际发出；桌面单测 85 passed |
| L-1 | 低 | Retry-After 被截断 5s、undici 内建重试可能提前重试 | `retry.ts` 纯函数 + 429 mock（>30s 单次请求即放弃）通过 |
| L-3 | 低 | 桌面 QQ 收到 base64 会把 base64 当歌词 | fixture base64 占位样本 → `lyric=null, placeholder=true`；base64 明文 LRC 可解码 |
| L-4 | 低 | 移动 `isInstrumentalName` 裸匹配 `inst` 子串误判 | 正常歌名 6 例不命中 / 明确标记 8 例命中 |
| L-5 | 低 | 移动 LRCLIB `instrumental===true` 未禁止应用 | mock 候选 instrumental=true → `getLyric=null`（缓存命中与 `/api/get` 两条路径） |
| L-6 | 低 | 两端 rollback 先删 lrc 再恢复 bak，失败会丢当前 lrc | 两端各 4 组失败注入：lrc/bak 均保留、无残留 tmp、可重试；删 bak 失败时歌词已恢复、备份保留 |
| R-1 | 低 | 移动 QQ base64 兜底只认“解码结果含 `[`/换行”，base64 纯文本/占位文本会以 base64 原文通过校验 | `run-reverify`：base64 占位 → 移动/桌面都 `null`；base64 同步 LRC → 都解码成功；明文同步/明文占位/无时间轴长歌词 5 项移动/桌面行为一致 |

### 6.2 残余风险 / 未列入本轮修复

| ID | 严重度 | 位置 / 现象 | 说明与建议 |
|---|---|---|---|
| L-2 | 低 | 桌面 `LyricsMatchModal.vue:108-113,145-148` | 关闭弹窗仍不取消在途请求（设计 §3.3 偏差）；最坏继续请求 ≤15s，结果被丢弃。建议后续补 cancel IPC。 |
| L-7 | 提示 | 两端设置页 | 全局限默认来源 `player.lyricSource` 无设置页入口（仅作默认值，单曲在播放详情切换）。 |
| L-8 | 提示 | 桌面 `worker/main/music.ts:81-98` | 每次读歌词都会同时解析音频内嵌标签 + 同名 `.lrc`，比旧“lrc 优先”多一次音频元数据解析；大曲库/慢盘可能可感知。 |
| L-9 | 提示 | 两端 provider | 2MB 响应上限为下载后估算，非下载阶段硬截断。 |
| L-10 | 提示 | 移动 `core/music/local.ts:146-163` | `isRefresh` 语义收窄（文件歌词总是先读，`isRefresh` 仅决定是否读已编辑歌词）；当前调用方均传 false，无实际回归。 |
| L-11 | 提示 | 桌面 `useMenu.js` | 右键菜单等待 `checkPath` 后才显示，慢盘/网络盘可能有可感知延迟。 |
| L-12 | 提示 | 移动 `utils/lrcFile.ts:145-188` | 写盘函数内部不再做防御性路径校验（仅入口弹窗校验）；桌面主进程有双重校验。 |
| L-13 | 提示（非阻塞） | 移动 3 语言 `metadata_edit_modal_form_match_*` 6 个 key、`lrcTools.ts#buildLyrics` | 旧在线匹配入口删除后的遗留死 key/死函数（Lead 已确认删除属于 task-7 范围），可后续清理。 |
| L-14 | 提示 | 移动 LRCLIB `toCandidate` | 候选 `instrumental` 仍只取源字段、不合并标题标记；标题含 `(inst)` 时 UI 标签可能缺失（评分仍按标题标记降权，应用不受影响）。 |

## 7. 需用户真机 / 运行期验证清单

> 静态验收已覆盖纯逻辑与文件规则；以下依赖真实 Android 设备或 Electron 运行期（本环境未运行 `npm run dev`、无 Android 设备）。

### 7.1 移动端（Android 真机）

1. 目录写权限：`/storage/emulated/0/Music` 等用户目录应用歌词生成同名 `.lrc`（UTF-8 无 BOM）；Android 11+ scoped storage 失败时提示“目录不可写”。
2. 入口拦截：`content://`、SAF、App 缓存/私有目录歌曲点击“在线匹配歌词”被拦截并 toast（菜单项不置灰，已知取舍）。
3. 列表菜单：多候选、改关键词、预览 30 行、无时间轴/疑似伴奏确认、应用成功 toast；QQ 冷门曲至少 1 首命中；断网时 LRCLIB 仍可用、全失败提示重试。
4. 文件规则：已有 `.lrc` → 首次备份 `.lrc.bak`；已有 `.lrc`+`.bak` → 不覆盖 bak；只读目录/空间不足提示；应用时音频不中断。
5. 回退（复验重点）：成功恢复 bak；**人为制造失败（如目录不可写/文件被占用）时确认当前 `.lrc` 与 `.lrc.bak` 均未丢失、可重试**；无备份时按钮禁用并提示。
6. 来源切换：播放详情「内嵌 / LRC」、实际来源展示、缺失自动回退、当前播放立即刷新；编辑过歌词的歌曲切换来源后的表现。
7. 音频零改动：操作前后对比音频 hash/mtime。
8. `.LRC` 大写已存在时的读取与覆盖行为；长歌名/中日文/emoji 文件名写盘。

### 7.2 桌面端（Electron 运行期，`npm run dev` 或打包版）

1. 列表右键「在线匹配歌词」：文件存在可用、缺失置灰；弹窗搜索/改关键词/预览/应用、QQ 自动换下一条候选。
2. 播放详情歌词菜单：来源切换、实际来源、匹配、恢复原始 LRC；当前播放立即刷新、不打断音频。
3. `.lrc` 写入/备份/回退；只读目录失败提示；**回退失败时确认当前歌词未丢失（复验重点）**。
4. `.krc` 歌曲：来源 LRC 时翻译/罗马音仍显示；编辑歌词优先级符合既有行为。
5. 关闭匹配弹窗后观察日志/网络是否仍有在途请求（L-2）。
6. 大曲库歌词加载/切歌性能（L-8）。
7. 名称含 `(inst)`/`(Off Vocal)` 的本地伴奏文件：候选排序、疑似伴奏提示、应用前确认。

## 8. 复跑方式与证据

```powershell
# 独立纯逻辑 + 两端文件规则（61 checks）
node docs/qa/tests/run-pure-logic.mjs

# 修复点复验（20 checks，含 R-1 移动/桌面对照）
node docs/qa/tests/run-reverify.mjs

# i18n key 集合比对
node docs/qa/tests/check-i18n.mjs

# 真实网络冒烟（LRCLIB / QQ 各 1 次）
node docs/qa/tests/run-net-probe.mjs

# 门禁
cd lx-music-mobile; npm run tsc; npm run lint; npm run build-test   # 之后删除 index.android.bundle、res/
cd ../lx-music-desktop; npm run lint; npm run build; node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/media-match.test.ts
```

证据文件：

| 文件 | 内容 |
|---|---|
| `docs/qa/evidence/pure-logic.log` | 61 项独立验证原始输出（61 passed / 0 failed） |
| `docs/qa/evidence/reverify.log` | 修复点复验输出（20 passed / 0 failed，含 R-1 移动/桌面对照） |
| `docs/qa/evidence/i18n.log` | 两端语言包 key 比对结果 |
| `docs/qa/evidence/net-probe.log` | LRCLIB / QQ 真实网络请求结果 |
| `docs/qa/tests/run-pure-logic.mjs` | 纯逻辑 + 两端 lrcFile（故障注入、移动端 RN 语义 shim） |
| `docs/qa/tests/run-reverify.mjs` | provider mock（桌面 LRCLIB/QQ、移动 LRCLIB/QQ）+ retry/fallback base64 复验 |
| `docs/qa/tests/check-i18n.mjs` | i18n 比对脚本 |
| `docs/qa/tests/run-net-probe.mjs` | 网络冒烟脚本 |

## 9. 复验记录

### 9.1 复验 1（task-11：M-1 与低风险修复）

- 复验对象：task-9/task-10 修复 + task-7 范围的移动端 MetadataEditModal 清理。
- 复验快照指纹：移动 `0CF99596…`、桌面 `6D994214…`；复验前后一致。
- 复验结果：门禁 6/6 通过；`run-pure-logic` 61/61；`run-reverify` 15/15；i18n 通过；网络冒烟通过。
- 结论：修复项 M-1/L-1/L-3/L-4/L-5/L-6 通过；新发现残余风险 R-1（移动 QQ base64 纯文本兜底不完整）。

### 9.2 复验 2（task-13：R-1 修复）

- 修复位置：`mobile/src/core/mediaMatch/providers/qq.ts:120-140`（`decodeLyricRaw`）base64 采纳条件改为“解码结果含 `[`/`]` 或含任意非 ASCII 字符”，之后仍走 `htmlUnescape` + 占位/长度/时间轴校验。
- 复验快照指纹：移动 `E31FA2AE…`、桌面 `6D994214…`（桌面未改动，沿用复验 1 的门禁结果）；跑完脚本/门禁后再次计算，两端指纹一致。
- 复验结果：
  - 门禁：移动 tsc / lint / build-test **exit 0**（产物已清理）；桌面未改动，复验 1 的 lint/build/85 passed 仍有效。
  - `run-pure-logic`：**61/61 通过**（无回归）。
  - `run-reverify`：**20/20 通过**；其中 R-1 与桌面 `qqParse` 同输入对照 5 项全部一致：base64 占位 → 双方 `null`；base64 同步 LRC → 双方解码成功；明文同步 / 明文占位 / 明文无时间轴长歌词 → 双方行为一致。
  - i18n / 网络冒烟：沿用复验 1 结果（本轮未改动相关代码）。
- 结论：**R-1 已消除，无新回归；最终结论：通过。** 剩余仅为 §6.2 的提示项，不阻断交付。

