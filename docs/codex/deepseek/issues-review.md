# 对 Codex 问题清单的复核与处置

> 2026-11-23。基线：桌面 `c6bb170b`、移动 `aa392f1a`（两端工作树干净）。
> 方法：逐条读源码；对纯逻辑问题写临时脚本 `tests/_tmp_repro.ts` 实际跑出分组，验证后删除，未进仓库。
> 结论分三类：确认要改、确认不改（记录限制）、需要你拍板。

## 0. 总表

| Codex 判断 | 复核结果 | 处置 |
| --- | --- | --- |
| 1. 伴生文件失败后无法按原清单重试（暂缓） | 成立，属既定取舍 | 不改代码，写进契约的已知限制 |
| 2. 执行后重建基线会改变删除项分类（高） | 成立，已复现，且影响比描述更大 | 已修复（桌面 `3b5b4123`） |
| 3. 取消按钮不阻止后续删除（高） | 成立 | 已修复（桌面 `3b5b4123`） |
| 4. JPG/PNG 并存时遗留 PNG（低） | 成立；另外发现同 stem 多音频共享伴生的风险 | 已修复（桌面 `2baf5970`） |
| KRC 口径（中） | 成立，是我把契约写错了 | 契约已更正；双端行为保持差异 |
| 统一测试入口 / CI（中） | 部分成立 | 两端已加 `npm run test`；CI 未接 |
| README 版本与能力说明（低） | 成立 | README 已补在线匹配说明与 Electron 42；browserslist 待定 |

## 1. 问题 2：基线重建

**证据**：`service.ts:212-215` 在收尾时用「本轮扫描结果的两端交集」整体覆盖基线；`diff.ts:551-554` 的 `buildBaseline` 就是交集；`diff.ts:629-631` 用基线区分「新增」和「删除」。

**复现**（临时脚本输出，`b.flac` 已被对端删除、用户先不勾删除；本轮只同步新增的 `c.flac`）：

```
初始基线: [ 'a.flac', 'b.flac' ]
本轮分组: { remoteDeleted: [ 'b.flac' ], localAdded: [ 'c.flac' ] }
执行动作: [ 'upload:c.flac' ]
当前实现下一轮基线: [ 'a.flac', 'c.flac' ]
下一轮分组: { remoteDeleted: [], localAdded: [ 'b.flac' ] }
b.flac 下一轮默认勾选(上传): true
```

用户明确跳过的一次删除，下一轮会变成默认勾选的**上传**，把文件传回已删除它的一端。批量同步里只要有一条失败或跳过，同样会触发。

**改法**：

1. `diff.ts` 增加纯函数：
   ```ts
   export interface ExecutedAction { kind: TransferAction['kind'], path: string, ok: boolean }
   export const computeNextBaseline = (
     prev: readonly string[],
     executed: readonly ExecutedAction[],
     finalLocal: FileIndex,
     finalRemote: FileIndex,
   ): string[] => {
     const next = new Set(prev)
     // 本轮结束时两端都有的文件 = 已同步，补进基线（覆盖「同步成功但伴生失败」的情况）
     for (const path of buildBaseline(finalLocal, finalRemote)) next.add(path)
     // 只对真正执行成功的删除移除；跳过 / 失败 / 未勾选一律保留
     for (const item of executed) {
       if (!item.ok) continue
       if (item.kind === 'delete_local' || item.kind === 'delete_remote') next.delete(item.path)
     }
     const present = new Set([...finalLocal.files, ...finalRemote.files].map(f => f.path))
     return [...next].filter(path => present.has(path)).sort()
   }
   ```
2. `service.ts` 记录每个动作的 `{ kind, path, ok }`（失败 catch 里也要记），收尾改调 `computeNextBaseline`。
3. `baseline.ts` 从「裸数组」升级为 `{ version: 1, peerName, remoteRoot, paths }`；加载时对不上就按空基线处理。`peer.ts` 已有 `getPeerDeviceName()`，可以和 `remoteRoot` 一起做键。换设备/换根目录不再复用旧基线。
4. 剪枝只按当前 scope 内的路径做，避免用户缩小 scope 后把范围外的基线记忆删掉。

**测试**：`music-file-sync.test.ts` 增加约 8 条：跳过的删除下一轮仍是删除、成功删除后消失、失败上传不进基线、伴生失败但音频成功要进基线、换 `remoteRoot` 视为空、scope 外条目保留。

**副作用**：基线格式变了，首次升级后按空基线处理一次，两端都存在的文件会在第一轮表现为 `localAdded`/`remoteAdded`（默认勾选，内容相同会因签名一致而被跳过，不会重复传输）。这个过渡可以接受，但要先确认。

## 2. 问题 3：取消不阻断删除

**证据**：`service.ts:168-210` 的动作循环和两个删除分支都没有检查 `cancelled`；只有 `service.ts:94`、`:110` 的分片循环会检查。`cancel()`（`:233-237`）只置标志。

**改法**：

1. 把动作执行循环抽到 `executor.ts`，依赖注入 `{ upload, download, deleteLocal, deleteRemote, isCancelled }`，service 只负责接线。这样取消时序可以单测，不用起 Electron。
2. 每个动作开始前、每个删除目标前检查 `isCancelled()`，命中就抛「已取消」。
3. 取消时保存「已完成动作」的部分基线（见问题 2 的规则），然后向上抛。界面维持现在的「已取消」提示，不新增 stage。
4. 语义写进契约：取消 = 不再开始新动作，当前动作的分片/删除尽快停下，已完成的保留，不做未完成项的基线记忆。

**残余**：取消发生在传输中途会留下不完整分片，这一版不处理，记入已知限制。

## 3. 问题 4：JPG/PNG 与共享 stem

**证据**：`diff.ts:520-527` 每首歌只保留一个封面（jpg 优先）；`diff.ts:583-589` 只生成一个封面伴生；`diff.ts:729-732` 删除目标只有「音频 + 歌词 + 这一个封面」。复现输出：

```
删除目标: [ 'song.flac', 'song.lrc', 'song.jpg' ]   // song.png 不在目标里
```

另外发现：同目录 `song.mp3` 与 `song.flac` 共享 `song.lrc` / `song.jpg`，删除 `song.mp3` 时会把两个音频共用的伴生文件一起删掉：

```
删除 song.mp3 的实际目标: [ 'song.mp3', 'song.lrc', 'song.jpg' ]
```

**改法（P2）**：

1. 删除计划单独生成「该侧要删的伴生文件」：`.lrc` + `.jpg` + `.png` 中实际存在的那几个（`localFs.deleteFile` 已容忍 ENOENT，也可以无条件列全）。
2. 共享保护：同 stem 还有别的音频留在该侧时，只删音频、不删伴生。
3. 不改 `cover` 字段的语义（传输仍按 jpg 优先）；删除侧单独带列表，避免污染 `FileIndex` 和 RPC。
4. 测试：双封面删除、共享 stem 保护、对端不支持封面索引时不删对端封面。

**待定**：`.krc` 要不要随音频一起删？当前同步链路完全不碰 `.krc`，我倾向保持「不碰」。

## 4. 不改：问题 1（伴生失败不可重试）

复核成立：音频先传、伴生逐个传，任一失败就结束该动作并记错；下次判定时音频已一致（`diff.ts:619-626` 直接 `continue`），而伴生按契约不参与变更判定（`diff.ts:600-601`），所以永远不会重试。

这是 2026-11-23 已确认的取舍：伴生文件漏传可以接受，接收端按需补全。代码不改，只在契约里写明「失败不会自动重试，需要重新匹配或改动音频后再同步」。

## 5. KRC 口径

**证据**：`diff.ts:15` 同步索引只认 `lrc`；`fileState.ts:50` 桌面批量补全把 `.krc/.KRC` 算作已有；移动 `state.ts:61-66` 只认 `.lrc/.LRC`；桌面播放 `renderer/utils/music.ts:145-155` 确实会解码 `.krc`。

**处置**：`phase6-sync-sidecar-design.md` 的「同步/播放链路均不把 `.krc` 当歌词」已更正。行为上保持双端差异——桌面按自己的播放能力判定，移动不支持 `.krc` 就不算已有。同步不纳入 `.krc` 的结论不变（漏传可接受）。

## 6. 维护项

- **测试入口**：两端各加 `npm run test`，一个命令串起现有业务脚本（桌面 8 个、移动 5 个）。这是本地就能用上的收益，先做。
- **CI**：两份 `build-test.yml` 都只监听目标为 `dev` 的 PR，只跑 lint + 构建；移动未跑 `tsc`，Node 版本（桌面 22 / 移动 20）与 `.nvmrc`（18）也不一致。要不要改取决于你是否用 GitHub PR 流程；如果只在本地推 `master`，优先级放低。
- **README**：桌面写 Electron 40、实际依赖 42.11.6、browserslist 停在 Electron 22.3.0；移动写「已移除全部在线能力」，但在线歌词/封面匹配已经可用。文案可以修；browserslist 是不是有意保留旧目标需要你确认。

## 7. 建议顺序与写范围

| 批次 | 内容 | 写范围 |
| --- | --- | --- |
| P1 | 基线语义 + 取消阻断 + 部分基线保存 | 桌面 `sync/musicFile/{service,diff,baseline,executor}.ts`、`tests/music-file-sync.test.ts` |
| P2 | 删除伴生（含共享保护） | 桌面 `diff.ts`、`tests/music-file-sync.test.ts` |
| P2 | `npm run test` | 两端 `package.json` + 各自的测试入口脚本 |
| P3 | README / CI / browserslist | 按拍板结果 |

移动端本轮没有要改的逻辑。

## 8. 需要你拍板

2026-11-23 已确认按推荐方案执行：取消时保存已完成动作的部分基线；同 stem 还有别的音频时保留共享伴生文件；基线按设备 + 根目录键控；`.krc` 不纳入同步。CI 暂不动，先补本地测试入口。

## 9. 2026-11-23 修复记录（P1 已交付）

- 基线：`diff.ts` 新增 `computeNextBaseline` / `applyExecutedToBaseline` / `parseBaseline` / `BaselineKey`；`baseline.ts` 改为带键的对象格式；`service.ts` 收尾改成增量更新，取消时保存部分基线。
- 取消：新增 `executor.ts`（无运行时依赖），`runActions` 在每个动作、每个目标前检查取消；service 只做接线。
- 测试：新增 `tests/music-file-baseline.test.ts`（31 assertions），覆盖跳过删除保留、成功删除移除、失败上传不入基线、scope 剪枝、键控、取消时序与失败继续。
- 门禁：桌面 `npm run lint`、`npm run build` 通过；9 套业务脚本合计 710 assertions 全过（原 679 + 新增 31）。移动 `npm run lint`、`npm run tsc` 通过（`diff.ts` 镜像同步，行为未变）。
- 兼容：旧版裸数组基线原样沿用一次，下一次保存升级为带键格式，避免升级首轮把删除误判成新增。
- 提交：桌面 `3b5b4123`、`cab0d2d3`；移动 `b1959752`、`f19460a1`。
- 未做：PC↔Android 真机取消与断点手测；取消留下的不完整分片仍未清理。
- 下一批（P2）：删除伴生文件补齐 jpg+png 与同 stem 共享保护；两端 `npm run test`。

## 10. 2026-11-23 修复记录（P2 已交付）

- 删除完整性：`FileItem.covers` 保留同 stem 全部封面；`localSidecars` / `remoteSidecars` 改为「歌词 + 全部封面」；同 stem 还有其他音频时只删音频。
- 兼容：旧索引没有 `covers` 时退回 `cover` 单值；旧对端没有 `coverSupport` 时仍不删除对端封面。
- 测试入口：两端新增 `tests/run-all.mjs`，`npm run test` 串起 9 / 5 套脚本并汇总文件级结果。
- 门禁：桌面 `lint` / `build` 通过，9 套 715 assertions；移动 `lint` / `tsc` 通过，5 套 608 assertions；`sync-sidecar-probe` 21 通过；两端 `diff.ts` SHA256 一致。
- 提交：桌面 `2baf5970`，移动 `8c684f93`。
- 未做：CI 接入（取决于是否走 PR）、真机手测、`browserslist` 目标确认。

## 11. 2026-11-23 复审修复

Codex 复审又提出 5 条：换本地目录误判删除、设备名串用基线、大小写不同的共享封面、最后目标期间取消、移动端 Node 18 跑测试。已全部处理，逐条说明见 [codex-review-response.md](codex-review-response.md)。

## 12. 2026-11-23 第二轮复审修复

第二轮复审提出 3 条：旧基线绕过目录校验、A→B→A 覆盖基线、客户端配对 ID 不稳定。已修复，说明见 [codex-review-2-response.md](codex-review-2-response.md)。

## 13. 2026-11-23 第三轮复审修复

第三轮复审提出 4 条：迁移提示不显示、二次比较恢复默认勾选、部分损坏静默当空、备份失败仍覆盖。已修复，说明见 [codex-review-3-response.md](codex-review-3-response.md)。
