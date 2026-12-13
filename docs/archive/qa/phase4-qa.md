# 四期验收报告：在线歌词匹配补中文翻译 / 罗马音（两端独立 QA）

> 角色：独立 QA（qa-p4），**不参与实现、不改产品代码**；只读两端源码，产物仅写 `docs/qa/**`。
> 契约：`docs/phase4-lyrics-translation-contract.md`（下称「契约」）。
> 被测仓库：`lx-music-desktop`（基线 `84b108e5`，version 2.12.6）、`lx-music-mobile`（基线 `c16c5695`，version 1.9.2），
> 均为**未提交**的 Phase 4 工作区改动。
> 环境：Windows / Node v24.16.0 / npm 11.13.0；QA 时间 2026-11-13。
> 方法：所有运行时断言由 QA 自建脚本驱动**真实产品源码**（Node 24 类型剥离，拷源码到临时目录、只改写导入为带 `.ts` 的本地模块），
> 网络层用独立 stub（`request` / `httpFetch` / `BackgroundTimer` / `log`），夹具与断言**不复用**开发测试
> `tests/lyrics-translation.test.*`。

## 0. 结论摘要

**结论：通过（建议交付）。** 契约 §6.3 的 A1–A7 全部满足，未发现 P0 / P1 / P2 问题；门禁全部 0 退出、旧测试全过、无新依赖、无音频写入；
两端工作区只含预期 Phase 4 改动，HEAD 未变，无构建产物残留。

| 维度 | 结果 |
|---|---|
| 独立 QA 断言 | **383 passed / 0 failed**（provider 90 + 扩展段/回读 102 + 默认迁移 48 + 静态/回归 143），另有 5 条 NOTE |
| desktop 门禁 | lint 0；tests **87 / 77 / 90 / 79**（4 套全过）；build 0（main + renderer + renderer-lyric 三 bundle success） |
| mobile 门禁 | tsc 0；lint 0；tests **212 / 112**（2 套全过）；build-test 0（bundle 9,439,157 B，产物已删） |
| i18n | `node docs/qa/tests/check-i18n.mjs` → 全部通过（desktop 4 语 / mobile 3 语新 key 齐全） |
| 依赖 | 两端 `package.json` / lockfile **无 diff** |
| 写入面 | 只写同名 `.lrc` / `.lrc.bak` / `.lrc.tmp`（及回退临时文件）；**无音频写入** |
| 回归 | `parseLyric` 文件无 diff；封面匹配目录无 diff；QQ 逐字路径保持不合并翻译（已知取舍） |
| 工作区 | desktop 12 M + 2 ??；mobile 10 M + 2 ??；全部属于契约 §1 允许范围；无 build 产物 |
| 问题清单 | P0 0 / P1 0 / P2 0 / **P3 7 条**（均为既有差异或文档级观察，不阻断交付） |

## 1. 验收快照

| 项 | lx-music-desktop | lx-music-mobile |
|---|---|---|
| HEAD | `84b108e5186c26cf355a637fe5ed25bf6ce6acb9`（= 基线） | `c16c5695208f99da69826a47c20c6b83c078cba8`（= 基线） |
| 未提交改动 | 12 modified + 2 untracked | 10 modified + 2 untracked |
| package.json | `d61d6104…`（无 diff） | 无 diff |
| 构建产物 | `build/` 已清理 | 根 `index.android.bundle` / `res/` 已清理 |

逐文件 SHA256（工作区文件 / HEAD blob）、完整 `git status --porcelain`、`diff --stat`、门禁退出码汇总见
`docs/qa/evidence/phase4-snapshot.log`（快照脚本 `phase4-snapshot.mjs`，exit 0）。

## 2. 门禁复跑（原始输出已落盘）

| 端 | 命令 | 退出码 | 关键结果 | 日志 |
|---|---|---|---|---|
| desktop | `npm run lint` | 0 | 0 error | `phase4-lint-desktop.log` |
| desktop | `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/media-match.test.ts` | 0 | 87 passed / 0 failed | `phase4-tests-desktop.log` |
| desktop | `… tests/word-sync.test.ts` | 0 | 77 passed / 0 failed | 同上 |
| desktop | `… tests/cover-match.test.ts` | 0 | 90 passed / 0 failed | 同上 |
| desktop | `… tests/lyrics-translation.test.ts` | 0 | 79 passed / 0 failed | 同上 |
| desktop | `npm run build` | 0 | 三 bundle `compiled successfully` | `phase4-build-desktop.log` |
| mobile | `npm run tsc` | 0 | 0 error | `phase4-tsc-mobile.log` |
| mobile | `npm run lint` | 0 | 0 error | `phase4-lint-mobile.log` |
| mobile | `node tests/cover-match.test.mjs` | 0 | 212 passed / 0 failed | `phase4-tests-mobile.log` |
| mobile | `node tests/lyrics-translation.test.mjs` | 0 | 112 passed / 0 failed | 同上 |
| mobile | `npm run build-test` | 0 | `Done writing bundle output`（9,439,157 B），12 assets | `phase4-buildtest-mobile.log` |
| i18n | `node docs/qa/tests/check-i18n.mjs` | 0 | 全部通过 | `phase4-i18n.log` |

**产物清理**：desktop `npm run build` 生成的 `build/`（gitignored）已删除；mobile `build-test` 生成的根
`index.android.bundle` 与 `res/` 已删除（日志内记录了删除前后的存在性）。门禁复跑后两端 `git status` 与复跑前完全一致。

> 与开发自测/Lead 复跑数字一致：desktop 79 新测试 + 87/77/90 旧测试、lint/build 0；mobile 112 新测试 + 212 旧测试、tsc/lint/build-test 0。

## 3. 独立验证明细（A1–A7）

### A1 网易云 provider 运行时（90 项，全 ok）

脚本 `phase4-verify-provider.mjs`，两端各拷真实 provider（含真实 `lrcText`/`normalize`/`qqParse`/`validateLyric`）后用 stub 网络层驱动。

| 子项 | 项数 | 核对内容 / 结果 |
|---|---|---|
| 搜索字段映射（两端） | 15 | `id/name/singer/albumName/durationSec/hasSynced/instrumental/score` 全字段；HTML 实体 `&amp;` 解码；多歌手 ` / ` join；`duration` 毫秒→秒、0/非法→null；`code` 200 才认；关键词只请求首个即返回 |
| 同 id 去重 / 空值 | 15 内 | 重复 id 丢弃；空 id 丢弃；桌面丢弃空歌名、移动保留（记录差异）；两端的 `source:'netease'` |
| 变体上限 2 / 0 条回退 | 9 | `variants.slice(0,2)`；首个变体 0 条→请求第二个；成功但 0 条返回 `[]`；第三个变体不再请求 |
| 失败/降级 | 12 | 全部 `code!=200` 抛错（交编排 allSettled）；首个 `code!=200` 回退第二个；HTTP 非 200 失败；网络异常失败；body > 4MB 失败；非 JSON 失败；且 4MB 场景仍受 2 变体上限约束 |
| 请求参数/头 | 15 内 | 搜索 URL + `csrf_token/s/type=1/offset=0/limit=10`；取词 URL + `id/lv=-1/kv=-1/tv=-1/rv=-1`；`timeout=10000`、`needRaw`、`retryNum=0`；UA=`Mozilla/5.0…`、`Referer=https://music.163.com/`、`Accept=application/json`；**无 Cookie 头** |
| 取词映射 | 15 | `lrc.lyric` 主歌词；`tlyric` 行级中文翻译；`isSynced=true`；`tlyric` 清洗（去 `[by:]`/`[offset:]`/`//`/空行）；桌面同一 id 取词命中缓存只请求一次 |
| nolyric / uncollected / 只有翻译 / 占位 / 过短 / code!=200 | 7+7 | 两端全部返回 `null`（不误当可用歌词）；只有翻译无主歌词→null |
| `romalrc → yromalrc` 回退 | 6 | `romalrc` 为空/缺失时使用 `yromalrc`；两者都空返回 `''`（不写扩展段） |
| 日志隐私 | 7 | 日志不含歌词正文（`夢ならば`/`柠檬`/罗马音）与请求 URL；桌面日志对象仅含 `source/cost/count/code`；移动日志带 `netease` source 标识 |
| 串行间隔 | 2 | 两次请求实测 delta ≥ 280ms（目标 300ms），两端一致 |
| abort 语义 | 10 | 已中止信号不发请求并返回 `[]`/`null`；移动取词中途 abort 调用 `cancelHttp` 并返回 null；桌面中途 abort 返回 null；`signal` 透传到底层 request |

### A2 扩展段拼装 + 真实 parseLyric 回读 + 跨端交叉回读（71 项，全 ok）

脚本 `phase4-verify-lyric.mjs`；`git show HEAD:...` 取 Phase 4 之前同名源码作基线，从两端真实文件抽 `parseLyric`。

| 子项 | 项数 | 核对内容 / 结果 |
|---|---|---|
| 无扩展数据 = HEAD 基线 | 19 | 两端各 6 组输入（同步/CRLF 源头部/无时间轴/空元数据/词级标签/空歌词）**逐字节相等**；`buildExtendedLrcText(body)`、空串扩展、undefined 均原样返回；`buildAwlrcLrcText`（含空逐字）与 HEAD 逐字节一致 |
| 扩展段结构 | 22 | 标签独占一行、结尾换行、只出现一次；段顺序固定 `lrc → tlrc → rlrc`（逐字时末尾 `awlrc`）；base64 解码后 `lrc`=正文去尾空白、`tlrc`=清洗后翻译、`rlrc`=清洗后罗马音；只翻译/只罗马音/空翻译/空罗马音各场景段数正确；**空扩展数据不写 `[awlrc:]` 且输出与基线逐字节一致** |
| 真实 parseLyric 回读 | 27 | 桌面写入/移动写入分别被**两端真实 parseLyric** 回读：正文、`tlyric`、`rlyric` 全部正确且正文不残留 `[awlrc:]`；无扩展段时不产生 `tlyric/rlyric`；桌面逐字文件被移动端回读得到 `lxlyric`；**跨端交叉回读**（mobile 写→desktop 解析、desktop 写→mobile 解析）三字段一致 |
| 残余风险记录 | 3 | `tlrc` 若全部行都是 `[mm:ss]`（无小数）→ 两端既有 `verifylrc` 拒绝整段（见 P3-3）；至少一行有小数则整段可回读；`.xx`/`.xxx` 均可 |

### A3 扩展行清洗（7 项，全 ok）

同一份含 `[ti:] [ar:] [al:] [by:] [offset:] [kana:] [language:]`、`//` 占位、纯空白、无时间行、CRLF、多时间标签的输入：
两端都只保留时间轴行、正文非空、保留原时间标签与顺序，CRLF→LF；空输入/仅元信息→`''`。
既有差异（记录）：`[100:00.00]` 三位分钟桌面保留、移动丢弃（正常 `mm` 为 1–2 位，不影响真实数据）。

### A4 预览插行（24 项，全 ok）

两端 `getLyricPreviewEntries` 同一输入对照：

- 主行后**先翻译再罗马音**；无对应时间/主行无时间标签不插；`[00:02.50]` 与 `[00:02.500]` 按毫秒归一；`//`/元信息不插入。
- 上限 30 **含扩展行**：16 主行 × 翻译 → 30 行且第 30 行为翻译（截断在扩展行）；`maxLines=0`→`[]`，`maxLines=5` 含扩展行。
- 真实 netease 风格夹具（打上花火，3 主行 + 3 翻译 + 3 罗马音）两端去掉既有差异后**完全一致**，扩展行 6 条。
- **允许的既有差异（已记录）**：桌面预览保留 `[offset:0]` 与空行（含输入以 `\n` 结尾时末尾补一个空主行）；移动过滤 `[offset:]` 与空行。该差异在 Phase 4 前的旧预览实现中即存在，不是本次引入；两端在去空行后输出完全一致。

### A5 默认显示开关 + 迁移（48 项，全 ok）

脚本 `phase4-verify-settings.mjs`，用两端**真实 defaultSetting + migrateSetting + compareVer**：

| 子项 | 项数 | 结果 |
|---|---|---|
| 默认值 | 8+6 | desktop `version=2.1.1`、翻译 `true`、罗马音 `false`；mobile `version=2.1`、翻译 `true`、罗马音 `false`；compareVer 边界 `-1/0/1` 正确 |
| desktop 老配置 2.1.0 | 11 | 迁移后翻译 `true`（覆盖老 `false`）、version `2.1.1`、罗马音不动；**只有 version + 翻译开关两个键变化**；已开罗马音保持 true；2.0.0 连续迁移同样正确 |
| desktop 新版本 | 5 | 新装默认配置迁移后**无任何键变化**；已迁移到 2.1.1 且用户关闭翻译 → 保持 `false`（不重复迁移） |
| mobile 老配置 2.0 | 11 | 迁移后翻译 `true`、version `2.1`、罗马音不动；仅两键变化；已开罗马音保持 true；1.9.2 旧嵌套配置先搬字段再迁移，罗马音保持 |
| mobile 新版本 | 5 | 新装无变化；已是 2.1 且用户关闭翻译 → 保持 `false` |
| 纯函数性 | 2 | 两端 migrateSetting 不修改传入对象（返回新对象） |

### A6 UI / i18n（82 项 + 1 note，全 ok）

- desktop 4 语（zh-cn/zh-tw/en-us/ko-kr）：`lyrics_match__source_netease`、`lyrics_match__translation_available`、
  `lyrics_match__roma_available` 全部存在且非空；en-us 均为英文；zh-tw 含「網易」；来源 key 三源（lrclib/qq/netease）齐全。
- mobile 3 语（zh-cn/zh-tw/en-us）：同名 3 key 全部存在且非空；en-us 英文；来源 key 三源齐全。
- 代码引用：桌面来源标签走动态拼接 `'lyrics_match__source_' + item.source`（三源 key 均已验证存在）；移动 `CandidateItem` 三元分支识别 `netease`；
  两端「含翻译/含罗马音」标签绑定新 key 且仅在数据非空时显示。
- 两端预览均改为纯函数 `getLyricPreviewEntries`；桌面扩展行 `.previewLineExtended`（11px/弱色）、移动 `size=11` 弱色；桌面 `toPlainCandidate` 未新增翻译字段（契约 §4.3）。
- `check-i18n.mjs` 前缀已含 `lyrics_match`，实际运行通过；注：其动态 key 白名单只列了 lrclib/qq，netease key 的完整性由本报告静态脚本覆盖（P3-5）。

### A7 门禁与回归（61 项，全 ok）

- **无新依赖**：两端 `package.json`、`package-lock.json`、`pnpm-lock.yaml`、`yarn.lock` 与 HEAD 无 diff。
- **无音频写入**：扫 `netease` / `rendererEvent` / `core/mediaMatch` / `lrcFile` 写盘目标——desktop 仅
  `fs.writeFile(tmpPath)`、`fs.writeFile(rollbackTmpPath)`；mobile 仅 `writeFile(tmpPath)`（`.tmp` / `.restore.tmp`），
  全部由「音频路径去掉扩展名 + `.lrc`」派生；`netease`/`rendererEvent` 无任何 fs 写调用。
- **解析/封面回归**：desktop `src/renderer/worker/main/music.ts` 与 mobile `src/core/music/local.ts` 无 diff（`parseLyric` 未改）；
  两端封面匹配目录无 diff；`buildAwlrcLrcText` 输出现已与 HEAD 逐字节一致（A2 已验）。
- **QQ 逐字路径不合并翻译**（已知取舍）：静态确认逐字分支只调用 `buildAwlrcLrcText(body, wordSync.lxlyric)`，分支内无 `tlyric/rlyric`。
- **失败静默降级**：desktop matcher `Promise.allSettled`；mobile `searchLyrics` 逐源 try/catch 且 `getLyric` 失败返回 null。
- **IPC/错误码**：`toIpcError` 将 `LrcFileError.code` 转为 `new Error(prefix+code)`；IPC handler 返回普通对象（`{candidates}`/`{restored}`/`{lrcExists…}`），无类实例跨进程。
- **git status**：两端与预期清单**完全一致**，无额外改动、无未跟踪临时脚本、无构建产物；HEAD 未变。

### A8 真机/运行期

未由 QA 执行（本环境无 Android 真机 / 桌面交互运行条件）；清单见 §8，交付前由用户按清单手测。

## 4. 代码走查结论（补充）

1. **写盘面最小化**：`.lrc` / `.lrc.bak` / `.lrc.tmp`（桌面回退用 `.rollback.tmp`、移动 `.restore.tmp`），临时文件成功后 rename、失败清理并尽量恢复备份；与契约 §4.2 一致。
2. **隐私**：netease 请求固定 UA + Referer、无 Cookie；日志只含 source/耗时/数量/code，不含歌词正文与 URL（A1 运行时验证 + 源码静态扫描双确认）。
3. **错误处理**：netease 失败返回 `[]`/`null` 或抛错由 allSettled 降级；`getLyric` 的 code/nolyric/uncollected/占位/过短/无主歌词全部归一为 `null`，不会把翻译误当主歌词应用。
4. **扩展段只写非空段**：无翻译/罗马音时输出与旧版逐字节一致（两端各 6 组输入 + `[awlrc]` 逐字兼容均逐字节核对）。
5. **两端预览逻辑一致**：除既有的 offset/空行展示差异外，输出逐条一致；上限、时间归一、插行顺序均一致。
6. **单曲来源/刷新/回退**未在 Phase 4 改动范围内，回归通过。

## 5. 问题清单

| 级别 | 数量 | 说明 |
|---|---|---|
| P0（阻断/数据损坏） | 0 | — |
| P1（功能不可用/契约违背） | 0 | — |
| P2（明显缺陷但不阻断） | 0 | — |
| P3（既有差异 / 文档级 / 低风险） | 7 | 见下 |

- **P3-1 移动 netease 取词成功日志字段少于契约枚举**：契约 §2.1 写「日志只记 source/cost/count/code」，移动成功日志为
  `lyric fetched in {cost}ms`（无 count/code），桌面记录了 count/code。属允许字段子集、无隐私问题，建议后续统一。
- **P3-2 移动 netease 搜索保留空歌名候选**：桌面在映射阶段丢弃空歌名，移动保留（netease 正常数据不会出现空歌名）。
- **P3-3 `tlrc` 全行无小数时间标签会被既有 parseLyric 丢弃**：两端 `parseLyric` 的 `verifylrc` 要求 `mm:ss.xx`；
  若翻译行全部是 `[mm:ss]`，扩展段可写入但回读不到翻译。网易云实测返回带小数（`.xx`/`.xxx`），风险低；
  Phase 4 未改解析行为（契约 §3 要求不得修改），记为残余风险，若后续遇到需在清洗阶段补齐毫秒。
- **P3-4 移动 4MB 上限按字符串长度判断**（UTF-16 code unit，非字节数）；歌词 JSON 远小于上限，实际无影响，建议后续按字节。
- **P3-5 `check-i18n.mjs` 动态 key 白名单未显式列 netease**：桌面来源标签是 `'lyrics_match__source_' + source` 动态拼接，
  该脚本白名单只有 lrclib/qq；本次由 QA 静态脚本补齐校验（三源 key 均存在），建议后续把 netease 加入白名单。
- **P3-6 桌面预览保留 `[offset:]`/空行并占用 30 行配额**（尾部空行）：Phase 4 前旧预览即如此，用户已把「桌面保留 offset/空行」列为允许差异；
  移动端过滤。若后续要求两端显示一致可单独收口。
- **P3-7 其他既有一致性差异（不影响功能）**：桌面 provider 返回原始 `lrc.lyric`（含尾换行），移动 `validateLyricText` 会 trim + CRLF 归一；
  桌面清洗/预览接受三位分钟 `[100:00.00]`、移动正则限 1–2 位。均由两端既有实现继承，Phase 4 未扩大差异。

## 6. 契约偏差确认

| 契约条目 | 要求 | QA 结论 |
|---|---|---|
| §2.1 搜索 | 字段映射、去重、变体≤2、失败/0 条语义、间隔≥300ms、10s、≤4MB、无 Cookie、日志只记四字段 | ✅ 满足（两端 90 项运行时验证；日志字段为允许子集，P3-1） |
| §2.2 取词 | `lrc.lyric` + validate、`tlyric`、`romalrc`→`yromalrc`、清洗规则、无主歌词→null | ✅ 满足（两端一致；仅既有 trim/分钟位数差异 P3-7） |
| §2.3 编排 | mobile providers 顺序 + 20s；desktop 顺序 + LyricResult 字段；assertCandidate 允许 netease；普通路径写扩展段、逐字路径不变 | ✅ 满足（静态 + A2 逐字兼容验证） |
| §3 扩展段格式 | 标签独占行、只写非空段、顺序 lrc→tlrc→rlrc（逐字 awlrc 末尾）、无数据不写、不改 parseLyric | ✅ 满足（无扩展输出与 HEAD 逐字节一致；逐字输出与 HEAD 逐字节一致） |
| §4.1 共同 UI | 来源标签、插行（翻译再罗马音）、弱色小字、30 行、时间归一、纯函数 | ✅ 满足（两端纯函数对照；既有 offset/空行差异已记录） |
| §4.2 mobile | FetchedLyric 字段、entry type、size=11、三语 key | ✅ 满足 |
| §4.3 desktop | preview tlyric/rlyric、纯函数、弱色样式、4 语 key、toPlainCandidate 不加字段、逐字标签保留 | ✅ 满足 |
| §5 默认/迁移 | version 2.1.1/2.1、翻译 true、罗马音 false、迁移覆盖老 false、写 version | ✅ 满足（两端真实模块 + HEAD 老配置验证；新版本不重复迁移） |
| §6.1 开发测试 | 两端新测试覆盖契约场景；现有测试全过 | ✅ 满足（desktop 79 + 87/77/90；mobile 112 + 212） |
| §6.2 门禁 | desktop lint/build/tests；mobile tsc/lint/build-test；i18n | ✅ 满足（全部 0 退出） |
| §6.3 A1–A7 | 独立 QA 场景 | ✅ 满足（A1–A7 全过；A8 待用户真机） |

**结论：无功能偏离契约。** 上述 P3 均为既有行为、允许差异或文档级建议；其中 P3-3 建议在契约残余风险中明示。

## 7. 残余风险

1. **真机/运行期未验证**：网络真实响应、移动端 UI 实际渲染、桌面 Electron 运行期手测需用户执行（§8）。
2. **网易云接口非官方**：与 QQ 源一样可能改版/限流；失败会静默降级到 LRCLIB/QQ（已验证），但覆盖率与稳定性不可承诺。
3. **翻译时间标签格式**：`[mm:ss]` 无小数的翻译行会被既有 `parseLyric` 丢弃（P3-3）；netease 实测数据带小数，暂无实际影响。
4. **两端显示差异**：桌面保留 offset/空行、移动过滤；不影响功能，若产品要求完全一致需后续统一。
5. **QQ 逐字不合并翻译**：已知取舍（时间轴可能错位），netease 候选才带翻译/罗马音；用户需选网易云候选。
6. **移动 4MB 按字符长度**：极端响应体才可能触发；不影响正常歌词。
7. **版本号 / 打包 / 提交**：由 Lead 执行，QA 未改 package.json、未提交、未打包。

## 8. A8 真机手测清单（交付前由用户执行）

### 8.1 移动端（真机）
- [ ] 日文歌（打上花火 / Lemon / 夜に駆ける）：列表菜单「在线匹配歌词」→ 搜索 → 选「网易云音乐」候选 → 预览区出现「含中文翻译」（日文歌还应出现「含罗马音」），扩展行小字弱色。
- [ ] 点应用 → toast 显示保存文件名 → 播放页显示主歌词 + 中文翻译；设置里打开「显示歌词罗马音」后显示罗马音；关闭翻译开关后只显示主歌词。
- [ ] 英文歌（Shape of You）：显示「含中文翻译」、无「含罗马音」。
- [ ] 中文歌（晴天）：无翻译（正常），预览/播放不出现空行或 `//`。
- [ ] 已有 `.lrc`/`.lrc.bak` 的歌曲再次应用：旧文件备份保留、扩展段正确、回退可用且恢复原文件。
- [ ] 断网/网易云不可达：候选列表仍出 QQ/LRCLIB，应用后无翻译、不报错。
- [ ] 缓存副本路径 / `content://`：入口禁用提示不变（回归）。
- [ ] 应用后当前播放歌曲歌词立即刷新，音频不中断；音频文件 mtime/hash 不变。

### 8.2 桌面端
- [ ] `npm run dev`：列表右键「匹配歌词」→ 选网易云候选 → 预览标题显示「含翻译」「含罗马音」tag，扩展行弱色小字。
- [ ] 应用后播放页显示翻译；设置开关关闭翻译后只显示主歌词；罗马音默认关、手动打开可用。
- [ ] 已存在 `.lrc` 的歌曲应用：备份/新文件/回退正确；目录只读、磁盘满场景提示正确（可复用二期手测方式）。
- [ ] 断网时 QQ/LRCLIB 仍可用，网易云失败不阻塞弹窗。

### 8.3 跨端
- [ ] 移动端写入的含 `[tlrc:]`/`[rlrc:]` 的 `.lrc` 拷到桌面 → 桌面播放显示翻译/罗马音。
- [ ] 桌面写入的同类 `.lrc` 拷到移动端 → 移动端播放显示翻译/罗马音。
- [ ] 用文本编辑器确认扩展段在文件末尾、标签独占一行、base64 可被两端解析（QA 已在进程内验证等价行为）。

## 9. 复跑命令

```powershell
# ---------- 门禁 ----------
cd E:\WorkSpace\LXMusic\lx-music-desktop
npm run lint
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/media-match.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/word-sync.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/cover-match.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/lyrics-translation.test.ts
npm run build            # 结束后删除 lx-music-desktop\build（gitignored）

cd E:\WorkSpace\LXMusic\lx-music-mobile
npm run tsc
npm run lint
node tests/cover-match.test.mjs
node tests/lyrics-translation.test.mjs
npm run build-test       # 结束后删除根 index.android.bundle 与 res/

# ---------- i18n ----------
cd E:\WorkSpace\LXMusic
node docs/qa/tests/check-i18n.mjs

# ---------- 独立验证（A1–A7，自建 stub/夹具） ----------
node docs/qa/evidence/phase4-verify-provider.mjs
node docs/qa/evidence/phase4-verify-lyric.mjs
node docs/qa/evidence/phase4-verify-settings.mjs
node docs/qa/evidence/phase4-verify-static.mjs

# ---------- 快照（HEAD / status / 逐文件 SHA256 / 门禁退出码） ----------
node docs/qa/evidence/phase4-snapshot.mjs
```

## 10. 证据清单

| 文件 | 内容 | 结果 |
|---|---|---|
| `docs/qa/evidence/phase4-verify-provider.mjs` / `.log` | A1 网易云 provider 运行时（stub 网络层） | 90 passed / 0 failed |
| `docs/qa/evidence/phase4-verify-lyric.mjs` / `.log` | A2/A3/A4 扩展段与 HEAD 逐字节对比、真实 parseLyric 回读、跨端交叉、清洗、预览 | 102 passed / 0 failed |
| `docs/qa/evidence/phase4-verify-settings.mjs` / `.log` | A5 两端真实 defaultSetting + migrateSetting + compareVer | 48 passed / 0 failed |
| `docs/qa/evidence/phase4-verify-static.mjs` / `.log` | A6/A7 静态接线、i18n、写盘扫描、依赖/状态/回归 | 143 passed / 0 failed，5 note |
| `docs/qa/evidence/phase4-lint-desktop.log` | desktop lint 原始输出 | exit 0 |
| `docs/qa/evidence/phase4-tests-desktop.log` | desktop 4 套测试原始输出 | 87/77/90/79，全 0 failed |
| `docs/qa/evidence/phase4-build-desktop.log` | desktop build 原始输出（含 ANSI） | exit 0，三 bundle success |
| `docs/qa/evidence/phase4-tsc-mobile.log` | mobile tsc 原始输出 | exit 0 |
| `docs/qa/evidence/phase4-lint-mobile.log` | mobile lint 原始输出 | exit 0 |
| `docs/qa/evidence/phase4-tests-mobile.log` | mobile 2 套测试原始输出 | 212/112，全 0 failed |
| `docs/qa/evidence/phase4-buildtest-mobile.log` | mobile build-test 原始输出 + 产物清理记录 | exit 0 |
| `docs/qa/evidence/phase4-i18n.log` | i18n key 校验原始输出 | 全部通过 |
| `docs/qa/evidence/phase4-snapshot.mjs` / `phase4-snapshot.log` | 两端 HEAD/status/逐文件 SHA256/门禁退出码汇总 | 全部 PASS |

## 11. 交付冻结说明

- QA 只写 `docs/qa/**`；两端产品代码、`package.json`、版本号、测试文件均未被 QA 修改（git status 可见）。
- 门禁产物已清理；两端 `git status` 与 QA 开始前一致（仅预期 Phase 4 改动）。
- 后续由 Lead 复核 diff、执行版本号变更 / 打包 / 提交；用户按 §8 完成真机手测后即可交付。

### 11.1 Lead 交付冻结（QA 通过后追加）

- 版本：desktop `2.12.6 → 2.12.7`；mobile `1.9.2/79 → 1.9.3/80`（仅 `package.json`；已确认 JSON 无 BOM/中文无误）。
- 提交：desktop `e66f689b feat: 在线歌词匹配支持中文翻译与罗马音（网易云源）`（docs 追加 `afffaa3f`）；
  mobile `4bcca4bd feat(mobile): 在线歌词匹配支持中文翻译与罗马音（网易云源）`（docs 追加 `b244c313`）；均未 push。
- 打包：desktop `lx-music-desktop-v2.12.7-x64-Setup.exe`（120,355,582 B，SHA256 `7712A4…89EC`，在最终提交上重建）；
  mobile v1.9.3 五个 ABI APK（universal SHA256 `6F4B9C…B812`、arm64-v8a `2BF20D…E3A`）。
- 打包过程复跑了两端完整构建（desktop `npm run build` 三 bundle + electron-builder；mobile Gradle assembleRelease），
  均成功；QA 快照中的产品文件 SHA256 与提交内容一致（版本号/`.lrc` 写入逻辑未被 Lead 改动）。
- 本次 P3 均未修复，按 QA 建议留待后续迭代；真机/桌面运行期手测见本报告 §8 与 `docs/archive/handoffs/phase4-handoff.md` §6。

