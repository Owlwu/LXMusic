# 音乐文件同步 · 歌词/封面伴生文件规则（Sidecar 同步 v2）

> 生成时间：2026-11-22
> 状态：**已实现并通过本机代码/单测/真实文件探针**；未做真机双端联调（见 §8）
> 相关资料为 [本地音乐文件同步设计](design/本地音乐文件同步-设计.md)和 [批量补全设计](phase6-batch-match-design.md) §10。
> 背景：一键补全会生成同目录 `.lrc` / 同名 `.jpg|.png`；用户要求同步以「歌曲文件」为准，伴生文件只搭车，且**不覆盖对端已有**。

## 1. 需求（用户原话拆解）

1. **音频一致时允许补传**。仅一侧存在的歌词或封面可以单独勾选。两侧都有同类文件时不比较内容。当前协议见[本地音乐文件同步设计](design/本地音乐文件同步-设计.md)。
2. **同步歌曲时，歌词和封面也一并同步**：
   - 对端**没有**该类伴生文件 → 顺带新增过去；
   - 对端**已有**该类伴生文件（无论内容/格式）→ **不覆盖、不删除**对端文件；
   - 两端伴生文件可以长期不一致（两端都有在线匹配能力）。
3. 同步**删除**歌曲时，连带删除被删侧的同名歌词与封面（避免孤儿文件；与既有 `.lrc` 删除行为一致）。
4. 评估对现有代码影响：可控则做，否则不做。结论：采用**可选字段 + 能力标记**的兼容扩展，不改 RPC 方法签名，影响可控。

## 2. 数据模型扩展

```ts
interface CoverItem {
  format: 'jpg' | 'png'
  size: number
  mtime: number
}
interface SidecarItem {
  path: string        // 相对同步根目录的 POSIX 路径
  size: number
  kind: 'lyric' | 'cover'
}
interface FileItem {
  path: string
  size: number
  mtime: number
  sig?: string
  lyric: LyricItem | null
  cover: CoverItem | null   // 新增
}
interface FileIndex {
  folders: string[]
  files: FileItem[]
  /**
   * 新增：本端扫描器是否支持封面索引。
   * 新版本 scanIndex 恒为 true；旧对端没有该字段 -> 发起端不传/不删对端封面，避免覆盖。
   */
  coverSupport?: boolean
}
```

- 封面只认**小写** `.jpg` / `.png`（与播放读取规则一致；`.JPG/.PNG` 不参与）。
- 同一首歌同名 `.jpg` 与 `.png` 同时存在时，按播放优先级取 `.jpg`；对端只要**任意一种**存在即视为「已有封面」。
- `.krc` 不纳入同步索引与传输。需要注意「播放不认 `.krc`」的说法不成立：桌面端 `getLocalMusicFileLrcLyric` 会解码 `.krc`，移动端不支持；桌面端一键补全也把 `.krc/.KRC` 算作「已有歌词」，移动端只认 `.lrc/.LRC`。因此 `.krc` 不会随同步传到接收端，接收端可能仍需在线匹配。`docs/archive/reviews/deepseek/issues-review.md` 记录了 2026-11-23 的复核结论。

## 3. 变更判定（不变）

`buildPlan` 仍只比较音频 `size` + 首尾 4KB 签名；**不比较** `lyric` / `cover` 的 size/mtime/内容/presence 差异。
因此只改歌词/封面不会出现在清单中。

## 4. PlanItem / Action 扩展

`PlanItem` 新增：

```ts
localHasCover: boolean
remoteHasCover: boolean
/** 方向为 upload 时要顺带传的伴生文件（源本地有、对端没有；cover 需 remoteCoverSupport） */
uploadSidecars: SidecarItem[]
/** 方向为 download 时要顺带传的伴生文件（源对端有、本地没有；cover 需 remoteCoverSupport） */
downloadSidecars: SidecarItem[]
/** delete_local 时要删除的本地伴生文件 */
localSidecars: SidecarItem[]
/** delete_remote 时要删除的对端伴生文件（cover 需 remoteCoverSupport） */
remoteSidecars: SidecarItem[]
```

`TransferAction` 用 `sidecars: SidecarItem[]` 取代 `hasLyric: boolean`：

| 动作 | 来源 sidecars |
| --- | --- |
| `remoteAdded` / conflict pull | `downloadSidecars` |
| `localAdded` / conflict push | `uploadSidecars` |
| `remoteDeleted`（删本地） | `localSidecars` |
| `localDeleted`（删对端） | `remoteSidecars` |

规则：

- `uploadSidecars`：本地有歌词 && 对端无歌词；本地有封面 && `remoteCoverSupport` && 对端无封面。
- `downloadSidecars`：对端有歌词 && 本地无歌词；对端有封面 && `remoteCoverSupport` && 本地无封面。
- 删除侧：删除该侧实际存在的歌词/封面（对端封面仅在 `remoteCoverSupport` 时）。
- **target 已有 → 不传**；源没有 → 不传（也不删 target）。

## 5. 传输 / 删除执行

- 传输：`targetsOf(action) = [audio, ...sidecars.map(s => s.path)]`，逐个走既有 `musicFile_read_file` / `musicFile_write_file`（通用路径，不改 RPC）。
- 进度总量：音频 size + 各 sidecar size。
- `delete_local`：删除音频 + `localSidecars` 路径。
- `delete_remote`：对音频与 `remoteSidecars` 逐个调用 `musicFile_delete_file(path, false)`；不改 RPC 签名。
- 任一 target 失败按现有逻辑计入本条 action 的 error，不中断整批。

## 6. 兼容性

- **不改 RPC 方法签名**、不 bump `featureVersion.musicFile`（仍为 1）。
- `FileIndex` 新字段为可选：旧对端忽略；新发起端读到旧对端 `coverSupport` 缺失 → **完全跳过对端封面**（不传、不删），避免覆盖旧对端已有封面。
- 歌词的「不覆盖」只依赖旧对端已有的 `localHasLyric/remoteHasLyric`，可与旧对端配合生效。
- 旧发起端（旧桌面）连新对端时仍按旧行为（会覆盖歌词、不处理封面）——无法修复旧版本行为，接受。

## 7. 影响面评估

| 层 | 改动 | 风险 |
| --- | --- | --- |
| 类型 | `music_file_sync.d.ts` 新增 `CoverItem` / `SidecarItem` / `cover` / `coverSupport` / plan 字段 / action 字段 | 低 |
| 扫描 | `scanEntries` 增加 `.jpg/.png`；`buildIndex` 挂封面；`scanIndex` 标 `coverSupport` | 低 |
| 判定 | `buildPlan` 只增加字段与 sidecar 列表，不改音频相等性 | 低 |
| 执行 | 传输/删除改为通用路径列表；进度合计加 sidecar size | 中低 |
| UI | 桌面清单增加「含封面」标签；移动端无发起 UI | 低 |
| 测试 | 既有 `music-file-sync` 用例改 action 形状；新增封面/不覆盖/旧对端/仅伴生变化用例 | 中 |

结论：影响可控，实施。

## 8. 验收

- 桌面：`npm run lint` / `npm run build` / 既有 8 套测试 + 更新后的 `music-file-sync` 全过。
- 移动：`npm run tsc` / `npm run lint` / 既有测试全过；新增同步索引纯逻辑测试（如可行）。
- 新增断言必须覆盖：
  1. 只改 `.lrc` / 只改 `.jpg` → `buildPlan` 无该项；
  2. 新增歌曲 + 本地有歌词/封面 → upload/download sidecars 正确；
  3. 对端已有歌词/封面 → 不传、不覆盖；
  4. 旧对端（无 `coverSupport`）→ 不传/不删封面；
  5. 删除歌曲 → 删除该侧歌词+封面；
  6. `.jpg` 优先于 `.png`；对端已有任意格式即视为已有；
  7. 进度字节数包含 sidecar。
- 真机/真机对话框交互由用户最终复核；本环境仅代码/单测/构建验证。

## 9. 实施与验收结果（2026-11-22）

- 桌面端：`diff.ts`（与移动端逐字节镜像，SHA256 `7ABB65C6…F4D03`）、`localFs.ts`（扫描封面 /
  `coverSupport` / 抽出通用 `deleteFile`）、`service.ts`（`getActionTargets` / 进度合计 sidecar 字节 /
  逐目标删除）、`music_file_sync.d.ts`、`MusicFileSync.vue`「含封面」标签、四语文案、同步设计文档、
  两个测试文件（`music-file-sync` 108 assertions、`music-file-fs` 40 assertions）。
- 移动端：`diff.ts` 镜像、`localFs.ts`（扫描小写封面 / `coverSupport`）、`music_file_sync.d.ts`、
  `.ai` 文档、新增 `tests/music-file-sync.test.mjs`（80 assertions）。
- 门禁：桌面 `lint/build` 通过，8 套测试全过；移动 `tsc/lint/build-test` 通过，5 套测试全过。
- Lead 独立探针：`docs/qa/tests/sync-sidecar-probe.mjs` **21 assertions 全过**，覆盖：
  仅缺伴生文件时可选补传、新增时歌词+封面搭车、冲突更新时目标已有歌词/封面不被覆盖、
  目标只缺歌词时只补歌词、旧对端跳过封面、删除连带删除歌词+封面、两端 `diff.ts` 字节镜像。
- 未做：真实 PC↔Android socket/RPC 联调、真机文件系统（NFD/长名/SAF）验证、UI 视觉截图。

## 10. 2026-11-23 修订：基线与取消语义

复核发现「收尾时用两端交集整体替换基线」会把用户跳过的删除项在下一轮变成默认勾选的上传；取消按钮也拦不住后续删除动作。详见 `codex/deepseek/issues-review.md`。

- 基线更新改为增量：`computeNextBaseline(prev, executed, finalLocal, finalRemote, scope)` 只把「本轮结束时两端都存在」的文件补进基线、把执行成功的删除移出；未勾选 / 失败 / 未执行的条目保留原状态。
- 取消时用 `applyExecutedToBaseline(prev, executed)` 只写已完成动作，再做中断，避免取消本身制造下一轮误判。
- 基线绑定 `deviceName + remoteRoot`，由 `parseBaseline` 校验；换设备或换目录按首次同步处理。旧版裸数组会原样沿用一次（避免升级首轮把删除当新增），下一次保存升级成带键格式。
- 取消语义：每个动作、每个目标（音频 / 伴生文件）前都检查 `cancelled`；命中后不再开始新动作，已完成结果保留。
- 动作编排抽到 `executor.ts`（无运行时依赖，便于用 node 直接测试）；`diff.ts` 与移动端保持逐字节一致。
- 验收：桌面 `lint` / `build` 通过，9 套测试全过（新增 `tests/music-file-baseline.test.ts`，31 assertions）；移动 `lint` / `tsc` 通过。
- 关联提交：桌面 `3b5b4123`（基线/取消）、`cab0d2d3`（旧版基线迁移兼容）；移动 `b1959752`、`f19460a1`（`diff.ts` 镜像）。

## 11. 2026-11-23 修订：删除伴生文件的完整性

- `buildIndex` 的 `FileItem` 增加 `covers`：同 stem 的 jpg 与 png 都保留；`cover` 仍是 jpg 优先的单值，供传输时判断「对端已有封面」。
- `delete_local` / `delete_remote` 的 sidecars 改为「歌词 + 该侧全部封面」。原实现只带一个封面，jpg/png 并存会留下另一张，只有 png 时则一张都不删。
- 同 stem 还有其他音频时，删除动作只删音频、保留共享的歌词/封面，避免误删另一个音频正在使用的文件。
- 旧索引没有 `covers` 字段时退回 `cover` 单值；旧对端仍受 `coverSupport` 限制，不删除对端封面。
- 已知取舍：同 stem 的多个音频都被删除时，伴生文件会留下（宁可留孤儿也不误删）。`.krc` 仍不纳入。
- 测试：`music-file-sync` 增加 5 条断言（113 总计）；桌面 9 套脚本合计 715 assertions。两端新增 `tests/run-all.mjs` 与 `npm run test`。
- 关联提交：桌面 `2baf5970`，移动 `8c684f93`。

## 12. 2026-11-23 复审修订（Codex 复审后）

复审记录见 [codex-review.md](archive/reviews/deepseek/codex-review.md)，逐条回应见 [codex-review-response.md](archive/reviews/deepseek/codex-review-response.md)。

- 基线键从 `deviceName + remoteRoot` 扩展为 `pairId + localRoot + remoteRoot`：`pairId` 取自实际执行 RPC 的连接（服务端模式用客户端 `clientId`），本地根目录参与匹配，换到空目录不会再被旧基线误判成「删除对端」。格式版本升到 2；旧版裸数组仍沿用一次。
- 删除守卫按**不区分大小写**的 stem 分组：Windows/macOS 上 `Song.jpg` 与 `song.jpg` 是同一个文件，避免删除一个音频时连带删掉另一个音频仍能读到的伴生文件。代价是大小写敏感系统上可能多留孤儿文件。
- 最后一个目标执行期间点的取消，动作完成后补一次检查，按取消收尾并保留该动作的基线记录。
- 业务测试入口要求 Node >= 22.18（内置类型擦除），`npm run test` 会先校验并给出明确错误；移动 RN 构建仍按 `.nvmrc` 的 Node 18。
- 关联提交：桌面 `a548dbb3`，移动 `1bd6e960`。

## 13. 2026-11-23 第二轮复审修订

复审记录与回应见 [codex-review-2-response.md](archive/reviews/deepseek/codex-review-2-response.md)。

- 基线存储升级到 v3：按 `pairId + localRoot + remoteRoot` 分别保存，最多 12 组，`updatedAt` 淘汰最旧。A→B→A 切目录不再互相覆盖。
- 旧格式（裸数组 / v1 / v2 / 损坏文件）标记为 `legacy`：迁移只保留当前两端都存在的路径，原文件备份为 `<baseline>.legacy`；`CompareResult.notice` 让界面显示警示，迁移后的第一次比较不默认勾选任何项。
- 客户端模式配对 ID 改用认证时取得的 `serverId`（随 `socket.data` 传递，自动重连也携带），只有缺少 `serverId` 时才退回 `serverName@hostPath`。
- 已知取舍：单侧文件的旧删除记忆在迁移后无法恢复；组合数上限 12。
- 关联提交：桌面 `855f5fc6`，移动 `869e4480`。

## 14. 2026-11-23 第三轮复审修订

复审记录与回应见 [codex-review-3-response.md](archive/reviews/deepseek/codex-review-3-response.md)。

- 迁移提示现在能真正显示：`noticeText` 已加入组件 `setup()` 的返回值。
- 迁移待确认状态随组合持久化：v3 条目带 `pendingMigration`，重复比较仍提示且不默认勾选，执行同步（含空清单确认）后才清除；取消同步保留。
- 基线读取区分 `missing` / `ok` / `legacy` / `corrupt`：零字节、JSON 损坏、缺 `entries`、当前条目损坏都按 `corrupt` 走备份 + 迁移 + 提示；「文件不存在」和「当前组合不存在」仍按正常首次同步处理。
- 备份失败不阻断迁移：提示里附加备份失败原因后继续（单用户场景下基线可重建，不值得为备份挡住同步；`.legacy` 备份只保留最近一次）。
- 关联提交：桌面 `b3bd4b26`，移动 `92b7d2a0`。

