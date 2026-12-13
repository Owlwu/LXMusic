# DeepSeek 文档地图

> 依据 2026-11-23 的文档快照整理。链接已随归档位置更新，阶段结论和待办事项保留当时的状态。

## 1. 阶段设计与契约

| 文档 | 覆盖内容 | 适用场景 |
| --- | --- | --- |
| [online-lyrics-match-design.md](../../../online-lyrics-match-design.md) | 一期在线歌词匹配（外挂 LRC）：产品决策、双端数据模型、文件规则、错误矩阵、验收标准 | 改动歌词匹配、来源切换、LRC 读写 |
| [phase2-design.md](../../../phase2-design.md) | 二期：桌面端专辑封面匹配 + 桌面端逐字歌词，含交付记录 | 改动桌面封面、逐字歌词（QRC/lxlyric） |
| [phase3-mobile-cover-plan.md](../../handoffs/phase3-mobile-cover-plan.md) | 三期计划：移动端封面匹配的现状、文件、数据源、任务拆分 | 动手前的范围与落点参考 |
| [phase3-mobile-cover-contract.md](../../../phase3-mobile-cover-contract.md) | 三期实施契约：文件所有权、接口签名、i18n key、验收矩阵、门禁命令 | 改移动封面接口或新增 i18n |
| [phase4-lyrics-translation-contract.md](../../../phase4-lyrics-translation-contract.md) | 四期：翻译/罗马音的 provider 契约、`.lrc` 扩展段、显示开关与迁移 | 改翻译、罗马音、歌词扩展段格式 |
| [phase6-batch-match-design.md](../../../phase6-batch-match-design.md) | 六期：一键补全缺失歌词/封面，UI 契约、自动选择规则、限速、i18n | 改批量补全的扫描、候选回退、写盘 |
| [phase6-sync-sidecar-design.md](../../../phase6-sync-sidecar-design.md) | 六期：歌词/封面随音频同步（Sidecar v2），PlanItem 扩展、删除语义、兼容性 | 改同步计划、伴生文件传输与删除 |

## 2. 交接记录（历史决策与交付状态）

| 文档 | 内容 |
| --- | --- |
| [phase2-handoff.md](../../handoffs/phase2-handoff.md) | 二期交接与交付记录，含下轮起步动作 |
| [phase3-handoff.md](../../handoffs/phase3-handoff.md) | 移动封面交接、实施顺序、交付记录 |
| [phase4-handoff.md](../../handoffs/phase4-handoff.md) | 翻译/罗马音的交付记录、门禁与手测项 |
| [phase4-next-round-handoff.md](../../handoffs/phase4-next-round-handoff.md) | 四期收尾轮：手测反馈、P3 待办、复跑与重新打包命令 |
| [phase5-song-acquisition-handoff.md](../../handoffs/phase5-song-acquisition-handoff.md) | 独立抓取/下载工具的诉求、待确认问题与初步勘察。**尚未开工**，只到讨论清单 |
| [post-acceptance-fixes.md](../../handoffs/post-acceptance-fixes.md) | 交付后的运行期修复记录（2026-11-11 至 11-16），含每个 bug 的现象、根因和改法 |

## 3. QA 报告（验收结论以此为准）

| 文档 | 范围 |
| --- | --- |
| [qa-report.md](../../qa/qa-report.md) | 一期歌词匹配验收：初验与复验快照、独立验证、真实网络冒烟 |
| [phase2-qa.md](../../qa/phase2-qa.md) | 桌面封面 + 逐字歌词，含修复后复验 |
| [phase3-qa.md](../../qa/phase3-qa.md) | 移动封面，含契约偏差逐条核对 |
| [phase4-qa.md](../../qa/phase4-qa.md) | 双端翻译/罗马音，含修复后复验 |
| [phase6-qa.md](../../qa/phase6-qa.md) | 一键补全 + Sidecar 同步追加验证，附构建、网络抽检与设备覆盖缺口 |

`docs/qa/tests/` 放可复跑脚本：`check-i18n.mjs`、`run-pure-logic.mjs`、`run-reverify.mjs`、`batch-scan-probe.mjs`、`sync-sidecar-probe.mjs`、`run-net-probe.mjs`。`docs/qa/evidence/` 放原始日志和快照指纹。

## 4. 数据源与格式研究

| 文档 | 内容 |
| --- | --- |
| [source/source-notes.md](../../../source/source-notes.md) | 歌词源实测笔记：LRCLIB 作主源，QQ 搜索/歌词可用但需 `Referer: https://y.qq.com/`，以及三类过滤规则 |
| [source/qq-provider.md](../../../source/qq-provider.md) | QQ 搜索与歌词的请求参数、解析步骤，供两端直接照抄 |
| [source/cover/README.md](../../../source/cover/README.md) | 封面源勘察：QQ + iTunes 为主，Deezer 本网络不可达，MusicBrainz/CAA 只作海外可选源 |
| [source/wordsync/README.md](../../../source/wordsync/README.md) | 逐字歌词源勘察：QRC / KRC / YRC 的获取、解码、转 LX `lxlyric` |

各目录下的 `probes/*.mjs` 可直接复跑，`.log` 是当时的原始输出，`fixtures/` 是单测夹取的真实响应片段。

## 5. 阅读顺序

1. [Codex 项目结构](../../../codex/architecture.md)：双端边界、同步契约和关键数据流。
2. 本页：查找对应的历史设计，结合现行源码阅读。
3. 该阶段最近一次交接 + QA 报告：确认交付范围、已知偏差和残余风险。
4. [复跑手册](../../../qa/verify.md)：动代码前先跑门禁。
