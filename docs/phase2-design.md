# 二期详细设计：桌面端专辑封面匹配 + 桌面端逐字歌词

> 状态：已交付（desktop commit `84b108e5`，2026-11-12）；QA 结论「通过」，见 `docs/archive/qa/phase2-qa.md`
> 适用仓库：`lx-music-desktop`（二期只改桌面端；移动端零改动）
> 本文是二期开发与验收的唯一契约；实现与本文不一致时先改文档再改代码。
> 一期基线已提交：桌面 `23cb3100`、移动 `c3095eb1`（一期验收见 `docs/archive/qa/qa-report.md`）。

---

## 0. 已确认的产品决策

1. **不内嵌音频**：封面只写成歌曲同目录同名图片；逐字歌词只写入同名 `.lrc`（追加 `[awlrc:]`）。任何情况下不改音频文件。
2. **二期只做桌面端**。移动端不接封面、不接逐字；移动端读 `.lrc` 时会自动剥掉 `[awlrc:]` 并退化为行级（已核实 `lx-music-mobile/src/core/music/local.ts` 的 `parseLyric` 与桌面同构）。
3. **封面写入同名图**：`Song.jpg` / `Song.png`，与桌面现有 `getLocalMusicFilePic` 的读取规则一致（优先 `.jpg`，再 `.png`）。
4. **封面数据源**：QQ 封面为主源，iTunes 为回退源；MusicBrainz 搜索可用但 CAA 取图在本机大量超时、Deezer 本机不可达 → **二期不接**（保留扩展点）。
5. **逐字数据源**：只接 QQ QRC（10 首实测 9/10）。酷狗 KRC 实测与 QQ 同一份数据（词级标签数逐个相同），**二期不接**，仅在文档保留「QQ 整源失败时的备用源」扩展点；网易云 YRC 可用率 5/10，不接。
6. **逐字自动写入**：选中 QQ 候选时自动尝试取 QRC；成功则写入行级正文 + `[awlrc:]`，失败静默降级行级，不阻断、不报错。
7. **默认行为不变**：不新增设置项；桌面「设置 → 播放 → 卡拉OK式歌词」`player.isPlayLxlrc` 已存在（Windows 默认开），开启后读到 `lxlyric` 即逐字显示。
8. **失败不破坏原文件**：沿用一期 `.lrc` / `.lrc.bak` 的备份与原子写规则；封面同样先备份再写。

非目标（二期不做）：
- 内嵌封面/歌词、批量匹配、移动端封面/逐字、封面裁剪/压缩/转码、翻译/罗马音写入、列表新增封面列、在线封面缓存数据库。

---

## 1. 二期目标与用户流程

### 1.1 封面匹配
1. 本地歌曲列表右键 →「匹配封面」（仅 `source === 'local'` 且音频文件存在时可用）。
2. 弹窗自动用「歌名 + 歌手」搜索，展示候选：缩略图、歌名/歌手/专辑/时长、来源、匹配度。
3. 选中候选 → 右侧显示大图预览；若目标目录已有同名封面，提示「将替换现有封面（原图备份为 `.bak`）」。
4. 点「应用」→ 主进程下载所选封面 → 校验格式/尺寸 → 备份旧图 → 原子写入同名图 → 刷新当前播放封面。
5. 弹窗内提供「恢复原封面」入口（存在 `.bak` 时可用）。

### 1.2 逐字歌词
1. 沿用一期入口「在线匹配歌词」；候选列表对 QQ 候选显示「逐字可用 / 仅行级」标记。
2. 选中候选后先取 QRC（QQ）；预览优先展示 QRC 转出的行级歌词，保证「预览 = 应用后正文」。
3. 应用时：有逐字 → 写 `正文 + 空行 + [awlrc:lrc:<b64>,awlrc:<b64-lxlyric>]`；无逐字 → 维持一期行级写入。
4. 应用成功后来源切 LRC、当前播放歌词立即刷新；桌面开启「卡拉OK式歌词」即逐字高亮，关闭则行级滚动。
5. QRC 取词失败（无歌词/占位/解密失败/无词级标签）→ 静默降级行级，UI 只标「行级」。

---

## 2. 封面匹配详细设计

### 2.1 数据源与请求

#### QQ 音乐封面（主源，17/17 命中）
- 搜索复用一期 QQ 搜索（`GET https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=10&p=1&w=<kw>&cr=1&g_tk=5381`），无需额外 header。
- 字段映射：`albummid`（空则跳过）、`songname`、`singer[].name`、`albumname`、`interval`。
- 封面 URL：`https://y.qq.com/music/photo_new/T002R500x500M000<albummid>.jpg`（缩略图用 `T002R150x150M000`；实测 R500/R800 为真封面，R1000 404；请求不需要 Referer/UA；若显式带 `Accept: image/webp` 会返回 webp，**必须请求 jpeg**）。
- 失败：HTTP 非 200 / Content-Type 非图片 / 体积或像素不达标 → 该候选不可用。

#### iTunes（回退源，16/17 命中）
- `GET https://itunes.apple.com/search?term=<kw>&entity=song&limit=15&country=<jp|us>`。
- **store 选择**：歌名/歌手含 CJK 字符 → `country=jp`；否则 `country=us`；结果数为 0 时用另一 store 重试一次（华语曲目在 `jp` store 命中率明显更高，`cn` store 常为 0）。
- 字段映射：`collectionId`、`trackName`、`artistName`、`collectionName`、`trackTimeMillis/1000`、`artworkUrl100`。
- 封面 URL：把 `artworkUrl100` 的 `100x100bb` 替换为 `600x600bb`（实测可到 3000x3000，600 足够，体积约 60–200KB）。
- 无需 key；实测连续请求无 429；仍串行/限速（≥300ms）。

#### 不接的源（结论）
- MusicBrainz + CAA：搜索需 UA + 1 req/s，CAA 取图 302 到 archive.org 在本机大面积超时（17 首成功下载 0）。
- Deezer：`api.deezer.com` 本机 TCP/TLS 连接超时（非 403/地域 JSON），不可作默认源。

### 2.2 候选模型与评分

```ts
type CoverSource = 'qq' | 'itunes'

interface CoverCandidate {
  source: CoverSource
  id: string            // QQ albummid / iTunes collectionId
  name: string          // 曲名（该专辑下最匹配的一首）
  singer: string
  albumName: string
  durationSec: number | null
  coverUrl: string      // 大图（QQ R500 / iTunes 600x600bb）
  thumbnailUrl: string  // 缩略图（QQ R150 / iTunes 100x100bb）
  score: number         // 0..1
}
```

- 查询变体复用一期 `createMatchQuery(musicInfo)`：`name + singer` → `name` → 文件名拆分/清洗；每源最多请求 2 个变体。
- 打分复用一期公式：`0.5*title + 0.3*artist + 0.2*duration`，另加 **专辑加分**：候选专辑与本地专辑（归一化后）完全相同/包含时 `+0.05`，总分封顶 1。
- 纯音乐/伴奏标记沿用一期 `hasInstrumentalMark` 惩罚（`score *= 0.5`）。
- 去重键：`source + ':' + id`（专辑维度）；同一专辑多首命中时保留分数最高者，展示其曲名/歌手。
- 排序：`score` 降序，最多 20 条；两个源并行、单源失败静默跳过（`Promise.allSettled`）。
- **不做自动应用**：封面始终由用户选择（错封面成本高于歌词）。

### 2.3 文件规则

```
imagePathJpg = 音频路径去扩展名 + '.jpg'
imagePathPng = 音频路径去扩展名 + '.png'
backupPath   = imagePath + '.bak'
tmpPath      = imagePath + '.tmp'
```
- 只允许真实存在、绝对路径、非 `.lrc/.bak/.tmp` 的音频文件同目录写入（复用一期 `isAudioFilePath` 的校验思路，放到 cover 模块内，避免跨模块耦合）。
- **格式**：只接受 JPEG（`FF D8 FF`）/ PNG（`89 50 4E 47 0D 0A 1A 0A`）。webp 读不到（`getLocalMusicFilePic` 只探测 jpg/png）→ 直接拒绝，不做转码。
- **尺寸/体积**：宽高 200–4000px；下载体积 ≤ 8MB；Content-Type 与 magic 双校验，任一不符拒绝。
- **写入目标扩展名**：JPEG → `.jpg`，PNG → `.png`；因为读取优先 `.jpg`，若目标是 `.png` 且已存在旧 `.jpg`，必须先把旧 `.jpg` 备份，保证不会出现「新 png 被旧 jpg 遮住」。
- **备份策略**：
  - 目标图存在且 `.bak` 不存在 → 先改名为 `.bak`（只保留第一次的原始备份）；
  - `.bak` 已存在 → 保留旧 `.bak`，直接覆盖目标图；
  - 另一扩展名的旧图同样按上述规则处理（避免两个可见封面并存）。若该旧图的 `.bak` 已存在（无法再备份），应用前先把旧图暂存为 `<image>.bak.replaced.tmp`，目标图写入成功后删除暂存；写入失败则把暂存改回原名。回退仍恢复到最早的 `.bak`（与一期 `.lrc` 的单备份语义一致）。
- **原子写**：写 `.tmp` → `rename` 覆盖；失败清理 tmp；若本次刚备份且写入失败 → 尝试把备份改回原名。
- **回退**：把 `.bak` 原子写回原图（先写 `.rollback.tmp` 再 rename），成功后删除 `.bak`；失败不丢当前图，可重试。
- 大小写：统一生成小写 `.jpg/.png`；不主动探测 `.JPG`（与一期 `.lrc` 策略一致，文档标注）。

### 2.4 主进程模块与 IPC

新增目录：
```
src/main/modules/coverMatch/index.ts          # 注册模块
src/main/modules/coverMatch/rendererEvent.ts  # IPC handler
src/main/modules/coverMatch/matcher.ts        # 聚合/去重/评分
src/main/modules/coverMatch/coverFile.ts      # 路径/备份/原子写/回退/状态/图片校验
src/main/modules/coverMatch/providers/qq.ts
src/main/modules/coverMatch/providers/itunes.ts
src/common/types/cover_match.d.ts             # LX.CoverMatch.*
src/common/utils/coverMatch/score.ts          # 纯评分（含专辑加分，可单测）
```

IPC 合同（`src/common/ipcNames.ts` 新增 `cover_match` 分组）：
```
cover_match:search      { musicInfo, keyword? } -> { candidates: CoverCandidate[] }
cover_match:apply       { musicInfo, candidate } -> { imagePath, format: 'jpg'|'png', backupCreated: boolean }
cover_match:get_state   { filePath }             -> CoverState
cover_match:rollback    { filePath }             -> { restored: boolean }
```
```ts
interface CoverState {
  imagePath?: string
  imageFormat?: 'jpg' | 'png'
  imageExists: boolean
  backupExists: boolean
  imageSize?: number
  imageMtime?: number
}
```
- 主进程负责：网络下载（复用 `@common/utils/request`）、magic/尺寸校验、写盘、路径校验。
- 渲染进程只做 UI；不直接写文件、不直接下载。
- 单张下载 10s 超时、8MB 上限、最多 1 次重试；搜索 15s 整体超时；关闭弹窗后忽略结果。
- 主进程按 `coverUrl` 做 10 条 LRU 缓存（避免「预览一次 + 应用一次」重复下载）。
- 错误码前缀 `COVER_MATCH_ERR:`（`invalid_music | file_not_found | invalid_candidate | download_failed | image_invalid | image_too_large | no_permission | disk_full | unknown`），渲染层映射 i18n。

### 2.5 渲染层

新增：
```
src/renderer/components/common/CoverMatchModal.vue
src/renderer/views/List/MusicList/useCoverMatch.js
src/renderer/core/music/cover.ts        # refreshPlayCover()
src/renderer/utils/coverMatch.ts        # 错误码 → i18n key
```
修改：
```
src/renderer/views/List/MusicList/useMenu.js        # 菜单项 matchCover + 可用性
src/renderer/views/List/MusicList/useMusicActions.js# handleMatchCover
src/renderer/views/List/MusicList/index.vue         # 挂 modal + 事件
src/main/modules/index.ts                           # registerCoverMatch()
src/renderer/worker/main/music.ts                   # 同名图返回带 `?v=<mtimeMs>` 的路径（缓存击穿）
src/common/ipcNames.ts / src/renderer/utils/ipc.ts  # 由 Lead 预置
src/lang/{zh-cn,zh-tw,en-us,ko-kr}.json             # 由 Lead 预置
```
UI 细节：
- 弹窗样式复用 `LyricsMatchModal` 的 `material-modal` + `$style` 结构；左侧候选卡片含 72×72 缩略图（远端 URL），右侧 300×300 预览。
- 空结果/错误/加载骨架；搜索框默认「歌名 歌手」；来源标签 `cover_match__source_qq/itunes`。
- 应用前若 `get_state().imageExists` → `dialog` 二次确认；确认后 apply。
- 应用成功 toast `cover_match__apply_success`；若当前播放歌曲命中 → 重新 `getPicPath()` 并 `setMusicInfo({ pic })` + `window.app_event.picUpdated()`（同名文件覆盖后靠 `?v=mtime` 强制刷新，已用 Electron 实测 `file:///...jpg?t=123` 可加载）。
- 恢复：`get_state().backupExists` 时显示「恢复原封面」；成功同样刷新当前播放封面。
- 列表本身没有封面列，本二期不新增；封面显示在播放详情大图与播放条缩略图。

### 2.6 封面错误与边界矩阵

| 场景 | 行为 |
|---|---|
| 非本地/文件不存在 | 菜单项禁用；IPC 返回 `file_not_found` |
| 目录只读/无权限 | 提示「目录不可写」，原图保持 |
| 磁盘满 | 提示「磁盘空间不足」，回滚本次备份 |
| 已有同名图且无 `.bak` | 先备份 `.bak` 再写 |
| 已有同名图且已有 `.bak` | 保留旧 `.bak`，覆盖当前图 |
| 已有另一扩展名旧图 | 一并备份，避免「jpg 遮住 png」 |
| 下载超时/404/非图片 | 该候选不可用，提示重试；不写盘 |
| webp / 像素过小 / 超大 | 拒绝并提示「图片不可用」 |
| 应用后当前在播 | 立即刷新封面，不打断音频 |
| `.bak` 是其他工具产物 | 视为备份，回退会覆盖；文档说明 |
| 同名不同扩展音频 | 共用同名封面（与一期 `.lrc` 一致，可接受） |

---

## 3. 桌面端逐字歌词详细设计

### 3.1 数据源：QQ QRC（唯一接入源）

两步请求：
```
1) 搜索（一期已用）：GET client_search_cp?format=json&n=10&p=1&w=<kw>&cr=1&g_tk=5381
   → 每条结果除 songmid 外还要保存 songid（数字），作为 QRC 的 songID。
2) 逐字：POST https://u.y.qq.com/cgi-bin/musicu.fcg
   body = {"comm":{"ct":"19","cv":"1859","uin":"0"},
           "req":{"method":"GetPlayLyricInfo","module":"music.musichallSong.PlayLyricInfo",
                  "param":{"format":"json","crypt":1,"ct":19,"cv":1873,"interval":0,
                           "lrc_t":0,"qrc":1,"qrc_t":0,"roma":1,"roma_t":0,
                           "songID":<songid>,"trans":1,"trans_t":0,"type":-1}}}
```
- `qrc:1` 与 `crypt:1` 都不能省；少 `qrc:1` 会静默退化成「base64 行级 LRC」。
- 请求头实测不挑；统一带 `User-Agent: Chrome UA` + `Referer: https://y.qq.com/`。
- 失败判定：外层 `code !== 0` 或 `req.code !== 0` 或 `req.data.qrc !== 1` 或 `req.data.lyric` 为空 → 无逐字。
- 该曲无歌词的表现是 `code=0/req.code=0/qrc=0/无 lyric`（不是 `-1901`）；伪造 songID 是外层 `code=0` 但 `req.code=10006`，**两级都要判**。
- 限流：连续 12 次无 429/无 `Retry-After`；仍按串行 + 250ms 间隔实现，非 200 指数退避最多 2 次。

### 3.2 解码管线

```
hex → Buffer(hex) → 3DES-EDE3/ECB/无填充（非标准 S-box）→ zlib.inflate(Z_SYNC_FLUSH) → utf8
  → 若为 XML：取 `LyricContent="..."` 属性并反转义实体
  → 否则按纯文本处理
  → 占位/无时间轴过滤
```
- 解码器**直接从本仓库历史提交 `cb2798cb` 恢复**：`src/renderer/utils/musicSdk/tx/qrcDecode.js`（项目自有 MIT 代码，纯 JS 移植自原 `qrc_decode.node`）。二期放到 `src/common/utils/lyricUtils/qrc.js`，与现有 `kg.js` 同级；**不要**用 `node:crypto` 的 `des-ede3`（S-box 被改过，解出来是乱码）。
- XML 实体反转义至少覆盖 `&#10; &#13; &quot; &amp; &lt; &gt; &#39;`。
- 纯文本形状：纯音乐占位 `未经许可,不得翻唱或使用`；或无时间轴的「作词 : …」文本 → 均判定不可用。
- 解码后的 QRC 文本按 §3.3 转换；**hex 密文不落盘、不进数据库、不跨 IPC**。

### 3.3 QRC → 行级 LRC + `lxlyric`（纯逻辑契约）

新增 `src/common/utils/mediaMatch/qrcLyric.ts`（无平台依赖，可单测）：
```ts
interface QrcLyricResult {
  lyric: string        // 行级 LRC：`[mm:ss.xxx]正文`
  lxlyric: string      // 逐字：`[mm:ss.xxx]<relativeStart,dur>字...`
  lineCount: number    // 有效时间轴行数
  wordLineCount: number// 含词级标签的行数
  wordTagCount: number // 词级标签总数
}
export const parseQrcLyric: (qrcText: string) => QrcLyricResult
export const isUsableWordSync: (result: QrcLyricResult) => boolean
export const buildAwlrcLrcText: (body: string, lxlyric: string) => string
```

转换规则（以 `docs/source/wordsync/README.md` §5 的实测结论为准）：
1. **只处理以 `[数字,数字]` 开头的行**；`[ti:][ar:][al:][by:][kana:][language:][hash:]` 等一律丢弃（`[kana:]` 里混着 `(a,b)`，不先过滤会产出幽灵字）。
2. 行标签统一输出 `[mm:ss.xxx]`（**3 位小数 = 毫秒**）。整份 lxlyric 必须有统一 3 位小数；2/3 位混用会被桌面 line-player 当成毫秒直读（`.34` → 34ms）。
3. 词级标签 `字(start,dur)` 中的 `start` 是**绝对毫秒**：换算 `rel = max(start - lineStart, 0)`，输出 `<rel,dur>`（**相对行首**）。
4. 词级标签位于文字之后 → 按 `([^\d()]*)\((\d+),(\d+)\)` 迭代还原成 `字<rel,dur>字<...>`；空文本 token 丢弃。
5. 行级正文 = 同一行去掉所有 `(start,dur)` 词级标签；行级与逐字行**使用同一批行、同一 `[mm:ss.xxx]` 标签**，保证桌面「行级 ⇄ 逐字」切换不跳行。
6. 行内无词级标签的 timed 行：只进 `lyric`，**不进 `lxlyric`**（保证 lxlyric 首行一定有词级标签，否则整份退化为行模式）。
7. `[offset:0]` 保留在两份里；空行/纯空白行丢弃；不自行插入间奏空行。
8. 可用性：`wordLineCount >= 1` 且 `lxlyric` 首行匹配 `^\[mm:ss\.xxx\]<\d+,\d+>`；否则判为「仅行级」。

拼装（`buildAwlrcLrcText`）：
```
文件内容 = body.trim() + "\n\n" + "[awlrc:lrc:" + base64(body) + ",awlrc:" + base64(lxlyric) + "]\n"
```
- 标签独占一行（`worker/main/music.ts` 的 `tagRxp = /(?:^|\n\s*)\[awlrc:([^\]]+)]/`）。
- 双段顺序与上游 producer 一致（`lrc` 在前、`awlrc` 在后）；`lrc:` 段会**覆盖正文**（`{lyric, ...parsedInfo}`），因此 **body 必须与 `lrc:` 段完全相同**。
- base64 用 UTF-8；文件 UTF-8 无 BOM、`\n`；追加后 `jschardet` 仍识别为 UTF-8（已实测 4 份真实样本往返一致）。

### 3.4 主进程/Provider 改造

修改 `src/main/modules/mediaMatch/`：
```
providers/qq.ts        # 新增 getWordSync(candidate, signal)；缓存 (songid) → {lyric,lxlyric}
matcher.ts             # getCandidateWordSync(candidate)
rendererEvent.ts       # apply_lrc 优先逐字；新增 get_word_sync handler
```
修改 `src/common/utils/mediaMatch/qqParse.ts`：搜索结果补 `songid` → candidate `trackId`。

类型扩展（`src/common/types/media_match.d.ts`，Lead 预置）：
```ts
interface LyricsCandidate {
  ...
  trackId?: string          // QQ songid（QRC 需要）
  hasWordSync?: boolean | null // null=未探测
}
interface WordSyncResult {
  lyric: string
  lxlyric: string
}
```
IPC：`media_match:get_word_sync { candidate } -> WordSyncResult | null`。

`apply_lrc` 行为变更：
1. 若 `candidate.source === 'qq'`：先 `getCandidateWordSync(candidate)`。
2. 成功且 `isUsableWordSync` → 用 QRC 转出的 `lyric` 作为正文（替代 `fcg_query_lyric_new` 的行级结果），加本地头部（`buildLrcText`），再 `buildAwlrcLrcText`。
3. 失败 → 完全走一期逻辑（`getCandidateLyric` + `buildLrcText`），不写 `[awlrc:]`。
4. 仍沿用一期 `applyLrc`（备份/原子写/回滚），不改文件规则。

### 3.5 渲染层（匹配弹窗）

修改 `src/renderer/components/common/LyricsMatchModal.vue`：
- 选中候选后并行：`get_lyric`（行级，保持一期）+ `get_word_sync`（仅 QQ 候选）。
- 状态：`wordSyncLoading / wordSync: {lyric,lxlyric}|null`。
- 候选标签：`lyrics_match__word_sync_available`（逐字）/ `lyrics_match__word_sync_line_only`（仅行级）/ `lyrics_match__word_sync_checking`（检测中）。**只在选中候选后探测并显示**；未探测的 QQ 候选不显示逐字标签（避免预取 10 条）。
- 预览优先用 `wordSync.lyric`（保证与应用正文一致），否则用行级预览。
- 底部提示：有逐字时提示「将写入逐字数据；桌面开启卡拉OK式歌词即可逐字显示」。
- `toPlainCandidate` 必须带上 `trackId`（structured clone 仍是普通对象）。
- 切换候选/关闭弹窗要用 requestId 丢弃过期结果（沿用一期模式）。

---

## 4. 验收标准（桌面端）

### 4.1 静态门禁
```
cd lx-music-desktop
npm run lint
npm run build
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/media-match.test.ts   # 87 项不回归
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/cover-match.test.ts   # 新增
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/word-sync.test.ts     # 新增
```
- 新增测试至少覆盖：
  - 封面：专辑维度去重、专辑加分、JPEG/PNG magic、尺寸解析、备份/覆盖/回退/失败恢复（临时目录）；
  - 逐字：QRC 解析（含 `[kana:]` 幽灵标签、绝对→相对、3 位小数统一、首行词级标签）、`[awlrc:]` 拼装、`parseLyric` 回读（把 worker 的 `parseLyric` 逻辑复制到测试或直接 import）、占位/无时间轴拒绝。

### 4.2 运行期手测（QA/用户）
封面：
- [ ] 列表右键「匹配封面」可用/不可用条件正确；
- [ ] 搜索出多候选、缩略图/预览正常、可改关键词；
- [ ] 应用后生成 `<歌曲名>.jpg`，旧图变 `.bak`；
- [ ] 当前播放歌曲立即显示新封面（无需重启/重新播放）；
- [ ] 「恢复原封面」可用并生效；
- [ ] 音频文件 mtime/hash 未变化；目录只读时提示且不破坏原图。

逐字：
- [ ] QQ 候选显示「逐字可用」；LRCLIB 候选显示「仅行级」；
- [ ] 对《打上花火》《晴天》《夜に駆ける》应用后 `.lrc` 末行出现 `[awlrc:...]`，正文与 `lrc:` 段一致；
- [ ] 桌面「卡拉OK式歌词」开 → 逐字高亮；关 → 行级滚动且不跳行；
- [ ] 无逐字候选应用后与一期完全一致（无 `[awlrc:]`）；
- [ ] 移动端（可选，只读验证）读同一 `.lrc` 不显示 `[awlrc:]` 文本（行级正常）。

### 4.3 交付物
- 代码：`lx-music-desktop` 工作区改动（二期不做 git commit，由 Lead 复核后统一提交）。
- 文档：本文件 + `docs/source/cover/README.md` + `docs/source/wordsync/README.md` + `docs/archive/qa/phase2-qa.md`。
- 安装包：验证通过后重新生成 `lx-music-desktop/build/lx-music-desktop-v2.12.6-x64-Setup.exe`。

---

## 5. 任务拆分与写范围

| 任务 | 负责人 | 写范围（workspace 相对） | 依赖 |
|---|---|---|---|
| 共享契约预置（IPC 名/类型/i18n） | Lead | `lx-music-desktop/src/common/ipcNames.ts`、`src/common/types/{media_match,cover_match}.d.ts`、`src/renderer/utils/ipc.ts`、`src/lang/*.json` | 本文 |
| 桌面封面匹配 | cover-dev | `src/main/modules/coverMatch/**`、`src/common/utils/coverMatch/**`、`src/renderer/components/common/CoverMatchModal.vue`、`src/renderer/utils/coverMatch.ts`、`src/renderer/core/music/cover.ts`、`src/renderer/views/List/MusicList/{useCoverMatch.js,useMenu.js,useMusicActions.js,index.vue}`、`src/main/modules/index.ts`、`src/renderer/worker/main/music.ts`、`tests/cover-match.test.ts` | 契约预置 |
| 桌面逐字歌词 | word-dev | `src/common/utils/lyricUtils/qrc.js`、`src/common/utils/mediaMatch/{qrcLyric.ts,qqParse.ts,lrcText.ts}`、`src/main/modules/mediaMatch/{providers/qq.ts,matcher.ts,rendererEvent.ts,retry.ts}`、`src/renderer/components/common/LyricsMatchModal.vue`、`src/renderer/utils/mediaMatch.ts`、`tests/word-sync.test.ts`、`tests/fixtures/wordsync/**` | 契约预置 |
| QA + 复核 | qa | `docs/archive/qa/phase2-qa.md`、`docs/qa/evidence/phase2-*.log` | 两端实现 |

约定：
- 只改 `lx-music-desktop`；移动端零改动。
- 不做 `git commit`/`push`（Lead 复核后统一提交）。
- 共享文件（`ipcNames.ts`/类型/`ipc.ts`/`lang/*`）由 Lead 先落地，开发只读不改；发现缺 key 先报告 Lead。
- 新增依赖：**不需要**（网络用现有 `request`，图片校验手写，QRC 解码纯 JS，KRC 不接）。
- 完成时在任务里写：改动文件清单、验证命令与结果、已知问题。

---

## 6. 风险与开放问题

1. **QQ QRC 非官方 + 固定密钥解密**：随时可能改版/加签；功能按「实验性」文案处理，失败静默降级，不阻断播放；不做批量预取、不落盘密文。
2. **封面错配**：不自动应用；用「标题/歌手/时长 + 专辑加分」排序；低分候选在 UI 上显示匹配度，由用户判断。
3. **同名图覆盖**：只保留第一次的 `.bak`；若用户之前已有 `.bak`，新覆盖不会重置它（与一期 `.lrc` 一致）。
4. **缓存刷新**：同名图覆盖后靠 `?v=mtime` 查询串击穿 Chromium 图片缓存（Electron 实测可加载）；QA 需实测「应用后立即显示」。
5. **第三方播放器兼容**：`[awlrc:]` 是未知标签行，常见播放器忽略；极端严格解析器可能报错，保持放在文件末尾。
6. **翻译/罗马音**：二期不写；QRC 的 `trans` 样本全是 `//` 占位，`roma` 是逐字罗马音但桌面 extendedLyrics 只做行级，属后续需求。
7. **移动端**：不消费 `lxlyric`，只会显示行级；`[awlrc:]` 会被现有 `parseLyric` 剥掉，不会露到 UI（QA 可只读验证）。
8. **弱网逐字延迟**：QRC 请求单次 10s；预览在逐字结果到达前不落定（行级已到也等待），弱网下可能久等。二期接受该行为，失败静默降级行级；后续可加「先显示行级、逐字到达再更新」。
9. **预览/应用一致性**：依赖主进程 `wordSyncCache`（LRU 50）。若两次调用间缓存被挤出，应用会重新请求；极端情况下可能降级行级并与预览不一致，概率极低，二期接受。
10. **PNG 候选 + 已有 `.bak` 的跨扩展名边界**：按 §2.3 暂存替换实现；主源实际均为 JPEG，该路径主要靠单测覆盖。

---

## 7. 交付记录（2026-11-12）

- 一期提交：桌面 `23cb3100`、移动 `c3095eb1`（一期 QA 见 `docs/archive/qa/qa-report.md`）。
- 二期提交：桌面 `84b108e5`（45 files，+4101/−36）。
- 门禁：`npm run lint` 0；`npm run build` 0（main/renderer/renderer-lyric 三 bundle）；
  `tests/media-match.test.ts` 87、`tests/cover-match.test.ts` 90、`tests/word-sync.test.ts` 77 全过；四语 i18n 通过。
- 独立 QA：通过（Q1 已修复并复验），见 `docs/archive/qa/phase2-qa.md`。
- 安装包：`lx-music-desktop/build/lx-music-desktop-v2.12.6-x64-Setup.exe`（2026-11-12 22:30，约 115MB）。
- 仍待人工运行期验证（本机未关闭正在运行的已安装实例，未做 GUI 自动化）：
  1. 列表右键「匹配封面」→ 应用 → 播放页立即显示新封面；
  2. 已有封面时应用 → `.bak` 备份 →「恢复原封面」；
  3. 只读目录/磁盘满提示；
  4. QQ 候选应用后 `.lrc` 末尾有 `[awlrc:]`，开/关「卡拉OK式歌词」逐字/行级切换；
  5. 移动端只读同一 `.lrc` 不显示 `[awlrc:]`。
