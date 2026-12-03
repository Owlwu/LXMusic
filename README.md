# LX Music

自用的本地音乐播放器。桌面端和 Android 端支持本地播放、歌词和封面匹配，以及在局域网内同步歌单和音乐文件。

| 目录 | 内容 |
| --- | --- |
| [lx-music-desktop](lx-music-desktop/) | Electron 桌面端 |
| [lx-music-mobile](lx-music-mobile/) | React Native Android 端 |
| [docs](docs/) | 双端设计、验收记录和维护文档 |

## 本地开发

Git 操作从 `LXMusic/` 根目录执行，`main` 跟踪私有仓库 [Owlwu/LXMusic](https://github.com/Owlwu/LXMusic)。桌面端和移动端各有自己的依赖、构建命令和产物目录。下面的命令从仓库根目录运行。请先在对应子项目安装依赖。

桌面端和 Android 端的安装包均在具备对应工具链及签名配置的机器上生成。

| 任务 | 命令 |
| --- | --- |
| 桌面端测试 | `npm --prefix lx-music-desktop test` |
| Android 端测试 | `npm --prefix lx-music-mobile test` |
| 桌面端生产构建 | `npm --prefix lx-music-desktop run build` |
| Android 签名 APK（macOS） | `(cd lx-music-mobile/android && ./gradlew assembleRelease)` |
| Android 签名 APK（Windows） | `npm --prefix lx-music-mobile run pack:android` |

环境、签名和产物位置见 [桌面端开发指南](lx-music-desktop/.ai/DEVELOPMENT.md)和 [Android 打包手册](lx-music-mobile/如何打包成可以在android手机上直接安装的安装包操作手册.md)。
