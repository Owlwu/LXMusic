# 四期收尾与手测反馈记录

> 生成时间：2026-11-13 23:30（Asia/Shanghai）
> **2026-11-14 更新（收尾完成）**：移动端已发 `v1.9.4`（`6335fc88`，歌曲菜单短标签）与 `v1.9.5`（`eb79bbe1`，
> 移除本地歌曲时连带清理同名封面/歌词及备份 + P3 清理）；桌面端已发 `v2.12.8`（`bb8247fb`，匹配歌词弹窗固定尺寸）。
> Phase 4 可选增强中「移除歌曲连带清理」已实现，其余按用户要求暂缓。详见 `docs/archive/handoffs/post-acceptance-fixes.md`。
> 下方分支、提交和 APK 属于当时的快照。当前工作区和构建入口见 [项目首页](../../../README.md)。
> 结论：**LXMusic 现有软件的开发/QA/打包/提交全部完成**；剩余仅用户手测确认、push 与少量已记录 P3。
> 下一期「获取歌曲」见 `docs/archive/handoffs/phase5-song-acquisition-handoff.md`（讨论型交接）。
> 本文件可直接作为 Phase 4 收尾/反馈轮的启动上下文，末尾有可粘贴提示词。

---

## 0. 当前状态（已冻结，勿重做）

| 项 | 桌面 `lx-music-desktop` | 移动 `lx-music-mobile` |
|---|---|---|
| HEAD（功能+文档+收尾） | `cd61d435`（Phase 4 `e66f689b` + .ai 文档 + 弹窗固定尺寸 `bb8247fb` + 移除连带删除 `cd61d435`） | `eb79bbe1`（Phase 4 `4bcca4bd` + .ai 文档 + 菜单短标签 `6335fc88` + 删除清理/P3） |
| 版本 | `2.12.9` | `1.9.5` / `versionCode 82` |
| 工作区 | 干净 | 干净 |
| 安装包 | `build/lx-music-desktop-v2.12.9-x64-Setup.exe`（120,362,465 B，SHA256 `618404…7D38`） | `android/app/build/outputs/apk/release/lx-music-mobile-v1.9.5-{universal,arm64-v8a,armeabi-v7a,x86,x86_64}.apk`（universal 26,655,113 B，SHA256 `35717C…6F91`） |
| 提交状态 | 未 push（用户自行 push） | 未 push（用户自行 push） |

已交付功能（详见 `docs/archive/handoffs/phase4-handoff.md`、`docs/archive/qa/phase4-qa.md`）：
- Phase 3 移动端封面匹配：提交 `c16c5695`，APK `v1.9.2`（已被后续 `v1.9.5` 覆盖，功能保留）。
- Phase 4 两端歌词翻译/罗马音：新增网易云源，应用时写同名 `.lrc` 扩展段
  `[awlrc:lrc:<b64>,tlrc:<b64>,rlrc:<b64>]`；歌词翻译默认开、罗马音默认关；老配置已迁移。
- 移除本地歌曲连带清理（两端）：移动端 `v1.9.5` 与桌面端 `2.12.9`（`cd61d435`）均支持设置
  `list.isDeleteLocalFileWhenRemove`（默认关），开启后删除音频 + 同名歌词/封面的 `.bak` 与临时文件；
  桌面端另有删除前确认。详见 `docs/archive/handoffs/post-acceptance-fixes.md`。
- 门禁全绿：desktop lint/build 0、测试 87/77/90/79/70/36 + 35；mobile tsc/lint/build-test 0、测试 212/112；
  独立 QA **383 断言 0 失败**；旧测试全过；无新依赖、无音频写入。

---

## 1. 下一轮第一优先级：收用户手测反馈

### 1.1 移动端（Phase 3 封面 + Phase 4 翻译）
- 封面：应用后播放页立即刷新？只读目录/SAF 拦截提示？卸载重装后同名图仍显示？
  （清单：`docs/archive/qa/phase3-qa.md` §8）
- 翻译：日文歌选「网易云音乐」候选 → 应用 → 播放页显示主歌词+中文翻译（默认开）；
  打开「显示歌词罗马音」后显示罗马音；英文歌只有翻译；中文歌无翻译；
  断网/网易云不可达时 QQ/LRCLIB 候选仍可用；旧 `.lrc`/`.bak` 回退正常。
  （清单：`docs/archive/qa/phase4-qa.md` §8 / `docs/archive/handoffs/phase4-handoff.md` §6）
- 重点风险：Fresco 是否认 `file://…jpg?v=<mtime>`；`section` scoped storage 实际错误文本能否归类到
  `no_permission`/`disk_full`；网易云移动网络可达性。

### 1.2 桌面端（Phase 4 翻译）
- 选「网易云音乐」候选 → 预览含翻译行 → 应用 → 播放页/桌面歌词显示翻译（设置默认已勾选）。
- 与移动端交叉：任一端写入的 `.lrc` 在另一端能显示翻译。
- 重点风险：桌面 `.lrc` 解析对扩展段的兼容（已静态+回读验证，仍需运行期确认）。

**若用户反馈问题**：以最小复现修 → 两端相关测试 → 重新打包（见 §4）→ 更新 `docs/archive/qa/phase4-qa.md`
（追加「手测反馈修复」小节）与 `docs/archive/handoffs/phase4-handoff.md`。

---

## 2. P3 待办（非阻断，按需清理）

### 2.1 Phase 4（QA 报告 §5）
| ID | 位置 | 状态 / 建议 |
|---|---|---|
| P3-1 | `lx-music-mobile/src/core/mediaMatch/providers/netease.ts` 取词成功日志 | ✅ 已修（补 `count`/`code`） |
| P3-2 | 同文件 `mapSongItem` | ✅ 已修（空歌名候选丢弃） |
| P3-3 | 两端 `parseLyric` + `sanitizeExtendedLyric` | 未修（残余风险）：翻译/罗马音只有整秒 `[mm:ss]` 标签会被既有 `verifylrc` 整段丢弃；网易云实测带小数，后续遇到再补毫秒 |
| P3-4 | mobile netease 4MB 上限 | ✅ 已修（按 UTF-8 字节） |
| P3-5 | `check-i18n.mjs` 动态 key 白名单 | ✅ 已修（netease 加入 dynamic） |
| P3-6 | desktop 预览 | 未修（允许差异）：尾部 `[offset:]`/空行占用 30 行配额，既有行为 |
| P3-7 | 两端既有差异 | 未修（允许差异）：桌面返回原始 `lrc.lyric`、移动 trim/CRLF 归一；三位分钟标签支持差异 |

### 2.2 Phase 3（QA 报告 §5）
| ID | 位置 | 状态 / 建议 |
|---|---|---|
| C1 | `mobile/src/components/CoverMatchModal/index.tsx` 错误映射 | ✅ 已修（`invalid_file` → `cover_match_file_missing`） |
| C2 | `mobile/src/core/coverMatch/providers/{qq,itunes}.ts` | 未修（低风险）：失败日志仍带 `error.message` |
| C3 | `mobile/src/core/coverMatch/index.ts` | 未修（无功能影响）：`invalid_candidate` 未使用、图片重复校验一次 |

---

## 3. 可选增强（用户已定：暂缓）

1. **QQ 逐字 + 网易云翻译合并**：当前 QQ 逐字路径不写翻译（时间轴可能错位）。若以后既要逐字又要翻译，
   需做时间轴对齐（按毫秒匹配 ≥60% 行才合并），或改用网易云 yrc 逐字源。**暂缓**。
2. **罗马音默认值/快捷开关**：目前默认关，可在设置打开。**暂缓**。
3. **删除歌曲连带清理同名封面/`.bak`**：✅ **已实现**（2026-11-14，`v1.9.5`）：开启「移除时同时删除本地文件」后，
   连带删除歌词 `.lrc/.LRC`（含 `.bak`/临时）与封面 `.jpg/.png`（含 `.bak`/临时）；默认只移除列表时不动磁盘。
   详见 `docs/archive/handoffs/post-acceptance-fixes.md`。
   （2026-11-15 补充：桌面端已按同一设置 `list.isDeleteLocalFileWhenRemove` 对齐实现，见 `docs/archive/handoffs/post-acceptance-fixes.md`。）
4. **网易云候选翻译标记**：目前选中后预览才显示「含中文翻译」；若要在候选列表直接标，需要额外探测请求（成本高）。**暂缓**。

---

## 3.1 现有软件收尾结论（2026-11-14）

- 用户确认：测试由用户完成；P3 由 Lead 酌情处理；仅「移动端移除歌曲连带清理封面/歌词（含 `.bak`）」需要做，
  其他几点暂不需要；push 由用户自行完成。
- 已完成：上述删除清理 + P3-1/P3-2/P3-4/P3-5 + Phase 3 C1；其余 P3 记录为允许差异/低风险，不再处理。
- 移动端 `v1.9.5`（`versionCode 82`，提交 `eb79bbe1`）已打包。
- **现有软件开发工作到此结束**；下一期见 `docs/archive/handoffs/phase5-song-acquisition-handoff.md`。

---

## 4. 复跑与重新打包命令

```powershell
# 桌面
cd E:\WorkSpace\LXMusic\lx-music-desktop
npm run lint
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/media-match.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/word-sync.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/cover-match.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/lyrics-translation.test.ts
npm run build
npm run pack:win:setup:x64     # → build/lx-music-desktop-v<version>-x64-Setup.exe

# 移动
cd E:\WorkSpace\LXMusic\lx-music-mobile
npm run tsc
npm run lint
node tests/cover-match.test.mjs
node tests/lyrics-translation.test.mjs
npm run build-test             # 之后删除根 index.android.bundle 与 res/
npm run pack:android           # → android/app/build/outputs/apk/release/*.apk
```

> 注意：`package.json` 只能用 UTF-8 **无 BOM** 写入（本轮曾因 PowerShell `Set-Content -Encoding UTF8`
> 写入 BOM 导致 webpack/gradle 解析失败，已修复；可参考 `docs/archive/handoffs/phase4-handoff.md` 的产物哈希）。

QA 复跑脚本：
```powershell
cd E:\WorkSpace\LXMusic
node docs/qa/tests/check-i18n.mjs
node docs/qa/evidence/phase4-verify-provider.mjs
node docs/qa/evidence/phase4-verify-lyric.mjs
node docs/qa/evidence/phase4-verify-settings.mjs
node docs/qa/evidence/phase4-verify-static.mjs
node docs/qa/evidence/phase4-snapshot.mjs
```

---

## 5. 相关文档索引

- `docs/archive/handoffs/phase4-handoff.md` —— 本轮交付记录（用法/门禁/产物/手测清单/风险）
- `docs/archive/qa/phase4-qa.md` —— 独立 QA（383 断言、P3 明细、真机清单、复跑命令）
- `docs/phase4-lyrics-translation-contract.md` —— Phase 4 接口/格式/验收契约
- `docs/archive/handoffs/phase3-handoff.md`、`docs/archive/handoffs/phase3-mobile-cover-plan.md`、`docs/archive/qa/phase3-qa.md` —— Phase 3 封面匹配
- `docs/online-lyrics-match-design.md` —— 一期行级歌词契约（已注明 Phase 4 扩展）

---

## 6. 下一轮提示词（可直接粘贴）

```text
继续 LXMusic「Phase 4 收尾 / 手测反馈轮」。工作目录 E:\WorkSpace\LXMusic。先读 docs/archive/handoffs/phase4-next-round-handoff.md、docs/archive/handoffs/phase4-handoff.md、docs/archive/qa/phase4-qa.md；再读 docs/archive/handoffs/phase3-handoff.md（Phase 3 封面）与 docs/phase3-qa.md。
先确认 git 状态：桌面 HEAD 应为 bb8247fb（v2.12.8），移动 HEAD 应为 eb79bbe1（v1.9.5/82），两端工作区干净、都已提交未 push；安装包分别在 lx-music-desktop/build/lx-music-desktop-v2.12.8-x64-Setup.exe 与 lx-music-mobile/android/app/build/outputs/apk/release/lx-music-mobile-v1.9.5-*.apk。
本轮目标：
1) 收集并复现用户对 Phase 3/Phase 4 的真机/桌面手测反馈（封面立即刷新、只读目录/SAF 拦截、卸载重装、翻译/罗马音显示、跨端 .lrc 兼容），以最小改动修复；修复后跑两端门禁（desktop lint + 4 个 tests + build；mobile tsc + lint + 2 个 tests + build-test）并重新打包两端 release（桌面 Setup、移动 APK），更新版本号/提交/docs 交付记录。
2) 若没有反馈问题，按 docs/phase4-qa.md §5 的 P3 清单做低风险清理（mobile netease 日志字段/空歌名/4MB 字节数、desktop 预览配额、Phase 3 C1-C3），每项先确认不改变主流程，再跑门禁。
3) 未经用户确认不要动：QQ 逐字与网易云翻译合并、删除歌曲连带清理封面、罗马音默认值、push。
真机手测需用户配合；完成后各自提交（不 push），更新 docs/archive/handoffs/phase4-handoff.md 或新交接文档。
```
