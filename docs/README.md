# LX Music 文档

这里维护 LX Music 单仓库内的双端设计、交接和验收资料。代码位于 [桌面端](../lx-music-desktop/)和 [Android 端](../lx-music-mobile/)。仓库结构和开发命令见 [项目首页](../README.md)。

## 当前使用与维护

- [桌面端批量处理与标签修复](design/批量处理与标签修复.md)说明只读扫描、分析记录、FLAC 修复与撤销及后续同步设计。
- 同步设置见 [Android 常见问题](../lx-music-mobile/FAQ.md)和[桌面端常见问题](../lx-music-desktop/FAQ.md)。遇到断连、播放卡住或导入失败时，按 [Android 日志指南](qa/用户排查操作指南.md) 收集信息。
- [本地音乐文件同步设计](design/本地音乐文件同步-设计.md)说明当前协议、扫描、路径匹配和删除规则。最近的真机测试结果和未覆盖范围见[同步回归记录](codex/README.md)。
- [项目结构与关键数据流](codex/architecture.md) 用于定位两端实现和同步契约。
- [复跑手册](qa/verify.md) 收录两端业务测试、构建和共享探针的运行入口。
- [单曲音量调整设计](design/单曲音量调整设计方案.md)记录 Android 端的方案。

## 历史记录与研究资料

阶段交接、评审及验收报告保留当时的实现、命令和测试范围。查当前行为请先看上面的维护文档。复测时保留原记录，另记复测日期、环境和结果。

- [归档索引](archive/README.md) 汇总阶段交接、历次评审、验收结果和真机排查记录。
- 阶段设计保留在原位置，包括[批量补全](phase6-batch-match-design.md)和[伴生文件同步](phase6-sync-sidecar-design.md)。
- [测试探针](qa/tests/)和[原始证据](qa/evidence/)保留原有目录结构，方便复跑和核对历史结果。
- [source/](source/) 保存数据源和歌词格式研究、样例及相关脚本。
