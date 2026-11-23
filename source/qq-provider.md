# QQ 音乐歌词 provider：请求配方与解析步骤

> 依据：`docs/source/source-notes.md` §2（2026-11-11 实测）。
> 结论：搜索 + 歌词**都可用**，歌词接口**必须**带 `Referer: https://y.qq.com/`；HTTP 状态恒 200，错误看 `code`。
> 本文件可直接给 mobile-dev / desktop-dev 照抄，两端逻辑一致，仅 HTTP 客户端不同。

## 1. 两个请求

```http
# 1) 搜索
GET https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=10&p=1&w=?&cr=1&g_tk=5381
Headers: (无强制要求；建议统一带 UA + Referer: https://y.qq.com/)

# 2) 歌词（songmid 来自搜索）
GET https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=?&format=json&nobase64=1&g_tk=5381
Headers:
  Referer: https://y.qq.com/          # 必需，缺/错域 → {"retcode":-1310}
  User-Agent: <任意，如桌面 Chrome UA>  # 非必需
```

- `w` 用 `encodeURIComponent`（UTF-8）。
- `format=json` 必需（不传返回 `callback({...})` JSONP）。
- `nobase64=1` 必需（否则 `lyric` 是 base64，RN 侧没有 `Buffer`，还多一步解码）。
- `cr=1`、`g_tk=5381` 实测非必需，保留无害。
- 两者都 `text/html;charset=utf-8`（歌词接口）／`application/x-javascript`（搜索），**但 body 是 JSON** → 用 `JSON.parse(await res.text())`，不要 `res.json()` 依赖 content-type。

## 2. 成功判定

```
搜索成功: json.code === 0 && Array.isArray(json.data?.song?.list)
歌词成功: json.code === 0
        && typeof json.lyric === 'string' && json.lyric.length >= 20
        && /\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/.test(json.lyric)   // 有时间轴
        && !/未经许可|不得翻唱|纯音乐|暂无歌词/.test(json.lyric)    // 占位文本
```

已知失败码（全部 HTTP 200）：

| code | 含义 | 处理 |
|---|---|---|
| `-1310` | 缺/错 `Referer` | 视为源不可用，本次降级（正式代码里不该出现） |
| `-1901` | 该曲暂无歌词 | 换下一个候选取词（最多再试 2 个） |
| `1101` | songmid 非法/曲目不存在 | 跳过该候选 |
| `code:0` 但 lyric 是版权占位文本 | 纯音乐 | 标记「纯音乐（无歌词）」，禁止应用 |

## 3. 解析步骤

1. `JSON.parse(text)` → 判 `code`（见 §2）。
2. 搜索：`list.map` → `LyricsCandidate`：
   - `id = songmid`、`name = songname`、`singer = singer.map(s => s.name).join(' / ')`、
     `albumName = albumname || ''`、`durationSec = Number(interval) || null`。
   - `order` 保留接口顺序（相关性排序）。
3. 取词：`nobase64=1` 时 `lyric` 即 LRC 文本；若误用 base64 版本：
   `base64 → utf8 → htmlUnescape`（实体本次样本未出现，仍保留 unescape）。
4. 从 LRC 头部解析 `[ti:]`/`[ar:]`/`[al:]`（QQ 的 `[ar:]` 会带假名，如 `DAOKO (ダヲコ)/米津玄師 (よねづ けんし)`，**不要**用它覆盖候选歌手做展示）。
5. `hasSynced = 时间标签数 > 0`；`instrumental` 由标题关键词 + 占位文本推断。
6. 交给编排层打分（`docs/online-lyrics-match-design.md` §2.4）。

## 4. 伪代码（≤60 行）

```ts
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const TIME_TAG = /\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g
const PLACEHOLDER = /未经许可|不得翻唱|纯音乐|暂无歌词/

async function qqGet(url: string, signal?: AbortSignal) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://y.qq.com/' }, signal })
  const json = JSON.parse(await res.text()) // 可能是 HTML 错误页 → 外层 catch 降级
  return json
}

export const qqProvider: LyricsProvider = {
  id: 'qq',
  async search(q) {
    const kw = [q.name, q.singer].filter(Boolean).join(' ')
    const url = `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?format=json&n=10&p=1` +
      `&w=${encodeURIComponent(kw)}&cr=1&g_tk=5381`
    const json = await qqGet(url, q.signal)
    if (json.code !== 0) return []
    return (json.data?.song?.list ?? []).map(it => ({
      source: 'qq' as const,
      id: String(it.songmid),
      name: String(it.songname ?? ''),
      singer: (it.singer ?? []).map((s: any) => s.name).join(' / '),
      albumName: String(it.albumname ?? ''),
      durationSec: Number(it.interval) || null,
      hasSynced: false,        // 取词后才确定
      instrumental: PLACEHOLDER.test(it.songname ?? '') || /inst|off ?vocal|カラオケ/i.test(it.songname ?? ''),
      score: 0,
    }))
  },
}

export async function qqFetchLyric(songmid: string, signal?: AbortSignal) {
  const url = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(songmid)}` +
    `&format=json&nobase64=1&g_tk=5381`
  const json = await qqGet(url, signal)
  if (json.code !== 0 || typeof json.lyric !== 'string') return null
  const lyric = json.lyric.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  if (lyric.length < 20 || PLACEHOLDER.test(lyric)) return null
  const hasSynced = (lyric.match(TIME_TAG) ?? []).length > 0
  return { lyric, hasSynced }
}
```

## 5. 降级条件（任一命中即本次该源返回空，不阻断 LRCLIB）

- 网络异常 / 超时（建议 10s）/ JSON 解析失败。
- 搜索 `code !== 0` 或返回 `list` 为空。
- 取词 `code !== 0`：先换下一个候选（最多 3 个候选），仍失败则空。
- 歌词为占位文本或字符数 < 20 → 标记纯音乐/无歌词，不算失败。
- 日志只记 `source/耗时/code/候选数`，**不打印 `lyric` 正文**。
