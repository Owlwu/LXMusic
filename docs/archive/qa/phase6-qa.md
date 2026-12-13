# Phase 6 QA：一键补全缺失歌词/封面（桌面端 + 移动端）

> 验收时间：2026-11-21（Asia/Shanghai）
> 契约：[phase6-batch-match-design.md](../../phase6-batch-match-design.md)
> 范围：只验证本次新增功能与受影响的既有链路；未重跑 Phase 2–5 的完整回归（仅跑仓库现有测试）。

## 1. 交付形态

| 端 | 入口 | 进度/取消 | 汇总 |
| --- | --- | --- | --- |
| 桌面端 | 歌曲列表页顶部工具条按钮「一键补全缺失歌词/封面」 | `common/BatchMatchModal.vue`：扫描/补全两阶段、进度条、计数、取消 | 弹窗内展示完成/无缺失/已取消 |
| 移动端 | 当前列表栏搜索按钮旁「补全」 | `components/BatchMatchModal`：扫描/补全两阶段、计数、取消 | `tipDialog` + toast |

两端行为一致：

1. 只处理当前列表的本地歌曲；非本地歌曲忽略。
2. 「缺失」= 无内嵌 **且** 无同目录同名文件：歌词 `.lrc/.LRC`（桌面另含 `.krc/.KRC`）、封面 `.jpg/.png`；0 字节按缺失。
3. 歌词取排序第 1 个候选；无有效歌词时沿排序最多再试 4 个 `score >= 0.6` 且非 `instrumental` 的候选。
4. 封面取排序第 1 个；下载/校验/写盘失败最多再试后续 2 个。
5. 串行处理、每首间隔约 200ms；取消后不再开始新歌，保留已完成结果。
6. 歌词写成功后来源切 `lrc` 并刷新播放页；封面写成功后刷新播放页封面。

## 2. 门禁结果（Lead 独立执行）

### 桌面端

| 命令 | 结果 |
| --- | --- |
| `npm run lint` | exit 0 |
| `npm run build` | exit 0，main / renderer / renderer-lyric 均 compiled successfully（14.385s） |
| `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/batch-match.test.ts` | 163 passed / 0 failed |
| 既有测试 `cover-match / local-music-remove / lyrics-translation / media-match / music-file-fs / music-file-sync / word-sync` | 90 / 35 / 79 / 87 / 36 / 70 / 77，全部 0 failed |

### 移动端

| 命令 | 结果 |
| --- | --- |
| `npm run tsc` | exit 0 |
| `npm run lint` | exit 0 |
| `npm run build-test` | 成功（`Done writing bundle output` / `Copying 12 asset files`）；产物已清理 |
| `node tests/batch-match.test.mjs` | 181 passed / 0 failed |
| 既有测试 `cover-match / lyrics-translation / music-sidecar` | 212 / 115 / 20，全部 0 failed |

### 共享 i18n

`node docs/qa/tests/check-i18n.mjs` → 全部通过。本轮扩展：`batch_match__` 前缀；新增「各语言 `{占位符}` 与 zh-cn 一致」校验。

## 3. 独立真实文件探针

脚本：[docs/qa/tests/batch-scan-probe.mjs](../../qa/tests/batch-scan-probe.mjs)（31 assertions，全过）

覆盖：

- `localmusic` 真实样本：`.ogg` 有 `.lrc` 无封面 → `hasSidecarLyric=true`、`missingCover=true`；真实 FLAC 内嵌封面 → `hasEmbeddedCover=true`、`missingCover=false`。
- 边界：0 字节 `.lrc` / `.jpg` 按缺失；非空 `.lrc/.LRC/.krc` 按已有；坏路径/相对路径 `fileExists=false`。
- **写盘闭环**：`applyLrc` 写入后再次检测 → `hasSidecarLyric=true`，内容正确且无备份误建；`applyCoverImage` 写入真实 PNG 后 → `hasSidecarCover=true`；两次写入后音频字节均未改变。

## 4. 网络可用性抽检

- LRCLIB `api/search` → HTTP 200，返回《晴天》`syncedLyrics`。
- QQ 搜索取 `albummid` → `T002R500x500M000<mid>.jpg` → HTTP 200、`image/jpeg`、81,427 B、magic `ffd8ff`（可被现有 8MB/尺寸/格式校验接受）。
- 结论：本轮依赖的既有歌词/封面源在本机网络下可用；未在应用内执行整批真实网络写入（见 §5）。

## 5. 未做 / 已知限制

1. **未做 GUI 运行期手测**：本机已有安装版 LX Music 正在运行（单实例锁），未关闭用户会话；开发构建未弹出独立窗口。按钮/确认框/进度弹窗的实际视觉与交互需在关闭安装版后、用新构建手测。
2. **移动端无真机**：`readPic`/`readEmbeddedLyric`、SAF/私有目录跳过、弹窗与取消的实际表现需 Android 真机复核。
3. 取消无法中断已经发出的网络请求（桌面搜索最长 15s、移动单源 8s/整体 12s），最多等当前请求结束。
4. 大写封面扩展名 `.JPG/.PNG` 按既有读取链路不识别（只认 `.jpg/.png`）；移动端不识别 `.krc`（播放链路本身不支持）。
5. `skipped` 只统计「文件不存在/路径不可写/扫描异常」；本来就完整的歌曲不计入 `skipped`，全部完整时汇总为「没有需要补全的歌曲」。
6. 大列表扫描耗时取决于磁盘与文件数量；已串行 + 进度 + 取消，但未做千级压力测试。
7. 未提交 git（两仓库工作区均保留上一期未提交改动）；未升版本号、未重新打安装包/APK。

---

## 4. 追加：音乐文件同步 Sidecar v2（2026-11-22）

需求：歌曲变动只以音频文件为准；歌词/封面单独变化不产生同步项；同步歌曲时伴生文件只补对端缺的，不覆盖对端已有的；删除歌曲连带删除该侧伴生文件。

### 4.1 实现

- 桌面端：`diff.ts`（封面索引/`coverSupport`/PlanItem sidecar/`getActionTargets`）、`localFs.ts`
  （扫描小写 `.jpg/.png`、`scanIndex` 标能力、通用 `deleteFile`）、`service.ts`（音频+sidecar 传输、
  逐目标删除、进度合计）、类型、UI「含封面」标签、四语文案、设计文档。
- 移动端：`diff.ts` 逐字节镜像、`localFs.ts` 扫描/能力标记、类型、`.ai` 文档、新增同步纯逻辑测试。
- 兼容：不改 RPC 签名、不 bump `featureVersion.musicFile`；旧对端无 `coverSupport` 时
  完全跳过对端封面（不传/不删），歌词不覆盖规则可兼容旧对端。

### 4.2 门禁（Lead 独立执行）

| 项 | 结果 |
| --- | --- |
| 桌面 `npm run lint` | exit 0 |
| 桌面 `npm run build` | exit 0，三 bundle 成功（12.582s） |
| 桌面 8 套测试 | cover-match 90 / local-music-remove 35 / lyrics-translation 79 / media-match 87 / **music-file-fs 40** / **music-file-sync 108** / word-sync 77 / batch-match 163，全 0 failed |
| 移动 `tsc` / `lint` | 0 / 0 |
| 移动 `build-test` | 成功，产物已清理 |
| 移动 5 套测试 | music-file-sync 80 / batch-match 181 / music-sidecar 20 / cover-match 212 / lyrics-translation 115，全 0 failed |
| 镜像断言 | 两端 `diff.ts` 均 30,621 B / CRLF / SHA256 `7ABB65C6…F4D03`，桌面 `music-file-fs` 字节镜像断言通过 |
| 共享 i18n 检查 | 通过；新增 `setting__sync_music_file_has_cover` 四语齐全 |

### 4.3 Lead 独立真实文件探针

`docs/qa/tests/sync-sidecar-probe.mjs` → **21 passed / 0 failed**：

1. 只改歌词/封面 → `buildPlan` 无该项；
2. 新增歌曲 → target 缺歌词/封面时一并传输，内容一致；
3. 冲突 push → target 已有歌词+封面时保持原样，音频更新；
4. 冲突 push → target 只缺歌词时只补歌词，已有封面不动；
5. 旧对端（无 `coverSupport`）→ 上传/删除都不碰对端封面，歌词规则照常；
6. 删除 → `delete_local` / `delete_remote` 都连带删除该侧歌词+封面。

### 4.4 未做 / 已知限制

- 未做真实 PC↔Android socket/RPC 联调；真实 Android 文件系统（NFD、长文件名、SAF）下的
  sidecar 读写/删除需真机确认。
- 旧发起端（旧桌面）连新对端仍按旧行为（可能覆盖歌词、不处理封面），无法修复旧版本。
- 只认小写 `.jpg/.png`；只有 `.JPG/.PNG` 的用户不会被同步（与播放读取规则一致）。
- 删除时若音频删成功、某个 sidecar 删失败，该动作计 error 并继续，可能留下单侧残文件。
- 本环境无法做双机真机验证；UI「含封面」标签未做运行期截图确认。

