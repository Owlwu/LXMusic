# 复跑手册：门禁、业务脚本与探针

> 从 `LXMusic/` 根目录执行命令。两端依赖分别装在各自子项目，`docs/` 的共用探针从仓库根运行。

## 1. 两端门禁

| 端 | 命令 | 说明 |
| --- | --- | --- |
| 桌面 | `npm --prefix lx-music-desktop run lint` | 检查桌面端 `src/` |
| 移动 | `npm --prefix lx-music-mobile run lint` | 检查移动端代码 |
| 移动 | `npm --prefix lx-music-mobile run tsc` | 执行 `tsc --noEmit` |

## 2. 两端业务脚本

业务脚本需要 Node >= 22.18（或 >= 23.6）：测试直接导入 `.ts` 源码，依赖 Node 内置的 TypeScript 类型擦除。移动 RN 构建仍按 `.nvmrc` 的 Node 18，两者不是同一个环境。`tests/run-all.mjs` 会先校验版本并给出明确错误。

全量入口会自动发现测试脚本，并在任一脚本失败时返回非零退出码。

```bash
npm --prefix lx-music-desktop test
npm --prefix lx-music-mobile test
```

单跑时进入对应子项目目录。桌面运行 `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/<name>.test.ts`，移动运行 `node tests/<name>.test.mjs`。

### 移动端后台补全

运行 `node lx-music-mobile/tests/batch-match.test.mjs` 验证页面取消订阅后任务继续、切换歌单不重复启动、确认前零联网和零写入、取消及结果保留。

真机回归时，在歌单 A 启动扫描，按返回键收起窗口，切到歌单 B。点击「待确认」核对原歌单 A 的名称和缺失项，选择「后台补全」。切歌或进入设置后回到列表，检查进度，分别验证取消和自然完成。关闭结果后应可对歌单 B 启动新任务。

### 桌面端批量处理与标签扫描

从仓库根目录运行以下四项测试。

```bash
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON lx-music-desktop/tests/tag-scan.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON lx-music-desktop/tests/batch-match.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON lx-music-desktop/tests/batch-search.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON lx-music-desktop/tests/batch-background.test.ts
```

标签测试覆盖《深雪》的标签文本、正常外文、多解、跨目录隔离、取消、单文件失败和报告筛选。10,000 首用例使用合成元数据，未计入真实磁盘读取、音频解析和界面渲染时间。

`batch-background.test.ts` 在文件枚举和搜索时模拟等待，检查跨页面共享任务、防止重复启动、取消、收起详情和跳过已补项。手动回归时，在临时目录启动补全，切换歌单并打开设置，从顶部工具栏查看进度。收起详情后确认任务继续，再打开详情并取消。另跑一批至完成，确认不会弹窗打断操作，工具栏可打开结果。

`batch-search.test.ts` 模拟三个歌词来源和两个封面来源，检查批量查询只使用歌名、本地评分区分歌手、同分优先同专辑和手动关键词保留。该测试不访问在线服务。

`batch-match.test.ts` 验证歌词和封面四种有无组合，检查前 5 条歌词或前 3 张封面都不合格时仍会尝试后续合格候选。测试还覆盖四种范围、跨歌单去重与归属、只补歌词或封面、全部读取失败或跳过、扫描和匹配阶段取消后的实际进度。

标签测试会对仓库 localmusic 中的 FLAC、OGG 比较扫描前后的 SHA-256。可将环境变量 `LX_TAG_SAMPLE` 指向原始乱码版《3-02. 深雪.flac》，额外核对真实文件的标签、候选和摘要。已修复的文件不适用该断言。

2026-12-17 在 Windows 上只读复验了《深雪》所在目录的 57 首 FLAC。曲名均未检出异常，专辑均有高可信候选，艺术家均需确认，扫描前后文件摘要一致。在 JVM 中调用移动端所用的 jaudiotagger，读取 TITLE、ARTIST 和 ALBUM 后重新编码为 UTF-8，171 个结果与 FLAC Vorbis Comment 中对应的原始值逐字节一致。该检查覆盖原生解析库，不覆盖手机曲库缓存或界面显示。

手工复验时使用独立测试目录和应用数据目录，以免影响已有标注。

1. 记录样本文件的 SHA-256。在「我的列表 → 批量处理 → 标签扫描」选择指定文件夹，扫描后再次核对摘要。以《深雪》为例，曲名应正常，专辑候选为高可信，艺术家 `ÈÌ` 的候选「忍」需确认。
2. 单击标注异常样本，测试跨页勾选、本页全选、全选筛选结果及批量清除标注，再筛选「正常」模拟漏报。延迟本地记录写入时检查范围、页签及导出是否仍可点击。导出 JSON，核对反馈、原文、候选、规则版本和计数。未标注的正常字段应只计数，文件名不带目录。
3. 重新打开「分析记录」核对标注，清空测试记录后确认已导出的 JSON 仍在。切到「歌词与封面」检查确认框，取消后不应写入文件。

2026-12-17 在 macOS ARM64 测试版 2.12.9 上验证了《深雪》副本的只读扫描、标注、导出、记录清除和补全确认框。阶段一、二的范围与后续计划见[设计文档](../design/批量处理与标签修复.md)。

### 批量处理窗口关闭与 v3 回归

1. Windows 150% 缩放，窗口内容区约 1114 × 720。扫描临时文件，标注一项误报并让正确值输入框出现。用鼠标点击绿色顶栏右上角的 ×，应关闭弹窗而不拖动主窗口。重新打开后原标注仍可见。重复验证分析记录、历史样本视图。扫描或写入进行中仍应先取消任务。
2. 回归时使用 Electron 的鼠标坐标事件，确认关闭按钮中心命中 button，按钮及弹窗覆盖的工具栏计算样式为 no-drag。不能仅用 DOM click() 替代。关闭最后一个弹窗后工具栏应恢复拖动。
3. 运行 tag-scan.test.ts，检查正常 LF / CRLF、异常控制字符、合法外文标点和混合解码多解。用户确认该回归样本的艺术家为「鈴湯」，测试期望其在候选中且标为需确认。其他可逆解不应自动写入。
4. 本地 v2 导出异常样本回放结果为 4 个正常多行专辑恢复正常，原 115 个首选未变，2 个此前无候选的艺术家字段有了候选。未导出的正常字段未参与回放，不能据此推算全库漏报率。

### FLAC 修复与撤销

桌面端完整测试包含 `tests/tag-repair.test.ts`。默认在独立临时目录生成结构样本，覆盖多艺术家、未知和重复字段、图片块、歌词、手改、音频区、重复请求、损坏备份、外部修改、取消、模拟 ENOSPC、临时文件损坏、真实子进程退出及恢复。100 笔微型事务只验证回归，不代表真实文件的吞吐量。

可选环境变量 `LX_TAG_SAMPLE` 指向前述原始样本，`LX_TAG_ALBUM` 指向该测试专辑的目录。只在临时副本上写入和撤销。专辑测试自动采用每个异常项的首个候选以验证读写，不能据此认定候选正确。运行前预留整张专辑副本和两轮元数据备份的空间。

```bash
cd lx-music-desktop
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/tag-repair.test.ts
npm test
npm run lint
npm run build:main
npm run build:renderer
npm run build:renderer-lyric
```

2026-12-17 Windows 本地验证通过桌面 12 个业务测试文件、ESLint、三个 webpack 目标。隔离 Electron 用户数据和临时 FLAC 副本验证打开批量处理、目录扫描、预览、确认写入、查看历史、单首撤销和两首整批撤销。所有真实样本的详细分析只保存在本机仓库外。故障测试覆盖进程退出，不模拟真实断电。

本轮验收目标为本机 Windows x64。运行 `npm run pack:win:setup:x64`，对 NSIS 安装包执行 7-Zip 完整性测试，核对解出的 app.asar 与构建目录摘要，使用 Get-AuthenticodeSignature 分别检查安装包与主程序。2026-12-17 本机两项签名状态均为 NotSigned。为保留本机同版本安装，从安装包解出程序后以临时 portable 目录验证启动和数据库初始化，使用包内 app.asar 与两份临时音频副本复验批量写入和整批撤销，回滚后逐字节一致。未覆盖安装现有程序，未验收安装向导及系统注册流程。

### 修复后的文件同步

- 桌面端运行 `node tests/music-file-fs.test.ts`，使用临时副本模拟大小和首尾签名相同、中间内容不同的文件。覆盖修复与撤销方向、旧端回退、切换设备、外部修改、中止、传输后校验失败及相同内容去重。
- 移动端运行 `node tests/music-file-sync.test.mjs`，通过模拟文件系统检查摘要算法与路径限制。
- 真机待验。只用隔离测试目录和副本，分别验证推送修复、撤销、手机另行编辑后冲突及重新扫描。核对两端整文件摘要和手机歌单显示。中断及重试见[双端联调清单](phone-sync-checklist.md)。
- 桌面端 `music-receiver.test.ts` 覆盖并发写、模拟空间不足、超时和取消。移动端 `music-stage-native.test.mjs` 使用 JDK 在临时目录验证原生写入及替换失败，实际 Android 文件权限及重命名仍需真机测试。

### 同步与本地文件

同步相关单项测试可直接从仓库根目录运行。

| 验证内容 | 命令 |
| --- | --- |
| 桌面读写、删除、特殊字符路径与双端逻辑一致性 | `node lx-music-desktop/tests/music-file-fs.test.ts` |
| 并行扫描与失败清理 | `node lx-music-desktop/tests/music-file-scan.test.ts` |
| 基线迁移和删除记录 | `node lx-music-desktop/tests/music-file-baseline.test.ts` |
| 连接超时、前台恢复和旧连接事件 | `node lx-music-mobile/tests/sync-reconnect.test.mjs` |
| Android 扫描、分片路径和删除保护 | `node lx-music-mobile/tests/music-file-sync.test.mjs` |
| Java 和 JavaScript 内容签名一致性 | `node lx-music-mobile/tests/music-signature-native.test.mjs` |
| 歌词编码与本地 URI | `node lx-music-mobile/tests/lyric-encoding.test.mjs` 和 `node lx-music-mobile/tests/music-sidecar.test.mjs` |

`npm test` 末尾汇总通过的测试文件。签名测试需要能运行 `javac` 和 `java`，推荐 JDK 17。缺少 `javac` 时会打印 `SKIP` 并正常退出，验收时应确认出现 `Android mf1 parity passed`。

## 3. 文档侧检查与探针（工作区根目录）

| 命令 | 作用 |
| --- | --- |
| `node docs/qa/tests/check-i18n.mjs` | 比对双端语言包新增 key、占位符和代码引用，末尾输出 `i18n result: 全部通过` |
| `node docs/qa/tests/run-pure-logic.mjs` | 跨端纯逻辑对照 |
| `node docs/qa/tests/run-reverify.mjs` | 历史修复点复验 |
| `node docs/qa/tests/batch-scan-probe.mjs` | 批量补全的扫描与写盘探针，在临时目录内验证，不改 `localmusic/` 原文件 |
| `node docs/qa/tests/sync-sidecar-probe.mjs` | 伴生文件同步的本地目录模拟，不连生产同步服务 |
| `node docs/qa/tests/run-net-probe.mjs` | 真实网络抽检，会访问外部接口，按需再跑 |

## 4. 构建与验收

构建与打包命令见 [项目首页](../../README.md)。本地回归和独立探针的结果按当次执行记录，旧快照见 [2026-11-22 复核](../archive/reviews/review.md)和[第三轮复审](../archive/reviews/deepseek/codex-review-3-response.md)。真机验收与文件同步的范围见 [双端接手索引](../codex/README.md)。
