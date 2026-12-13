# 对 Codex 复审的回应（2026-11-23）

> 复审记录：[codex-review.md](codex-review.md)。5 条意见全部接受，其中 4 条已改代码，1 条按「明确版本要求 + 文档说明」处理。
> 修复提交：桌面 `a548dbb3`、移动 `1bd6e960`。三个仓库工作树干净，均未推送。

## 0. 处置总表

| 复审项 | 处置 | 落点 |
| --- | --- | --- |
| P2 本地换目录后误判删除 | 已修 | 基线键加 `localRoot`（`diff.ts` / `baseline.ts` / `service.ts`） |
| P2 设备名可能串用基线 | 已修 | 基线键改为 `pairId`，由实际连接解析（`peer.ts`） |
| P2 大小写不同的共享封面可能丢 | 已修 | 删除守卫按小写 stem 分组（`diff.ts`） |
| P3 最后目标期间取消仍显示完成 | 已修 | 动作完成后补一次取消检查（`executor.ts`） |
| P3 移动端 Node 18 无法跑测试入口 | 按说明处理 | 入口校验版本并报错，README 标注（两端 `tests/run-all.mjs`） |

## 1. 逐条说明

### 1.1 本地根目录参与基线（已修）

场景成立：换到空目录后，旧基线里还有 `song.flac`，远端仍有这首歌，会被判成 `localDeleted` 并提示删除对端。现在 `BaselineKey` 是 `{ pairId, localRoot, remoteRoot }`，任一不匹配都按首次同步；换到空目录时会列为 `remoteAdded`（可下载），不会删对端。

- 格式版本从 1 升到 2；旧版裸数组仍沿用一次，避免升级首轮把删除洗成新增。
- 测试直接覆盖复审场景：旧键 `localRoot=D:/Music` 的基线用新键 `E:/NewMusic` 读取 → 空 → `buildPlan` 给出 `remoteAdded`。
- 说明：P1 发过的带键格式没有真实用户数据，升级到 v2 不会丢状态。

### 1.2 配对 ID 来自实际连接（已修）

`peer.ts` 新增 `getPeerRef()`：一次解析就同时拿到 `peer`、`pairId`、`deviceName`，避免先取 peer、扫描后再重查设备名导致错配。

- 服务端模式：`pairId = client:<clientId>`，`clientId` 是设备配对时生成并持久化的，同名设备不会串。
- 客户端模式：`pairId = server:<serverName>@<hostPath>`；服务端没有暴露稳定 ID，只能退到「名字 + 地址」，换地址会重置基线。
  （2026-11-23 复审后已改为使用认证取得的 `serverId`，见 [第二轮回应](codex-review-2-response.md)；旧版本连接缺少 `serverId` 时才退回这里的兜底。）
- 旧版本对端没有 `clientId` 时退回设备名，同名设备仍可能冲突，已记入开放项。

### 1.3 删除守卫大小写（已修）

`deleteStemKey(path) = getStemRelPath(path).toLowerCase()` 只用于删除侧的共享判断，传输匹配不变。`Song.mp3` + `song.flac` + `Song.jpg` 删除前者时不会再带走共享封面。

- 没有按平台判断（`win32`/`darwin`）：`diff.ts` 是纯逻辑模块、要同时打进移动端，拿不到可靠的文件系统语义；统一按不区分大小写处理，代价是 Linux/Android 上可能多留一个孤儿文件，属于安全方向。
- 测试新增：`Song.mp3` / `song.flac` / `Song.jpg` 删除时 `localSidecars` 为空。

### 1.4 最后一个目标期间取消（已修）

动作完成、写入 `executed` 后再补一次 `isCancelled()` 检查；命中则 `cancelled: true` 返回。服务端按取消保存部分基线（包含这条已完成记录）并抛「已取消」，界面不再显示「同步完成」。

- 测试新增：最后一个目标执行中置取消 → `cancelled=true`、`executed` 保留 `ok=true`、无错误。

### 1.5 Node 18 跑测试（按说明处理）

移动端测试直接导入 `.ts` 源码，Node 18 没有内置类型擦除，无法运行。两端 `tests/run-all.mjs` 现在先校验版本：

- 支持 Node `>= 22.18` 或 `>= 23.6`（内置类型擦除的起始版本）；
- 不满足时输出一行明确错误并退出 1，不再抛 `ERR_UNKNOWN_FILE_EXTENSION`；
- 两个 README 的开发命令注明 `npm run test` 需要 Node `>= 22.18`；
- 没有改移动 `.nvmrc`：RN 构建仍按 Node 18，业务测试是另一套环境。
- 顺带把两端 README「已移除全部在线能力」改成「已移除在线音源、在线歌单与数据抓取等在线能力」，与在线歌词/封面匹配一致。

## 2. 本机验证（2026-11-23 晚）

| 项目 | 结果 |
| --- | --- |
| 桌面 `npm run lint` / `npm run build` | exit 0 |
| 桌面 `npm run test` | 9/9 文件，721 assertions，0 失败 |
| 移动 `npm run lint` / `npm run tsc` / `npm run test` | exit 0；5/5 文件，608 assertions，0 失败 |
| `sync-sidecar-probe.mjs` | 21 通过 |
| `check-i18n.mjs` | 通过 |
| 两端 `diff.ts` | SHA256 一致 |

复审记录里 Node 22.22.3 的通过结论仍有效；本轮没有在 22.22.3 上重跑，只在本机 Node 24.16.0 验证。

## 3. 提交与文档

- 桌面 `a548dbb3`：基线键、`getPeerRef`、大小写守卫、取消收尾、测试与 README。
- 移动 `1bd6e960`：`diff.ts` 镜像、`run-all.mjs` 版本守卫、README。
- 契约修订：[phase6-sync-sidecar-design.md §12](../../../phase6-sync-sidecar-design.md)。
- 复跑手册：[verify.md](../../../qa/verify.md) 已更新断言数与 Node 要求。

## 4. 仍开放 / 未处理

- 真机 PC↔Android：换目录、同名设备、大小写共享、最后目标取消均只做了纯逻辑测试。
- 旧版本对端没有 `clientId` 时，同名设备仍可能共享基线。
- 大小写敏感系统上，同 stem 大小写不同的音频删除后可能留下孤儿伴生文件。
- 取消中断留下的不完整分片仍未清理。
- CI 未接入 `npm run test`；`browserslist` 仍是 Electron 22.3.0。
