# 现状与 DeepSeek 成果复核

## 项目现状

快照日期为 2026-11-22，比较基准是本机缓存的 `origin/master`。本次未刷新远端引用。

| 仓库 | 当前分支及提交 | 相对本机远端引用 | 接手时的工作树 |
| --- | --- | --- | --- |
| 桌面端 2.12.9 | `master` / `de38c8b5` | 领先 8 个提交 | 11 个已跟踪文件有未提交改动 |
| 移动端 1.9.5 / 82 | `master` / `aa392f1a` | 领先 13 个提交 | 干净 |

接手时的桌面未提交改动集中在横向桌面歌词左右留白，涉及设置默认值、类型、四种语言包、主进程配置转发、歌词窗口状态和布局。源码默认 20 px，设置范围 0–200 px，单侧实际留白最多为容器宽度的 45%。`git diff --check` 无输出。[设置页](../../lx-music-desktop/src/renderer/views/Setting/components/SettingDesktopLyric.vue) · [横向歌词](../../lx-music-desktop/src/renderer-lyric/components/layout/LyricHorizontal/index.vue)

2026-11-23 经用户确认，原有留白改动提交至桌面端本地 `master`（`c6bb170b`）。提交前重新执行桌面 lint、检查四种语言包的四个新增键及 `{num}` 占位符，均通过。本次未做歌词窗口 GUI 手测。

## DeepSeek 成果复核

| 范围 | 源码与历史交付对应关系 | 本次复核覆盖 |
| --- | --- | --- |
| 歌词匹配、来源切换、封面与逐字歌词 | 桌面 `23cb3100`、`84b108e5`，移动 `c3095eb1`、`c16c5695`。能定位匹配、写回和播放读取路径。逐字歌词桌面侧有专门测试 | 既有匹配、封面、逐字歌词脚本，以及桌面本地样本读写探针 |
| 网易云翻译、罗马音和移除歌曲时的伴生文件清理 | 桌面 `e66f689b`、`cd61d435`，移动 `4bcca4bd`、`eb79bbe1` | 翻译与两端删除辅助逻辑测试，未在实际 UI 确认行为 |
| 一键补全缺失歌词和封面 | 桌面 `3f08241d`，移动 `d415d5ac`。已核对列表入口、扫描、候选回退和写盘路径 | 两端批量测试、桌面文件探针通过。实际 APK、取消时的交互、大歌单耗时仍待验证 |
| 歌词与封面随音频同步 | 桌面 `de38c8b5`，移动 `aa392f1a`。能力标记、索引与传输计划能与 Phase 6 对应 | 两端同步测试、桌面本地目录模拟通过。发现双格式清理和失败恢复边界，见问题清单 |
| 移动启动及播放诊断 | 移动 `99b863b7`、`ab5a8b95`、`2d90c123`。源码有启动日志、原生应答、后台心跳和停滞恢复入口 | 只做入口核对及现有静态检查，设备端故障复现和耐久性尚待验证 |

历史报告中的构建、网络抽检与设备缺口可见 [Phase 6 QA](../qa/phase6-qa.md)。其中批量补全段的「未提交」描述是当时的记录，现在两个仓库均能定位相应本地提交。后续发布或推送状态应以新的 Git 快照为准。

## 本次执行结果

本机为 Windows，Node `24.16.0`，npm `11.13.0`，使用两个仓库已有依赖。测试计数为各脚本自己的断言数。

| 项目 | 结果 |
| --- | --- |
| 桌面 `npm run lint` | exit 0。npm 对 `electron_mirror` 和 `electron_builder_binaries_mirror` 报未知项目配置警告 |
| 移动 `npm run lint`、`npm run tsc` | 均 exit 0 |
| 桌面 8 套脚本 | batch-match 163、cover-match 90、local-music-remove 35、lyrics-translation 79、media-match 87、music-file-fs 40、music-file-sync 108、word-sync 77。合计 679，失败 0 |
| 移动 5 套脚本 | batch-match 181、cover-match 212、lyrics-translation 115、music-file-sync 80、music-sidecar 20。合计 608，失败 0 |
| 共享语言包检查 | `node docs/qa/tests/check-i18n.mjs` 通过，覆盖脚本定义的新增功能键和占位符 |
| 两端同步差异算法 | `diff.ts` 文件 SHA-256 相同，为 `7ABB65C6196B6272BCC1C45D3847106BD48744254BC03E5A5A61D3708F2F4D03` |
| 桌面 QA 探针 | 批量扫描与写盘 31 项通过，伴生同步本地目录模拟 21 项通过 |

复跑时在各自仓库用 `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/<name>.test.ts`（桌面）或 `node tests/<name>.test.mjs`（移动）。在工作区根目录执行 `node docs/qa/tests/batch-scan-probe.mjs` 和 `node docs/qa/tests/sync-sidecar-probe.mjs` 可复跑上表探针。伴生同步探针用两个本机临时目录模拟读写，未调用生产同步服务或跨设备 socket。

这轮未重跑应用构建、打包、在线源请求和 GUI，也未执行 Windows ↔ Android 真机联调。历史构建记录和本轮复跑结果见上方。后续实机以本机 Windows 11 与小米 Android 17 手机为范围，优先验证音频的完整传输和中断后的行为。该验证范围于 2026-11-23 确认。

[问题与待确认事项](issues.md)
