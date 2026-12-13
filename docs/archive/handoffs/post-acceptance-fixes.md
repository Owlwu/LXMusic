# 交付后运行期修复记录（桌面端）

## 2026-11-11 桌面端「歌词预览一直为空」

### 现象
用户实测（安装版桌面端）打开「在线匹配歌词」后，候选列表正常、搜索正常，但右侧预览始终显示「未获取到歌词，请换一个结果」，「应用」按钮禁用；切换候选无效。

### 根因
`LyricsMatchModal.vue` 把 **Vue 响应式 Proxy** 直接作为 IPC 参数传给主进程：

```js
mediaMatchGetLyric({ candidate })      // candidate 来自 data 中的响应式数组
mediaMatchApplyLrc({ musicInfo, candidate })
```

Electron 的 `ipcRenderer.invoke` 使用 structured clone，**Proxy 无法被克隆**，会抛
`An object could not be cloned.`。该异常被 `fetchCandidateLyric` 捕获后返回 `null`，
于是预览恒为空。搜索之所以正常，是因为 `search` 传入的 `musicInfo` 在该调用路径上是普通对象。

已用 CDP 在真实运行实例中复现并确认：直接 `invoke` 一个 Proxy 候选会得到
`An object could not be cloned.`，换成普通对象后同一候选可正常返回歌词。

### 修复
`lx-music-desktop/src/renderer/components/common/LyricsMatchModal.vue`：

- 新增 `toPlainCandidate(candidate)` / `toPlainMusicInfo()`，把候选与歌曲信息转成普通对象；
- `fetchCandidateLyric`、`handleSearch`、`handleApply` 的 IPC 参数全部经过上述转换；
- 在 `fetchCandidateLyric` 处加了注释，避免后续再踩 Proxy 克隆的坑；
- 顺带改进自动选词：首条候选无歌词时，从“只试下 1–2 个 QQ 候选”改为**跨源**再试下 2 个候选（跳过纯音乐），
  避免「自动选中第一条 → 恰好无歌词 → 预览一直为空」的观感。

仅桌面端受影响；移动端没有 IPC/structured clone，不存在此问题。

### 验证
- `npm run lint` → exit 0
- `npm run build` → 成功（main / renderer / renderer-lyric）
- `node tests/media-match.test.ts` → 85 passed / 0 failed
- 运行期（真实曲库 + 安装包同源构建）：
  - 第一轮：打开「在线匹配歌词」→ 输入 `Magia Kalafina` → 预览显示带时间轴的歌词；
  - 第二轮（最终包）：对「シンクロニシティ」打开匹配 → 首条 QQ 候选无歌词 → 自动跨源回退到
    有歌词的候选，预览正常显示、应用按钮可用。
- 未改音频文件、未改其它功能。

### 交付注意
修复在 renderer bundle 中，已安装的桌面端需要**重新安装**后生效：
`build\lx-music-desktop-v2.12.6-x64-Setup.exe`（关闭正在运行的 LX Music 后覆盖安装）。

---

## 2026-11-12 第二轮：`<TVサイズ>` 类歌名匹配不到歌词

### 现象
《なかよし!〇!なかよし!<TVサイズ>》匹配只返回 1 条 QQ「TVサイズ」候选（QQ 该版本无歌词，-1901），预览一直为空。

### 根因
查询清洗的括号正则只处理 `() （） [] 【】`，**不识别 `< >`**，`<TVサイズ>` 一直留在搜索词里；QQ 搜索只返回同版本（无歌词），LRCLIB 也搜不到。去掉 `<TVサイズ>` 后 QQ 能搜到完整版（有歌词）。

### 修复
- 两端 `query/normalize`：括号清洗加入 `< >`，`なかよし!〇!なかよし!<TVサイズ>` → `なかよし!〇!なかよし!`。
- 两端自动选词：首条无歌词时，沿排序跨源再试最多 4 个候选；并增加 **score ≥ 0.6** 阈值，避免自动切到低分错配歌词。
- 两端 `.lrc` 文本：若源歌词含词级时间标签（如 `<0,300>`），写入前剔除，只保留行级时间轴，避免 `<...>` 被当正文显示。

### 验证
- 桌面 `lint` / `build` / 单测 **87 passed**；移动 `tsc` / `lint` / `build-test` 通过。
- 用《なかよし!〇!なかよし!<TVサイズ>》查询实测：候选由 1 条变为 7 条（含 LRCLIB 完整版），完整版 `get_lyric` 返回 1317 字符、带时间轴。

---

## 关于逐字歌词（QRC / lxlyric）

- **当前两个源都只返回行级歌词**：LRCLIB 是行级 `syncedLyrics`；QQ 的 `fcg_query_lyric_new` 也是行级 LRC。QRC（逐字）是另一个接口，当前未接入，所以现在不会遇到逐字歌词。
- 如果以后接入逐字源，按优先级建议：
  1. **行级 `.lrc`（推荐默认）**：剔除词级标签，保留行时间轴。兼容所有播放器，LX 也能正常滚动。
  2. **`.lrc` + `[awlrc:]` 附加（可选，无需内嵌）**：把逐字歌词转换成 LX 的 `lxlyric` 格式（`<start,duration>`），在 `.lrc` 末尾追加 `[awlrc:lrc:<b64>,awlrc:<b64>]`。两端 `parseLyric` 会解析出 `lxlyric`，桌面端开启「卡拉OK式歌词」即可逐字；移动端歌词渲染目前只消费行级歌词，会退化为行级。
  3. **内嵌标签**：对 LX 自身没有额外收益（`.lrc` 同样能解析 `[awlrc:]`），且要写音频、风险更大；只有在需要给其他播放器读取时才考虑。
- 已做的防御：`.lrc` 写入时会剔除 `<...>` 词级标签，不会出现把 `<0,300>` 当歌词正文的情况。

---

## 2026-11-12 第三轮：移动端匹配弹窗 UI / 预览标签 / 标签编辑去重

### 匹配弹窗布局
- `Dialog` 高度改为 82%；`common/Dialog.tsx` 只在显式传 `height` 时解除 78% 的 `maxHeight`，其他弹窗不受影响。
- 新结构：固定搜索行 → 「匹配结果（N）」→ 候选列表（`maxHeight` = 屏幕 32%，不再 `flexGrow`）→ 预览区 `flex:1/minHeight:0` → 底部按钮固定。
- 候选卡片化：圆角 6、间距 6、选中高亮，歌名 / 歌手·专辑·时长 / 来源·时间轴·纯音乐 三行展示。

### 预览清洗
- 移动 `getLyricPreviewLines` 过滤 `[ti:]/[ar:]/[al:]/[by:]` 与 `[offset:]` 等元数据行、剔除 `<0,300>` 词级标签、跳过空行。
- 桌面端预览同步做了相同过滤，不再显示源歌词头部标签。

### 删除标签编辑里的歌词
- 评估结论：该字段编辑的是**音频内嵌歌词**，而匹配结果写同名 `.lrc`，两者不是同一份数据；保留会让用户误以为匹配结果会出现在这里。播放页已可切换内嵌/LRC，匹配流程也覆盖歌词来源，故删除。
- `MetadataForm` / `MetadataEditModal` 移除歌词输入与 `readLyric/writeLyric`，保留歌曲名/歌手/专辑/封面手动编辑；`localMediaMetadata` 的读写函数与匹配写入逻辑不变。

### 封面匹配（评估结论）
- 一期按既定决策只做歌词，不是“风险太大不能做”。
- 可行性：桌面端已有同名 `.jpg/.png` 封面读取，追加“匹配→下载同名图片”成本低；移动端目前只读内嵌封面，需要新增同名图片读取 + 写图 + 权限/覆盖策略，成本中等。
- 风险点：污染歌曲目录、覆盖已有同名图片、SAF/缓存路径无法写、跨端同步不搬运图片。建议二期先桌面后移动，并提供“只写同名图片、不内嵌”的安全模式。

### 验证
- 移动 `tsc` / `lint` / `build-test` 通过（本环境无真机，布局需用户按 5.5~6.8 寸屏实测）。
- 桌面 `lint` / `build` / 单测 87 passed；安装包已重新生成。

---

## 2026-11-14 移动端歌曲菜单「在线匹配…」两项重复

### 现象
用户真机截图：长按本地歌曲弹出的菜单里，「在线匹配歌词」与「在线匹配封面」都显示为「在线匹配...」，
前缀相同无法区分（菜单文字最多显示约 4 个汉字 + 省略号）。

### 根因
移动端 `components/common/Menu.tsx` 的菜单项宽度固定为 `scaleSizeW(100)`，文字 `numberOfLines=1`
带省略号。`ListMenu.tsx` 之前直接复用弹窗标题 `lyrics_match_title`（在线匹配歌词，6 字）与
`cover_match_title`（在线匹配封面，6 字），实际只能放下 4 字 + `...`，两者截断后完全一样。

### 修复
- 新增**菜单专用**三语 key（弹窗标题保持不变）：
  - `list_match_lyrics`：匹配歌词 / 匹配歌詞 / Match Lyrics
  - `list_match_cover`：匹配封面 / 匹配封面 / Match Cover
- `src/screens/Home/Views/Mylist/MusicList/ListMenu.tsx` 的两个菜单项改用上述短标签；4 个汉字在
  100dp 菜单内可完整显示，不再出现相同前缀。
- 未改 `Menu.tsx` 宽度（避免影响其它菜单），也未改弹窗标题。

### 验证
- 移动 `npm run tsc` / `npm run lint` → 0；`node tests/cover-match.test.mjs` 212、`node tests/lyrics-translation.test.mjs` 112 全过；
  `node docs/qa/tests/check-i18n.mjs` 全部通过（三语 key 齐全）。
- 版本 `1.9.4` / `versionCode 81`，release APK 已重新打包；真机视觉效果由用户确认。

> 注：Phase 4 之后「歌词翻译/罗马音」已支持（网易云源，写 `.lrc` 扩展段），本文件前面关于「两端只返回行级歌词」的
> 描述是 2026-11-12 的历史记录，最新状态见 `docs/archive/handoffs/phase4-handoff.md`。

---

## 2026-11-14 收尾：移动端移除歌曲时同步清理封面/歌词备份 + P3 清理

### 需求
用户确认：移动端移除歌曲时，连带移除同名封面、歌词文件（`.bak` 也需要）；其他可选增强暂不做。

### 实现
- **生效条件**：设置「从列表移除本地歌曲时，同时删除本地文件」（`list.isDeleteLocalFileWhenRemove`）开启，
  与原有「删音频 + `.lrc`」流程一致；默认只从列表移除时**不动磁盘**。
- 新增 `src/utils/musicSidecar.ts`（纯函数 `getLocalMusicSidecarPaths`）：
  - 歌词：`.lrc` / `.LRC`，及 `.bak`、`.tmp`、`.restore.tmp`；
  - 封面：`.jpg` / `.png`，及 `.bak`、`.tmp`、`.rollback.tmp`、`.bak.replaced.tmp`。
- `src/utils/music.ts deleteLocalMusicFiles`：音频 + 上述附属文件一并 `unlink`；只对真实用户目录
  （`checkWritableLocalPath === 'ok'`）生效；附属文件删除失败静默忽略，音频删除失败仍向上抛错。
- 三语更新设置文案：「同时删除本地文件、歌词（含 .bak）与同名封面（含 .bak）」。
- 顺带 P3 清理（移动端）：
  - netease 候选丢弃空歌名（与桌面一致）；
  - netease 4MB 上限改按 UTF-8 字节数；
  - netease 取词成功日志补 `count`/`code`；
  - 封面弹窗把 `invalid_file` 映射到 `cover_match_file_missing`，不再透出英文技术信息。
- 未做（按用户要求暂缓）：QQ 逐字 + 网易云翻译合并、罗马音默认值/快捷开关、桌面删除连带清理、其余桌面 P3。

### 测试
- 新增 `tests/music-sidecar.test.mjs`：20 断言（路径集合/去重/非音频/URI/相对路径边界 + `deleteLocalMusicFiles`
  接线：19 个删除目标、附属失败静默、音频失败抛错）。
- `npm run tsc` 0、`npm run lint` 0、`check-i18n` 通过；`cover-match` 212、`lyrics-translation` 112、
  `music-sidecar` 20，全 0 failed；`npm run build-test` 0（产物已清理）。
- 版本 `1.9.5` / `versionCode 82`，APK 已重新打包；提交 `eb79bbe1`。真机删除行为由用户确认。

---

## 2026-11-14 桌面端在线匹配歌词弹窗尺寸跳动

### 现象
用户实测：桌面端「在线匹配歌词」切换不同候选/歌词时，弹窗宽高会变化（无翻译 vs 有翻译、预览行数不同、
候选文本长度不同），界面一直变，影响观感。

### 根因
- `material-modal` 的内容区 `width/height` 默认 `auto`，`LyricsMatchModal` 只传了 `max-width:78%` / `min-width:560px`，
  宽度由候选/预览内容撑开；
- `.main` 只有 `max-height:70vh`，高度同样由内容决定；`.candidateList/.previewContent` 又是
  `min-height:200px + max-height:46vh`，预览内容长短直接改变弹窗高度。

### 修复
`src/renderer/components/common/LyricsMatchModal.vue`：
- `material-modal` 固定 `width=860px`、`height=70vh`（`max-width=90%`、`min-width=560px` 保留，窄窗口不溢出）；
- `.main` 改为 `flex:1 1 auto; min-height:0`，填满固定高度；
- `.candidateList/.previewContent` 改为 `flex:1 1 auto; min-height:0; overflow-y:auto`，
  去掉 `min-height:200px / max-height:46vh`，列表在固定区域内滚动；
- 其它弹窗（封面匹配等）未改。

### 验证
- `npm run lint` → exit 0；`npm run build` → 三 bundle 成功。
- 版本 `2.12.8`，Setup 已重新打包：`lx-music-desktop/build/lx-music-desktop-v2.12.8-x64-Setup.exe`
  （120,355,838 B，SHA256 `8C87DC95570E5DB46B71095489982075E84F944EF3529DDC7028E1BFD855593D`）；
  固定尺寸的视觉效果由用户确认。


---

## 2026-11-15 桌面端：移除本地歌曲时连带删除歌词与同名封面（对齐移动端）

### 需求
用户要求：桌面端移除时也增加和移动端一样的能力，可选择是否移除歌曲文件以及对应的歌词和封面文件。

### 实现
- 新增设置「从列表移除本地歌曲时，同时删除本地文件、歌词（含 .bak）与同名封面（含 .bak）」
  （`list.isDeleteLocalFileWhenRemove`，默认关）——设置 → 列表；口径与移动端 `v1.9.5` 一致。
- 开启后，在「我的列表」右键移除 / 多选移除本地歌曲时，**先删磁盘文件、再移除列表项**：
  - 音频文件；
  - 同目录同名歌词：`.lrc` / `.LRC`（含 `.bak`、`.tmp`、`.restore.tmp`、`.rollback.tmp`），以及桌面端读取链路兼容的 `.krc` / `.KRC`；
  - 同目录同名封面：`.jpg` / `.png`（含 `.bak`、`.tmp`、`.rollback.tmp`、`.bak.replaced.tmp`）。
- 顺序为「先音频、成功后再删附属文件」：音频删除失败（占用/无权限）只记日志并保留附属文件，
  避免「音频还在、歌词/封面已删」的半删状态；音频失败不阻断列表移除，附属文件失败静默忽略。
- 只处理本地绝对路径（Windows 盘符 / UNC / POSIX）；`file://`、`content://`、相对路径，以及本身已是
  歌词/图片/备份的路径直接跳过，不会把路径自身当成附属文件删除。
- 其它移除入口（取消喜欢、列表去重、删除歌单）不删除磁盘文件。
- 新增 `src/common/utils/musicSidecar.ts`（纯函数路径推导）与 `src/renderer/utils/localMusicFile.ts`
  （`deleteLocalMusicFiles`）；接线在 `src/renderer/views/List/MusicList/useMusicActions.js`。

### 已知取舍
- 采用与移动端相同的**全局设置开关**，且默认关闭；勾选后单曲移除会弹确认框（明示将一并删除文件），
  多选移除在选中本地歌曲时同样使用带删除说明的确认文案，取消即不删文件。
- 删除在列表移除之后后台执行，不阻塞列表刷新；删除失败（文件被占用/无权限）只写日志，不弹窗（桌面端无 toast 机制）。

### 测试
- 新增 `tests/local-music-remove.test.ts`：35 断言（Windows/POSIX/UNC/URI/相对路径边界、`.krc`、`.lrc.rollback.tmp`、
  不自我删除、删除顺序、音频失败保留附属、附属失败静默、设置/UI/四语文案与删除确认接线）。
- 门禁：`npm run lint` → exit 0；`npm run build` → 三 bundle 成功；
  既有测试 87/77/90/79/70/36 全过；新测试 35 全过。
- 真实临时目录冒烟：音频 + 同名歌词/封面删除、其它歌曲文件保留、同名目录不被递归删除。
- 版本 `2.12.9`，Setup 已重新打包：`lx-music-desktop/build/lx-music-desktop-v2.12.9-x64-Setup.exe`
  （120,362,465 B，SHA256 `618404BDB587188672F392404847E743AAACB32DE1F43FA88953075ED68F7D38`）；
  已确认 `app.asar` 内含新代码、删除确认文案与四语文案；安装包内行为由用户手测确认。

---

## 2026-11-16 两端：歌词匹配「有时空列表 / 偏慢」——串行改并行 + 单源超时 + 失败不再静默

### 现象
- 移动端：同一首歌有时能匹配到，有时候选列表为空，多点几次搜索又能出结果。
- 两端都偏慢，移动端更明显。

### 根因
- 移动端编排是**串行**（`for (const provider of providers) await provider.search(...)`，
  `lx-music-mobile/src/core/mediaMatch/index.ts`）：三源延迟相加；lrclib 单源最多 4 次请求、
  单请求 10s 超时、429 退避最多 2 次重试，最坏已超过整体 20s 预算。整体超时命中后函数
  **静默返回 `[]`**，UI 显示成「没匹配到」。
- 桌面端虽是并行 `Promise.allSettled`，但要等**最慢**的源才返回，整体 15s 兜底超时会让
  QQ/netease 的快速结果白等。
- 失败与空结果不分：旧逻辑只有三源**全部**失败才抛错；「2 源网络失败 + 1 源正常 0 条」返回空数组，
  UI 提示「没有找到匹配的歌词」，表现为「网络抖一下就变成匹配不到」。桌面端 `searchCandidates`
  从不抛错，三源全挂也只是空列表。

### 修复
- 移动端：三源改 `Promise.all` 并行；新增**单源预算 8s**（`createSourceContext` 到点 abort 该源，
  父信号 = 整体兜底 12s 或弹窗关闭），整体超时从 20s 降到 12s。
- 桌面端：新增**单源预算 6s**（`searchSource`），总耗时不再由最慢的源决定；新增
  `main/modules/mediaMatch/errors.ts` 复用 `MEDIA_MATCH_ERR:` 前缀，`matcher.ts` 可抛
  `MEDIA_MATCH_ERR:search_failed`。
- 两端统一失败语义：聚合结果非空即返回（个别源失败不影响可用候选）；候选为空且 ≥1 个源失败
  （含源超时）→ 抛错，UI 显示可重试错误（移动端 `lyrics_match_error`，桌面端新增四语文案
  `lyrics_match__err_search_failed`）；只有全部源都成功且都 0 条时才显示「没有找到」。
- 源在超时点被 abort 时可能只返回半成品空数组，故「源超时 + 空结果」按失败处理，不再当成 0 条。

### 已知取舍
- 并行后仍要等所有源 settle（最慢源 ≤ 单源预算）才一次性渲染候选，未做「先到先显示」的增量刷新；
  后续如需更快，可在首个源返回后先渲染再补全（需 IPC 推送或分源返回）。
- 单源失败不再静默：弱网下会看到「歌词源请求失败，请检查网络后重试」，比之前的「没匹配到」更吵但更准确。

### 验证（2026-11-16，本机）
- 移动端：`npm run tsc` → exit 0；`npm run lint` → exit 0；
  `node tests/lyrics-translation.test.mjs` → **115 passed / 0 failed**（原静态断言「整体超时改为 20s」已按新契约改为
  「三源并行 / 整体兜底 12s / 单源预算 8s / 候选为空且有源失败时抛错」四条）。
- 桌面端：`npm run lint` → exit 0；`npm run build` → 三 bundle 成功（约 14.4s）；
  既有测试全过：`media-match` 87、`lyrics-translation` 79、`word-sync` 77、`local-music-remove` 35、
  `cover-match` 90、`music-file-fs` 36、`music-file-sync` 70。
- 未做：真机/真实曲库手测（移动端需真机，桌面端需带本地歌曲的运行实例）。弱网下的并行收益与
  「部分源失败」提示需要实测复核。

### 构建产物（本机，最新一次 2026-11-16 21:32，版本号未变）
- 桌面端：`lx-music-desktop/build/lx-music-desktop-v2.12.9-x64-Setup.exe`
  （120,364,760 B，SHA256 `8BB1FF7647C6589D05B08C5FB9D489F75A9D3CB58D1240422A9BBA85A1646E19`）；
  `win-unpacked/resources/app.asar` 内已确认含本轮全部修复（三源并行/单源超时、`search_failed`、
  候选行 `tabular-nums` 时长、`clearDbLyricOverride` / `clearedDbLyric` / `isEdited`）。
- 移动端：`lx-music-mobile/android/app/build/outputs/apk/release/` 下 5 个包
  （universal 26,655,686 B，SHA256 `18FC2320BF2CDFBA4A1FF0B79D57CA88931DA221B449DBB0E8A3F82480CA1428`；
  另有 arm64-v8a / armeabi-v7a / x86 / x86_64）；`assets/index.android.bundle` 内已确认含新编排代码与
  `metaRow` / `metaDuration` 布局修复。
- 注意：版本号仍是 desktop `2.12.9` / mobile `1.9.5`，**与上文 2026-11-15 记录的 2.12.9 Setup（SHA256 618404…）
  不是同一份产物**；若要以新版本号对外分发，需先升版本再重新打包。

---

## 2026-11-16（续）两端：匹配候选行的「时长」被挤成省略号

### 现象
用户截图反馈：桌面端「在线匹配歌词」候选列表里，每行第二行的时长被压成 `...` / `05:...`（`93%` 左侧那列只剩省略号）；
移动端同一行是「歌手 · 专辑 · 时长」拼接的单行文本，超长时同样先把她截掉。

### 根因
- 桌面端 `.candidateMeta` 是 `display:flex` 的三段文本（歌手 / 专辑 / 时长），三段都是默认可压缩项
  （`flex: 0 1 auto`），专辑名一长，三个 `overflow:hidden` 的 `span` 一起被压缩，本该固定 5 个字符的时长
  也被挤成省略号。
- 移动端把三段 `join(' · ')` 塞进同一个 `Text numberOfLines={1}`，末尾的时长自然优先被省略。

### 修复
- 桌面端 `renderer/components/common/LyricsMatchModal.vue`：`.candidateMeta` 的 `span` 显式
  `flex: 0 1 auto; min-width: 0`；`span:last-child`（时长）改 `flex: none; margin-left: auto` +
  `font-variant-numeric: tabular-nums` —— 固定贴右、不参与压缩，长专辑名只在专辑那一段省略。
- 移动端 `components/LyricsMatchModal/CandidateItem.tsx`：原单行 `Text` 拆成 `metaRow`：
  歌手/专辑 `flexShrink: 1` + 时长 `flexShrink: 0`（`marginLeft: 8`），时长始终完整显示。

### 验证
- 移动端 `npm run tsc` / `npm run lint` → exit 0；`assembleRelease` → BUILD SUCCESSFUL（1m 11s）。
- 桌面端 `npm run lint` → exit 0；`npm run build` + `electron-builder` 打包成功。
- 包内反查：asar 含 `tabular-nums`；APK 内 bundle 含 `metaRow` / `metaDuration`。
- 视觉复核：需在客户端实机看图（预期时长完整显示为 `05:28`，过长的专辑名在尾部省略）。

---

## 2026-11-16（再续）桌面端：应用带翻译/罗马音的歌词后「未生效」

### 现象
用户反馈：对 `シンデレラベイビー - Stereoman` 选第二个候选（网易云，预览区已显示「含翻译」「含罗马音」）
点「应用」后，播放页歌词没变化，翻译/罗马音都没出现。

### 排查（本机实测，非推测）
- **写入正确**：磁盘上 `.lrc` 已更新（6,680 B），结尾扩展段 `[awlrc:lrc:<b64>,tlrc:<b64>,rlrc:<b64>]` 齐全
  （lrc 683 字 / tlrc 663 字 / rlrc 1345 字，base64 解码内容与预览一致）。
- **读取正确**：用真实文件模拟 `getLocalMusicFileLrcLyric`（`jschardet` 判 UTF-8 0.99 + `iconv-lite`）+ `parseLyric`，
  `tlyric` / `rlyric` 都能完整还原。
- **真正原因在优先级**：`lx.data.db` 里该曲存在 `edited` 歌词快照（用户此前用歌词菜单的「+/- 偏移」按钮调过
  `+300ms`，`LyricMenu` 会把整份歌词存成 edited）。而 `getPlayerLyric()` 在**没有 edited 时会直接把 raw 缓存当歌词返回**，
  `getLyricInfo()` 的判断是「DB 歌词 ≠ 文件歌词 → 用 DB 的」，于是旧快照（无翻译/罗马音）永远压过刚写入的 `.lrc`。
- 影响面：本机 `lyric` 表有 **3263 首**带 `raw` 缓存行 —— 不是个例，凡是被缓存过的歌应用后都「没反应」。

### 修复（桌面端；移动端本来就是「先读文件、DB 仅兜底」，无需改动）
- `getPlayerLyric()` 返回值新增 `isEdited` 标记，区分「用户手动编辑/偏移快照」与「旧 raw 缓存」；
  `LX.Player.LyricInfo` 增加 `isEdited?: boolean`。
- `renderer/core/music/local.ts getLyricInfo()`：优先级改为 **DB edited > 文件歌词 > DB raw 兜底**；
  旧 raw 缓存不再盖住新写入的 `.lrc`。
- `media_match:apply_lrc` / `rollback_lrc` 成功后清理该曲 DB 歌词覆盖（raw + edited），新 LRC 立即成为唯一来源；
  回退 IPC 参数新增可选 `musicId`（`RollbackParams`）。
- 应用成功弹窗在有清理动作时改为「已保存 LRC：{file}，并已清除该曲原有的手动编辑/歌词偏移」
  （`ApplyResult.clearedDbLyric` + 四语文案 `lyrics_match__apply_success_cleared`），避免用户以为偏移莫名消失。

### 验证
- 桌面端 `npm run lint` → exit 0；`npm run pack` → Setup 打包成功；7 个测试套件全过（87/79/77/35/90/36/70）。
- 真实数据复核：用户实际生成的 `.lrc` 解析出翻译 663 字 / 罗马音 1345 字；清掉 DB 覆盖后 `getLyricInfo`
  走文件分支（`isEdited` 快照已不存在），不再被旧歌词挡住。
- 包内反查：`app.asar` 含 `clearDbLyricOverride` / `clearedDbLyric` / `isEdited` / `lyrics_match__apply_success_cleared`。
- 需客户端复测：重新对该曲点「应用」→ 应立刻显示翻译与罗马音；若该曲曾调过歌词偏移，会提示已清除。
- 已知取舍：清理会丢掉该曲此前的手动编辑/偏移（应用新歌词即换源，旧偏移已不适用），已有弹窗提示。