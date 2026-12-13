# 在线歌词匹配（外挂 LRC）详细设计

> 状态：已确认方向，进入开发
> 适用仓库：`lx-music-mobile`、`lx-music-desktop`（均为纯本地播放器分支）
> 本文是开发与验收的唯一契约；实现与本文不一致时先改文档再改代码。

---

## 0. 已确认的产品决策（来自用户）

1. **不内嵌音频文件**：匹配结果只写成歌曲同目录、同名的 `.lrc` 歌词文件；不改动音频文件本身（不写标签、不写封面）。
2. **一期不做封面**：封面匹配留到后续；本设计不涉及图片下载/写盘。
3. **歌词来源默认内嵌**：播放界面可手动选择「内嵌歌词 / LRC 文件」；用户判断内嵌通常更可信。
4. **同名 `.lrc` 自动备份**：写入前若已有 `.lrc`，先备份为 `.lrc.bak`（仅首次保留原始备份）；提供「回退」操作：删除新匹配的 `.lrc`，把 `.lrc.bak` 改回 `.lrc`。
5. **文件名规则**：`<歌曲文件名去掉扩展名>.lrc`，与歌曲同名同目录。
6. **数据源先用公开 API**：主源 LRCLIB（免 key）；QQ 音乐源作为实验性源（用户曲库多来自 QQ 音乐，预期命中率更高，但接口非官方、可能失效）。源可扩展，后续由用户提供更好的源。
7. **两端同步实现**：移动端与桌面端功能对齐；UI 形态各自适配平台。

非目标（本阶段不做）：
- 音频内嵌标签/封面、批量匹配、歌词翻译/罗马音写入、逐字（word-sync）歌词、云同步/共享。

> 2026-11-13 Phase 4 更新：翻译/罗马音已作为后续需求实现（新增网易云歌词源，应用时写入
> `[awlrc:lrc:<b64>,tlrc:<b64>,rlrc:<b64>]` 扩展段；翻译默认显示、罗马音默认关）。详见
> `docs/phase4-lyrics-translation-contract.md`、`docs/archive/handoffs/phase4-handoff.md`；本文其余部分仍是一期行级歌词的契约。

---

## 1. 用户流程

### 1.1 匹配歌词
1. 用户在本地歌曲列表（或播放详情）点「在线匹配歌词」。
2. 客户端用歌曲信息（名称、歌手、专辑、时长）构造查询，向已启用的源并行请求。
3. 展示候选列表：歌名 / 歌手 / 专辑 / 时长 / 来源 / 是否有时间轴 / 是否纯音乐；可手动修改关键词重搜。
4. 选中候选 → 展示歌词预览（前 30 行）与提示（无时间轴、纯音乐、时长差异大等）。
5. 确认应用：
   - 若已存在 `.lrc` 且无 `.lrc.bak` → 先把原 `.lrc` 改名为 `.lrc.bak`；
   - 写入新的 `.lrc`（UTF-8 无 BOM）；
   - 把该歌曲的 `meta.lyricSource` 置为 `'lrc'`；
   - 若正在播放该曲，立即刷新歌词显示。
6. 失败时：不破坏原 `.lrc`（若已备份则恢复），提示错误原因。

### 1.2 切换歌词来源
- 播放详情 → 歌词菜单：选择「内嵌歌词」或「LRC 文件」。
- 选择结果按歌曲 id 持久化（`meta.lyricSource`），不写文件。
- 若所选来源不存在/为空，自动回退另一来源，并在 UI 上标注实际使用来源。
- 全局默认值：设置项 `player.lyricSource`，默认 `'embedded'`。

### 1.3 回退 LRC
- 当 `.lrc.bak` 存在时，歌词菜单显示「恢复原始 LRC」。
- 确认后：删除当前 `.lrc` → 把 `.lrc.bak` 改回 `.lrc` → 来源切回内嵌（若内嵌存在，否则保持 LRC）→ 刷新歌词。

---

## 2. 数据模型与纯逻辑（两端共用契约）

建议两端各自实现一份同名纯函数模块（无平台依赖，便于单测）：

- 桌面：`src/common/utils/mediaMatch/{normalize.ts,score.ts,query.ts,lrcText.ts}`
- 移动：`src/utils/mediaMatch/{normalize.ts,score.ts,query.ts,lrcText.ts}`

### 2.1 MatchQuery
```ts
interface MatchQuery {
  name: string          // 歌曲名（标签或文件名解析）
  singer: string        // 歌手，多个用原样字符串
  albumName: string
  durationSec: number | null
  fileStem: string      // 文件名去扩展名（原样）
  variants: string[]    // 生成的候选查询串，按优先级
}
```

### 2.2 LyricsCandidate
```ts
type LyricsSource = 'lrclib' | 'qq'

interface LyricsCandidate {
  source: LyricsSource
  id: string                 // 源内唯一 id（LRCLIB 数字 id；QQ songmid）
  name: string
  singer: string
  albumName: string
  durationSec: number | null
  hasSynced: boolean | null  // null = 取词后才能确定（QQ 搜索阶段未知）
  instrumental: boolean      // 推断值，仅供 UI 提示，不参与硬过滤（两源字段不可靠）
  score: number              // 0..1，见 2.4
  lyric?: string             // 仅 provider 内部缓存用，不跨 IPC 传递
}
```

### 2.3 查询变体（query.ts）
按顺序生成、去重：
1. `name + ' ' + singer`（structured：track_name/artist_name）
2. 仅 `name`
3. 文件名解析结果（若与标签不同）：把 `fileStem` 按 ` - ` 拆分：
   - `A - B` → `{name: A, singer: B}` 与 `{name: B, singer: A}` 两种（后者仅当 A/B 都存在）
4. 清洗后的 `name`：去掉括号内容与常见后缀标记后再试一次。
清洗规则（大小写不敏感）：
- 全角转半角、合并连续空白；
- 去尾部 `(Off Vocal)`、`(Inst_)`、`(Instrumental)`、`(TV ver.)`、`(TV Size)`、`(Short ver.)`、`（...）`、`[ ... ]`；
- 去 `feat.` / `ft.` 后的合作歌手（仅用于关键字查询，不丢弃原信息）。

### 2.4 打分（score.ts）
```
normalize(s) = 全角→半角, 小写, 去空白/标点, 括号统一
titleScore   = exact(1.0) | 包含(0.85) | bigramDice*0.8
artistScore  = 候选中任意歌手与查询歌手逐一比较取最大；歌手为空时给 0.5（中性）
durationScore= 双方都有时长时：|diff|<=2s→1.0, <=5s→0.8, <=10s→0.5, else 0.1；缺一方→0.5
score = 0.5*titleScore + 0.3*artistScore + 0.2*durationScore
```
- **伴奏/纯音乐强负信号**：候选标题命中 `(inst)|(Inst_)|(Off Vocal)|(Instrumental)|(纯音乐)|カラオケ` 时，若查询本身不含这些标记 → `score *= 0.5`。（实测两源 `instrumental` 字段均不可靠，不能依赖它过滤。）
- 查询本身含上述标记时：不扣候选分（否则可能无结果），但 UI 必须提示「疑似伴奏/纯音乐，匹配到的歌词可能不匹配」，应用前额外确认。
- 合并去重：`normalize(name)|normalize(singer)|round(duration)` 相同视为重复，保留分数高者。
- 汇总排序：按 `score` 降序，最多展示 30 条。

### 2.5 LRC 文本生成（lrcText.ts）
```ts
buildLrcText(candidate: { name, singer, albumName, lyric: string, isSynced: boolean }): string
```
- 头部（有值才写）：`[ti:歌名]`、`[ar:歌手]`、`[al:专辑]`；**头部信息优先取本地歌曲的 name/singer/album**（candidate 作 fallback），保证与文件名/列表一致。
- **剔除源歌词自带的元信息行**：`[ti:...]`、`[ar:...]`、`[al:...]`、`[by:...]` 从正文移除，避免与生成头部重复；`[offset:...]` 及其他标签保留。
- 正文：保留源返回的 LRC 行；每行 `trimEnd()`；连续空行合并为一个；结尾补一个换行。
- 无时间轴（纯文本）时：正文按行输出（无 `[mm:ss]`），应用前必须二次确认。
- 统一 `\n` 换行、UTF-8 无 BOM。

**取词后的有效性校验（provider 层，两端一致）：**
- `timeTagRxp = /\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/`
- 含 ≥1 个时间标签 → `isSynced = true`；长度 <20 字符 → 无效。
- 命中 `未经许可|不得翻唱|纯音乐|暂无歌词` → 视为纯音乐/占位文本，禁止应用（QQ 纯音乐曲目实测会返回版权占位句）。
- 无时间标签但长度 ≥20 → 允许，`isSynced=false`，应用前二次确认。

---

## 3. 数据源

> 源实测证据：`docs/source/source-notes.md`、`docs/source/qq-provider.md`（2026-11-11，含原始请求日志）。
> 两端 provider 实现以本节 + `qq-provider.md` 为准。

### 3.1 LRCLIB（主源，一期必须可用）
- 搜索：`GET https://lrclib.net/api/search?track_name=<name>&artist_name=<singer>&album_name=<album>`；0 条时回退 `?q=<name singer>`（`q` 优先且副作用大，仅作回退）。
- **结构化参数同样是「关键词 + 相关性」模糊匹配**，固定 ≤20 条、无分页；会混入同名异版/错时长/脏专辑名 → 不能取第一条，必须走 §2.4 打分。
- 响应字段：`id, trackName, artistName, albumName, duration, instrumental, hasWordSync, plainLyrics, syncedLyrics, lyricsfile`。
  - `lyricsfile`（YAML，约 4.4KB/条）一期不用，不要存盘、不要跨 IPC。
  - `albumName` 可能是字符串 `"null"` → 归一化为空串；`duration` 可能是小数（如 261.041633）。
- 取歌词：`GET https://lrclib.net/api/get/{id}`，`syncedLyrics` 优先，否则 `plainLyrics`（无时间轴）。
- 请求头：`User-Agent: LXMusicLocal/<版本> (<仓库地址>)`、`Accept: application/json`。缺 UA 实测不拦截，但额度从 ~90/分降到 ~45/分，必须设置。
- 约束：串行、间隔 ≥250ms；超时 10s；响应体上限 2MB；429/503 按 `Retry-After`（+≤30% 抖动）退避，最多 2 次；`/api/get` 的 400 返回 **text/plain**，必须先 `res.text()` 再按状态判断，禁止直接 `res.json()`。
- 隐私：只发送歌名/歌手/专辑/时长，不发送文件路径。
- 纯音乐：`instrumental === true` 仍展示但标注「纯音乐（无歌词）」并禁止应用；该字段不可靠，标题标记优先（§2.4）。
- 命中率（实测）：冷门日文样本 0/3，主流中日文 4/4 → 必须靠 QQ 源补充。

### 3.2 QQ 音乐（实验性源，实测可用）
> 完整配方与伪代码：`docs/source/qq-provider.md`。
- 搜索（免 UA/Referer/Cookie）：
  `GET https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=10&p=1&w=<kw>&cr=1&g_tk=5381`
  - `format=json` 必需（否则返回 JSONP）；`w` 用 `encodeURIComponent`；`cr`/`g_tk` 非必需。
  - 成功判定：`code === 0 && Array.isArray(data?.song?.list)`。
  - **不要用** `musicu.fcg` 的 `DoSearchForQQMusicDesktop`：未登录时 `code:0` 但列表为空。
- 歌词（**必须**带 `Referer: https://y.qq.com/`）：
  `GET https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=<mid>&format=json&nobase64=1&g_tk=5381`
  - `nobase64=1` 直接返回明文（移动端无需 Buffer）；HTTP 恒 200 且 Content-Type 是 `text/html` → 用 `JSON.parse(await res.text())`。
  - 成功判定：`code === 0 && typeof lyric === 'string' && lyric.length >= 20`。
  - 失败码：`-1310` 缺/错 Referer（视为源不可用）、`-1901` 该曲无歌词（换下一个候选，最多再试 2 个）、`1101` 非法 songmid（跳过）。
  - 占位文本：纯音乐曲目可能返回 `未经许可,不得翻唱或使用` → 命中 §2.5 占位正则即视为无歌词/纯音乐。
  - HTML 实体：本次样本未出现，仍做一次低成本 unescape（`&amp; &quot; &lt; &gt; &#x27;`、`&#NN;`）。
- 字段映射：`id = songmid`、`name = songname`、`singer = singer[].name.join(' / ')`、`albumName = albumname ?? ''`、`durationSec = Number(interval) || null`。搜索结果的 `lyric` 字段是歌曲简介，不是歌词。
- 取词时机：搜索只返回元数据；用户选中候选（预览/应用）时再取词并缓存。取词 `-1901` 时自动尝试排序中的下 1–2 个候选并提示。
- 请求：**不要带任何登录 Cookie**；日志只记 `source/耗时/code/候选数`，不打印歌词正文。
- 命中率（实测）：冷门日文样本 3/3 → 默认启用（`lrclib -> qq`），失败静默降级。

### 3.3 Provider 接口
两端各自定义（避免跨仓库共享代码）：
```ts
interface LyricsProvider {
  id: LyricsSource
  search(query: MatchQuery, signal?: AbortSignal): Promise<LyricsCandidate[]>
  getLyric(candidate: LyricsCandidate, signal?: AbortSignal): Promise<{ lyric: string, isSynced: boolean } | null>
}
```
- `search` 只返回元数据；`getLyric` 按需取词：
  - LRCLIB：优先用上次 search 响应里内联的 `syncedLyrics/plainLyrics`（进程内 Map/LRU，容量 ≤50），未命中再 `GET /api/get/{id}`。
  - QQ：按 songmid 取词（§3.2）。
- 编排层：**各源并行请求**（`Promise.all`），带**单源预算**（移动端 8s / 桌面端 6s，到点只 abort 该源），聚合 → 去重 → 打分 → 排序 → 截断 30 条；选中候选后再取词。
- 整体兜底超时（移动端 12s / 桌面端 15s）；用户关闭弹窗时中止全部请求（AbortSignal / cancel token）。
- 失败语义（两端一致）：聚合结果非空即返回，个别源失败/超时不影响可用候选；候选为空且 ≥1 个源失败（含源超时）→ 抛错，由 UI 提示「可重试」；只有全部源都成功且都 0 条时才返回空结果（「没匹配到」）。
- 日志：仅 debug 级别记录源、耗时、结果数、失败码；不记录歌词正文。

---

## 4. 文件规则（两端一致）

### 4.1 路径
```
lrcPath    = 歌曲路径去掉最后一个扩展名 + '.lrc'
backupPath = lrcPath + '.bak'
```
- 仅处理真实文件系统路径（移动端 `content://` 或 App 缓存副本路径 → 禁用匹配入口并提示）。
- 大小写：统一按 `.lrc` 生成；查找已存在文件时同时探测 `.LRC`（可选，按平台实现）。

### 4.2 写入（apply）
1. 若 `lrcPath` 存在且 `backupPath` 不存在 → 把 `lrcPath` 重命名为 `backupPath`（保留原始备份，只备份一次）。
2. 写临时文件 `lrcPath + '.tmp'`，再重命名为 `lrcPath`（失败清理 tmp）。
3. 任一步失败：
   - 若本次刚改过名且尚未写入成功 → 把 `backupPath` 改回 `lrcPath`；
   - 返回错误，UI 提示（区分「目录不可写」「磁盘已满」「其他」）。
4. 成功后返回 `{ lrcPath, backupCreated: boolean }`。

### 4.3 回退（rollback）
- 若 `backupPath` 存在：删除 `lrcPath`（存在时）→ `backupPath` 改名为 `lrcPath`。
- 若 `backupPath` 不存在：不提供回退（按钮禁用，提示「没有可恢复的备份」）。

### 4.4 状态查询
```ts
interface LrcState { lrcExists: boolean; backupExists: boolean; lrcSize?: number; lrcMtime?: number }
```
用于播放页按钮可用性与列表提示。

### 4.5 编码与格式
- 写：UTF-8 无 BOM，`\n`。
- 读：沿用各端现有 `.lrc` 解码逻辑（移动端有 gb18030/big5/shift_jis 等回退；桌面端 jschardet+iconv）。

---

## 5. 歌词来源（内嵌 / LRC）改造

### 5.1 数据与默认值
- 类型：`type LyricSource = 'embedded' | 'lrc'`。
- 全局默认：设置项 `player.lyricSource`，默认 `'embedded'`。
- 单曲覆盖：`MusicInfoLocal.meta.lyricSource?: LyricSource`（随列表持久化，无需新表/新存储）。
- 解析：
```
preferred = musicInfo.meta.lyricSource ?? setting['player.lyricSource']  // 默认 embedded
if (preferred 来源存在且非空) 用 preferred
else if (另一来源存在且非空) 回退另一来源
else 空歌词
```

### 5.2 读取实现
- **桌面**：`src/renderer/worker/main/music.ts` 增加一次返回两种来源的能力：
  `getMusicFileLyric(path)` → `{ embedded: LX.Music.LyricInfo | null, lrc: LX.Music.LyricInfo | null }`
  - `embedded` = 音频内嵌 `LYRICS`/`USLT`（现有逻辑）
  - `lrc` = 同名 `.lrc`（现有 jschardet/iconv）→ 无则 `.krc` 解码结果
  - `core/music/local.ts getLyricInfo` 按 5.1 选择；**只有「已编辑/已调偏移」的 DB 歌词优先于文件**，
    旧版本遗留的 raw 歌词缓存不得盖住文件（否则在线匹配应用后看不到变化）；应用/回退 LRC 时清理该曲
    raw + edited 歌词行。
- **移动**：`src/utils/localMediaMetadata.ts` 增加：
  - `readEmbeddedLyric(filePath)`（现有 `readLyric(path, false)`）
  - `readLrcFile(filePath)`（直接读 `.lrc` 文件 + 现有编码回退；不读内嵌）
  - `core/music/local.ts getLyricInfo` 按 5.1 选择。

### 5.3 刷新
- 应用/回退/切换来源后：
  - 若当前播放歌曲 id 命中 → 重新加载歌词（桌面 `renderer/core/lyric.ts`，移动 `core/lyric.ts` 的现有入口）；
  - 列表数据更新走现有 `updateListMusics` / `listMusicUpdateInfo`，只改 `meta.lyricSource`。
- 不重启播放、不打断音频。

---

## 6. 移动端实现

### 6.1 新增文件
```
src/core/mediaMatch/index.ts          # 编排：查询→聚合→评分→排序
src/core/mediaMatch/providers/lrclib.ts
src/core/mediaMatch/providers/qq.ts   # 实验性
src/utils/mediaMatch/{normalize,score,query,lrcText}.ts
src/utils/lrcFile.ts                  # 路径/备份/写入/回退/状态（react-native-fs / FileSystem）
src/components/LyricsMatchModal/index.tsx
src/components/LyricsMatchModal/CandidateItem.tsx
src/screens/PlayDetail/components/SettingPopup/settings/SettingLyricSource.tsx
```
### 6.2 修改文件
```
src/screens/Home/Views/Mylist/MusicList/ListMenu.tsx     # 菜单项「在线匹配歌词」
src/screens/Home/Views/Mylist/MusicList/index.tsx        # 接线 modal + 刷新
src/screens/PlayDetail/components/SettingPopup/index.tsx # 歌词来源 + 恢复原始 LRC 入口
src/core/music/local.ts                                  # getLyricInfo 按来源选择
src/config/defaultSetting.ts + src/types/app_setting.d.ts# player.lyricSource
src/types/music.d.ts                                     # meta.lyricSource / 匹配类型
src/lang/{zh-cn,zh-tw,en-us}.json                        # 新文案
.ai/API.md 或 .ai/MODULES.md                             # 补一句新模块（按仓库约定）
```
### 6.3 UI 细节
- 入口可用条件：`source === 'local'`、文件存在、路径不是 App 缓存/`content://`（否则禁用并提示）。
- **旧入口移除**：`MetadataEditModal` 里遗留的「在线匹配」封面/歌词按钮必须删除（重构后是空壳，点击歌词匹配会清空内嵌歌词）；统一走新的「在线匹配歌词」入口。
- 候选弹窗：顶部搜索框（默认 `name singer`）、源标签、列表、预览区、底部「应用/取消」。
- 状态：加载中骨架、空结果（提示改关键词）、错误（可重试）、纯音乐（禁止应用）、无时间轴（应用前确认）。
- 应用成功后 toast：`已保存 LRC：<文件名>`；若当前歌曲命中则立即刷新歌词。
- 设置弹层：单选「内嵌歌词 / LRC 文件」；显示实际生效来源；「恢复原始 LRC」在 `backupExists` 时可用。

### 6.4 验证
```
npm run tsc
npm run lint
npm run build-test
```
手测（需真机，由用户/QA 按清单执行）：见 §9。

---

## 7. 桌面端实现

### 7.1 新增文件
```
src/main/modules/mediaMatch/index.ts          # 注册模块（modules/index.ts 引入）
src/main/modules/mediaMatch/rendererEvent.ts   # IPC 处理
src/main/modules/mediaMatch/providers/lrclib.ts
src/main/modules/mediaMatch/providers/qq.ts
src/main/modules/mediaMatch/lrcFile.ts         # 备份/原子写/回退/状态
src/common/utils/mediaMatch/{normalize,score,query,lrcText}.ts
src/common/types/media_match.d.ts              # 全局 LX.MediaMatch.*
src/renderer/components/common/LyricsMatchModal.vue
src/renderer/views/List/MusicList/useLyricsMatch.js
```
### 7.2 修改文件
```
src/common/ipcNames.ts                         # 新分组 media_match
src/common/types/ipc_main.d.ts / ipc_renderer.d.ts
src/renderer/utils/ipc.ts                      # 封装 4 个 IPC
src/renderer/views/List/MusicList/useMenu.js   # 菜单项 + menuClick
src/renderer/views/List/MusicList/useMusicActions.js
src/renderer/components/layout/PlayDetail/components/LyricMenu.vue  # 来源切换/匹配/回退
src/renderer/worker/main/music.ts              # 返回 {embedded, lrc}
src/renderer/utils/music.ts                    # 拆分内嵌/文件读取
src/renderer/core/music/local.ts               # 按来源选择
src/common/defaultSetting.ts + app_setting.d.ts# player.lyricSource
src/common/types/music.d.ts                    # meta.lyricSource
src/lang/{zh-cn,zh-tw,en-us,ko-kr}.json        # 四语文案
.ai/API.md / MODULES.md / DATA_FLOW.md         # 按仓库约定补充
```
### 7.3 IPC 合同（建议名）
```
media_match:search       { musicInfo }            -> { candidates: LyricsCandidate[] }
media_match:get_lyric    { candidate }            -> { lyric: string, isSynced: boolean } | null
media_match:apply_lrc    { musicInfo, candidate } -> { lrcPath, backupCreated }
media_match:rollback_lrc { filePath }             -> { restored: boolean }
media_match:get_lrc_state{ filePath }             -> LrcState
```
- 主进程负责：网络请求（undici 复用 `common/utils/request.ts`）、文件读写、路径校验。
- 渲染进程只做 UI 与列表数据更新；不直接写文件。
- 所有路径必须由主进程 `checkPath` 验证；只允许本地已存在音频文件同目录写入。

### 7.4 UI 细节
- 列表右键菜单：`匹配歌词`（仅 `source==='local'` 且文件存在时启用）。
- 播放详情歌词菜单：`歌词来源`（内嵌/LRC）、`匹配歌词`、`恢复原始 LRC`。
- 弹窗组件复用现有 `Modal.vue` 风格（pug + less + `$style`），含搜索框、候选表、预览。
### 7.5 验证
```
npm run lint
npm run build
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/media-match.test.ts
```
- 新增纯逻辑测试 `tests/media-match.test.ts`：评分、query 变体、LRC 文本、备份/回退文件操作（临时目录）。
- 运行期手测：`npm run dev`（若环境允许）。

---

## 8. 存储、同步与兼容

- 单曲来源偏好写入 `musicInfo.meta.lyricSource`（移动端 AsyncStorage 列表 JSON / 桌面 `my_list_music_info.meta` JSON 列），不改表结构、不触发 DB 校验失败。
- 该字段会随列表同步到对端（无害；对端升级后生效）。
- `.lrc` 不参与列表同步；跨端文件同步模块目前把同名 `.lrc` 当音频附属文件，内容变化不单独识别（已知限制，本阶段不处理）。
- 回退任务只保证本机文件一致；不承诺云端/对端同步。

---

## 9. 错误与边界矩阵

| 场景 | 行为 |
|---|---|
| 目录只读/无权限 | 写入失败，提示「目录不可写」，原文件保持 |
| 磁盘满 | 提示「磁盘空间不足」，回滚备份 |
| 已存在 `.lrc` 且无 `.bak` | 备份为 `.bak` 后写入 |
| 已存在 `.lrc` 且有 `.bak` | 保留原 `.bak`，直接覆盖 `.lrc` |
| 无匹配 | 空结果提示，可改关键词 |
| 仅纯文本歌词 | 应用前确认「无时间轴，不会滚动」 |
| `instrumental` | 标注纯音乐，禁止应用 |
| 网络超时/限流 | 对应源降级；全部失败时提示重试 |
| 移动端缓存副本路径 | 入口禁用并提示（无法写回原目录） |
| `content://` / SAF 路径 | 一期不支持（入口禁用），后续再补原生能力 |
| 播放中应用 | 允许；只影响 `.lrc`，不影响音频；应用后刷新歌词 |
| 同名不同扩展音频 | 共用同名 `.lrc`（用户已确认可接受） |
| `.lrc.bak` 已是其他工具产物 | 视为备份，回退时会覆盖；文档说明 |

---

## 10. 验收标准

### 10.1 移动端
- [ ] `npm run tsc` 0 error
- [ ] `npm run lint` 0 error
- [ ] `npm run build-test` 成功
- [ ] 列表菜单出现「在线匹配歌词」，非本地/缓存路径时禁用
- [ ] 搜索返回多候选，可改关键词、可预览、可应用
- [ ] 应用后生成同名 `.lrc`，已有 `.lrc` 被备份为 `.lrc.bak`
- [ ] 回退可用：删除新 `.lrc` 并恢复 `.lrc.bak`
- [ ] 播放页可切「内嵌 / LRC」，默认内嵌；缺失时自动回退并提示
- [ ] 当前播放歌曲应用/回退/切换后歌词立即刷新
- [ ] 音频文件 mtime/hash 未变化（仅新增/覆盖 `.lrc`）
- [ ] QQ 源：本地冷门样本至少 1 首能命中；断网/接口异常时静默降级、LRCLIB 结果仍可用
- [ ] 纯音乐/占位文本被识别并禁止应用

### 10.2 桌面端
- [ ] `npm run lint` 0 error
- [ ] `npm run build` 成功（webpack 三 bundle）
- [ ] `node tests/media-match.test.ts` 全通过
- [ ] 列表右键/播放详情出现入口；候选弹窗交互完整
- [ ] `.lrc` 写入/备份/回退正确（含只读目录失败路径）
- [ ] 播放页切换来源立即生效，默认内嵌
- [ ] 不改音频文件

### 10.3 验收方式
- 静态门禁 + 纯逻辑测试由 QA 执行；
- 运行期手测：桌面端原则上可在本机 `npm run dev` 验证；移动端需用户真机验证（无模拟器环境时由用户执行清单）；
- Lead 复核 diff 与报告后交付。

---

## 11. 任务拆分（团队）

| 任务 | 负责人 | 写范围 | 依赖 |
|---|---|---|---|
| 设计文档（本文） | Lead | `docs/` | — |
| 源勘察：QQ 音乐接口可用性 + LRCLIB 行为 | source-scout | `docs/source/` | — |
| 移动端实现（LRCLIB 主链路 + UI + 文件规则 + 来源切换） | mobile-dev | `lx-music-mobile/` | 本文 |
| 桌面端实现（同上 + IPC/主进程） | desktop-dev | `lx-music-desktop/` | 本文 |
| 移动端 QQ 源接入（实验） | mobile-dev | `lx-music-mobile/` | 源勘察 |
| 桌面端 QQ 源接入（实验） | desktop-dev | `lx-music-desktop/` | 源勘察 |
| QA：静态门禁 + 纯逻辑测试 + 代码走查 | qa | `docs/qa/` | 两端实现 |

约定：
- 各端只改自己仓库；不要 `git commit`/`push`，保留工作区改动供 Lead 复核。
- 新增依赖需先说明；本设计预期**不需要新增 npm 依赖**（LRCLIB/QQ 用现有 fetch/undici；文件用现有 fs）。
- 完成后在任务里写：改动文件清单、验证命令与结果、已知问题。

---

## 12. 风险与需用户配合

1. **QQ 源稳定性**：非官方接口可能 403/改版；一期以 LRCLIB 为主，QQ 失败自动降级。若源勘察确认不可用，则不交付 QQ 源，仅保留 provider 扩展点。
2. **覆盖率**：LRCLIB 对冷门 ACG/galgame 曲目命中率低（已实测 0 命中）；需要用户提供更好源或后续接入。
3. **移动端真机验证**：本环境无 Android 设备/模拟器时，需要用户按 §10.1 清单实测。
4. **跨端 `.lrc` 同步**：已知不随内容变化同步；本阶段不处理。
5. **版权**：歌词内容仅用户本地使用；不上传、不再分发；日志不打印歌词正文。
