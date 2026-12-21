# LX Music

自用的本地音乐播放器。桌面端和 Android 端支持本地播放、歌词和封面匹配，以及在局域网内同步歌单和音乐文件。

| 目录 | 内容 |
| --- | --- |
| [lx-music-desktop](lx-music-desktop/) | Electron 桌面端 |
| [lx-music-mobile](lx-music-mobile/) | React Native Android 端 |
| [packages/sync-core](packages/sync-core/) | 双端共享的同步规则、协议和分片接收逻辑 |
| [docs](docs/) | 双端设计、验收记录和维护文档 |

## 桌面端批量处理

在「我的列表 → 批量处理」中选择歌单、已选歌曲、全部本地歌曲或文件夹。「标签扫描」离线检查歌曲名、艺术家和专辑名，只预览乱码候选。「歌词与封面」需单独确认，随后会联网补全缺失的伴生文件。

「修复预览」可逐字段确认并写入符合条件的 FLAC。「修复历史」支持单首或整批撤销，文件有后续编辑时拒绝覆盖。修复备份与分析记录独立保存在本机，尚未接入自动同步。

「分析记录」仅在本机保留最近 10 批结果。可标注误报、漏报或候选错误，再导出 JSON。导出文件含文件名和标签，分享前请检查内容。详见[扫描规则与记录格式](docs/design/批量处理与标签修复.md)。

双端安装后可按[手机联调清单](docs/qa/phone-sync-checklist.md)验证同步、切歌和匹配功能。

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
