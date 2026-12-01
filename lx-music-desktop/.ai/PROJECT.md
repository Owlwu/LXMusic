# PROJECT.md — LX Music Desktop（纯本地播放器分支）

> 项目概览。开发任务及配套文档见 [代理开发指南](AGENT_GUIDE.md)。

## 这是什么

`lx-music-desktop` 是本仓库的分支版本，已从上游「在线音乐聚合播放器」精简为 **纯本地音乐播放器**：

- 播放本地音频文件（mp3 / flac / ogg / oga / wav / m4a），读取内嵌或同名 `.lrc` 歌词与内嵌/封面文件
- 「我的列表」管理（试听列表、我的收藏、自定义列表、文件夹递归导入、导入导出 `.lxmc`）
- 桌面歌词窗口、均衡器/卷积混响/变速变调、全局快捷键、系统托盘
- 按歌曲匹配在线歌词与封面，也可为当前列表批量补全缺失资源。
- 与 `lx-music-mobile` 的跨端同步：列表 / 不喜欢列表 / **本地音乐文件同步（musicFile）**

**已移除**（不要试图找回，相关文件已删除）：在线音源抓取（kw/kg/tx/wy/mg/xm/bd）、搜索、排行榜、
在线歌单与歌单详情、评论、自定义音源（userApi）、本地 OpenAPI（HTTP+SSE）、内置下载器、自动更新、
`lxmusic://` deeplink 协议、换源/音质切换逻辑与相关设置项。

## 技术栈（据 `package.json`）

| 关注点 | 技术 | 说明 |
| --- | --- | --- |
| 运行时 | Electron `40.9.2` | 多窗口桌面应用 |
| UI | Vue `~3.3.13` + Vue Router `~4.5.1` | 两个 Vue 应用：主窗口 + 桌面歌词窗口 |
| 语言 | TypeScript `5.9.3`（`allowJs: true`） | 无遗留 provider JS；少量 `.js` 工具/composable |
| 数据库 | `better-sqlite3` `^13` | 跑在 Node worker 线程，经 Comlink 暴露 |
| HTTP | `undici` `^7` | 主进程侧通用请求（代理/重试），供在线歌词与封面匹配等功能使用 |
| 音频 | HTMLAudioElement + Web Audio API | EQ/卷积/analyser/变速变调 |
| 构建 | Webpack `^5` | 三个 bundle：main / renderer / renderer-lyric |
| 打包 | `electron-builder` `^26` | Windows 优先，Linux/macOS 次要 |
| 状态 | Vue reactivity（无 Pinia/Vuex） | `src/renderer/store/` |
| i18n | 自研插件 | `src/lang/{zh-cn,zh-tw,en-us,ko-kr}.json` |
| Node | `>= 22`，npm `>= 8.5.2` | `postinstall` 重建原生依赖 |

依赖清单（`dependencies`）：`@simonwep/pickr`、`better-sqlite3`、`bufferutil`、`comlink`、
`electron-log`、`font-list`、`iconv-lite`、`jschardet`、`message2call`、`music-metadata`、
`undici`、`utf-8-validate`、`vue`、`vue-router`、`ws`。

## 入口

| 进程 | 入口 | 作用 |
| --- | --- | --- |
| Main | `src/main/index.ts` | 启动 Electron、注册模块、单实例、DB worker |
| Main 全局初始化 | `src/main/app.ts` | `global.lx`、数据目录、主题、代理、设置初始化 |
| Renderer（主窗口） | `src/renderer/main.ts` | 挂载 `App.vue` |
| Renderer（桌面歌词） | `src/renderer-lyric/main.ts` | 独立的歌词窗口 Vue 应用 |
| Worker（DB） | `src/main/worker/index.ts` | `better-sqlite3` + Comlink |
| 打包产物入口 | `dist/main.js` | `package.json` 的 `main` |

## 目录总览

源码位置与模块职责见 [模块地图](MODULES.md)。

## 平台与打包

- Windows 优先：setup / portable / 7z「绿色版」、`win7` legacy 变体，arch `x64/x86/x86_64/arm64`
- Linux：`appImage deb rpm pacman`；macOS：`dmg`（x64 / arm64）
- Portable：Windows 下若 exe 旁存在 `portable` 目录，用户数据写入该目录（`setUserDataPath`）
- 用户数据目录：`<userData>/LxDatas`（`global.lxDataPath`），SQLite 文件 `lx.data.db`（WAL）

## 相关项目

- 移动端：`../lx-music-mobile`（同一 fork 思路的纯本地播放器，通过 musicFile 同步配对）
- 上游：`https://github.com/lyswhut/lx-music-desktop`（作者 `lyswhut`，Apache-2.0）
