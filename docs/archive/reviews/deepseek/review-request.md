# 审查请求：同步基线与删除伴生修复（2026-11-23）

> 2026-11-23 晚：Codex 已完成复审，5 条意见的处理见 [codex-review-response.md](codex-review-response.md)。本文件保留当时的审查请求原文。

> 给 Codex 的审查入口。本轮由 DeepSeek 主写，按 2026-11-23 确认的「按推荐来」执行，含 P1（基线/取消）与 P2（删除完整性/测试入口）两批。
> 基线：桌面 `2baf5970`、移动 `8c684f93`；docs 仓库提交见 `git log -1`。三个仓库工作树都干净，均未推送。

## 1. 提交与文件

| 仓库 | 提交 | 内容 |
| --- | --- | --- |
| 桌面 | `3b5b4123` | 基线增量更新、取消检查、`executor.ts`、31 条新断言 |
| 桌面 | `cab0d2d3` | 旧版裸数组基线沿用一次 |
| 桌面 | `2baf5970` | `covers` 集合、删除 jpg+png、共享 stem 保护、`npm run test`、README |
| 移动 | `b1959752`、`f19460a1` | `diff.ts` 镜像（P1） |
| 移动 | `8c684f93` | `diff.ts` 镜像（P2）、`covers` 类型、`npm run test`、README |

桌面改动文件：

- [diff.ts](../../../../lx-music-desktop/src/main/modules/sync/musicFile/diff.ts)：基线增量/键控/解析、`FileItem.covers`、删除 sidecar 计算与共享 stem 保护。
- [baseline.ts](../../../../lx-music-desktop/src/main/modules/sync/musicFile/baseline.ts)：带键的对象格式。
- [executor.ts](../../../../lx-music-desktop/src/main/modules/sync/musicFile/executor.ts)：动作编排与取消检查，无运行时依赖。
- [service.ts](../../../../lx-music-desktop/src/main/modules/sync/musicFile/service.ts)：接线、部分基线保存。
- [tests/music-file-baseline.test.ts](../../../../lx-music-desktop/tests/music-file-baseline.test.ts)：31 条；[tests/music-file-sync.test.ts](../../../../lx-music-desktop/tests/music-file-sync.test.ts)：+5 条；[tests/run-all.mjs](../../../../lx-music-desktop/tests/run-all.mjs)。
- [package.json](../../../../lx-music-desktop/package.json)、[README.md](../../../../lx-music-desktop/README.md)、[music_file_sync.d.ts](../../../../lx-music-desktop/src/common/types/music_file_sync.d.ts)。

移动端只镜像 `diff.ts`、补 `covers` 类型与测试入口，没有独立逻辑改动。

## 2. 行为变化（审查重点）

### 2.1 基线

`computeNextBaseline(prev, executed, finalLocal, finalRemote, scope)`：

- 只把执行成功的 `upload` / `download` 加入基线，只把执行成功的 `delete_local` / `delete_remote` 移出基线。
- 本轮结束时两端都存在的文件补进基线（覆盖「音频成功、伴生失败」）。
- 未勾选 / 失败 / 未执行的条目原样保留，所以跳过的删除下一轮仍是删除。
- 只清除当前 scope 内、两端都已不存在的条目；scope 外保留。
- 取消时用 `applyExecutedToBaseline(prev, executed)`，不重新扫描。
- 基线绑定 `deviceName + remoteRoot`；旧版裸数组原样沿用一次，下次保存升级为 `{ version, deviceName, remoteRoot, paths }`。

### 2.2 取消

- `runActions` 在每个动作开始前、每个目标（音频/伴生）处理前检查 `isCancelled()`。
- 传输中途被取消按取消处理，不记失败；已完成动作保留在 `executed`。
- 取消时写回部分基线后抛出 `CancelledError`，界面沿用「已取消」提示。
- 已知：传输中途取消会留下不完整分片，本轮未清理。

### 2.3 删除伴生

- `FileItem.covers` 保留同 stem 全部封面（jpg 在前，`cover` 仍为 jpg 优先单值）。
- `localSidecars` / `remoteSidecars` 改为「歌词 + 该侧全部封面」。
- 同 stem 还有其他音频时，删除只带音频、不带伴生。
- 旧索引无 `covers` 退回单值；旧对端无 `coverSupport` 仍不删除对端封面。
- 已知取舍：同 stem 的多个音频都被删除时，伴生会留下（宁可孤儿也不误删）。

### 2.4 测试入口

`npm run test` 调 `tests/run-all.mjs`，逐个 `spawnSync(stdio: 'inherit')` 跑 `*.test.ts` / `*.test.mjs`，最后汇总文件级结果；任一失败退出非 0。

## 3. 复跑命令

```bash
cd lx-music-desktop
npm run lint && npm run build && npm run test

cd ../lx-music-mobile
npm run lint && npm run tsc && npm run test

cd ..
node docs/qa/tests/sync-sidecar-probe.mjs
node docs/qa/tests/check-i18n.mjs
```

## 4. 已跑结果（2026-11-23 晚间，本机）

| 项目 | 结果 |
| --- | --- |
| 桌面 `lint` / `build` | exit 0 |
| 桌面 `npm run test` | 9/9 文件，合计 715 assertions，0 失败 |
| 移动 `lint` / `tsc` | exit 0 |
| 移动 `npm run test` | 5/5 文件，合计 608 assertions，0 失败 |
| `sync-sidecar-probe.mjs` | 21 assertions，0 失败 |
| 两端 `diff.ts` | SHA256 一致 |

## 5. 未验证 / 开放问题

- 真机 PC↔Android：取消、断点、双封面删除、共享 stem 删除均未手测。
- CI 未接入 `npm run test`；是否改取决于是否走 PR 流程。
- `browserslist` 仍是 `Electron 22.3.0`，实际依赖 42.11.6，未动。
- `covers` 字段对旧版本对端的 RPC 兼容只在纯逻辑/类型层验证，未跑真实旧版本联调。
- 多客户端（本机作服务端时）`getPeerDeviceName` 取「第一个就绪连接」，与 `getPeer` 的选择理论上一致，未做多设备实测。

## 6. 建议审查点

1. `computeNextBaseline` 是否还有路径会把「跳过的删除」洗成「新增」（失败删除、scope 变化、换设备、旧基线迁移）。
2. 取消判定在 `executor.ts` 是否有漏洞（`CancelledError` 与 `ops.isCancelled()`、目标级检查、失败动作不误记）。
3. `covers` 字段对旧对端/旧索引的兼容是否安全；删除共享 stem 的守卫是否覆盖 `delete_remote` 一侧。
4. 新增断言是否覆盖上述边界，是否存在「测试跟着实现写」的循环论证。
5. 文档（`phase6-sync-sidecar-design.md` §10/§11）与实现是否一致。
