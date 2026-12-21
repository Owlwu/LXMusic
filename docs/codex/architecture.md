# 项目结构与关键数据流

LX Music 的桌面端和 Android 端用于管理和播放本地音频。用户可以导入文件或目录、管理歌单、读取内嵌或同名歌词与封面，并通过局域网同步列表和音乐文件。在线请求主要用于为本地歌曲查找歌词与封面。

## 桌面端

Electron 42.11.6、Vue 3、TypeScript、Webpack。版本号以 [package.json](../../lx-music-desktop/package.json) 为准。

| 区域 | 入口和职责 |
| --- | --- |
| 主进程 | [src/main/index.ts](../../lx-music-desktop/src/main/index.ts) 初始化全局数据、单实例、应用数据目录及设置，随后注册窗口、匹配和同步等模块 |
| 主渲染进程 | [src/renderer/main.ts](../../lx-music-desktop/src/renderer/main.ts) 启动 Vue、路由、设置、语言包和窗口事件。列表在 [MusicList](../../lx-music-desktop/src/renderer/views/List/MusicList/)，播放在 [core/player](../../lx-music-desktop/src/renderer/core/player/) |
| 桌面歌词 | [main/modules/winLyric](../../lx-music-desktop/src/main/modules/winLyric/) 管理歌词窗口与配置转发，[src/renderer-lyric](../../lx-music-desktop/src/renderer-lyric/) 负责独立窗口的歌词渲染 |
| 数据与进程边界 | [dbService](../../lx-music-desktop/src/main/worker/dbService/) 管理 SQLite 歌单及歌词数据，数据库为应用数据目录下的 `lx.data.db`。渲染进程通过 [ipc.ts](../../lx-music-desktop/src/renderer/utils/ipc.ts) 请求主进程功能，[ipcNames.ts](../../lx-music-desktop/src/common/ipcNames.ts) 定义通道名 |

## 移动端

React Native、React 和 TypeScript。Android 是交付平台，依赖版本见 [移动端 package.json](../../lx-music-mobile/package.json)。

| 区域 | 入口和职责 |
| --- | --- |
| 应用启动 | [index.js](../../lx-music-mobile/index.js) 加载 shim 和 [src/app.ts](../../lx-music-mobile/src/app.ts)，再经 [core/init](../../lx-music-mobile/src/core/init/) 初始化设置、主题、语言、播放器和数据 |
| 页面与状态 | [Mylist](../../lx-music-mobile/src/screens/Home/Views/Mylist/) 负责本地列表页面。业务逻辑放在 [core](../../lx-music-mobile/src/core/)，状态和事件在 [store](../../lx-music-mobile/src/store/) 和 [event](../../lx-music-mobile/src/event/) |
| 播放和诊断 | [plugins/player](../../lx-music-mobile/src/plugins/player/) 对接 Track Player。启动、播放心跳、进度卡死恢复及 JS／原生应答日志从 [app.ts](../../lx-music-mobile/src/app.ts) 接入。设备端模块位于 [Android 原生目录](../../lx-music-mobile/android/app/src/main/java/cn/toside/music/mobile/) |
| 持久化与路径 | [plugins/storage.ts](../../lx-music-mobile/src/plugins/storage.ts) 封装 AsyncStorage，[utils/fs.ts](../../lx-music-mobile/src/utils/fs.ts) 封装文件访问。[localPathCheck.ts](../../lx-music-mobile/src/utils/localPathCheck.ts) 限制伴生文件写回，URI 与应用缓存或私有目录中的媒体副本不能直接走这条写回链路 |

## 歌词和封面

1. 播放时由各自的本地音乐模块解析音频路径、封面和歌词。单曲的歌词来源设置优先于全局设置，并按可用来源回退。桌面端还要关注 SQLite 中的编辑歌词与原始歌词。[桌面本地音乐模块](../../lx-music-desktop/src/renderer/core/music/local.ts) · [移动本地音乐模块](../../lx-music-mobile/src/core/music/local.ts)
2. 手动在线匹配提供候选供用户选取。歌词使用 LRCLIB、QQ 和网易云，网易云候选可携带翻译与罗马音。封面以 QQ 为主、iTunes 为补充。写入后生成同目录同名伴生文件，歌词通常写为 `.lrc`，封面为 `.jpg` 或 `.png`。写回、备份和刷新当前播放内容有各自的业务入口。[桌面歌词匹配](../../lx-music-desktop/src/main/modules/mediaMatch/) · [桌面封面匹配](../../lx-music-desktop/src/main/modules/coverMatch/) · [移动歌词匹配](../../lx-music-mobile/src/core/mediaMatch/) · [移动封面匹配](../../lx-music-mobile/src/core/coverMatch/)
3. 一键补全从当前歌单取本地曲目。先扫描内嵌与外挂的存在状态，再串行补齐缺失项，显示进度和结果。歌词候选允许有限回退，封面失败也有有限回退。桌面保留 IPC 边界，移动端直接调用业务模块。桌面扫描额外识别 `.krc/.KRC`。列表移除歌曲与文件同步删除歌曲各有独立路径，扩展名及备份清理规则需分别核对。[桌面入口](../../lx-music-desktop/src/renderer/views/List/MusicList/useBatchMatch.js) · [桌面批处理](../../lx-music-desktop/src/common/utils/mediaMatch/batch.ts) · [移动批处理](../../lx-music-mobile/src/core/batchMatch/index.ts)

## 局域网同步

列表、不喜欢列表、音乐文件各有同步模块。音乐文件以配置的根目录和相对目录为范围。PC 发起目录比较和执行，PC 可处于连接的服务端或客户端角色。手机提供索引、分片读写和删除 RPC。

```mermaid
flowchart LR
    UI["桌面设置页"] --> Service["桌面同步服务"]
    Service --> Local["桌面索引与文件读写"]
    Service --> Diff["两端索引与上次基线生成清单"]
    Service --> Peer["局域网 RPC"]
    Peer --> Mobile["移动端索引与文件读写"]
```

- 音频按规范化相对路径匹配。同路径音频优先比较大小及首尾各至多 4 KiB 的签名。任一端签名不可用时退回比较大小。只有音频差异才产生同步项。
- 伴生文件跟随音频动作；传输计划只补目标端缺的类型。同步索引覆盖 `.lrc` 和小写 `.jpg/.png`。旧对端缺少 `coverSupport` 时，新桌面跳过封面传输和对端封面删除。
- 桌面执行前会重新扫描并生成动作。同步基线按设备和根目录组合保存，根据已完成动作增量更新。两端共用 [sync-core](../../packages/sync-core/) 的规划、传输类型和分片接收逻辑。变更路径规则、动作模型或能力字段时，需同时检查两端类型、兼容分支和测试。 [桌面服务](../../lx-music-desktop/src/main/modules/sync/musicFile/service.ts) · [共享规划](../../packages/sync-core/diff.ts) · [移动 RPC](../../lx-music-mobile/src/plugins/sync/client/modules/musicFile/) · [基线修复记录](../archive/reviews/deepseek/issues-review.md)

## 后续开发入口

| 目标 | 工作目录与命令 |
| --- | --- |
| 桌面日常开发 | 在 `lx-music-desktop/` 用 `npm run dev` 开发，用 `npm run lint` 和 `npm run build` 验证。包声明 Node ≥22 |
| Android 日常开发 | 在 `lx-music-mobile/` 用 `npm start` 启动 Metro，`npm run dev` 构建并启动 Android 应用。APK 单独用 Gradle 验证 |
| Android 构建环境 | 移动端当前 Gradle 为 8.8，compile SDK 36、target SDK 29；仓库发布环境配置 JDK 17。Windows 的 `npm run pack:android:debug` 和 `npm run pack:android` 分别执行 Debug 和 Release 打包。安装与签名细节见现有手册 |
| 业务回归 | 两端分别执行 `npm test`。环境和探针命令见[复跑手册](../qa/verify.md) |

[桌面脚本](../../lx-music-desktop/package.json) · [移动脚本](../../lx-music-mobile/package.json) · [Android 安装包手册](../../lx-music-mobile/如何打包成可以在android手机上直接安装的安装包操作手册.md)
