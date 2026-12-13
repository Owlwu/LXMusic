# 历史资料

查当前操作步骤、开发命令和同步规则，请从[文档首页](../README.md)进入。这里保留各阶段当时的决策和验证结果，文中的日期、版本、分支和本机路径按原记录理解。

| 要查的问题 | 入口 |
| --- | --- |
| 某项功能为什么这样设计，当时交付到哪一步？ | [阶段文档地图](reviews/deepseek/doc-map.md) · [交接记录](handoffs/) · [验收后修复](handoffs/post-acceptance-fixes.md) |
| 评审提出了哪些问题，后续如何处理？ | [初查清单](reviews/issues.md) · [成果复核](reviews/review.md) · [复审与回应](reviews/deepseek/README.md) |
| 旧版本在哪些环境验收过？ | [阶段验收](qa/) · [移动端巡检](qa/移动端巡检问题修复与回归.md) · [媒体弹窗回归](qa/移动端媒体弹窗界面统一与回归.md) |
| 以前怎样排查后台播放卡住？ | [真机诊断](qa/mobile-diagnostics/) · [长时间播放卡住](qa/mobile-diagnostics/rootcause-long-playback-hang-2026-10-27.md) · [播放进度停滞](qa/mobile-diagnostics/playback-progress-stall-2026-11-12.md) |

旧报告中的 `.diagnosis/` 对应这里的 `qa/mobile-diagnostics/`。当前日志导出步骤见 [Android 日志指南](../qa/用户排查操作指南.md)。复验时请使用[复跑手册](../qa/verify.md)，将新结果另行记录。
