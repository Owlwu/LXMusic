# 历史讨论：独立的歌曲获取工具

> 生成时间：2026-11-14 16:35（Asia/Shanghai）
> 本文记录当时的讨论范围与可选方案。
> 关联：LXMusic 现有软件收尾完成（desktop `bb8247fb` / mobile `eb79bbe1`，v2.12.8 / v1.9.5），
> 收尾详情见 `docs/archive/handoffs/phase4-next-round-handoff.md`、`docs/archive/handoffs/post-acceptance-fixes.md`。

---

## 0. 用户原始诉求（2026-11-14）

> 「收尾工作完成后，需要开始做独立于当前软件的下一期工作：获取歌曲。
> 目前初步想法是，使用爬虫，爬取 https://downloads.khinsider.com/ 等网站的指定歌曲。
> 具体方式细节需要和你讨论实现。」

关键词：**独立于当前软件**、**爬虫**、**khinsider 等站点**、**指定歌曲**、**细节先讨论**。
下一轮不要直接大规模写代码，先做可行性勘察 + 方案讨论，达成一致后再实施。

---

## 1. 需要先和用户确认的问题（讨论清单）

### 1.1 范围与目标
1. **独立形态**：新目录/新仓库？建议 `E:\WorkSpace\SongFetcher\`（或用户指定），
   不修改 `lx-music-desktop` / `lx-music-mobile`；是否要开源/私有？
2. **输入方式**：给专辑页 URL？给歌名搜索？给站点账号/收藏夹？批量清单文件（CSV/TXT）？
3. **抓取粒度**：整张专辑 / 指定曲目 / 只要某一首；是否要跳过多碟、BGM、重复曲？
4. **输出目标**：下载到本地目录即可，还是要自动导入 LX Music 的扫描目录并触发重扫？
   （独立工具默认只落盘 + 生成 manifest；导入可作为可选参数。）
5. **站点范围**：只 khinsider，还是同时要其它 OST 站（如 SquidBoard、vgmdb 只索引不下载）？
   先做 1 个站跑通，再抽象多站适配层。

### 1.2 格式与元数据
6. **音频格式/音质**：MP3 320/192/128 与 FLAC 并存时优先级？是否允许降级/只下无损？
7. **命名与目录**：建议 `根目录/<Album Artist - Album (Year)>/NN - Title.ext`，是否接受？
8. **标签**：是否写 ID3v2/Vorbis（标题/艺术家/专辑/轨号/年份/封面）？是否内嵌封面？
9. **附属文件**：是否下载并保存 `cover.jpg`、`album.json`（manifest）、歌词（若站点有）？
10. **重复/增量**：已存在的文件按大小/哈希/轨号跳过？是否支持断点续传（`.part` + rename）？

### 1.3 运行与体验
11. **界面**：CLI（推荐先做）还是桌面 GUI/浏览器扩展？是否要进度条/交互式选择曲目？
12. **平台**：只在 Windows 本机用，还是也要 Linux/macOS？
13. **语言/技术栈**：Node.js + TypeScript（与现有项目一致）还是 Python（生态里已有 khinsider 库）？
14. **代理/网络**：是否需要代理配置？目标站可能被墙/Cloudflare 拦截。
15. **并发与限速**：默认 1–2 并发、请求间隔 1s 是否可接受？失败重试次数/退避策略。

### 1.4 合规与风险（必须确认）
16. **版权/ToS**：khinsider 等站点的 OST 多为受版权保护内容，工具只供用户个人下载其有权获取的内容，
    不内置绕过付费/登录/DRM 的能力，不再分发下载内容；尊重站点 `robots.txt` 与 ToS、限速、不批量压站。
    用户是否确认接受这些约束？
17. **Cloudflare/反爬**：若站点对脚本直接 403（目前实测如此，见 §2），
    是否接受「浏览器自动化（Playwright）通过 JS 挑战」或「用户手动提供页面/ Cookie」等方案？
    （需要讨论合规边界，不建议实现验证码破解。）

---

## 2. 初步可行性勘察（2026-11-14，未深入）

- `https://downloads.khinsider.com/`：从本机普通 HTTP 请求返回 **HTTP 403 + Cloudflare「Just a moment...」**
  JS 挑战页（不是正常 HTML）。说明**纯 `fetch`/`curl` 很可能拿不到页面**。
- `https://downloads.khinsider.com/robots.txt`：可访问，内容为 `User-agent: * Disallow: /unavailable`
  （仅禁止 `/unavailable`，不代表可以无视 ToS/版权）。
- 社区已有若干 khinsider 下载器，可作为「站点结构/请求方式」的参考（**只参考思路，注意许可证与合规**）：
  - `khvgm`（Python，PyPI）：<https://pypi.org/project/khvgm/>
  - `khinsider-downloader`（Git）：<https://codeberg.org/aaronmanning/khinsider-downloader>
  - Go 客户端 `marcus-crane/khinsider`：<https://libraries.io/go/github.com%2Fmarcus-crane%2Fkhinsider>
  - GUI `khid`：<https://vip1.s.codeberg.org/wp0/khid>
- 站点结构（待下一轮用真实可访问页面确认，勿凭记忆写死）：
  - 专辑页通常含曲目表格（曲名、时长、大小、格式）与每首的下载入口；
  - 单曲页/下载页再给实际音频地址；
  - 部分专辑提供整张 ZIP。
  - **下一轮第一件事：用浏览器/Playwright 或用户提供的页面样本，抓一份真实专辑页与单曲页 HTML，
    记录选择器/URL 规则/是否有直链、是否需要 Referer/UA/Cookie。**
- 现有工具生态说明这件事「有人做过」，但也说明反爬/站点改版是长期维护点；方案要把「站点适配层」隔离，
  方便以后换站。

---

## 3. 建议的下一轮流程（讨论 → 勘察 → 设计 → 小步实现）

### Step 0：讨论并锁定 §1 的决策（本轮只产出决策，不写产品代码）
- 明确目标形态（独立 CLI / 后续 GUI）、输入输出、格式优先级、合规边界。
- 产出 `docs/song-acquisition-design.md`（新项目自己的设计文档）。

### Step 1：单站可行性验证（spike，1 个专辑）
- 选 1 张用户指定的 khinsider 专辑，验证：
  - 能否稳定取到专辑页/曲目列表（普通 HTTP vs Playwright vs 用户 Cookie）；
  - 音频直链是否可下载、是否有 Referer/UA 限制、文件大小/格式/码率；
  - 限速下的耗时、失败率。
- 结论：可行则继续；不可行则和用户讨论替代站点/手动辅助方案。

### Step 2：最小 CLI（MVP）
- 输入：专辑 URL（+ 可选曲目筛选、输出目录）。
- 流程：解析专辑 → 展示曲目与格式 → 下载（`.part` + rename、1 并发、重试/退避）→ 元数据/封面 → manifest。
- 不做：多站、GUI、账号、破解验证码、批量搜索。

### Step 3：增量能力
- 断点续传、已存在跳过、失败清单重试、并发/限速配置、日志。
- 多站适配层（若用户确认需要）。

### Step 4：与 LX Music 的衔接（可选）
- 输出到 LX 扫描目录 + 生成标准文件名/标签；或在 LX 侧加「导入新下载目录」。
- 默认解耦，不修改播放器代码。

---

## 4. 建议的数据模型（供讨论，不是最终契约）

```ts
interface AlbumSource { site: 'khinsider' | string; url: string; id?: string }
interface Album {
  title: string
  artists: string[]
  year?: string
  platform?: string
  coverUrl?: string
  tracks: Track[]
  source: AlbumSource
}
interface Track {
  index: number
  disc?: number
  title: string
  durationSec?: number
  formats: Array<{ format: 'mp3' | 'flac'; bitrateKbps?: number; sizeBytes?: number; url?: string }>
  downloadedPath?: string
  status: 'pending' | 'downloading' | 'done' | 'failed' | 'skipped'
}
interface DownloadManifest {
  album: Album
  outputDir: string
  createdAt: string
  toolVersion: string
  files: Array<{ trackIndex: number; path: string; bytes: number; sha256?: string }>
}
```

建议目录布局（可讨论）：

```
<输出根>/<Album Artist> - <Album (Year)>/
  01 - <Title>.flac
  02 - <Title>.mp3
  cover.jpg
  album.json        # manifest（含来源 URL、格式、校验和）
```

---

## 5. 风险与注意

1. **Cloudflare/反爬**：khinsider 当前对普通 HTTP 返回 403 挑战页；这是最大不确定性，需先 spike。
2. **站点改版**：HTML 结构变化会打断解析；适配层 + 选择器集中 + 失败时输出原始 HTML 片段便于修。
3. **版权/ToS**：仅个人使用、不绕过付费/登录/DRM、不公开分发；遵守 robots/限速；用户确认自担责任。
4. **大文件/磁盘**：FLAC 专辑可能数 GB；需要空间检查、`.part` 清理、失败可续。
5. **元数据准确性**：站点信息可能缺失/错误；先以页面为准，必要时提供 `--override` 手工修正。
6. **Windows 路径/非法字符**：文件名清洗（`<>:"/\|?*`、尾部空格/点、长度限制）。
7. **不要污染 LXMusic 仓库**：新项目独立目录/仓库；LXMusic 只做（可选的）扫描目录衔接。

---

## 6. 新会话开始文字（可直接粘贴）

```text
开始 LXMusic 之后的新一期：独立于播放器的「获取歌曲」工具。工作目录 E:\WorkSpace\LXMusic。先读 docs/archive/handoffs/phase5-song-acquisition-handoff.md（本期交接）、docs/archive/handoffs/phase4-next-round-handoff.md（现有软件收尾状态）。

注意：本期先讨论方案、做可行性勘察，不要直接大规模写代码，也不要修改 lx-music-desktop / lx-music-mobile。

我的初步想法：用爬虫从 https://downloads.khinsider.com/ 等站点抓取指定歌曲/专辑。已知该站对普通 HTTP 请求返回 Cloudflare 403 挑战页（见交接文档 §2），需要你评估：
1) 普通 HTTP + HTML 解析、Playwright 浏览器自动化、现有社区 SDK/下载器思路，这三种路线各自的可行性、维护成本和合规边界；
2) 用真实专辑页/单曲页做一次 spike，确认页面结构、音频直链、Referer/UA/Cookie/限速要求；
3) 和我逐条确认交接文档 §1 的问题（独立形态与位置、输入方式、整专辑/单曲、格式与音质优先级、命名/标签/封面、增量/断点续传、CLI/GUI、平台/技术栈、合规约束）。

讨论达成一致后，先产出新项目的设计文档（docs/song-acquisition-design.md），再做最小 CLI MVP：专辑 URL → 曲目列表 → 下载（.part + rename、限速/重试）→ 标签/封面/manifest → 失败清单。默认不修改播放器代码，输出目录可后续与 LX Music 扫描目录衔接。
```

---

## 7. 下一轮入口检查清单

- [ ] 现有软件：`lx-music-desktop` HEAD `bb8247fb`、`lx-music-mobile` HEAD `eb79bbe1`，工作区干净；用户自行 push。
- [ ] 读本文件 + `docs/archive/handoffs/phase4-next-round-handoff.md`；不重跑已完成的功能/QA。
- [ ] 与用户确认 §1 决策后再写代码；spike 结果先落 `docs/`。
- [ ] 新项目目录/仓库位置由用户确认，默认不改 LXMusic 两个仓库。
