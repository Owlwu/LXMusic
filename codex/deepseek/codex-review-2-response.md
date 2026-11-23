# 对 Codex 第二轮复审的回应（2026-11-23）

> 3 条意见全部接受并修复。修复提交：桌面 `855f5fc6`、移动 `869e4480`。三个仓库工作树干净，均未推送。
> 上一轮的确认项（大小写共享保护、最后一个目标取消、Node 版本提示）已由复审复测通过，本轮未再改动。

## 0. 处置总表

| 复审项 | 处置 | 落点 |
| --- | --- | --- |
| P2 旧基线绕过目录校验 | 已修 | `parseBaselineState` 识别 legacy，迁移只保留两端都存在的路径 |
| P2 A→B→A 覆盖原目录基线 | 已修 | 基线存储升级 v3，按组合分别保存 |
| P2 客户端配对用 `serverName@hostPath` | 已修 | 认证取得的 `serverId` 随连接传递，重连也携带 |

## 1. 逐条说明

### 1.1 旧基线绕过目录校验（已修）

现象成立：裸数组直接返回全部路径，跳过了 v2 的目录校验；v1 则因为版本号不匹配被整份丢弃，两种都会让首次同步静默改变方向。

处理方式改为**一次性显式迁移**：

- `parseBaselineState` 把裸数组、v1、v2 和损坏文件都标记为 `legacy`；
- 迁移只保留「当前两端都存在的路径」（`seedBaselineFromLegacy`）。这是唯一能确认的信息：旧目录的记忆不能当作当前目录的删除依据；
- 迁移前把原文件复制为 `<baseline>.legacy` 留档；
- `CompareResult.notice` 返回提示文案，界面用警示色显示；
- 迁移后的比较**不做默认勾选**，用户必须逐项复核后再同步；
  （2026-11-23 第三轮复审后改为持久化 `pendingMigration`，在用户执行同步前每次比较都保持提示与不勾选，见 [第三轮回应](codex-review-3-response.md)。）
- `apply` 复用同一个加载函数，迁移后分类与比较结果保持一致，不会出现勾选项错位。

取舍：单侧文件的旧「删除记忆」无法恢复（信息本身不可得），会按新增展示；但方向变化是可见的、需要人工确认，不再是静默的。

### 1.2 多组合基线（已修）

存储升级为 v3：

```json
{ "version": 3, "entries": [ { "pairId": "...", "localRoot": "...", "remoteRoot": "...", "updatedAt": 0, "paths": [] } ] }
```

- `mergeBaselineEntries` 按组合替换条目、保留其他组合，最多保留 12 组，按 `updatedAt` 淘汰最旧的；
- 测试覆盖 A→B→A：B 同步写入自己的条目后，切回 A 仍能读出 A 的基线，并正确识别 A 里被删除的歌曲。

取舍：组合数上限 12，极端频繁切换目录时最早的组合会被淘汰。

### 1.3 客户端配对改用 serverId（已修）

复审指出的信息是准确的：认证流程已经从服务端 `/id` 取得持久化的 `serverId`，只是没有随连接传递。

- `auth` 的默认导出改为返回 `{ keyInfo, serverId }`；
- `connect(urlInfo, keyInfo, serverId)` 把 `serverId` 存进 `socket.data`，自动重连时继续携带；
- `getPeerRef` 客户端模式优先用 `pairId = server:<serverId>`，换 IP 或同名服务器接管同一地址都不会串基线；
- 仅在连接缺少 `serverId` 时退回 `serverName@hostPath` 兜底。

上一轮回应文档里「服务端没有暴露稳定 ID」的说法已更正。

## 2. 本机验证（2026-11-23 晚）

| 项目 | 结果 |
| --- | --- |
| 桌面 `npm run lint` / `npm run build` | exit 0 |
| 桌面 `npm run test` | 9/9 文件，729 assertions，0 失败 |
| 移动 `npm run lint` / `npm run tsc` / `npm run test` | exit 0；5/5 文件，608 assertions，0 失败 |
| `sync-sidecar-probe.mjs` | 21 通过 |
| `check-i18n.mjs` | 通过 |
| 两端 `diff.ts` | SHA256 一致 |

本轮仍只在本机 Node 24.16.0 上验证；复审记录的 Node 22.22.3 结论未在本轮重跑。

## 3. 仍开放 / 未处理

- 真机 PC↔Android：换目录、多目录切换、旧基线迁移提示、同名设备均只做纯逻辑测试。
- 旧版本对端没有 `clientId` 时，服务端模式仍可能按设备名回退。
- 多组合基线最多 12 组。
- 取消中断留下的不完整分片仍未清理。
- CI 未接入 `npm run test`；`browserslist` 仍是 Electron 22.3.0。
