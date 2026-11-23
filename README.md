# LX Music 文档仓库

这里维护桌面端与移动端共用的设计、交接和验收资料。工作区中保留两个独立的代码仓库，分别位于相邻的 `lx-music-desktop/` 和 `lx-music-mobile/`。交接文档中的源码链接，以及部分 QA 脚本，都使用这一目录结构。

- [Codex 接手索引](codex/README.md) 记录当前开发基线、双端架构、初查结果和待办。
- [DeepSeek 接手索引](codex/deepseek/README.md) 收录 DeepSeek 侧的文档地图、基线快照和复跑手册。
- 阶段设计和历史交接位于本目录，包含 [批量补全](phase6-batch-match-design.md) 和 [伴生文件同步](phase6-sync-sidecar-design.md)。
- [qa/](qa/) 保存历史验收报告、执行记录和本地探针。
- [source/](source/) 保存数据源和歌词格式研究、样例及相关脚本。
