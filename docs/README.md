# LX Music 文档

这里维护 LX Music 单仓库内的双端设计、交接和验收资料。代码位于 [桌面端](../lx-music-desktop/)和 [Android 端](../lx-music-mobile/)。仓库结构和开发命令见 [项目首页](../README.md)。

- [项目结构与关键数据流](codex/architecture.md) 用于定位两端实现和同步契约。
- [复跑手册](codex/deepseek/verify.md) 收录两端业务测试、构建和共享探针的运行入口。
- [阶段记录索引](codex/README.md) 收录历次交接、复核快照与处置结果。
- 阶段设计和历史交接位于本目录，包含 [批量补全](phase6-batch-match-design.md) 和 [伴生文件同步](phase6-sync-sidecar-design.md)。
- [本地音乐文件同步设计](design/本地音乐文件同步-设计.md)记录双端同步契约，[单曲音量调整设计](design/单曲音量调整设计方案.md)记录 Android 端的方案。
- [qa/](qa/) 保存历史验收报告、执行记录和本地探针。
- Android 验收资料包含 [巡检问题修复与回归](qa/移动端巡检问题修复与回归.md)、[媒体弹窗界面统一与回归](qa/移动端媒体弹窗界面统一与回归.md)和 [真机排查记录](qa/mobile-diagnostics/)。
  真机排查报告保留了当时的路径和命令，其中 `.diagnosis/` 指归档前的目录。抓取日志的操作见 [用户排查操作指南](qa/mobile-diagnostics/用户排查操作指南.md)。
- [source/](source/) 保存数据源和歌词格式研究、样例及相关脚本。
