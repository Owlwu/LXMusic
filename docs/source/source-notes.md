# 歌词源实测笔记（source-scout）

> 实测日期：2026-11-11（Asia/Shanghai）
> 环境：Windows 11 / Node.js v24.16.0（内置 fetch，undici）；无代理；直连公网。
> 关联设计：`docs/online-lyrics-match-design.md` §3
> 结论先行：**LRCLIB 能用（主源）；QQ 音乐**搜索 + 歌词**能用**（搜索免 header，歌词必须带 `Referer: https://y.qq.com/`），但必须做「空歌词 / 纯音乐版权占位文本 / 无时间轴」三类过滤，且需要「首个候选无歌词就试下一个」。

---

## 0. 结论速览

| 源 | 可用性 | 关键条件 | 备注 |
|---|---|---|---|
| LRCLIB | ✅ 能用，主源 | 建议带自定义 UA；`/api/search` 需至少一个 `q` 或 `track_name`；固定 ≤20 条无分页 | 冷门 ACG/galgame 曲目 0 命中（与设计文档 §12.2 一致） |
| QQ 音乐 · 搜索 | ✅ 能用 | `c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=10&p=1&w=<kw>&cr=1&g_tk=5381`；**无需** UA / Referer / Cookie | `musicu.fcg` 的 `DoSearchForQQMusicDesktop` 未登录返回空列表 → 不可用 |
| QQ 音乐 · 歌词 | ✅ 能用 | `c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg`；**必须** `Referer: https://y.qq.com/`（否则 `-1310`） | `nobase64=1` 直接回纯文本，可省掉 base64 解码依赖 |

实测请求总量：LRCLIB ≈ 45 次、QQ ≈ 50 次，全部串行/小批量，间隔 ≥400ms，未触发限流。

---

## 1. LRCLIB

### 1.1 端点与参数（官方文档 + 实测一致）

- 搜索：`GET https://lrclib.net/api/search`
  - 至少给 `q` 或 `track_name` 之一，否则返回 `200 []`（实测 `/api/search` 无参 → `200` + `[]`，1 次，434ms）。
  - `q` **优先于**结构化参数；`q` 的匹配范围是「标题 / 歌手 / 专辑」任意字段（即模糊）。
  - 结构化参数：`track_name`（关键词）、`artist_name`（关键词）、`album_name`（关键词）。**都不是精确匹配**，只是「关键词过滤 + 相关性排序」。
  - 固定最多 20 条，**无分页**。
- 精确获取：`GET https://lrclib.net/api/get?track_name=&artist_name=&album_name=&duration=`
  - `track_name`、`artist_name` **必填**；缺 `artist_name` → `400` + **text/plain** `Failed to deserialize query string: missing field \`artist_name\``。
  - `duration` 必须与库内记录相差 **≤ ±2s**，否则 404。
- 响应字段（v1 三条端点同一形状）：

```
id, name, trackName, artistName, albumName, duration, instrumental,
hasWordSync, plainLyrics, syncedLyrics, lyricsfile
```

> ⚠️ 设计文档 §3.1 漏了 `lyricsfile`（YAML 原文，含行级 `start_ms/end_ms`，单条 ~4.4KB）。一期用不到，但**解析时不要假设字段集合固定**，也不要把它原样存盘（体积 3~4 倍）。

### 1.2 实测：结构化参数 vs `q`

基址均为 `https://lrclib.net/api/search?`，UA = `LXMusicLocal/2.11.0 (+https://github.com/lyswhut/lx-music-desktop)`。

| 请求 | 状态 | 条数 | 带 syncedLyrics | 首个命中 |
|---|---|---|---|---|
| `track_name=夜に駆ける&artist_name=YOASOBI` | 200 | 20 | 18 | 夜に駆ける / YOASOBI / album **"YOASOBI"**（错专辑）/ 259s |
| `…&album_name=THE BOOK` | 200 | 20 | 18 | 夜に駆ける / YOASOBI / THE BOOK / 275s（前 6 条全是 THE BOOK，但仍有 170s/230s/234s/261.04s 等同名错配） |
| `q=夜に駆ける YOASOBI` | 200 | 20 | 15 | **`YOASOBI 夜に駆ける(inst)`** / YOASOBI / 262s / `instrumental=false` ← `q` 会把歌手名拼进标题的条目排第一，且该条 `instrumental` 标记错误 |
| `q=打上花火` | 200 | 20 | 20 | 打上花火 / DAOKO×米津玄師 / 289s |
| `track_name=打上花火&artist_name=DAOKO×米津玄師` | 200 | 20 | 20 | 同上；第 3 条起混入 `Daoko, 米津玄師`（同一版本不同艺人写法） |
| `track_name=晴天&artist_name=周杰伦` | 200 | 20 | 20 | 晴天 / 周杰伦 / 葉惠美 / 270s / `hasWordSync=true` |
| `track_name=富士山下&artist_name=陈奕迅` | 200 | 20 | 19 | 富士山下 / 陈奕迅 / What's Going On...? / 259s / `hasWordSync=true` |

结论性差异（给实现用）：

1. **结构化参数 ≠ 精确查询**。它和 `q` 一样是「关键词 + 相关性」：实测 `track_name=晴天` 仍会返回 319s 的现场版、`9208万次观看` 这种脏专辑名。→ 必须自己打分裁剪，不能拿第 1 条就用。
2. `q` 有副作用：把「歌手 + 歌名」拼成一个串时，标题里本来含歌手名的条目更靠前（`YOASOBI 夜に駆ける(inst)` 这类），且这类条目的 `instrumental` 可能为 `false`（错标）。→ **优先结构化请求**，`q` 只作回退（与设计文档 §3.1 顺序一致，实测支持该决策）。
3. `album_name` 能显著收窄（THE BOOK 那次前 6 条同专辑），但**不能当精确过滤**，且会漏掉同曲不同专辑的记录 → 建议只在「有专辑且结构化结果 >0」时作为第二次尝试，且不要把两次结果当互斥。
4. 数据脏点：`albumName` 可能是**字符串 `"null"`**（不是 JSON null）或 `9208万次观看`、`公众号：阿乐资源库` 这类；`duration` 可能是整数（289）也可能是小数（261.041633）。→ 解析时 `Number.isFinite(Number(x))` 兜底，`albumName === 'null'` 视为空。

### 1.3 User-Agent 要求

- 官方文档（`https://lrclib.net/docs.txt`）**要求**标识客户端：`LRCGET v0.2.0 (https://github.com/tranxuanthang/lrcget)`，不可改 UA 时可用 `X-User-Agent` / `Lrclib-Client`。
- 文档给出的限流额度：**无 UA/通用客户端 ≈45 次/分/IP；带标识 UA ≈90 次/分/IP**（按 IP，IPv6 按 /64）。
- 实测：**完全不发 UA**（Node undici 默认 UA）请求 `track_name=夜に駆ける&artist_name=YOASOBI` → `200`，134906 字节，与带 UA 响应完全一致（2 次对照）。即「当前不因缺 UA 而拒绝」。
- → 结论：**不拦截但影响额度**。仍按文档设置 UA（一行代码，换 2 倍额度），不依赖「没 UA 也能通」这一现状。

### 1.4 429 / Retry-After / 限流

- **实测未触发 429**：一次 10 并发（`Promise.all`，10 个唯一 `q`）全部 `200 []`，无 `Retry-After`，也**没有暴露任何 `x-ratelimit-*` / `ratelimit-*` 响应头**（探测列表含 `x-ratelimit-limit|remaining|reset`、`ratelimit-*`、`retry-after`，全部 null）。→ 客户端**无法**预先读剩余额度，只能被动按 429 处理。
- 文档契约（作实现依据）：
  - 429 → `Retry-After`（秒）+ JSON `{message, name:"RateLimitExceeded", statusCode:429, scope:"ip"|"application"}`；**必须**遵守 `Retry-After`，并加 ≤30% 随机抖动；无视会被临时封禁。
  - 503 → `ServerOverloaded`，同样带 `Retry-After`（通常 1s）。
  - 边缘限流可能**不是 JSON**：文档明确要求「只看状态码 + `Retry-After`，不要假定 body 是 JSON」。
  - 建议节流：串行 + 每次间隔 200–500ms（与设计文档 §3.1 的 250ms 一致）。
- 实测延迟：搜索 0.4–3.3s（冷启动 3.3s，其余 0.4–2.4s）；`/api/get` 0.4–0.7s。→ 10s 超时合理。

### 1.5 错误矩阵（实测）

| 请求 | 状态 | Content-Type | Body |
|---|---|---|---|
| `/api/search`（无任何参数） | 200 | application/json | `[]` |
| `/api/search?track_name=`（空值） | 200 | application/json | `[]` |
| `/api/search?q=`（空值） | 200 | application/json | `[]` |
| `/api/get?track_name=zzzz不存在zzzz&artist_name=nobody` | **404** | application/json | `{"message":"Failed to find specified track","name":"TrackNotFound","statusCode":404}` |
| `/api/get?track_name=晴天`（缺 artist_name） | **400** | **text/plain** | `Failed to deserialize query string: missing field \`artist_name\`` |

→ 解析步骤必须「先看 `res.ok`，再看 `content-type` 是否 JSON，再 `JSON.parse`」，不要直接 `.json()`（400 时是纯文本，会抛 SyntaxError）。

### 1.6 命中率（用户指定样本）

冷门日文 3 首（本地曲库文件名，`E:\WorkSpace\LXMusic\localmusic`）：

| 本地文件（stem） | 结构化 | `q=` | 结果 |
|---|---|---|---|
| `となりっこいなかっこ (乡间邻人日常)` | `track_name=となりっこいなかっこ&artist_name=佐仓绫音` → 200 / **0 条** | 200 / **0 条** | ❌ 未命中 |
| `雪のエルフィンリート`（含 `～Never ending love song～`） | `track_name=…` → 200 / **0 条** | 200 / **0 条** | ❌ 未命中 |
| `さいきょうのあそび` | `track_name=…&artist_name=小岩井ことり` → 200 / **0 条** | 200 / **0 条** | ❌ 未命中 |

主流中日文曲目（3 首指定 + 1 首补充）：

| 查询 | 结构性 | 带时间轴 | 结果 |
|---|---|---|---|
| 夜に駆ける / YOASOBI | 20 条 | 18 条 | ✅ 命中（首条 259s，与常见版本一致） |
| 打上花火 / DAOKO×米津玄師 | 20 条 | 20 条 | ✅ 命中（首条 289s） |
| 晴天 / 周杰伦 | 20 条 | 20 条 | ✅ 命中（首条 270s，`hasWordSync=true`） |
| 富士山下 / 陈奕迅 | 20 条 | 19 条 | ✅ 命中（首条 259s） |

→ **冷门 3/3 全空，主流 3/3 全中**，与设计文档「LRCLIB 对冷门 ACG/galgame 命中率低」的判断一致；QQ 源是这批曲目的唯一希望（见 §2.6）。

---

## 2. QQ 音乐（非官方接口）

### 2.1 搜索：`client_search_cp` ✅ 可用

完整请求（可直接照抄）：

```
GET https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=10&p=1&w=%E6%89%93%E4%B8%8A%E8%8A%B1%E7%81%AB&cr=1&g_tk=5381
Headers: 无（实测 UA / Referer / Cookie 全都不需要）
→ HTTP 200, Content-Type: application/x-javascript;charset=utf-8, ~10KB
```

实测对照：

| 组合 | 状态 | 结果 |
|---|---|---|
| 无 UA / 无 Referer | 200 | `code:0`，`totalnum:600`，10 条，**与带头完全一致（10057 字节）** |
| UA(Chrome120) + `Referer: https://y.qq.com/` | 200 | 同上，10057 字节 |
| + 空 Cookie（`uin=; qqmusic_key=; qm_keyst=`） | 200 | 同上，10057 字节 |
| 去掉 `cr` 和 `g_tk` | 200 | 同结构，3226 字节（`n=3`） |
| 去掉 `format=json` | 200 | **JSONP**：`callback({"code":0,...})` ← 所以 `format=json` 是必需项 |

响应结构（`format=json`）：

```json
{"code":0,"data":{"keyword":"打上花火","song":{"curnum":10,"curpage":1,"totalnum":600,"list":[
  {"songmid":"001p3V4c0PQdmd","songid":203636496,"media_mid":"002tZbsn0EH3En",
   "songname":"打上花火","singer":[{"id":..,"mid":"..","name":"Daoko"},{"name":"米津玄師"}],
   "albumname":"打上花火 (通常盤)","albummid":"000bXwur3SISKP","albumid":2195531,
   "interval":289,"pure":3,"isonly":0,"pay":{"payplay":1},
   "lyric":"《烟花》动画电影主题曲","stream":…,"size128":…,"preview":…}
]}}}
```

字段说明（与本功能相关）：

| 字段 | 用途 | 实测注意 |
|---|---|---|
| `data.song.list[].songmid` | 取歌词的唯一键 | 12 位字符串，如 `001p3V4c0PQdmd` |
| `songid` | 数字 id | `musicu` 的 `GetPlayLyricInfo` 要 `songID`+`songMID` |
| `songname` / `singer[].name` / `albumname` | 候选展示 + 打分 | 歌手是数组，多歌手要 `join('/')`；`albumname` 可能为空字符串 |
| `interval` | 时长（秒，整数） | 与本地标签时长比对打分用 |
| `lyric` | **不是歌词** | 是「《烟花》动画电影主题曲」这类简介文字，别误用 |
| `pure` | 疑似「纯音乐/伴奏」标记 | **不可靠**：样本里普通曲目 `pure=3`、`纯音乐` 曲目 `pure=9`，但也有一条普通 cover 是 `9` → 只能作弱提示 |
| `pay.payplay` | 是否付费可播 | 与歌词无关（实测 `payplay=1` 的歌照样拿到歌词） |
| `totalnum` | 总数 | 实测恒 ≤600（`600` 即为上限），`n` 最大按接口默认 10 |

`n`/`p` 分页有效（`n=3` 返回 3 条、`n=5` 返回 5 条，`curnum` 随之变化）。

### 2.2 搜索：`musicu.fcg` ❌ 未登录不可用

```
GET https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&data=<urlencode(JSON)>
data={"comm":{"ct":24,"cv":0},"req":{"module":"music.search.SearchCgiService",
      "method":"DoSearchForQQMusicDesktop",
      "param":{"num_per_page":10,"page_num":1,"query":"打上花火","search_type":0}}}
```

实测（带头 / 不带头各 1 次）：`HTTP 200`，`code:0`，但 `data.body.song.list` 为**空数组**，`meta.perpage=10`、`estimate_sum` 为异常值（`3840` / `139882631402488`）。

→ 该模块在无登录态（缺 `uin`/`qqmusic_key`/`qm_keyst`）时返回**空列表而非报错**，静默不可用。**不要用 `musicu` 做搜索**，用 `client_search_cp`。

### 2.3 歌词：`fcg_query_lyric_new.fcg` ✅ 可用（必须带 Referer）

完整请求（可直接照抄，`nobase64=1` 版本）：

```
GET https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=001p3V4c0PQdmd&format=json&nobase64=1&g_tk=5381
Headers:
  User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36
  Referer: https://y.qq.com/
→ HTTP 200, Content-Type: text/html;charset=utf-8 （body 其实是 JSON，别信这个头）
   {"retcode":0,"code":0,"subcode":0,
    "lyric":"[ti:打上花火 (《烟花》动画电影主题曲)]\n[ar:DAOKO (ダヲコ)/米津玄師 (よねづ けんし)]\n[al:THANK YOU BLUE]\n[by:]\n…",
    "trans":""}
```

头部/参数敏感性实测（每次都只发 1 次）：

| 组合 | 状态 | body | 判定 |
|---|---|---|---|
| 无 UA、无 Referer | 200 | `{"retcode":-1310,"code":-1310,"subcode":-1310}` | ❌ 缺 Referer |
| UA(Chrome) + Referer | 200 | `code:0` + `lyric`（3288 字节，base64） | ✅ |
| 有 UA，**无 Referer** | 200 | `-1310` | → **Referer 是硬要求** |
| `Referer: https://example.com/` | 200 | `-1310` | → Referer 必须是 `y.qq.com` 域 |
| `Referer: https://y.qq.com`（无尾斜杠） | 200 | `code:0` | ✅ 尾斜杠可有可无 |
| 有 Referer，**无 UA** | 200 | `code:0` | ✅ UA 非必需 |
| `User-Agent: okhttp/4.9.2` + Referer | 200 | `code:0` | ✅ UA 不谈内容（移动端默认 UA 可用） |
| 去掉 `g_tk` | 200 | `code:0` | ✅ `g_tk=5381` 非必需（保留无害） |
| `nobase64=1` | 200 | 明文 LRC（1501 字节，真换行） | ✅ **推荐** |
| 不传 `format=json`（`callback=cb`） | 200 | `cb({...})` JSONP | → `format=json` 必需 |
| 伪造 songmid | 200 | `{"retcode":1101,"code":1101,"subcode":1101}` | 曲目不存在 |
| 该曲无歌词（`さいきょうのあそび` 本家 `0005Y4QZ3Pcs79`） | 200 | `{"retcode":-1901,"code":-1901,"subcode":-1901}` | 暂无歌词 |

**HTTP 状态恒为 200**，错误全部在 `retcode/code/subcode` 里。→ 判断成功必须用 `code === 0 && typeof lyric === 'string' && lyric.length > 0`，不能看状态码。

### 2.4 base64 与 HTML 实体处理

- 默认（`nobase64=0`）`lyric` 是 **base64**：`Buffer.from(b, 'base64').toString('utf8')` 解码即 LRC 文本；实测解码长度 1384 字符 / 57 个时间标签，与 `nobase64=1` 返回的 1384 字符**完全等价**。
- **HTML 实体：本次 7 首样本（含中日文、纯音乐、无专辑）解码后均未出现任何 `&#\d+;` / `&quot;` / `&amp;` / `&apos;` 实体**（正则扫描 base64 原文与解码文本都为 0 命中）。历史上该接口曾返回过 HTML 实体化的 LRC，属版本差异 → **仍建议在解码后做一次 `unescape`**（`&amp; &lt; &gt; &quot; &#39; &#NN;`），成本为 0、可防旧版本/个别曲目。
- **推荐用 `nobase64=1`**：少一步解码、少一个错点；移动端（RN）没有 `Buffer`，这一条直接免掉 base64 依赖（不用新增 `base64-js`）。若走 base64，RN 侧可用 `global.atob`（RN ≥0.72）或自行实现，注意 UTF-8 多字节。
- `trans`（翻译）实测恒为空字符串（打上花火 / 夜に駆ける / 晴天 全部空）→ 一期不需要，设计文档也已把翻译列为非目标。

### 2.5 备用歌词接口：`musicu` `GetPlayLyricInfo`（可用，但不必要）

```
POST https://u.y.qq.com/cgi-bin/musicu.fcg
Headers: Referer: https://y.qq.com/, Content-Type: application/json, UA 任意
Body: {"comm":{"ct":24,"cv":0},"req":{"module":"music.musichallSong.PlayLyricInfo",
       "method":"GetPlayLyricInfo","param":{"songMID":"001p3V4c0PQdmd","songID":203636496,"format":1}}}
→ 200 {"code":0,"req":{"code":0,"data":{"lyric":"<base64>","trans":"","qrc":"…","lrc_t":"…", …}}}
```

实测可行（返回同样歌词），但需要 `songID`（搜索可一并拿到）。它额外提供 `qrc`（逐字歌词）与 `trans_t`，一期都用不上；**优先用 `fcg_query_lyric_new.fcg`**（GET、参数少、无需 songID）。

### 2.6 命中率（同一批样本）

| 样本 | QQ 搜索（关键词） | 首个候选歌词 | 结论 |
|---|---|---|---|
| となりっこいなかっこ (乡间邻人日常) | `totalnum=4`；#0 `のんのんびより りぴーと スペシャルCD6` 240s | ✅ `code:0`，79 个时间标签，1516 字符 | **LRCLIB 全空、QQ 命中** |
| 同上（本地是 `(Off Vocal)` 版） | 搜 `乡间邻人日常` 的第 2 条正是 `となりっこいなかっこ (Off Vocal)`（mid `0018HiPB3y9Ffs`） | ✅ 79 个时间标签（与唱版同一份歌词） | 伴奏版本能对上；歌词是唱版内容 |
| 雪のエルフィンリート | `totalnum=19`；#0 `桃園にな / ASTRAL ARIA` 390s | ✅ 70 个时间标签 | **QQ 命中** |
| 同上 `White Eternity ver.`（Ceui） | #1/#2 | ✅ 34 个时间标签（`[al:]` 为空） | 多版本都能出词 |
| さいきょうのあそび | `totalnum=35`；#0 本家 `0005Y4QZ3Pcs79` | ❌ `code:-1901`（暂无歌词） | **代码要回退下一个候选** |
| 同上 #1 `(纯音乐)` `003eOUlZ3V3lYb` | — | ⚠️ `code:0`，561 字符，**0 个时间标签**，内容是「作词 : ZAQ / 作曲 : ZAQ」纯文本 | 无时间轴 → 应用前须二次确认 |
| 打上花火 | `totalnum=600` | ✅ `code:0`，57 个时间标签 | 命中 |
| 夜に駆ける | `totalnum=600`；#0 `YOASOBI (ヨアソビ)` 261s | ✅ `code:0`，69 个时间标签 | 命中（261s 与常见 262s 差 1s） |
| 晴天 周杰伦 | `totalnum=600`；#0 `叶惠美` 269s | ✅ `code:0`，63 个时间标签 | 命中 |

**关键差异：LRCLIB 3 首冷门 0 命中，QQ 3 首冷门 3 命中（但其中 1 首要换候选、1 首有时间轴问题）**。这直接支撑「QQ 作为实验性源」的定位，也说明**候选列表必须多源合并**而不是「取第一」。

### 2.7 QQ 的坑（必须写进实现）

1. **纯音乐返回版权占位文本当歌词**：`打上花火 (钢琴版|纯音乐)`（mid `002J7vpa4A2X3k`）→ `code:0`，`lyric` 解码为 `未经许可,不得翻唱或使用`。**必须**在拿到歌词后校验：① 有 `[mm:ss]` 时间标签；② 字符数 ≥ 20；③ 不含 `未经许可|不得翻唱|纯音乐|暂无歌词|该歌曲` 等占位词。否则判为「无歌词」。
2. **首个候选可能无歌词**（`-1901`）而同曲另一版本有 → 取歌词失败时沿候选列表顺序再试 1–2 个（每源最多 3 次，且计入并发上限）。
3. **无时间轴的纯文本歌词存在**（`作词 : / 作曲 :` 行），按设计文档 §2.5「无时间轴需二次确认」处理；`hasSynced` 判定用「存在 ≥1 个 `[mm:ss]` 或 `[mm:ss.xx]` 标签」。
4. **未知/风控表现是「200 + 错误码」或「200 + 空 lyric」**，不是 403；设计文档 §3.2 写的「403/HTML」在本环境未出现（但保留判断分支无害：`code !== 0` / 解析失败 / 无 `lyric` 一律按失败降级）。
5. **接口非官方**：无文档、无 SLA、随时可能加签/加 Cookie。→ 保持「QQ 失败静默降级、不阻断 LRCLIB」。

---

## 3. 对两端实现的建议（可直接落到 provider）

### 3.1 请求配方（两端一致）

```
LRCLIB（主源）
  UA: LXMusicLocal/<version> (+https://github.com/lyswhut/lx-music-desktop)
  Accept: application/json
  1) GET /api/search?track_name=<name>&artist_name=<singer>[&album_name=<album>]
  2) 0 条时 GET /api/search?q=<name singer>
  3) 仍 0 条时 GET /api/search?q=<cleaned name>
  串行，间隔 ≥250ms；超时 10s；响应上限 2MB；
  先判 res.status：400/404/429/503 走分支，再判 content-type: application/json 才 JSON.parse

QQ（实验源）
  搜索（不需要 Referer/UA，但统一带头更稳）
    GET https://c.y.qq.com/soso/fcgi-bin/client_search_cp
        ?format=json&n=10&p=1&w=<urlencode(kw)>&cr=1&g_tk=5381
  歌词（Referer 是硬要求）
    GET https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg
        ?songmid=<mid>&format=json&nobase64=1&g_tk=5381
    Headers: Referer: https://y.qq.com/  (+ 任意 UA)
  成功判定：code === 0 && lyric 非空 && 含时间标签 && 非占位文本
```

### 3.2 字段映射 → `LyricsCandidate`

| LyricsCandidate | LRCLIB | QQ |
|---|---|---|
| `id` | `String(id)` | `songmid` |
| `name` | `trackName` | `songname` |
| `singer` | `artistName` | `singer.map(s => s.name).join(' / ')` |
| `albumName` | `albumName`（`"null"` → 空） | `albumname`（可能空串） |
| `durationSec` | `Number(duration)`（可能小数） | `interval`（整数） |
| `hasSynced` | `!!syncedLyrics` | 取词后：`/[\[\d{1,2}:\d{2}]/` 命中数 ≥1 |
| `instrumental` | `instrumental === true`（**不可靠**，见 1.2） | 无可靠字段；用标题命中 `纯音乐|Inst|Off Vocal|カラオケ` + 取词结果推断 |
| 歌词正文 | 搜索响应里就有，无需二次请求 | 需 `fcg_query_lyric_new` 二次请求（选中时再取，别预取 10 条） |

### 3.3 评分补充建议（相对设计文档 §2.4 的两处实测修正）

1. **标题里的 `(inst)` / `(Inst_)` / `(Off Vocal)` / `(纯音乐)` 是强负信号**，不能只靠 `instrumental` 字段：LRCLIB 的 `YOASOBI 夜に駆ける(inst)` 标的 `instrumental=false`；QQ 也没有可靠标记。建议：候选名命中上述关键词时 `titleScore *= 0.6`（或直接给 `疑似纯音乐` 标签而非降分，按产品决定）。
2. **`duration` 差异阈值**：实测同曲不同版本真实跨度 259/261/262/275/289/293s。设计文档的「≤2s→1.0 / ≤5s→0.8 / ≤10s→0.5」对 275 vs 259 会压到 0.1——这是**期望行为**（版本不同），保留即可；但注意 QQ 的 `interval` 是整数、LRCLIB 可能是小数，比较前 `Math.round`。

### 3.4 降级与稳定性

- QQ 任一步失败（`code !== 0`、无 lyric、占位文本、超时、JSON 解析失败、`retcode` 非 0）→ 该源返回 `[]`，记 debug 日志（源、耗时、失败码），**绝不影响 LRCLIB**。
- 遵守 §3.1 的「并发上限 2、整体 15s、AbortSignal 取消」；QQ 侧额外把「取词失败换候选」计入并发。
- 不要缓存歌词到磁盘以外的地方；日志不打印歌词正文（QQ 的 `lyric` 字段尤其要注意别打进 debug 日志）。
- 隐私：只发歌名/歌手/专辑/时长；QQ 请求里**不要**带 `uin`/任何登录 Cookie（实测不需要，带了反而暴露账号）。

### 3.5 预期收益

- 用「LRCLIB + QQ」合并：本地 3 首冷门从 0 → 3 命中（QQ 覆盖），主流曲目两源都有且 LRCLIB 通常更多版本。
- 但冷门样本本身是 `(Inst_)`/`(Off Vocal)` 伴奏版，匹配到的都是唱版歌词 → **UI 上要提示「该曲疑似伴奏/纯音乐，匹配到的歌词可能不匹配」**，这类曲目建议默认不自动应用。

---

## 4. 未验证 / 风险

1. **QQ 长时限流与风控未测**：本次共 ~50 次请求，未出现 429、未出现需 Cookie 的响应。批量曲库（几百首）下的行为未知 → 保守节流（串行 + ≥250ms）并保留一键关闭 QQ 源的开关。
2. **LRCLIB 429 未实际触发**：退避逻辑按官方文档实现（`Retry-After` + ≤30% 抖动 + 最多 2 次），本次无法用真实 429 验证。
3. **QQ 接口无版本契约**：`g_tk`/`cr` 实测非必需，但历史上变化过；两者保留（无害）。
4. **翻译/罗马音**：QQ `trans` 实测恒空，未纳入。
5. **移动端网络环境**（国内运营商、IPv6、代理）未覆盖；`c.y.qq.com` 国内可达性通常好于境外，但仍需真机验证。

---

## 5. 证据文件

| 文件 | 内容 |
|---|---|
| `docs/source/probes/probe-lrclib.mjs` | LRCLIB 首轮：结构化 / `q` / 无 UA / 空参 / `/api/get` / 404 |
| `docs/source/probes/probe-lrclib-detail.mjs` | 详情行 + 10 并发限流探测（已改为只打印元数据，不落盘歌词） |
| `docs/source/probes/probe-lrclib-compact.mjs` | 紧凑对照表（§1.2 数据来源，`lrclib-compact.log`） |
| `docs/source/probes/probe-qq-search.mjs` | QQ 搜索三档 header + `musicu` 搜索（`qq-search.log`） |
| `docs/source/probes/probe-qq-lyric.mjs` | QQ 歌词 base64 / nobase64 / JSONP / `musicu` 取词（`qq-lyric.log`） |
| `docs/source/probes/probe-qq-coverage.mjs` | 6 首样本命中率 + 失败码（`qq-coverage.log`） |
| `docs/source/probes/probe-qq-sensitivity.mjs` | header/参数敏感性 + 实体扫描（`qq-sensitivity.log`） |
| `docs/source/probes/probe-qq-local-samples.mjs` | 本地样本对应曲目的歌词可用性（`qq-local.log`） |
| `docs/source/probes/probe-fixtures.mjs` | 生成 fixtures + `pure/pay` 字段观察 |
| `docs/source/fixtures/lrclib-search-item.sample.json` | LRCLIB 单条结果（歌词截断到 4 行） |
| `docs/source/fixtures/lrclib-get-404.sample.json` | LRCLIB 404 响应体 |
| `docs/source/fixtures/qq-search-item.sample.json` | QQ 搜索单条（裁剪 stream/size 等字段） |
| `docs/source/fixtures/qq-lyric-decoded.sample.lrc` | QQ 歌词解码后前 5 行 |
| `docs/source/fixtures/qq-lyric-response.envelope.json` | QQ 歌词响应信封（base64 截断 80 字符） |
| `docs/source/fixtures/qq-lyric-edge-cases.json` | `-1901` / 占位文本 / `1101` 三个边界信封 |

> 所有 fixtures 只保留 3–5 行歌词，不含完整歌词文本；`*.log` 为原始探测输出（含少量歌词片段，同属截断范围，勿外传）。
