# 二期逐字歌词源勘察：QRC / KRC / YRC → LX `lxlyric`

> 勘察日期：2026-11-12（Asia/Shanghai）｜环境：Windows 11 / Node.js v24.16.0（内置 fetch + zlib，无新增 npm 依赖）｜直连公网、无代理
> 关联：`docs/archive/handoffs/phase2-handoff.md` §2.2、`docs/source/qq-provider.md`、`docs/source/source-notes.md`
> 产出物：本文件 + `probes/*.mjs`（可复跑）+ `probes/*.log`（原始日志）+ `fixtures/`（单测夹具）
> 本目录**只做源勘察与格式验证**，未改动 `lx-music-desktop/` / `lx-music-mobile/` 任何源码。

---

## 0. 结论先行

1. **主源用 QQ QRC，可落地，建议二期只接这一个。** 入口是 `POST https://u.y.qq.com/cgi-bin/musicu.fcg`
   的 `music.musichallSong.PlayLyricInfo / GetPlayLyricInfo`，参数里必须有 `qrc:1` + `crypt:1`。
   返回的是 **hex → 3DES(非标准 S-box) → zlib inflate → XML → `LyricContent="[行start,dur]字(start,dur)…"`**。
2. **酷狗 KRC 技术上更好接（1:1 映射、已有解密代码在仓库里 `src/common/utils/lyricUtils/kg.js`），但和 QQ 是同一份歌词数据**：
   9 首命中样本里两边词级标签数几乎相等（530/530、602/602、295/295…），覆盖集合也几乎相同（各 9/10，同样是 `さいきょうのあそび` 失败）。
   → **加酷狗只带来很小的增量覆盖，却多一套接口 + 一套解密 + 一份合规风险。二期不建议接，留作「QQ 整源失败时的备用开关」。**
3. **网易云 YRC 不建议接**：公开 GET 接口只在 **5/10** 首上返回 `yrc` 字段（老歌/主流曲常常没有，例如周杰伦《晴天》id=186016 就没有），
   且 `format` 与另两家都不同（`[s,d](s,d,0)字`），收益/成本不划算。
4. **`[awlrc:]` 精确格式（已按桌面端代码逐行确认，不是猜的）**：
   正文 + `\n\n` + `[awlrc:lrc:<b64>,awlrc:<b64-lxlyric>]` + `\n`，标签必须**独占一行**。
5. **`lxlyric` 的时间单位 = 毫秒，但不是"随便写毫秒"**：行标签必须 **3 位小数**（`[mm:ss.xxx]`），
   词级 `<start,dur>` 的 `start` 必须 **相对行首**。这两条都用桌面端真实 `line-player` 跑实验证过（§5.1 / §5.2 的实测对照）。

---

## 1. 三源速查

| | QQ QRC（主源） | 酷狗 KRC（备选） | 网易云 YRC（不接） |
|---|---|---|---|
| 逐字数据 | ✅ | ✅ | ⚠️ 时有时无 |
| 命中率（本批 10 首） | **9/10** | **9/10** | 5/10 |
| 接口 | `POST u.y.qq.com/cgi-bin/musicu.fcg` | `GET krcs.kugou.com/search` + `GET lyrics.kugou.com/download` | `GET music.163.com/api/song/lyric` |
| 必要请求头 | **无**（连空头都通） | UA + `Referer: https://www.kugou.com/` | UA + `Referer` + 匿名 Cookie（`os=pc`） |
| 是否需要 songid | 需要 `songID`（搜索直接给） | 需要 `FileHash` + `duration` 才能搜到词 | 需要 `id`（搜索给） |
| 编码/加密 | hex + 3DES-EDE3(非标准 S-box) + zlib | base64 + 去 `krc1` + XOR(16B) + zlib | 明文 |
| 解密难度 | 中（纯 JS 约 250 行，已跑通） | **低**（仓库里已有现成实现） | 无 |
| 形态 | XML 包裹 / 有时是纯文本 | 明文 KRC | 明文 YRC |
| 附带 | `trans`（翻译，样本里全是 `//` 空占位）、`roma`（逐字罗马音） | `[language:]`（含翻译/罗马音 JSON） | `ytlrc` / `yromalrc` |

---

## 2. QQ QRC（主源）

### 2.1 两步请求

```http
# 1) 搜索（一期已用，行为不变）：拿 songmid / songid
GET https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=10&p=1&w=<kw>&cr=1&g_tk=5381

# 2) 逐字歌词（唯一能拿到 QRC 的路子）
POST https://u.y.qq.com/cgi-bin/musicu.fcg
Content-Type: application/json
Body:
{"comm":{"ct":"19","cv":"1859","uin":"0"},
 "req":{"method":"GetPlayLyricInfo","module":"music.musichallSong.PlayLyricInfo",
        "param":{"format":"json","crypt":1,"ct":19,"cv":1873,"interval":0,"lrc_t":0,
                 "qrc":1,"qrc_t":0,"roma":1,"roma_t":0,"songID":<songid>,
                 "trans":1,"trans_t":0,"type":-1}}}
```

**`qrc:1` 和 `crypt:1` 都不能省**：少了 `qrc:1` → 响应里 `data.qrc=0`、`data.lyric` 退化成「base64 的行级 LRC」
（这就是我第一轮踩到的坑，见 `probes/qq-qrc-endpoints.log` A/B 段）；少了 `crypt:1` → 不返回 hex 密文。

### 2.2 请求头敏感性（实测，`probes/qq-failure.log` §2）

| 组合 | 结果 |
|---|---|
| UA + `Referer: https://y.qq.com/` | ✅ `code=0`，`qrc=1`，`lyric` 11600 hex 字符 |
| 只有 UA（无 Referer） | ✅ 同上一模一样 |
| 只有 `Referer`（无 UA） | ✅ |
| `Referer: https://example.com/` | ✅ |
| **全空头**（`{}`） | ✅ |

→ **`musicu` 这条路完全不挑 header**（和一期 `fcg_query_lyric_new` 必须带 `Referer` 形成对比）。
仍建议统一带 `UA + Referer: https://y.qq.com/`（一行代码，省得将来加校验）。

### 2.3 响应形状

```json
{"code":0,"ts":1794491096254,"traceid":"594e580429b693a6",
 "req":{"code":0,"data":{
   "songID":203636496,"qrc":1,"crypt":1,"songType":-1,
   "lyric":"6B3F43A9B333C60F00066FDD48C343B2…",   // 逐字，hex(3DES+zlib)
   "trans":"3997AB90CD761110…",                  // 翻译，hex；样本里解出来全是 "//"
   "roma":"6CE6866EEB60D0A8…",                   // 罗马音，hex；也是逐字的
   "lrc_t":0,"qrc_t":0,"trans_t":0,"roma_t":0,
   "lyric_style":0,"singingAnnotationsLyric":"","hasMultiTrans":0,
   "lt_lyric":"…","lt_lyric_t":0}}}
```

关键：**外层 `code` 和 `req.code` 两级都要判**（伪造 songID 时外层仍 `code=0`，只有 `req.code=10006`）。

### 2.4 解码步骤（4 步，缺一不可）

```
hex 字符串
  → Buffer.from(hex,'hex')                          // 1. 十六进制转字节
  → 3DES-EDE3 / ECB / 无填充，按 8 字节分组原地解密   // 2. 固定密钥 !@#)(*$%123ZXC!@!@#)(NHL
  → zlib.inflate({finishFlush: Z_SYNC_FLUSH})        // 3. 解压（容忍尾部不完整流）
  → UTF-8 文本
```

**⚠️ 不能用 `node:crypto` 的 `des-ede3` / 任何标准 DES 库**：QRC 用的是**非标准 DES 变体**，
`S2[23]=15`（标准 14）、`S4[53]=10`（标准 1）。标准库解出来是乱码。
本仓库历史提交 `cb2798cb`（`src/renderer/utils/musicSdk/tx/qrcDecode.js`，纯 JS 移植自 `qrc_decode.node`）
就是正确实现，`probes/lib-qrc.mjs` 原样保留了它的 S-box 与算法（仅裁剪未用导出）。

解密后是下面两种形状之一，**必须都处理**：

```
(a) XML 包裹（正常歌词 / 罗马音）：
    <?xml version="1.0" encoding="utf-8"?>
    <QrcInfos><QrcHeadInfo SaveTime="289" Version="100"/>
      <LyricInfo LyricCount="1">
        <Lyric_1 LyricType="1" LyricContent="[ti:打上花火…]
    [0,4330]打(0,309)上(309,309)…"/></LyricInfo></QrcInfos>
    → 取 LyricContent 属性值，并把 &#10; &quot; &amp; 之类实体反转义

(b) 纯文本（无 XML 包裹）：两种特例
    · 纯音乐占位：解密出来正好是 "未经许可,不得翻唱或使用"（12 字）
    · 无时间轴歌词：561 字的 "作词 : ZAQ 作曲 : ZAQ …"，没有任何时间标签
```

→ 实现顺序：解密 → 若是 XML 取 `LyricContent`，否则当纯文本 → 再做「占位词 / 无时间轴」过滤。
**只按长度判断不了**：纯音乐的 hex 只有 96 字符，但「无时间轴歌词」的 hex 有 1552 字符（`probes/qq-placeholder.log`）。

### 2.5 QRC 文本格式

```
[行start毫秒,行时长毫秒]字(词start毫秒,词时长毫秒)字(...)…
```

- **词级标签在文字后面**（`字(start,dur)`），这与 KRC/YRC 相反，是最容易写错的地方。
- 词级 `start` 是**绝对毫秒**（等于行 start 起算的全局时间）。
- 每行行时长 ≈ 下一行 start − 本行 start，但**不等于**各词时长之和（常有几十~几百 ms 的空隙）。
- 会带 `[ti:]/[ar:]/[al:]/[by:]/[offset:]` 头，另外还有 `[kana:…]` 这类"假时间轴"标签行：
  **`[kana:]` 行里也混着 `(21507,646)` 形状的数字**，所以切词前必须先确认该行以 `[数字,数字]` 开头，否则会解析出幽灵字。

真实样例（《打上花火》，日文；`fixtures/qq-qrc-dashanghuahuo.decoded.qrc.txt`）：

```
[ti:打上花火 (《烟花》动画电影主题曲)]
[ar:DAOKO (ダヲコ)/米津玄師 (よねづ けんし)]
[al:THANK YOU BLUE]
[by:]
[offset:0]
[0,4330]打(0,309)上(309,309)花(619,309)火(928,154) - (1083,154)DAOKO ((1237,154)ダ(1392,154)ヲ(1547,154)コ(1701,154))…
[4331,1236]词(4331,154)：(4485,154)米(4794,309)津(5103,154)玄(5412,309)師(5716,154)
```

真实样例（《晴天》，华文；`fixtures/qq-qrc-qingtian.decoded.qrc.txt`）：

```
[0,2250]晴(0,160)天(160,160) (320,160)-(480,160) (640,160)周(800,160)杰(960,160)伦(1120,160) (1280,160)((1440,160)Jay(1600,160)…
[2250,2250]词(2250,450)：(2700,450)周(3150,450)杰(3600,450)伦(4050,450)
[29264,3446]故(29264,390)事(29654,392)的(30046,448)小(30494,922)黄(31416,374)花(31790,504)
```

注意空格也是独立 token（` (320,160)`），中文标点也单独计时 → 转换时**不能按空白 trim 掉**，只能整行 trim。

### 2.6 失败码与限流（`probes/qq-failure.log`）

HTTP 状态**恒 200**，错误全在 body：

| 场景 | 表现 | 处理 |
|---|---|---|
| 正常 | `code=0, req.code=0, qrc=1` | — |
| 该曲无歌词 | `code=0, req.code=0, qrc=0, **无 lyric 字段**`（不是 -1901！） | 判为无逐字，降级行级 |
| 伪造 / 非数字 `songID` | `code=0`，**`req.code=10006`**，`qrc=undefined` | 判失败 |
| 纯音乐 | `code=0, req.code=0, qrc=0`，`lyric` 是 96 字符 hex → 解出 `未经许可,不得翻唱或使用` | 解密后再做占位过滤 |
| 一期 `fcg_query_lyric_new` 无 Referer | `code=-1310` | （该接口仍要 Referer） |
| 一期 `fcg` 伪造 songmid | `code=1101` | — |
| 一期 `fcg` 无歌词 | `code=-1901` | — |

限流：连续 12 次 `musicu`（无间隔）+ 连续 8 次 `fcg`（无间隔）→ **全部 200 / `code=0`，无 429、无 `Retry-After`、无任何限流响应头**；
单次耗时 43–55ms（热连接）。批量场景仍建议串行 + 250–500ms 间隔（与一期一致），但**本次没有观察到限流机制**。

---

## 3. 酷狗 KRC（备选，建议暂不接）

### 3.1 请求

```http
# 1) 搜索歌曲（拿 FileHash + 时长）
GET https://songsearch.kugou.com/song_search_v2?keyword=<kw>&page=1&pagesize=5&platform=WebFilter&userid=0&clientver=2000
Headers: UA, Referer: https://www.kugou.com/, x-router: songsearch.kugou.com
→ data.lists[].FileHash / .Duration(秒) / .SongName / .SingerName

# 2) 搜歌词候选
GET https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword=<kw>&duration=<秒>&hash=<FileHash>
→ candidates[].id / .accesskey

# 3) 下载 KRC
GET https://lyrics.kugou.com/download?ver=1&client=pc&id=<id>&accesskey=<key>&fmt=krc&charset=utf8
→ {"status":200,"fmt":"krc","content":"<base64>", …}
```

**`hash` 不能省**：只传 `keyword`（不带 `hash`/`duration`）时 `candidates=0`（实测，同一个关键词带 hash 后立刻返回 20 条）。
`hash` 可以留空吗？留空 + 只带 duration 也拿不到 —— 本批必须先从 `song_search_v2` 取 `FileHash`。

### 3.2 解码（3 步，比 QRC 简单）

```
base64 → 字节
  → 跳过前 4 字节 "krc1"
  → 逐字节 XOR 16 字节密钥 40 47 61 77 5E 32 74 47 51 36 31 2D CE D2 6E 69
  → zlib.inflate
  → UTF-8 文本
```

这套常量与流程仓库里已经有：`lx-music-desktop/src/common/utils/lyricUtils/kg.js`（`decodeKrc`），
本地 `.krc` 外挂歌词走的就是它 → **KRC 是三个源里唯一「零新增解密代码」的**。

### 3.3 KRC 文本格式

```
[行start毫秒,行时长毫秒]<词start毫秒,词时长毫秒,0>字<...>字…
```

- **词级标签在文字前面**，`start` 是**相对行首**（每行第一个词固定 `<0,…>`）。
- 第三位固定 `0`（`kg.js` 里用 `<(\d+,\d+),\d+>` 把它剥掉）。
- 头部标签比 QRC 多：`[ti:][ar:][al:][by:][hash:][total:][offset:0][language:<base64 JSON>]`。
- `[language:]` 里是 base64 的 JSON，含 `type:0`（罗马音）/`type:1`（翻译）的行级内容，**没有**词级信息。

真实样例（`fixtures/kugou-krc-dashanghuahuo.decoded.krc.txt`）：

```
[ti:打上花火 (《烟花》动画电影主题曲)]
[ar:DAOKO (ダヲコ)/米津玄師 (よねづ けんし)]
[offset:0]
[language:eyJjb250ZW50IjogW3sibHlyaWNDb250ZW50IjogW1sidSBjaGkgIiwgImEgZ2UgIi…
[0,4330]<0,309,0>打<309,309,0>上<619,309,0>花<928,154,0>火<1083,154,0> - <1237,154,0>DAOKO (…
[4331,1236]<0,154,0>词<154,154,0>：<309,309,0>米<618,154,0>津<773,309,0>玄<1082,154,0>師
```

**与 QQ 的关系**：同一首《打上花火》两边词级标签都是 **530 个**、时间戳逐个相同（`0,309 / 309,309 / 619,309…`）；
《晴天》602/602、《Blinding Lights》295/295 —— 说明两家拿的是**同一份上游逐字数据**。
差异只在行切分（如《夜に駆ける》QQ 69 行 / 酷狗 88 行）和少量文本（651 vs 653 字）。

### 3.4 判定

- 稳定、能解、映射 1:1（`<s,d,0>` → `<s,d>`，行标签 `[s,d]` → `[mm:ss.xxx]`）。
- **但增量覆盖≈0**：9 首样本里 QQ 与酷狗命中集合完全相同，失败的那首（`さいきょうのあそび`）两边都失败
  （QQ「无 lyric 字段」，酷狗「无歌词候选」）。
- → **不建议二期接**。若将来 QQ 整源挂掉要做热备，KRC 是**性价比最高的备份**（解密代码已在仓库）。

---

## 4. 网易云 YRC（可选评估结论：不接）

### 4.1 只有老接口给明文 YRC

| 接口 | 结果 |
|---|---|
| `GET /api/song/lyric/v1?id=&lv=-1&…&yv=-1&ytv=-1&yrv=-1` | 有 `yrc` 时是**富 JSON**（见 4.3）；没有就是无 |
| `GET /api/song/lyric?os=pc&id=&lv=-1&kv=-1&tv=-1&yv=-1&ytv=-1&yrv=-1` | ✅ **明文 YRC**（本勘察据此记录格式） |
| `GET /api/song/lyric/v1?..&yv=0..`、`/api/song/lyric/new` | 前者返回富 JSON，后者 `{"code":404,"message":"…"}` |
| 带匿名 Cookie（`os=pc; appver=8.9.75`）vs 不带 | 两者都能通；Cookie 未观察到影响 |

### 4.2 可用性（这是不接的主因）

- 若歌有逐字：`keys` 里多出 `yrc`、`yromalrc`；没有则**根本不出现这两个 key**（不是空串）。
- 10 首样本命中 **5/10**：周杰伦《晴天》(id=186016)、YOASOBI《夜に駆ける》、The Weeknd《Blinding Lights》以外的多首热门**都没有** `yrc`。
- 冷门日文反而有 3/3（其中《雪のエルフィンリート》词标签 813 个，比 QQ 的 433 个还多，数据来源不同）。

### 4.3 YRC 格式

```
[行start毫秒,行时长毫秒](词start毫秒,词时长毫秒,0)字(…)…
```

- **词级标签在文字前面**，`start` 是**绝对毫秒**（`[22180,4550](22180,290,0)拦(22470,320,0)路…`）。
- 第三位固定 `0`。
- `/v1` 返回的 `yrc` 是**混合串**：credit 行是富 JSON `{"t":0,"c":[{"tx":"作词: "},{"tx":"林夕"}]}`，
  正文行才是 `[s,d](s,d,0)字`；`lrc` 字段同款混合（client 会把 JSON 行渲染成"带图的制作人信息"）。
  富 JSON 里的 `c[]` 只有 `tx`，**没有**单独的词级时间，所以拿不到比明文 YRC 更多的东西。
  解析处理：只认 `^\d+,\d+` 开头的行，JSON 行直接跳过即可（`lib-lxlyric.mjs` 已如此）。

真实样例（`fixtures/netease-yrc-fushishanxia.decoded.yrc.txt`，《富士山下》）：

```
[0,1000](0,1000,0) 作词 : 林夕
[1000,1000](1000,1000,0) 作曲 : Christopher Chak
[22180,4550](22180,290,0)拦(22470,320,0)路(22790,270,0)雨(23060,300,0)偏(23360,220,0)似(23580,380,0)雪(23960,370,0)花 (24330,180,0)…
```

---

## 5. `lxlyric` 格式契约（**以代码为准，逐条给依据**）

### 5.1 时间单位：毫秒；但行标签必须 3 位小数

依据 `lx-music-desktop/src/common/utils/lyric-font-player/line-player.js`：

```js
// L5
const msTimeRxp = /\[\d{1,3}(:\d{1,3}){0,2}\.\d{3}]/
// L86
const isMsTime = msTimeRxp.test(this.lyric)              // 整份歌词只判一次
// L111（原文，仅换行排版）
time: parseInt(timeArr[0]) * 60 * 60 * 1000 + parseInt(timeArr[1]) * 60 * 1000 + parseInt(timeArr[2]) * 1000
      + parseInt(isMsTime ? msTime : msTime.padEnd(3, '0')),
```

- 只要**任意一行**是 `\.\d{3}`，整份 `isMsTime=true` → 小数部分被**当毫秒直读**。
- 否则小数部分被 `padEnd(3,'0')` → `.34` 变成 `340`（即"百分秒"语义）。

**实测对照（用真实 line-player 跑，`probes/verify-desktop.log` §4.2）**：

| 输入 | 解析结果 |
|---|---|
| `[00:01.234]` 单独 | 1234ms ✅（毫秒） |
| `[00:02.34]` 单独 | 2340ms ✅（百分秒，补零） |
| `[00:01.234]` + `[00:02.34]` **混在一份里** | 1234ms + **2034ms** ❌（`.34` 被当 34ms 直读） |

→ **铁律：同一份歌词里小数位必须统一。** 我们全部输出 3 位（毫秒），既精确又能表达任意 ms。
→ 也因此**不能**把 `[awlrc:]` 里的 lxlyric 混进正文：正文若用 2 位小数、lxlyric 用 3 位，二者是两份独立字符串分别解析，互不影响（正确）；
把两者拼成一份就会踩上表的坑。

### 5.2 词级 `<start,dur>`：毫秒，且 `start` 相对行首

依据 `font-player.js` L138/L157：`time = parseInt(RegExp.$2)`（时长）＋ `startTime = parseInt(RegExp.$1)`；
`createAnimation(dom, time / this._rate)` 直接把时长当 `Animation.duration`（ms）；
`index.js` L109：`font.play(curTime - this._lines[num].time)` —— 传进去的是**行内已播放时长**。

→ `startTime` 是"相对行首的毫秒"。首词写 0。

上游同一结论：`kg.js` L58 只把 `<a,b,c>` 改成 `<a,b>`（KRC 的 start 本来就是相对行首）；
历史 `tx/lyric.js` 里则显式做了 `<Math.max(start - lineStart, 0), dur>`（因为 QRC 是绝对时间）。

**实测对照（`verify-desktop.log` §4.3）**：写成绝对毫秒 `[00:22.180]<22180,290>拦` → 首词要等到第 22 秒才高亮（等于没有逐字）。

### 5.3 行标签形状与"整份模式"判定

- 行标签 `[mm:ss.xxx]`（上游 `kg.js` L42-54 也是这么生成的：`ms = time % 1000` `padStart(3,'0')`）。
- `index.js` L117：`isLineMode = !/^<\d+,\d+>/.test(lyricLines[0].text)`
  → **只看第一行**。若 lxlyric 的第一行没有词级标签，整份逐字作废（实测 §4.1：`isLineMode=true`）。
  → 我们的输出保证"每一行都有词标签"，所以不会触发；但**如果将来把"空行/前奏行"塞进 lxlyric，会整份降级**。
- `font-player.js` L136：某一行里只要有一个分割段不含 `<a,b>`，**该行**退化为行模式（不崩，但该行无逐字）。

### 5.4 转换规则（空行 / 纯音乐 / 间奏 / 行对齐）

| 情况 | 处理 |
|---|---|
| 头部标签 `[ti:][ar:][al:][by:]` | 只进行级 LRC；**不**进 lxlyric（line-player 会忽略，纯增体积） |
| `[offset:]` | 两处都保留（与上游 `tx/lyric.js` L45-48 一致）；QRC 恒为 `[offset:0]` |
| `[kana:]` / `[language:]` / `[hash:]` 等 | 一律丢弃（`[kana:]` 里混着 `(a,b)` 数字，必须按"行以 `[\d+,\d+]` 开头"严格过滤） |
| 纯文本行（无 `[start,dur]`） | 丢弃 |
| 整行为空 / 只有空白 | 丢弃，不写进 lxlyric 也不写进 LRC |
| **间奏 / 纯音乐** | 源里本来就没有"空行占位"（QRC 57 行全是带词行）；**不自行插入空行**。整首无词级标签 → 不写 `[awlrc:]`，只写行级 |
| 词 token 文本为空 | 丢弃该 token（保留时间轴会让 `<a,b>` 后面没文字，`verifyAwlrc` 的 `.+` 也要求有字） |
| 行内只有空白 | 整行丢弃 |
| 词 `start` < 行 start | 相对值按 **0** 截断（与上游 `Math.max(…, 0)` 一致） |
| 行级 LRC 与逐字行的对齐 | **用同一批行、同一时间标签**（同一 `formatLxTime(line.start)`）。桌面端"行级 ⇄ 逐字"切换时用的正是这两份字符串（`renderer/core/lyric.ts` L168），标签一致才不会跳行 |
| 只有 `lrc:` 没有 `awlrc:` | 允许（纯行级，等价一期现状） |

---

## 6. `[awlrc:]` 精确拼装格式（读代码得出，不是猜）

### 6.1 解析链（`lx-music-desktop/src/renderer/worker/main/music.ts` L32-78）

```js
L57  const tagRxp = /(?:^|\n\s*)\[awlrc:([^\]]+)]/i
L58  const lrcRxp = /^(lrc|awlrc|tlrc|rlrc):([^,]+)$/i
L61  const lrcs = content.trim().split(',')
L67  const data = Buffer.from(result[2], 'base64').toString('utf-8').trim()
L68  if (target.verify(data)) lyricInfo[target.name] = data
L73  let lyric = lrc.replace(tagRxp, (_, p1) => { parsedInfo = parse(p1); return '' }).trim()
L77  return { lyric, ...parsedInfo }
```

由此推出**必须满足的 6 条**：

1. 标签必须**独占一行**（`(?:^|\n\s*)`）；紧跟在正文行末尾（前面没有换行）→ 不会被剥掉，会当成歌词显示。
2. `replace` **不是 global** → 一份 `.lrc` 里**只处理第一个** `[awlrc:]`。
3. payload 是 `[^\]]+` → **不能含 `]`**（base64 字符集安全）。
4. 段间用 `,` 切分，`lrcRxp` 用 `([^,]+)` → **每段的 base64 里不能有逗号**（base64 字符集安全）。
5. key 白名单 `lrc | awlrc | tlrc | rlrc`（大小写不敏感）；`lrc`→`lyric`、`awlrc`→`lxlyric`、`tlrc`→`tlyric`、`rlrc`→`rlyric`。
6. 每段 base64 解码后 `trim()`，再各自过 verify：
   - `awlrc` 段：`/(?:^|\s*)\[\d+:\d+(?:\.\d+)]<\d+,\d+>.+$/m`（**至少要有一行** `[数字:数字]` + `<a,b>` + 非空字符）
   - `lrc|tlrc|rlrc` 段：`/(?:^|\s*)\[\d+:\d+(?:\.\d+)].+$/m`
   - verify 不过 → 该段**静默丢弃**（不会报错）。
7. **`lrc:` 段会覆盖正文**：L77 的展开顺序是 `{lyric, ...parsedInfo}`，`parsedInfo.lyric` 在后 → 生效的是 base64 里那份。
   → 正文（给第三方播放器看）与 `lrc:` 段（给 LX 自己看）**必须是同一份文本**，否则第三方和 LX 显示不一致。

### 6.2 最终文件布局（与上游生产者一致）

上游生产格式在 `lx-music-desktop` 历史提交 `e683034e` 的 `src/renderer/worker/download/lrcTool.ts`：

```ts
// buildAwlyric：顺序固定 lrc, tlrc, rlrc, awlrc；每段都是 base64(utf8(trim(text)))
// buildLyrics ：lrc.trim() + `\n\n` + awlrc + `\n`
```

所以完整文件就是（本仓库已生成真实样本 `fixtures/qq-qrc-dashanghuahuo.full.lrc`）：

```
[ti:打上花火]
[ar:DAOKO (ダヲコ)/米津玄師 (よねづ けんし)]
[al:THANK YOU BLUE]
[offset:0]
[00:00.000]打上花火 - DAOKO (ダヲコ)/米津玄師 (よねづ けんし)
[00:04.331]词：米津玄師
…
[03:42.328]この夜が 続いて欲しかった
                            ← 空行（必须）
[awlrc:lrc:W3RpOuaJk+S4iuiKseeBqyAo44CK5…,awlrc:W29mZnNldDowXQpbMDA6MDA…]
                            ← 结尾一个换行
```

实测（`fixtures/qq-qrc-dashanghuahuo.full.lrc`）：65 行、15433 字节、末行是 `[awlrc:…]`、以 `\n` 结尾、
`awlrc` 那一行 12951 字节、`split(',')` 正好 2 段。

**一段 vs 两段**：单段必须写成 `[awlrc:awlrc:<b64-lxlyric>]`（带 `awlrc:` key 前缀）；裸 `[awlrc:<b64>]` 段会被
`lrcRxp = /^(lrc|awlrc|tlrc|rlrc):([^,]+)$/` 静默丢弃（QA 已实测）。单段可被解析（`lrc` 不覆盖正文，正文继续用 `.lrc` 正文），
但**正文与 lxlyric 必须来自同一源**，否则 `player.isPlayLxlrc` 开关切换时会跳行。**推荐仍写双段**（与上游一致，语义最清楚）。

### 6.3 写盘 → 读盘的编码闭环（已实测，`probes/lrc-encoding.log`）

`src/renderer/utils/music.ts` L122-143 读 `.lrc` 用的是 `jschardet.detect()` + `confidence > 0.8` + `iconv.decode`。
追加 ~13–17KB base64 后是否还能识别成 UTF-8？→ **能**：4 份真实样本 + 1 份合成样本全部 `UTF-8 / 0.99 / 往返一致`；
纯 ASCII 正文 + 日文 lxlyric 的合成样本被识别成 `ascii`，`iconv` 解码后仍与原文一致（base64 本身就是 ASCII）。
GBK 老文件对照也正常（`GB2312 / 0.99`）。**结论：不需要给 `.lrc` 加 BOM**（一期写入就是 UTF-8 无 BOM，继续沿用）。

---

## 7. 覆盖率实测（10 首，`probes/coverage.log` / `fixtures/coverage-summary.json`）

指标为「词级标签数 / 行数 / 正文字数」，✓=拿到逐字。

| # | 曲目（类型） | QQ QRC | 酷狗 KRC | 网易云 YRC |
|---|---|---|---|---|
| 1 | 打上花火 / DAOKO·米津玄師（日系 ACG） | 530 / 57 行 / 665 字 ✓ | 530 / 57 / 665 ✓ | ✗ 无 `yrc` 字段 |
| 2 | 夜に駆ける / YOASOBI（日系） | 724 / 69 / 741 ✓ | 722 / 88 / 738 ✓ | ✗ 无 `yrc` |
| 3 | 晴天 / 周杰伦（华语） | 602 / 63 / 653 ✓ | 602 / 63 / 651 ✓ | ✗ 无 `yrc`（含原版 id=186016 复核） |
| 4 | 富士山下 / 陈奕迅（粤语） | 564 / 72 / 571 ✓ | 565 / 73 / 575 ✓ | **785 / 63 / 1188 ✓** |
| 5 | 成都 / 赵雷（华语民谣） | 479 / 58 / 482 ✓ | 477 / 58 / 482 ✓ | 388 / 57 / 514 ✓ |
| 6 | Blinding Lights / The Weeknd（欧美） | 295 / 49 / 1424 ✓ | 295 / 49 / 1424 ✓ | 307 / 38 / 1434 ✓ |
| 7 | Shape of You / Ed Sheeran（欧美） | 703 / 92 / 2957 ✓ | 676 / 91 / 2932 ✓ | ✗ 无 `yrc` |
| 8 | となりっこいなかっこ（冷门日文） | 521 / 56 / 521 ✓ | 487 / 56 / 489 ✓ | 463 / 30 / 465 ✓ |
| 9 | 雪のエルフィンリート（冷门日文） | 433 / 46 / 481 ✓ | 447 / 46 / 462 ✓ | **813 / 46 / 843 ✓** |
| 10 | さいきょうのあそび（冷门日文） | ✗ 无 `lyric` 字段 | ✗ 无歌词候选 | ✗ 无 `yrc` |
| | **命中** | **9/10** | **9/10** | **5/10** |

补充观察：

- **冷门日文（LRCLIB 0 命中的那批）逐字都有**（除第 10 首三家全无）——一期「LRCLIB 空 → QQ 命中」的结论在逐字层同样成立。
- 网易云有逐字的那两首冷门日文**词标签数明显高于 QQ**（813 vs 433），说明 YRC 是另一份数据源；但整体可用率只有一半。
- 三源都失败的第 10 首，是典型的「小厂/游戏角色歌」，三家都没有时间轴歌词 → 这种只能回退到行级或让用户手选。

---

## 8. 格式对照总表（QRC / KRC / YRC → lxlyric）

| | QQ QRC | 酷狗 KRC | 网易云 YRC | **LX lxlyric（目标）** |
|---|---|---|---|---|
| 行标签 | `[startMs,durMs]` | `[startMs,durMs]` | `[startMs,durMs]` | `[mm:ss.xxx]`（3 位=毫秒） |
| 词标签 | `(start,dur)` | `<start,dur,flag>` | `(start,dur,flag)` | `<start,dur>` |
| 标签位置 | **文字之后** | 文字之前 | 文字之前 | **文字之前** |
| 词 `start` | 绝对毫秒 | **相对行首** | 绝对毫秒 | **相对行首** |
| 第三位 flag | 无 | `0`（丢弃） | `0`（丢弃） | 无 |
| 正文 | XML `LyricContent` 或纯文本 | 明文 | 明文 | 明文 |
| 换算 | `rel = start − 行start` | 直接用 | `rel = start − 行start` | — |

三源 → lxlyric 的换算已经实现在 `probes/lib-lxlyric.mjs`（`parseQrc` / `parseKrc` / `parseYrc` + `toLxlyric` / `toLrc` / `buildAwlrcTag` / `buildLrcFile`），
纯函数、零依赖、可直接搬成 TS。

---

## 9. 推荐方案

### 9.1 源选择
- **主源：QQ QRC**（`musicu GetPlayLyricInfo`，`qrc:1&crypt:1`）。搜索复用一期 QQ 搜索（同一份 `songmid/songid` 候选）。
- **备选：暂不接酷狗**。若要做热备，按「QQ `req.code` 非 0 / 无 `lyric` → 试酷狗」的整源降级顺序，不要逐首交叉（两家数据同源，交叉没意义）。
- **网易云：不接。**

### 9.2 请求与节流
- 头：`User-Agent: <桌面 Chrome UA>` + `Referer: https://y.qq.com/`（`musicu` 实测不挑，但统一带更稳）。
- 串行 + 每次间隔 250–500ms；超时 10s；只对**选中的候选**取逐字（不要预取 10 条）。
- 限流：本次未观察到 429 / `Retry-After`；**仍按被动处理实现**（遇非 200 指数退避，最多 2 次，带 ≤30% 抖动）。
- 并发上限 2、整体 15s `AbortSignal`（沿用一期）。

### 9.3 失败降级（建议顺序）
1. 逐字拿到且转换成功 → 写「行级正文 + `[awlrc:lrc,lxlyric]`」，UI 标「逐字」。
2. 逐字失败（`req.code≠0` / 无 `lyric` / 解密失败 / 无词级标签 / 纯音乐占位）→ **静默降级一期行级**，UI 标「行级」，不报错。
3. 候选级：首个候选无逐字时按候选顺序再试 1–2 个（同曲不同版本常有差异，一期已证明必要）。

### 9.4 缓存
- 按 `(source, songmid/songid)` 缓存「是否有逐字 + 解密结果」到一期现有歌词缓存/DB（`dbService/lyric` 已有 `lxlyric` 字段位），
- **不要**把 hex 密文落盘（体积 2.5~3 倍且需再解密）；落地只存 lxlyric / lrc。
- `.lrc` 文件本身即持久缓存，二次进入走同名文件读取即可（现状）。

### 9.5 合规风险
- 三个源都是**非官方接口**：无文档、无 SLA、可随时加签/加 Cookie/改字段。`musicu` 已要求 `qrc:1&crypt:1` 这类"非公开参数"，历史多次变动（本仓库 `cb2798cb` 就是一例）。
- QRC 解密用的是**固定密钥 + 非标准 DES**，属"绕过客户端保护"的范畴；二期若要发版，建议：
  - 功能默认**关闭**或标注"实验性"，设置里可一键关闭；
  - 不缓存密文、不批量预取、不内置代理；
  - 失败一律静默降级，绝不阻断播放；
  - 文案上避免"官方支持"表述。

### 9.6 落点建议（实现位置）
- 纯逻辑：桌面 `src/common/utils/`（如 `lyricUtils/qrc.ts`）+ 复用已有 `lyricUtils/kg.js` 的 KRC 分支；
- 网络：主进程 `src/main/modules/mediaMatch/providers/qq.ts` 增加「取逐字」方法（与一期同文件，复用 `retry.ts`）；
- 写盘：`mediaMatch/lrcFile.ts` 的 `applyLrc` 不变，只需上层把 `buildLrcText()` 的返回值拼上 `\n\n[awlrc:…]\n`；
- 注意一期 `lrcText.ts` L6 的 `wordTimingRxp = /<[\d:.,]+>/g` 会**剥掉词级标签**——正文用它没问题（我们正文本来就没有标签），
  但**不要**把 lxlyric 喂给它。

---

## 10. 开放问题 / 待确认

1. **`formatLxTime` 的分钟位**：桌面 `line-player` 支持 `h:mm:ss.xxx`（`(:\d{1,3}){0,2}`），
   当前实现输出 `mm:ss.xxx`（>99 分钟会变成 3 位分钟，仍可解析）。是否需要固定 2 位分钟？
2. **QQ `trans` 能否当 tlyric**：样本里 `trans` 全是 `[00:mm.ss]//` 空占位（2 位小数、与 3 位标签不相等），
   `parseExtendedLyric` 又会按标签字符串精确匹配 → 直接塞进 `tlrc:` 会被全部丢弃。要做翻译必须重贴标签 + 过滤 `//`。
   **二期 v1 建议不做翻译/罗马音。**
3. **QQ `roma` 是逐字罗马音**（528 词标签/62 行），理论上可做"逐字罗马音"，但桌面端 extendedLyrics 只做行级渲染
   （`FontPlayer` 里 `lrc.replace(timeRxpAll,'')`），塞进去词标签会被忽略 → 属于另一个需求。
4. **KRC 的 `[language:]`** 里的翻译/罗马音是行级数组，若将来接酷狗可直接用（比 QQ 的 `trans` 干净）。
5. **两次请求的成本**：搜索已拿 `songid`，取逐字只需 1 次 POST；但从「行级」升级到「逐字」是**换接口**，
   一期已有的 `fcg_query_lyric_new` 仍要保留（逐字失败时它就是兜底）。
6. **本次未验证**：IPv6/代理/运营商网络；长期（数百首）批量下的风控；QQ 是否会随登录态（Cookie）改变返回。
7. **`[awlrc:]` 对第三方播放器的兼容**：未知标签行，常见播放器忽略；但个别严格解析器可能报错 → 建议仍按上游放在文件末尾。

---

## 11. 复跑方式（全部 Node 内置能力，无 npm 依赖）

```powershell
cd E:\WorkSpace\LXMusic

# 1) 重建 fixtures（唯一需要联网的夹具脚本：QQ×2 + 酷狗 + 网易云）
node docs/source/wordsync/probes/probe-fixtures.mjs

# 2) 夹具 → lxlyric / 行级 LRC / 完整 .lrc，并检查 3 条不变量
node docs/source/wordsync/probes/convert-qrc-lxlyric.mjs

# 3) 用桌面端真实 line-player 代码验证（含 3 个对照实验）
node docs/source/wordsync/probes/verify-desktop-parse.mjs

# 4) 10 首 × 3 源覆盖率（约 45s，写 fixtures/coverage-summary.json）
node docs/source/wordsync/probes/probe-coverage.mjs

# 5) 单源细节（各自独立，可单独跑）
node docs/source/wordsync/probes/probe-qq-qrc-endpoints.mjs   # QRC 入口矩阵
node docs/source/wordsync/probes/probe-qq-qrc-xml.mjs         # XML 结构解剖
node docs/source/wordsync/probes/probe-qq-qrc-decode.mjs      # 解密 + 中日文样例
node docs/source/wordsync/probes/probe-qq-failure.mjs         # 失败码/头部敏感性/限流
node docs/source/wordsync/probes/probe-qq-placeholder.mjs     # 纯音乐/无时间轴两个边界
node docs/source/wordsync/probes/probe-qq-trans-roma.mjs      # trans/roma 形状
node docs/source/wordsync/probes/probe-kugou-krc.mjs          # KRC 全链路
node docs/source/wordsync/probes/probe-netease-yrc.mjs        # YRC 接口变体
node docs/source/wordsync/probes/probe-netease-yrc-availability.mjs
node docs/source/wordsync/probes/probe-netease-detail.mjs
node docs/source/wordsync/probes/probe-netease-yrc-format.mjs
node docs/source/wordsync/probes/probe-lrc-encoding.mjs       # jschardet 闭环（需桌面 node_modules）
```

> `probe-lrc-encoding.mjs` 会 `require` `lx-music-desktop/node_modules` 里的 `jschardet` / `iconv-lite`（不新增依赖）。

## 12. 文件清单

### probes/
| 文件 | 作用 | 日志 |
|---|---|---|
| `lib-http.mjs` | fetch 封装、日志、header 观测 | — |
| `lib-qrc.mjs` | **QRC 解密**（hex→3DES 非标准→inflate）+ `LyricContent` 提取 | — |
| `lib-lxlyric.mjs` | **纯函数转换库**：`parseQrc/parseKrc/parseYrc` → `toLxlyric/toLrc/stats/buildAwlrcTag/buildLrcFile` | — |
| `probe-fixtures.mjs` | 重建全部 fixtures | `fixtures.log` |
| `convert-qrc-lxlyric.mjs` | 夹具 → 产物 + 3 条不变量 | `convert.log` |
| `verify-desktop-parse.mjs` | 用真实 `line-player` 验证 + 3 个对照实验 | `verify-desktop.log` |
| `probe-qq-qrc-endpoints.mjs` | 哪个 endpoint 真出 QRC（含 `qrc:1` 的坑） | `qq-qrc-endpoints.log` |
| `probe-qq-qrc-xml.mjs` | `lyric_download.fcg` 的 XML/CDATA 结构 | `qq-qrc-xml.log` |
| `probe-qq-qrc-decode.mjs` | 解密 + 中日文样例 + 字段枚举 | `qq-qrc-decode.log` |
| `probe-qq-failure.mjs` | 失败码 / header 敏感性 / 12+8 次连发限流 | `qq-failure.log` |
| `probe-qq-placeholder.mjs` | 纯音乐「96 hex」与无时间轴「1552 hex」两个边界 | `qq-placeholder.log` |
| `probe-qq-trans-roma.mjs` | `trans` 是 `//` 占位、`roma` 是逐字 | `qq-trans-roma.log` |
| `probe-kugou-krc.mjs` | KRC 搜索/下载/解密全链路 | `kugou-krc.log` |
| `probe-netease-yrc.mjs` | YRC 接口变体首轮 | `netease-yrc.log` |
| `probe-netease-detail.mjs` | 逐字段枚举 + 富 JSON 结构 | `netease-detail.log` |
| `probe-netease-yrc-availability.mjs` | 3 首精确匹配的 `yrc` 可用性 | `netease-yrc-availability.log` |
| `probe-netease-yrc-format.mjs` | YRC 绝对/相对判定 + 富 JSON 细查 | `netease-yrc-format.log` |
| `probe-lrc-encoding.mjs` | `jschardet` 读盘闭环 | `lrc-encoding.log` |

### fixtures/（可直接做单测夹具）
| 文件 | 内容 |
|---|---|
| `qq-qrc-dashanghuahuo.raw.hex.txt` / `qq-qrc-qingtian.raw.hex.txt` | **原始响应**（完整 hex 密文，可离线解密，11.6KB / 9.8KB） |
| `qq-qrc-*.envelope.json` | 响应信封（hex 各截断到 200 字符，保留全部字段名与 `qrc/crypt` 标志） |
| `qq-qrc-*.decoded.qrc.txt` | 解密后 QRC 明文（日文《打上花火》/ 华文《晴天》） |
| `qq-lrc-*.line.lrc` | 一期 `fcg_query_lyric_new` 的行级 LRC（**同曲对照**） |
| `kugou-krc-dashanghuahuo.content.b64.txt` / `.decoded.krc.txt` | KRC 原始 base64 + 解密明文（含 `krc1` + `<s,d,0>` 样例） |
| `netease-yrc-fushishanxia.decoded.yrc.txt` + `netease-lrc-fushishanxia.line.lrc` | YRC 明文（`[s,d](s,d,0)`）+ 同曲行级 lrc |
| `qq-qrc-*.line.lrc` / `kugou-krc-*.line.lrc` / `netease-yrc-*.line.lrc` | **转换出的行级 LRC**（3 位小数） |
| `qq-qrc-*.lxlyric.txt` / `kugou-krc-*.lxlyric.txt` / `netease-yrc-*.lxlyric.txt` | **转换出的 lxlyric** |
| `qq-qrc-*.full.lrc` / `kugou-krc-*.full.lrc` / `netease-yrc-*.full.lrc` | **完整 `.lrc` 文件**（正文 + 空行 + `[awlrc:lrc,lxlyric]` + 换行） |
| `coverage/` | 另外 10 首的逐字原文与转换产物（`coverage-{qq,kg,wy}-*.{decoded.*,lxlyric.txt,full.lrc}`） |
| `coverage-summary.json` | 覆盖率原始结果（含失败原因） |

> 所有 fixtures 都是**歌词正文**（非音频、非密文之外的东西）；hex/b64 只保留在少量文件里，日志中不出现完整密文。
