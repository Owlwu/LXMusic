# 桌面端专辑封面匹配：数据源勘察与实测（二期）

> 实测日期：2026-11-12（Asia/Shanghai）
> 环境：Windows 11 / Node.js v24.16.0（内置 fetch / undici）/ 国内网络直连、无代理
> 范围：只做数据源勘察，不改 `lx-music-desktop/`、`lx-music-mobile/` 源码，不 commit
> 结论先行：**QQ 音乐做华语/日系主源，iTunes 做欧美主源兼全局回退；Deezer 本网络不可达、不接入；MusicBrainz + CAA 只能作为「海外网络可选源」，不能默认启用。**

---

## 0. TL;DR

| 项 | 结论 |
|---|---|
| 推荐源顺序 | ① QQ 音乐（主源，尤其华语/日系/冷门） ② iTunes Search（回退 + 欧美主源） ③ MusicBrainz+CAA（可选，默认关） ④ Deezer（不接入） |
| 覆盖率（17 首样本） | QQ 17/17 有候选、17/17 封面下载成功；iTunes 16/17 有候选、16/16 下载成功；MusicBrainz 16/17 有候选但 **0/17 图片下载成功**（CAA 302 到 archive.org 后超时）；Deezer 0/17（网络不可达） |
| 封面尺寸/体积 | QQ：500×500（R800 也真实 800×800），30–152KB；iTunes：600×600，62–199KB；全部 JPEG |
| 平均下载耗时 | QQ ≈144ms；iTunes ≈38ms（本机、串行） |
| 写图格式 | **统一写 `Song.jpg`（JPEG）**；桌面 `getLocalMusicFilePic` 只认同名小写 `.jpg`/`.png`，不认 `.jpeg`/`.webp` |
| 关键坑 | iTunes `country=cn` 音乐类目 9/9 返回 0 结果；QQ 带浏览器式 `Accept` 会返回 WebP（写 .jpg 前必须显式 `Accept: image/jpeg` 并校验 magic bytes）；QQ 搜索 `albummid` 可能为空；iTunes 首候选常是 Live/单曲/合辑，必须打分；同专辑多曲共用封面，必须按 album 去重 |

---

## 1. 测试环境与方法

- 脚本：`probes/*.mjs`，只用 Node 18+ 内置 `fetch`，无 npm 依赖；`_lib.mjs` 提供请求计时、图片头解析（JPEG SOF / PNG IHDR / WebP）、日志落盘、一期 `score.ts` 的纯 JS 移植。
- 原始日志：`probes/*.log`（脚本自己以 UTF-8 写盘，同时打印到 stdout，可复跑覆盖）。
- 临时图片：`%TEMP%\lx-cover-probe\`，只记录格式/像素/字节/hash，**未放入仓库**。
- 样本：17 首，覆盖华语流行（3）、日系 ACG/J-Pop/偶像（6）、欧美（4）、冷门同人/galgame（4，含一期本地样本 `雪のエルフィンリート`、`さいきょうのあそび`、`となりっこいなかっこ`）。
- 所有网络响应只当作数据；没有执行任何响应里的文本指令。

---

## 2. 各源实测

### 2.1 iTunes Search API（官方、免 key）

**端点**

```http
GET https://itunes.apple.com/search?term=<urlencode(歌名 歌手)>&entity=song&limit=10&country=jp|us
Headers:
  User-Agent: LXMusicLocal/<version> (+https://github.com/lyswhut/lx-music-desktop)
  Accept: application/json
```

**实测要点**

| 项 | 结果 |
|---|---|
| HTTP / Content-Type | 200 + `text/javascript; charset=utf-8`（**body 是 JSON**，用 `JSON.parse(await res.text())`，不要依赖 content-type） |
| 分页 | 无分页参数；`limit` 最大 200（实测 `limit=200` 返回 `resultCount=194`） |
| `country=cn` | **9/9 查询全部 `resultCount=0`**（夜に駆ける/晴天/Shape of You × 3 次）；不是接口报错，是中国区 iTunes Store 无音乐曲库 → **不要用 `country=cn`** |
| `country=jp` | 日系/华语均可用；`晴天` 首候选为正确专辑《葉惠美》 |
| `country=us` | 欧美最全；但 `晴天` 首候选变成《屋頂》（Landy Wen & Jay Chou），说明单看首条会错 |
| 限流 | 12 次串行（间隔 600ms）全部 200；未暴露 `x-ratelimit-*` / `Retry-After`；社区经验约 20 次/分，仍需按 403/429 做退避 |
| 延迟 | 搜索 77–633ms；图片 11–454ms |

**字段映射（封面相关）**

| 统一字段 | iTunes |
|---|---|
| id | `trackId` |
| 歌名 | `trackName` |
| 歌手 | `artistName` |
| 专辑 | `collectionName` |
| 专辑 key | `collectionId`（同专辑多曲共用） |
| 时长（秒） | `trackTimeMillis / 1000` |
| 封面 URL | `artworkUrl100`，替换 `100x100bb` |
| 是否专辑封面 | 是（Apple artwork 是 release/collection 级；不是歌手头像） |

**artwork URL 规则（实测）**

把 `artworkUrl100` 里的 `100x100bb` 替换为目标规格即可，**无需 key/签名**：

| 规格 | 实际像素 | 体积 | 耗时 |
|---|---|---|---|
| 原始 `100x100bb` | 100×100 | 4.2KB | 72ms |
| `300x300bb` | 300×300 | 21.7KB | 21ms |
| `600x600bb` | 600×600 | 82.3KB | 37ms |
| `1000x1000bb` | 1000×1000 | 225.6KB | 81ms |
| `1200x1200bb` | 1200×1200 | 312.0KB | 44ms |
| `3000x3000bb` | 3000×3000 | 1444.9KB | 454ms |
| `9999x9999bb` | **3000×3000（上限）** | 1444.9KB | 336ms |
| `600x600bb.png` | 600×600 PNG | 539.2KB | 132ms |

- 图片 CDN：`is1-ssl.mzstatic.com`；URL 无 query、无签名、无过期参数。
- 同 URL 间隔 2s 重取 sha1 一致；无 UA/无 Referer 也 200 → 无防盗链。
- 建议目标 **600×600bb**（体积/清晰度平衡）；不要 1200+（1MB 起，本地写图没必要）。

**失败码 / 降级**

- 搜索 HTTP 非 200、`resultCount=0`、JSON 解析失败 → 该源返回空。
- 图片非 200 / 非 `image/jpeg` / magic 不是 JPEG → 丢弃该候选。
- 搜索无「失败码」字段，错误通常是空结果或 403（限流）；按 HTTP 状态处理。

**已知噪音（必须打分）**

- `夜に駆ける` 在 jp store 的首候选是 2024 巡演 Live 版（293s，专辑是 live 专辑）；us store 首候选是《夜に駆ける - Single》。
- `打上花火` 首候选常是 `- Single`；`Bohemian Rhapsody` 首候选可能是电影原声合辑。
- → 候选列表里既有正确专辑也有 Live/单曲/合辑，必须用歌名+歌手+时长+专辑综合打分，不能取第 1 条。

---

### 2.2 QQ 音乐（非官方、免 key，实测最佳覆盖）

**端点**

```http
# 1) 搜索（与一期歌词同接口）
GET https://c.y.qq.com/soso/fcgi-bin/client_search_cp
    ?format=json&n=10&p=1&w=<urlencode(歌名 歌手)>&cr=1&g_tk=5381
Headers: 无强制要求；建议统一带 UA + Referer: https://y.qq.com/
→ 200, application/x-javascript;charset=utf-8, body 是 JSON

# 2) 封面（albummid 来自搜索）
GET https://y.qq.com/music/photo_new/T002R500x500M000<albummid>.jpg
Headers: 无强制要求；写 .jpg 时建议显式 Accept: image/jpeg
```

**实测要点**

| 项 | 结果 |
|---|---|
| 搜索成功判定 | `code === 0 && Array.isArray(data?.song?.list)`；HTTP 恒 200，错误在 `code` |
| 关键字段 | `songname`、`singer[].name`、`albumname`、`albummid`、`interval`（秒） |
| `albummid` | 可能为空字符串（10 条里 0–4 条为空）→ **空则跳过**，无法拼封面 |
| 封面 URL | `T002R500x500M000<albummid>.jpg`，500×500 真图 |
| 尺寸变体 | R150/R300/R500/R800 全部真实像素；**R1000 → 404**；`.png` 路径 → 404 |
| 备用 CDN | `https://y.gtimg.cn/music/photo_new/T002R500x500M000<albummid>.jpg`，字节与 sha1 完全一致 |
| 额外参数 | `?max_age=2592000` 不影响结果（同字节） |
| Referer/UA | 无 header、仅 UA、仅 Referer、UA+Referer、**错误域 Referer** 全部 200 且同 sha1 → **无防盗链** |
| 伪造 albummid | `00000000000000` / `aaaaaaaaaaaaaa` / 空串 → **404**，不会返回占位图 |
| Accept 协商 | 无 Accept（Node fetch 默认 `*/*`）→ JPEG；带浏览器式 `Accept: image/avif,image/webp,...` → **WebP**（55.8KB） |
| 并发 | 6 张 R500 `Promise.all` 全部 200，总耗时 56ms / 227ms（两次） |
| 下载耗时 | 平均 144ms；单张 13–276ms |
| 图片体积 | 30–152KB（R500）；R800 约 360KB（打上花火样本） |

**字段映射**

| 统一字段 | QQ |
|---|---|
| id | `songmid` |
| 歌名 | `songname` |
| 歌手 | `singer.map(s => s.name).join(' / ')` |
| 专辑 | `albumname`（可能空串） |
| 专辑 key | `albummid`（同专辑多曲共用） |
| 时长（秒） | `interval` |
| 封面 URL | `https://y.qq.com/music/photo_new/T002R500x500M000${albummid}.jpg` |
| 是否专辑封面 | 是（albummid 是专辑级 ID） |

**失败码 / 降级**

- 搜索 `code !== 0` 或 `list` 为空 → 该源空；HTTP 状态不可靠。
- `albummid` 为空 → 该候选无封面，过滤掉（但候选本身可保留用于展示）。
- 封面 404 / 非 `image/jpeg` / magic 不是 JPEG → 丢弃。
- 该接口无契约、可能加签/加 Cookie；必须保留「QQ 失败静默降级」并用开关控制。

**验证「是真封面」**

人工看了 4 张：QQ 晴天=《叶惠美》封面、QQ Magia=《THE BEST "Blue"》合辑封面、QQ 雪のエルフィンリート=《ASTRAL ARIA》封面、iTunes 晴天=《葉惠美》封面；都是专辑图，不是歌手头像。注意：**Magia 拿到的是合辑封面，不是单曲封面**；候选列表应同时展示专辑名，让用户判断。

---

### 2.3 MusicBrainz + Cover Art Archive（可选源，仅海外网络可用）

**端点**

```http
GET https://musicbrainz.org/ws/2/recording
    ?query=<urlencode(recording:"歌名" AND artist:"歌手")>&fmt=json&limit=10
Headers:
  User-Agent: <应用名/版本 + 联系方式>   # 必需
  Accept: application/json

# 有 release id 后取封面
GET https://coverartarchive.org/release/<release-mbid>/front-500
Headers: 无强制要求（建议带 UA）
```

**实测要点**

| 项 | 结果 |
|---|---|
| UA | **必需**；无 UA → `403 {"error":"Your requests are being throttled by MusicBrainz because the application you are using has not identified itself..."}` |
| 限流 | 官方 1 req/s；响应带 `x-ratelimit-limit`（实测 400 / 1900，随节点变化）、`x-ratelimit-remaining`、`x-ratelimit-reset` |
| 503 | 很常见；body `{"error":"The MusicBrainz web server is currently busy. Please try again later."}`，`Retry-After: 0`（不是秒数，需自行退避 1–2s） |
| 搜索延迟 | 220ms–3.7s；间隔 1.5s 仍偶发 503；背靠背 2 次实测双双 503 |
| 覆盖率 | 16/17 有候选（`雪のエルフィンリート` 0 条） |
| CAA 有封面 | `front-500` → **307** `Location: https://archive.org/download/mbid-<id>/..._thumb500.jpg` |
| CAA 无封面 | `404` + `text/html`（178B） |
| 本机图片下载 | **0/17 成功**：跟随 307 到 `archive.org` / `ia*.us.archive.org` 后 10–12s connect timeout；CAA 域名本身可达（404 很快） |
| CAA metadata JSON | `/release/<id>` 也是 307 到 `archive.org/download/mbid-<id>/index.json`，同样不可达 |
| 尺寸 | `front-250/500/1200/front` 预期同一条重定向链路；本机只验证了 `front-500` 的 307，正片像素无法验证 |

**结论**

- MusicBrainz 搜索本身可用，但 503 不可预测、1 req/s 严格、release 常缺封面；CAA 正片在**国内网络（archive.org 被阻断/超时）基本不可用**。
- 只建议作为「海外用户/有代理用户」的可选回退，或仅用于补充 release 元数据；**默认不启用**。
- 若启用：串行 1 req/s、UA 带联系方式、503 退避 2s、CAA 图片超时 8s 并快速降级，不要让它拖慢 QQ/iTunes。

---

### 2.4 Deezer（本网络不可达，未完成实测）

```http
GET https://api.deezer.com/search?q=<kw>
→ album.cover_xl（文档称 1000×1000）
```

- `api.deezer.com`、`www.deezer.com`、`/album/302127`、`/2.0/search` 全部 8s connect timeout，0 字节、无 HTTP 状态。
- DNS 结果：`108.160.x.x`（Dropbox 段）、`157.240.12.36`（Facebook 段）、`2a03:2880:...`（Facebook IPv6 段）→ 典型 DNS 投毒，**不是 Deezer 真实 IP**。
- 因此无法确认 `cover_xl` 是否 403/地域限制；只能记录为「网络层不可达」。
- 结论：不接入；如果未来要支持，必须依赖用户代理/自建反代，且不能作为默认源。

---

## 3. 统一候选模型与字段映射

建议新增独立 `cover` provider（与歌词 provider 分离），候选结构：

```ts
type CoverCandidate = {
  source: 'qq' | 'itunes' | 'musicbrainz'
  id: string
  name: string
  singer: string
  albumName: string
  durationSec: number | null
  coverUrl: string            // 直接可下载的原图 URL（不是网页）
  albumKey: string            // 同专辑去重：qq:albummid / itunes:collectionId / mb:releaseId
  widthHint?: number          // 预期像素（QQ 500/800，iTunes 600）
  score: number
}
```

| 统一字段 | QQ | iTunes | MusicBrainz+CAA | Deezer（理论，未验证） |
|---|---|---|---|---|
| id | `songmid` | `trackId` | recording `id` | `id` |
| name | `songname` | `trackName` | `title` | `title` |
| singer | `singer[].name.join(' / ')` | `artistName` | `artist-credit[].name` | `artist.name` |
| albumName | `albumname` | `collectionName` | `releases[].title` | `album.title` |
| durationSec | `interval` | `trackTimeMillis/1000` | `length/1000` | `duration` |
| albumKey | `albummid` | `collectionId` | `releases[].id` | `album.id` |
| coverUrl | `photo_new/T002R500x500M000<albummid>.jpg` | `artworkUrl100`→`600x600bb` | `coverartarchive.org/release/<id>/front-500` | `album.cover_xl` |

---

## 4. 覆盖率实测（17 首）

图例：`score` = 一期 score.ts 同权重算出的 top 候选分；`✓/~/✗/·` = 专辑名精确/部分/不匹配/查询无专辑；`600²/125KB/50ms` = 像素/体积/下载耗时；`timeout` = 连接超时；`404` = 无封面。

| id | 曲目 | 类别 | iTunes store | iTunes (score/album/cover) | QQ (score/album/cover) | MB+CAA (score/album/cover) |
|---|---|---|---|---|---|---|
| zh-1 | 晴天 | 华语流行 | jp | 0.7 ✓ 600²/125KB/50ms | 1 ✗ 500²/80KB/56ms | 0.82 ✗ timeout |
| zh-2 | 富士山下 | 华语流行 | jp | 0.82 ~ 600²/106KB/12ms | 1 ✓ 500²/75KB/44ms | 0.82 ✓ timeout |
| zh-3 | 光年之外 | 华语流行 | jp | 0.625 ~ 600²/69KB/12ms | 0.955 ✓ 500²/30KB/37ms | 0.7686 ✗ 404 |
| jp-1 | 夜に駆ける | 日系 ACG/J-Pop | jp | 1 ✗ 600²/62KB/14ms | 0.88 ✗ 500²/58KB/16ms | 1 ✗ 404 |
| jp-2 | 打上花火 | 日系 ACG | jp | 1 ✗ 600²/120KB/16ms | 0.955 ✗ 500²/152KB/46ms | 1 ✓ timeout |
| jp-3 | Magia | 日系 ACG | jp | 0.9 · 600²/99KB/37ms | 0.855 · 500²/79KB/185ms | 0.9 · 404 |
| jp-4 | 残酷な天使のテーゼ | 日系 ACG | jp | 0.9 · 600²/130KB/50ms | 0.825 · 500²/53KB/212ms | 0.9 · timeout |
| jp-5 | シンクロニシティ | 日系偶像 | jp | 0.9 · 600²/125KB/67ms | 0.825 · 500²/113KB/276ms | 0.9 · timeout |
| jp-6 | なかよし!〇!なかよし! | 日系 ACG(无歌手标签) | jp | 0.75 · 600²/120KB/55ms | 0.75 · 500²/105KB/267ms | 0.675 · 404 |
| en-1 | Shape of You | 欧美流行 | us | 1 ✓ 600²/151KB/16ms | 1 ✗ 500²/66KB/25ms | 1 ✗ timeout |
| en-2 | Blinding Lights | 欧美流行 | us | 1 ✓ 600²/87KB/33ms | 1 ~ 500²/61KB/203ms | 1 ✓ timeout |
| en-3 | Bohemian Rhapsody | 欧美经典 | us | 1 ~ 600²/61KB/11ms | 1 ✗ 500²/43KB/192ms | 1 ✗ timeout |
| en-4 | Rolling in the Deep | 欧美流行 | us | 1 ✓ 600²/71KB/17ms | 0.925 ✗ 500²/31KB/38ms | 1 ✓ 404 |
| ot-1 | 雪のエルフィンリート | 冷门 galgame(本地样本) | jp | — | 0.6 · 500²/104KB/219ms | — |
| ot-2 | さいきょうのあそび | 冷门 ACG(本地样本) | jp | 0.355 · 600²/199KB/96ms | 0.9 · 500²/65KB/198ms | 0.855 · 404 |
| ot-3 | となりっこいなかっこ | 冷门 ACG(本地样本) | jp | 0.1 · 600²/163KB/58ms | 0.825 · 500²/72KB/149ms | 0.6 · timeout |
| ot-4 | Bad Apple!! | 同人(东方) | jp | 0.6 · 600²/180KB/70ms | 0.825 · 500²/119KB/287ms | 0.9 · timeout |

**逐首候选数（raw / 有封面 / 去重专辑）**

| id | iTunes | QQ | MusicBrainz |
|---|---|---|---|
| zh-1 | 10/10/10 | 10/8/7 | 10/7/6 |
| zh-2 | 10/10/9 | 10/8/8 | 10/10/10 |
| zh-3 | 10/10/10 | 10/6/6 | 2/2/2 |
| jp-1 | 10/10/10 | 10/8/8 | 10/10/4 |
| jp-2 | 10/10/8 | 10/7/7 | 1/1/1 |
| jp-3 | 10/10/9 | 10/10/8 | 10/10/10 |
| jp-4 | 10/10/9 | 10/10/10 | 10/10/10 |
| jp-5 | 10/10/4 | 10/10/6 | 5/5/4 |
| jp-6 | 10/10/4 | 10/8/5 | 10/10/5 |
| en-1 | 10/10/10 | 10/9/9 | 10/10/9 |
| en-2 | 7/7/7 | 10/9/8 | 10/8/8 |
| en-3 | 10/10/8 | 10/10/7 | 10/10/10 |
| en-4 | 10/10/10 | 10/8/7 | 10/10/10 |
| ot-1 | 0/0/0 | 10/10/5 | 0/0/0 |
| ot-2 | 10/10/10 | 10/10/9 | 2/2/1 |
| ot-3 | 9/9/6 | 10/10/9 | 2/2/1 |
| ot-4 | 10/10/8 | 10/10/8 | 10/9/8 |

> 「去重专辑」= 按 `collectionId` / `albummid` / `release id` 去重后的数量，直接说明「同专辑多曲共用封面」的普遍性（多数样本 4–10 张不同封面）。
> 失败码：iTunes/QQ 搜索全 200（无失败码）；MB 的失败集中在 CAA 的 404（release 无封面）与 archive.org 连接超时。


**汇总**

| 源 | 搜索命中（有候选） | 封面下载成功 | top 平均分 | 平均下载 | 体积范围 | 格式 |
|---|---|---|---|---|---|---|
| QQ | **17/17** | **17/17** | **0.889** | 144ms | 30–152KB（R500） | JPEG |
| iTunes | 16/17 | 16/16 | 0.791 | 38ms | 62–199KB（600） | JPEG |
| MusicBrainz+CAA | 16/17 | **0/17** | 0.884（仅搜索分） | — | — | —（本机全 timeout/404） |
| Deezer | 0/17（N/A） | 0 | — | — | — | — |

**分档结论**

- 华语 3/3、日系 6/6、欧美 4/4：三源搜索都能命中；冷门 galgame 只有 QQ 命中（iTunes/MB 0）。
- **QQ 是唯一在全部类别都有可下载封面的源**；iTunes 只在冷门 galgame 缺失（这与一期 LRCLIB 对冷门 ACG 的缺失一致）。
- MB 的「搜索命中」不等于「有封面」：top release 大量 404，且正片被 archive.org 阻断。

---

## 5. 候选质量、去重与打分建议

### 5.1 实测暴露的三个问题

1. **首候选不一定是「原专辑」**：iTunes/QQ 的 top 经常是 `- Single`、Live、电影原声、合辑（Magia 拿到《THE BEST "Blue"》而不是《Magia》单曲）。封面本身是合法的专辑图，但和用户期望的「这张专辑的封面」可能不一致。
2. **简繁/别名导致专辑名不匹配**：QQ `叶惠美` vs 本地 `葉惠美`；iTunes `Jay Chou` vs 本地 `周杰伦`。不能把 album 精确匹配当成硬过滤，否则会误杀正确封面。
3. **同专辑多曲共用封面**：一次搜索 10 条里 `uniqueAlbums` 只有 4–10；必须按 `albumKey` 去重，否则候选列表会重复同一张图。

### 5.2 打分公式（复用一期 `score.ts`）

一期现有函数可直接复用：`titleScore`（归一化 + bigram Dice）、`artistScore`、`durationScore`；建议给封面加一个 **album 分**，权重调整为：

```
title    = titleScore(query.name, cand.name)
artist   = artistScore(query.singer, cand.singer)
duration = durationScore(query.durationSec, cand.durationSec)
album    = albumScore(query.albumName, cand.albumName)

score = 0.45*title + 0.30*artist + 0.15*duration + 0.10*album
```

`albumScore` 建议：

| 情况 | 分值 |
|---|---|
| 查询或候选专辑为空 | 0.5（中性，不惩罚） |
| 归一化后完全相等 | 1.0 |
| 互相包含（如 `What's Going On...?` vs `(2nd Edition)`） | 0.7 |
| 不相等 | 0.15（软惩罚，不直接过滤） |
| 简繁差异（`叶惠美` vs `葉惠美`） | 建议先做简繁折叠→1.0；做不到就按 0.5 处理，避免误杀 |

补充规则：

- **版本惩罚**：候选标题命中 `live|remix|tv size|instrumental|off vocal|カラオケ|纯音乐` 且查询本身没有 → `score *= 0.7`（比歌词的 0.5 温和，因为 Live 封面仍是有效图片）。
- **阈值**：`score >= 0.65` 默认预选；`0.5–0.65` 标记「低置信，建议人工确认」；`< 0.5` 默认折叠。实测 iTunes 两首冷门错配为 0.355 / 0.1，能被 0.5 阈值挡住；QQ 全部 ≥0.6。
- **同分排序**：像素更高（600 > 500）→ 源优先级（`en` 用 iTunes，CJK 用 QQ）→ 搜索原始顺序。
- **每个源最多 10 条、合并后最多 30 条**，UI 按分数排序并展示来源/专辑/尺寸。

### 5.3 去重

- **源内**：按 `albumKey`（QQ `albummid` / iTunes `collectionId` / MB `release id`）去重，保留分数最高的曲目；封面 URL 相同的直接合并。
- **跨源**：不建议下载后按图片 hash 去重（多一次下载、收益低）；用 `normalizeKey(albumName) + '|' + normalizeKey(singer)` 做启发式合并，合并后保留高分辨率/高分数那条，并在 UI 标注「QQ / iTunes」来源。
- **同专辑多曲**：候选列表按专辑分组展示（一张封面 + 代表曲目），避免 10 条都是同一张图。

---

## 6. 工程评估

### 6.1 格式、体积、缩放

| 项 | 实测/结论 |
|---|---|
| 格式 | 33 张成功下载的封面全部 JPEG（baseline）；iTunes 也支持 `.png` 变体（600×600 539KB），但无必要 |
| 体积 | R500 30–152KB；600×600 62–199KB；R800 ≈360KB；iTunes 3000×3000 1.45MB（不要用） |
| 桌面读图限制 | `getLocalMusicFilePic` 只做同名 `.jpg`/`.png` 文件存在性检查，**没有像素/体积上限**；实际由 Chromium 解码 |
| 是否需要缩放 | 不需要。600×600 / 500×500 已够列表和播放页；建议目标 ≤800×800、≤500KB。要做缩放需引入图像库（sharp 等），二期不必 |
| 文件名 | 必须是歌曲同目录同名：`Song.jpg`（不是 `Song.cover.jpg`）；扩展名必须**小写**（Linux 桌面大小写敏感，`Song.JPG` 读不到） |
| `.jpeg` / `.webp` | **不支持**：`getLocalMusicFilePic` 只探测 `.jpg` 和 `.png`。QQ 在浏览器式 Accept 下会返回 WebP，直接写成 `.jpg` 会出现「扩展名 jpg、内容 webp」，必须显式 `Accept: image/jpeg` 并用 magic bytes 校验（`FF D8 FF`） |

### 6.2 签名 / 过期 / 防盗链

| 源 | 签名/过期 | 防盗链 |
|---|---|---|
| QQ | 无；URL 由 albummid 决定，长期稳定 | 无（无 header / 错误域 Referer 都 200） |
| iTunes | 无；CDN 纯路径，无 query，2s 重取 sha1 一致 | 无（无 UA/Referer 都 200） |
| CAA | release id 稳定，但 307 到 archive.org，链接可能随 archive 变化 | 无，但 archive.org 在国内容易超时 |
| Deezer | 未验证 | 未验证 |

### 6.3 并发 / 限流

| 源 | 建议 |
|---|---|
| QQ | 搜索串行或 ≤2 并发，间隔 ≥300ms；封面下载可 4–6 并发（实测 6 张全部 200） |
| iTunes | 搜索 ≤2 并发，串行更稳；每次间隔 300–600ms；遇 403/429 退避（未暴露限流头，只能看状态码） |
| MusicBrainz | **严格串行 1 req/s**；503 按 `Retry-After`（常为 0）退避 1–2s；默认关闭 |
| CAA | 图片超时 8s，失败快速降级；不要并发打 archive.org |
| 整体 | 每首歌最多 2 个搜索并发 + 2 个封面下载；总超时 15s；用 `AbortSignal` 取消 |

### 6.4 隐私

- **只发送**：歌名、歌手（可选专辑）。QQ `w`、iTunes `term`、MB `recording/artist` 都是这些字段。
- **不发送**：本地文件路径、文件名、目录、播放历史、账号 Cookie。QQ 不需要 `uin`/`qqmusic_key`，不要带。
- UA：iTunes/QQ 可用 `LXMusicLocal/<version>`；MusicBrainz 要求可识别 UA（建议附项目地址/联系方式）。
- 日志：记录 source/status/耗时/字节/albummid 即可，不打印用户路径；搜索结果里的歌词/简介文本也不要落盘。

---

## 7. 推荐实现方案

### 7.1 源顺序

1. **QQ（主源）**：华语/日系/冷门覆盖最好，17/17 封面成功，500×500 真图，URL 稳定、无签名、无防盗链。
2. **iTunes（回退 + 欧美主源）**：官方、免 key、600×600、CDN 稳；欧美 4/4、华语/日系也高覆盖，但冷门 galgame 缺失，首候选噪音大。
3. **MusicBrainz + CAA（可选，默认关）**：仅海外网络/有代理时启用；CAA 正片在国内容易超时，不要拖慢主流程。
4. **Deezer（不接入）**：本网络不可达，无法验证，不能作为默认源。

实现上建议**并行请求 QQ + iTunes 后合并打分**（每首 2 个搜索请求，可控），而不是「QQ 失败才试 iTunes」——两者候选池互补（华语/日系 QQ 多，欧美 iTunes 专辑更准）。

### 7.2 查询关键词构造

```text
主关键词:   `${name} ${singer}`.trim()          // 歌名 + 歌手
回退 1:     name                               // 歌手写法不一致时（周杰伦 vs Jay Chou）
回退 2:     cleanQueryName(name)               // 复用一期清洗：去括号/后缀/feat.
```

- QQ：`w = 主关键词`；`singer` 为空时只发歌名。
- iTunes：`term = 主关键词`；`country = CJK ? 'jp' : 'us'`；**绝不使用 `cn`**。若 0 结果，换另一个 store 再试一次（jp↔us）。
- MusicBrainz：`recording:"name" AND artist:"singer"`；没有歌手时只发 `recording:"name"`。
- 不要在第一轮就把专辑名拼进关键词（会过度收窄）；专辑只用于打分。

### 7.3 下载与校验

1. 选择候选后，用候选的 `coverUrl` 直接下载（不是网页）。
2. 请求头：
   - QQ：`Accept: image/jpeg`（关键！否则可能拿到 WebP）+ UA + `Referer: https://y.qq.com/`
   - iTunes：UA 即可
   - CAA：UA，`redirect: follow`，超时 8s
3. 校验：HTTP 200 → `content-type` 以 `image/` 开头 → 文件头 magic：
   - JPEG：`FF D8 FF`
   - PNG：`89 50 4E 47`
   - 其他（WebP/GIF/HTML）→ 丢弃
   - 像素 ≥ 300×300（用 JPEG SOF / PNG IHDR 解析）；体积 ≤ 5MB
4. 失败：换同源下一个候选（最多 2 个），再换源；日志记 `source/status/bytes/ms/error`。

### 7.4 写图与备份

- **写 `.jpg`**：`Song.jpg`（与音频同目录、同 stem、小写扩展名）。JPEG 源直接写原字节，不重新编码。
- **原子写**：先写 `Song.jpg.tmp` → `fsync`/close → `rename` 到 `Song.jpg`；失败清理 `.tmp`，绝不破坏原图。
- **已存在同名图**：
  1. UI 先确认（预览新旧图）；
  2. 备份原图：`Song.jpg` → `Song.jpg.bak`；若 `.bak` 已存在 → `Song.jpg.bak.YYYYMMDD-HHmmss`（或 `.bak.1`）；
  3. 备份成功后再 rename 新图；失败则恢复/保留原图。
- **`.jpg` 与 `.png` 同时存在**：桌面按 `.jpg` → `.png` 顺序读取，`.jpg` 永远优先。因此：
  - 推荐统一写 `.jpg`；
  - 若用户选中的是 PNG 源，而目录已有 `.jpg`，写 `.png` 不会生效 → UI 必须提示或强制转 `.jpg`；
  - 写 `.jpg` 时若只有 `.png`，新 `.jpg` 会「遮蔽」旧 `.png`，建议同时提示/备份旧 `.png`（可选）。
- **移动端**：图片不会被现有 musicFile 同步搬运；SAF/content:// 目录写图受限，二期先桌面，移动端仅在真实路径可用时开放。

### 7.5 失败降级

- QQ 失败（`code !== 0`、`albummid` 空、404、非 JPEG）→ 静默降级，不影响 iTunes。
- iTunes 失败/0 结果 → 尝试另一个 store；仍空则该源空。
- MB/CAA 默认关闭；启用时 503/超时 → 直接空，不阻塞 UI。
- 所有源都无结果 → UI 显示「未找到封面」，不写文件。

---

## 8. 开放问题

1. **QQ 非官方接口的长期稳定性/合规性**：一期歌词已接受该风险；封面是否同样接受、是否默认开启/可关闭。
2. **「专辑封面」的定义**：用户要的是原专辑封面，还是单曲/合辑/Live 封面也可以？实测 top 候选经常是单曲/合辑（如 Magia《THE BEST "Blue"》），需要产品明确。
3. **iTunes store 选择**：`cn` 无音乐曲库；CJK 用 `jp`、欧美用 `us` 是实测较优，但同一首歌不同区封面可能不同（Single vs Album），是否需要让用户切换 store。
4. **简繁/别名归一化**：`葉惠美/叶惠美`、`周杰伦/Jay Chou`；是否引入简繁转换表或别名库，还是只依赖标题/歌手模糊分。
5. **Deezer**：需要代理才能验证 `cover_xl`；是否值得为海外用户接入。
6. **CAA**：国内 archive.org 不可达；是否只在海外网络/代理下启用，或只用于取 release 元数据。
7. **写图策略**：已有同名图时默认备份还是跳过；`.jpg`/`.png` 并存时的优先级提示；是否允许写 `.webp`（桌面读不到，不建议）。
8. **是否需要缩放/统一尺寸**：QQ 500、iTunes 600 混用；是否统一到 600/800（需要图像库）。
9. **版权/署名**：封面版权归唱片公司/平台，仅本地个人使用；是否需要在 UI 标注来源。
10. **移动端**：SAF 写图、同名图读取、同步限制；建议二期后置。

---

## 9. 证据文件

| 文件 | 内容 |
|---|---|
| `probes/_lib.mjs` | 公共库：请求计时/日志、JPEG/PNG/WebP 头解析、一期 score.ts 纯 JS 移植 |
| `probes/probe-itunes.mjs` + `probe-itunes.log` | iTunes：store 差异、artwork 尺寸规则、稳定性、header、限流 |
| `probes/probe-qq-cover.mjs` + `probe-qq-cover.log` | QQ：搜索字段、URL 变体、Referer/UA、WebP 协商、伪造 albummid、并发 |
| `probes/probe-musicbrainz.mjs` + `probe-musicbrainz.log` | MB：UA/限流/503、CAA 404、307→archive.org 链路 |
| `probes/probe-deezer.mjs` + `probe-deezer.log` | Deezer：DNS/连通性/TIMEOUT 证据 |
| `probes/probe-coverage.mjs` + `probe-coverage.log` | 17 首覆盖测试、逐首 top 候选/封面下载/打分 |
| `probes/coverage-matrix.json` | 覆盖测试结构化结果（可给开发做夹具/回归） |
| `probes/probe-fixtures.mjs` + `probe-fixtures.log` | 生成 fixtures |
| `fixtures/itunes-search.sample.json` | iTunes 单条搜索结果（裁剪） |
| `fixtures/itunes-artwork-variants.sample.json` | artwork URL 600/1200 变体的真实像素/体积 |
| `fixtures/qq-cover-search.sample.json` | QQ 搜索单条（裁剪 stream/size 等） |
| `fixtures/qq-cover-url-variants.sample.json` | QQ R150/300/500/800/1000 变体结果 |
| `fixtures/musicbrainz-recording.sample.json` | MB recording 搜索结果（裁剪） |
| `fixtures/musicbrainz-caa-release-redirect.sample.json` | CAA metadata 307 → archive.org 证据 |
| `fixtures/musicbrainz-caa-front500-redirect.sample.json` | CAA front-500 307 + archive.org 直连超时 |
| `fixtures/deezer-unreachable.sample.json` | Deezer 不可达证据 |

> 临时图片目录：`%TEMP%\lx-cover-probe\`（系统临时目录，未提交仓库）。
