# 2026-11-22 初查问题记录

以下保留初查时的现象和优先级。后续复现、修复提交和剩余验证项见 [复核与处置](deepseek/issues-review.md)。同步验收以音频文件完整传到接收端为准。歌词和封面随音频传送，接收端有离线匹配需求时再评估专项恢复。

## 优先检查同步和数据保留

### 1. 部分同步失败后，剩余伴生文件无法通过原清单重试（暂缓）

**规划层已复现。** 桌面先传音频，再逐个传歌词与封面。某个伴生文件失败后，服务把该曲记为失败并继续收尾。若音频已完整到达，两端音频相同，下次比较就跳过这首歌。独立纯逻辑探针确认音频相同而接收端两种伴生文件均缺失时，五类计划全部为空。删除同样先处理音频，后续删除失败可留孤儿文件。当前接受伴生文件漏传，由接收端按需在线匹配。真实 RPC 故障注入待做，可用于确认音频成功状态与伴生失败提示是否足够清楚。[执行流程](../../../lx-music-desktop/src/main/modules/sync/musicFile/service.ts#L168) · [差异判定](../../../lx-music-desktop/src/main/modules/sync/musicFile/diff.ts#L611)

### 2. 执行后重建同步基线会改变未处理删除项的分类（高）

**规划和基线函数已复现。** 一首歌原先在两端共同存在，对端删除后，本地得到 `remoteDeleted`。如果用户不勾该项但执行其他动作，收尾会以本轮两端路径交集替换基线。独立探针用剩下的单侧文件重建基线，再比较时该项变为 `localAdded`，后者默认勾选，下一轮可能把音频传回已删除的一端。基线文件也未按对端或根路径区分，切换设备和目录的影响待联调。建议明确跳过与拒绝删除的语义，再让基线按对端、目录和已完成动作更新。[基线存储](../../../lx-music-desktop/src/main/modules/sync/musicFile/baseline.ts) · [执行收尾](../../../lx-music-desktop/src/main/modules/sync/musicFile/service.ts#L212) · [分类和默认勾选](../../../lx-music-desktop/src/main/modules/sync/musicFile/diff.ts#L550)

### 3. 取消按钮不会阻止后续删除动作（高）

**代码可确认，运行期未复现。** `cancel()` 设置标志，上传和下载在分片循环中检查它；外层动作循环和删除分支执行前均未检查。在多个连续删除动作中，用户取消后仍可能继续删除。建议在每条动作开始前检查取消，并明确一条音频及其伴生文件在何处停止。用多个临时文件验证点取消后的实际删除范围。[传输取消检查](../../../lx-music-desktop/src/main/modules/sync/musicFile/service.ts#L90) · [动作循环](../../../lx-music-desktop/src/main/modules/sync/musicFile/service.ts#L168) · [取消入口](../../../lx-music-desktop/src/main/modules/sync/musicFile/service.ts#L233)

### 4. 删除音频时，同名 JPG、PNG 并存会遗留 PNG（低）

**规划层已复现。** 给索引传入 `song.flac`、`song.lrc`、`song.jpg`、`song.png`，删除动作目标只有前三项。JPG 优先适用于选取传输封面，删除侧直接复用同一个单封面字段，拿不到 PNG。建议先确认「清理所有同名文件」的语义和同 stem 多音频共享伴生文件的规则，再分别验证本机删除和对端删除。现有历史探针覆盖的是每首歌单个封面。[封面索引](../../../lx-music-desktop/src/main/modules/sync/musicFile/diff.ts#L510) · [删除计划](../../../lx-music-desktop/src/main/modules/sync/musicFile/diff.ts#L634) · [历史契约](../../phase6-sync-sidecar-design.md)

## 维护与测试优化

| 优先级 | 观察与后续方向 |
| --- | --- |
| 中 | **统一业务回归入口并纳入 CI。** 两份 `build-test.yml` 只在目标为 `dev` 的 PR 跑 lint 和构建，未运行现有独立业务脚本，移动也未运行 `tsc`。可以先统一测试入口、验证默认开发分支并引入双端镜像约束。移动 `.nvmrc` 为 18，PR 构建用 Node 20，本次业务测试使用 24，测试运行版本需明确并实测。[桌面 CI](../../../lx-music-desktop/.github/workflows/build-test.yml) · [移动 CI](../../../lx-music-mobile/.github/workflows/build-test.yml) · [移动 Node 版本文件](../../../lx-music-mobile/.nvmrc) |
| 中 | **明确「已有歌词／封面」的口径。** 桌面批量扫描将非空 `.krc/.KRC` 当已有，桌面播放有 `.krc` 解码，移动批量扫描和双端文件同步以 LRC 为主。`phase6-sync-sidecar-design.md` 中称播放也忽略 KRC，需要更正。同时，批量把零字节伴生文件视作缺失，同步按索引存在性来判断是否跳过传输。大小写变体、空文件以及损坏内容的产品行为应先定，再改读写与测试。[桌面批量检测](../../../lx-music-desktop/src/common/utils/mediaMatch/fileState.ts) · [桌面读取](../../../lx-music-desktop/src/renderer/utils/music.ts#L119) · [移动检测](../../../lx-music-mobile/src/utils/batchMatch/state.ts) · [同步索引](../../../lx-music-desktop/src/main/modules/sync/musicFile/diff.ts#L510) |
| 低 | **更新仓库首次接手说明。** 两端 README 仍写「已移除全部在线能力」，目前线上歌词与封面匹配已有可用入口。桌面 README 的 Electron 40、`package.json` 的 browserslist Electron 22.3.0 和实际依赖 42.11.6 也有差异。可先更新能力及版本说明，再确认 browserslist 是否有意保留旧兼容目标。npm 11 的两个安装镜像配置警告可并入构建环境核对。[桌面 README](../../../lx-music-desktop/README.md) · [移动 README](../../../lx-music-mobile/README.md) · [桌面依赖配置](../../../lx-music-desktop/package.json) |

## 待确认事项

1. 同步删除遇到跳过和批量中途取消时的具体语义，在后续处理音频同步问题时确认。
2. 当同 stem 的多个音频共享歌词或封面时，是否清理共享文件，留到处理伴生文件清理时确认。
