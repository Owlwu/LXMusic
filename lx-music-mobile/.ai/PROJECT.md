# PROJECT — LX Music Mobile（纯本地播放器分支）

> 项目概览。开发任务及配套文档见 [代理开发指南](AGENT_GUIDE.md)。

## 这是什么

`lx-music-mobile` 是本仓库的分支版本，已从上游「在线音乐聚合播放器」精简为 **纯本地音乐播放器**：

- 播放手机上的本地音频（mp3 / flac / ogg / oga / wav / m4a），读取内嵌/同名歌词与封面
- 「我的列表」（试听列表、我的收藏、自定义列表）、文件夹/文件导入、导入导出 `.lxmc`
- 播放详情页（歌词滚动、封面、变速/音量）、横竖屏两套布局、桌面歌词（Android 悬浮窗）
- 文件管理器「用其他应用打开」音频 → 直接播放（`file://` / `content://`）
- 按歌曲匹配在线歌词与封面，也可为当前列表批量补全缺失资源。
- 与 `lx-music-desktop` 的跨端同步：列表 / 不喜欢列表 / **本地音乐文件同步（musicFile）**
- 诊断日志体系（`utils/log.ts`、`runtimeLog`、`bootLog`、`stallWatchdog`、`playbackHeartbeat`）

**已移除**（不要找回）：在线音源（kw/kg/tx/wy/mg）、搜索、排行榜、在线歌单与歌单详情、评论、
自定义音源 userApi（JS + 原生 QuickJS 桥 + Android 包）、版本检查/更新弹窗、内置下载、
`lxmusic://` 分享协议、换源/音质切换。

## 技术栈

| 关注点 | 技术 |
| --- | --- |
| 语言 | TypeScript 为主（`src/**` 基本全 TS/TSX），少量历史 `.js`（`request.js`、主题、hooks） |
| UI | React 18.2 + **React Native 0.73.11** |
| 导航 | `react-native-navigation` 7.39.2（原生栈，**不是** react-navigation） |
| 状态 | 自定义单例 store（module singleton + action + hook），**没有 Redux**（`store/Provider` 只剩 Theme context） |
| 事件 | 自研 `Event` 发射器（`src/event/Event.ts`），全局 `state_event` / `app_event` / `list_event` / `dislike_event` |
| 音频 | `react-native-track-player`（fork，`src/plugins/player/`） |
| 持久化 | `@react-native-async-storage/async-storage`（分块 K/V，`plugins/storage`）+ `react-native-fs` / `react-native-file-system` |
| 同步 | HTTP 认证 + WebSocket `message2call` RPC（连接用户自建的 PC 端服务） |
| 原生模块 | Android Java：`crypto`、`cache`、`lyric`、`utils`、`diagnostics` |
| 构建 | Gradle（Android）+ Metro/Babel（`@` → `./src`） |

## 平台

- **Android 6.0+**（minSdk 23，targetSdk 29，compileSdk 36）。唯一支持平台。
- `ios/` 目录存在但不维护；Android 专属能力（悬浮窗、文件系统、原生模块）在 iOS 不可用。视为不支持。

## 入口与启动

- `index.js`（根）→ `./shim` → `./src/app.ts`
- `src/app.ts`：
  1. `config/globalData.ts` 建立 `global.lx` 与事件枢纽，读取字号/窗口尺寸
  2. `navigation/regLaunchedEvent.ts` 监听原生启动事件
  3. 启动时 `core/init/index.ts` 顺序初始化：setting → theme → i18n → 本地媒体 → player service →
     player → 数据 → common state → sync → deeplink，然后 `navigations.pushHomeScreen()`

## 主要目录

源码位置与模块职责见 [模块地图](MODULES.md)。

## 常用命令

运行、构建与校验命令见 [开发与验证](DEVELOPMENT.md)。

## 相关项目

- 桌面端：`../lx-music-desktop`（同一 fork 思路；同步服务端在桌面端实现）
- 上游：`https://github.com/lyswhut/lx-music-mobile`（Apache-2.0）
