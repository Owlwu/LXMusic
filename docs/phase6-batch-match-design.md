# Phase 6：一键补全缺失歌词/封面（桌面端 + 移动端）

> 桌面端入口现为「我的列表 → 批量处理 → 歌词与封面」，支持选择处理范围和单独补全歌词或封面。下文保留初版设计，当前桌面端行为见[批量处理与标签修复](design/批量处理与标签修复.md)。

> 移动端在「我的列表」点击「补全」开始只读扫描。扫描窗口可收起，歌单顶部显示进度。扫描后点击「待确认」查看原歌单和缺失数量，选择「后台补全」后才联网并写入，弹窗自动收起。切换页面或歌单不会取消任务。点击进度可查看详情或取消，完成后点击「查看结果」。一次只保留一个任务，关闭结果后可开始下一批。任务保存在应用进程内，系统挂起应用时可能暂停，进程结束后不会续跑。

> 生成时间：2026-11-21
> 状态：已实现并通过静态/单元/真实文件验收；GUI 与真机运行期手测待用户复核（见 `docs/archive/qa/phase6-qa.md`）
> 关联：`docs/archive/handoffs/post-acceptance-fixes.md`、`docs/archive/handoffs/phase4-handoff.md`（单曲在线匹配歌词/封面的既有实现）

## 1. 用户需求

> 加个新功能，移动端和桌面端都需要。
> 一键给当前列表所有不存在歌词或封面的歌曲，扫描并添加歌词或封面（默认查询到的最符合的一个）。
> 需要该歌曲没有内嵌歌词或封面，并且也没有独立的歌词或封面文件。

拆解为必须满足的验收点：

1. 两个客户端都要有入口，作用于**当前列表**（不是全库）。
2. 一次操作扫描列表里**所有**歌曲；只有本地歌曲可处理，非本地歌曲跳过。
3. 判定「缺失」必须同时满足「没有内嵌」且「没有独立文件」：
   - 歌词缺失 = 音频内嵌歌词不可用 **且** 同目录没有同名 `.lrc` / `.LRC`（桌面端还包括 `.krc` / `.KRC`）。
   - 封面缺失 = 音频内嵌封面不存在 **且** 同目录没有同名 `.jpg` / `.png`。
   - 空文件按不存在处理（0 字节不算有）。
4. 歌词或封面任意一项缺失就处理该项；两项都缺失就都补。
5. 自动选择查询结果里最符合的一个，不弹候选选择框：
   - 歌词：按现有排序取第 1 个候选；若无有效歌词（占位/纯音乐/接口失败），按弹窗既有规则沿排序再试最多 4 个 `score >= 0.6` 且非 `instrumental` 的候选。
   - 封面：按现有排序取第 1 个；下载/校验失败时最多再试后续 2 个。
6. 只新增文件，不覆盖已有独立文件：既然参与处理的歌曲本来就没有 `.lrc`/封面，`applyLrc` / `applyCoverImage` 的既有备份/原子写逻辑保持不变即可。
7. 长任务必须有进度与取消，结束后给出汇总；中途取消保留已完成结果。
8. 应用成功后：正在播放的歌曲立即刷新歌词/封面；歌词来源偏好切到 `lrc`（与单曲弹窗一致）。

## 2. UI / 交互契约

### 2.1 入口

- 桌面端：`视图/列表/歌曲列表` 顶部新增一条列表工具条（不是每个歌曲行），右侧按钮文案
  `batch_match__btn`（zh-cn：`一键补全缺失歌词/封面`）。点击后确认。
- 移动端：歌曲列表顶部当前列表栏（`ActiveList`）在搜索按钮旁新增「补全」按钮
  （`batch_match__btn_short`，短文案避免截断）。点击后确认。

两端入口都只对「当前列表」生效；列表为空或没有本地歌曲时给提示，不发请求。

### 2.2 流程

1. 点击入口 → 确认框 `batch_match__confirm`（说明将扫描列表、自动写入第一个结果、只处理内嵌与独立文件都缺失的歌曲）。
2. 确认后打开进度弹窗：
   - 扫描阶段：显示 `batch_match__scanning` + `batch_match__scan_current`（`{current}/{total}`、歌曲名）。
   - 补全阶段：显示 `batch_match__match_current`，并实时显示成功/失败/跳过计数。
   - 有「取消」按钮（`batch_match__cancel`），取消后不再开始新歌曲，等当前歌曲结束即收尾。
3. 结束：
   - 没有缺失歌曲 → `batch_match__none`。
   - 有处理 → `batch_match__summary`：`补全歌词 {lyric} 首 / 补全封面 {cover} 首 / {failed} 首失败 / {skipped} 首跳过`。
   - 中途取消 → `batch_match__canceled`（附已处理数量）。
4. 进度弹窗关闭后，若有歌曲被改动，已完成项立即在列表/播放页生效（歌词来源写入列表 meta，正在播放的刷新）。

## 3. 处理顺序与限速

- 逐首串行处理（并发 1），每首内部先处理缺失歌词，再处理缺失封面。
- 每首之间留 ~200ms 间隔，避免瞬时压垮三个歌词源/两个封面源。
- 单曲失败不影响后续歌曲；所有异常都计入 `failed` 计数并写日志。
- 扫描阶段同样串行（本地文件元数据解析可能较慢），先统计待处理歌曲再进入补全阶段。

## 4. 复用既有能力（不要重写）

### 桌面端

- 搜索/取词/写 LRC：`src/main/modules/mediaMatch/`（`matcher.ts`、`lrcFile.ts`、`rendererEvent.ts`）。
- 搜索/下载/写封面：`src/main/modules/coverMatch/`（`matcher.ts`、`coverFile.ts`、`rendererEvent.ts`）。
- 渲染层 IPC 包装：`src/renderer/utils/ipc.ts`；错误码映射：`src/renderer/utils/mediaMatch.ts` / `coverMatch.ts`。
- 歌词来源/刷新：`src/renderer/core/music/lyricSource.ts`；封面刷新：`src/renderer/core/music/cover.ts`。
- 新增 IPC：`media_match.get_file_state`（入参 `{ filePath }`，返回内嵌/同目录文件是否存在）。
  - 主进程解析一次 `music-metadata`，同时给出内嵌歌词与内嵌封面；同目录文件用 `fs.stat` 判断（>0 字节）。
  - 已有 `.lrc` 且已有封面时不得调用 `parseFile`（性能）。
- 前端批次编排放在 `src/renderer/views/List/MusicList/`（与 `useLyricsMatch.js` / `useCoverMatch.js` 同级），
  进度弹窗放 `src/renderer/components/common/BatchMatchModal.vue`。

### 移动端

- 歌词：`src/core/mediaMatch/index.ts`（`searchLyrics` / `getCandidateLyric` / `applyLrcToMusic` / `updateMusicLyricSource`）。
- 封面：`src/core/coverMatch/index.ts`（`searchCoverCandidates` / `applyCoverCandidate` / `refreshPlayingCover`）。
- 文件状态：新增 `src/utils/batchMatch/state.ts`：
  - 同目录歌词：`getLrcFilePath` + `.LRC`，`existsFile` + `stat` 非 0；
  - 同目录封面：`getCoverImagePathIfExists`（`src/utils/coverFile`）；
  - 内嵌歌词：`readEmbeddedLyric`（`src/utils/localMediaMetadata`）；
  - 内嵌封面：`readPic`（native 模块，返回缓存路径；空/抛错 = 无）。
- 批次编排：新增 `src/core/batchMatch/index.ts`（不依赖 React），由组件层传入进度回调/取消信号。
- 进度弹窗：`src/components/BatchMatchModal/index.tsx`，用 `components/common/Dialog` 展示动态进度。

## 5. 自动选择规则（两端一致，建议抽成纯函数并单测）

输入候选数组（已由 `rankCandidates` / `rankCoverCandidates` 按 score 降序），输出尝试顺序：

- 歌词：`[0, ...(1..4 中 !instrumental && score >= 0.6 的下标)]`；按顺序取词，第一个 `lyric.trim()` 非空且写入成功即采用。
- 封面：`[0, 1, 2]`；按顺序下载+写入，第一个成功即采用。

歌词写入成功后：桌面 `setMusicLyricSource(musicInfo, 'lrc', listId)`；移动 `updateMusicLyricSource({ listId, musicInfo, source: 'lrc' })`。

## 6. 边界与已知取舍

- 非本地歌曲（`source !== 'local'`）不处理，也不计失败。
- 本地文件不存在：计 `skipped`（不是失败），避免坏路径污染失败数。
- 空 `.lrc` / 空图片：按缺失处理，可补全（写入时走既有备份逻辑，备份 0 字节文件也无害）。
- 扫描大列表时逐首解析元数据可能耗时；UI 必须有实时进度与取消。
- 取消无法中断已经发出的网络请求（桌面搜索 IPC 最长 15s、移动单源 8s/整体 12s），取消后最多等当前请求结束。
- 若歌曲本身是纯音乐且所有候选都不可用：计失败，不写空歌词。

## 7. 验收 / 门禁

桌面端：

- `npm run lint` → 0
- `npm run build` → main / renderer / renderer-lyric 成功
- `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/media-match.test.ts` 等既有测试全过
- 新增 `tests/batch-match.test.ts`：文件状态判定真值表、自动选择顺序、i18n 四语 key、IPC/UI 接线
- 用真实本地文件（`E:\WorkSpace\LXMusic\localmusic`）验证：有 `.lrc` 的歌曲判定有歌词、无封面歌曲判定缺封面；
  有条件时做一次真实歌词/封面候选查询（打印候选数与首个候选）。

移动端：

- `npm run tsc` → 0
- `npm run lint` → 0
- `npm run build-test` → 成功（产物清理）
- 新增 `tests/batch-match.test.mjs`；既有 `cover-match` / `lyrics-translation` / `music-sidecar` 全过
- 真机行为（进度、取消、写入权限）需用户在 Android 真机复核（本环境无真机）。

## 8. i18n key（统一命名，前缀 `batch_match__`）

| key | zh-cn 参考 |
| --- | --- |
| `batch_match__btn` | 一键补全缺失歌词/封面 |
| `batch_match__btn_short` | 补全 |
| `batch_match__title` | 一键补全歌词/封面 |
| `batch_match__confirm` | 将扫描当前列表中的 {total} 首本地歌曲，并为缺少歌词或封面的歌曲自动写入匹配到的第一个结果。仅处理音频内嵌与同目录同名文件中都没有歌词/封面的歌曲。是否继续？ |
| `batch_match__scanning` | 正在扫描本地文件… |
| `batch_match__scan_current` | 扫描中 {current}/{total}：{name} |
| `batch_match__matching` | 正在补全… |
| `batch_match__match_current` | {current}/{total}：{name} |
| `batch_match__none` | 当前列表没有需要补全的歌曲 |
| `batch_match__no_local` | 当前列表没有本地歌曲 |
| `batch_match__cancel` | 取消 |
| `batch_match__canceled` | 已取消，本次已处理 {done} 首 |
| `batch_match__summary` | 完成：补全歌词 {lyric} 首，补全封面 {cover} 首；{failed} 首失败，{skipped} 首跳过 |

移动端语言包为 zh-cn / zh-tw / en-us；桌面端为 zh-cn / zh-tw / en-us / ko-kr。

## 9. 实施落点与验收结果

- 桌面端：`src/common/utils/mediaMatch/{fileState,batch}.ts`（纯逻辑）、`src/main/modules/mediaMatch/fileState.ts`
  （`music-metadata` 接线）、`media_match_get_file_state` IPC、`views/List/MusicList/useBatchMatch.js`、
  `components/common/BatchMatchModal.vue`、`MusicList/index.vue` 顶部工具条。
- 移动端：`src/utils/batchMatch/state.ts`、`src/core/batchMatch/{index,select}.ts`、
  `src/components/BatchMatchModal/index.tsx`、`MusicList/ActiveList.tsx` 当前列表栏按钮。
- 门禁与独立探针结果见 `docs/archive/qa/phase6-qa.md`：
  - 桌面 `lint/build` 通过，8 个测试套件全过（新增 163 assertions）；
  - 移动 `tsc/lint/build-test` 通过，4 个测试套件全过（新增 181 assertions）；
  - 独立真实文件探针 31 assertions：检测边界 + `.lrc`/封面真实写盘闭环 + 音频字节不变；
  - 共享 i18n 检查通过（含占位符一致性）。
- 未做：GUI 实际点击、移动真机、整批真实网络写盘、安装包/APK 重打。

## 10. 与本机「音乐文件同步」的关系（2026-11-22 更新：Sidecar v2）

一键补全只新增同目录 `.lrc` / 同名图片，不修改音频。`musicFile` 同步（PC 发起）已按
`docs/phase6-sync-sidecar-design.md` 升级为 v2，行为如下：

- **变更判定仍然只看音频**：`size` + 首尾 4KB 签名。只改/只加/只删 `.lrc`、`.jpg`、`.png`
  都不产生同步项；伴生文件不参与音频相等性判断。
- **索引**：`FileItem.lyric` 仍是同名 `.lrc`（接受 `.LRC`）；新增 `FileItem.cover`（小写
  `.jpg`/`.png`，jpg 优先）。`FileIndex.coverSupport` 标记本端支持封面索引。
- **新增歌曲**：上传/下载音频时，源侧有、target 没有的 `.lrc` / 封面会顺带传输；target
  已有的不传、不覆盖。
- **修改（conflict）**：按方向传音频后，同样只补 target 缺的伴生文件；target 已有歌词或
  任意格式封面时保持原样。源侧没有伴生文件时不会删除 target 的。
- **删除歌曲**：删除被删侧的音频时，连带删除该侧同名 `.lrc` 与封面（避免孤儿文件）；
  删除组默认不勾选，需手动勾选执行。
- **旧对端兼容**：旧对端没有 `coverSupport` → 发起端完全跳过对端封面（不传、不删），避免
  覆盖旧对端已有封面；歌词的“不覆盖”规则只依赖 `localHasLyric/remoteHasLyric`，可兼容旧对端。
  不改 RPC 方法签名、不 bump `featureVersion.musicFile`。
- **结论**：补全生成的歌词/封面现在会跟随歌曲同步；但**若对端已有同类文件则不会覆盖**，
  且只改伴生文件不会单独触发同步。实现与验收见 `docs/archive/qa/phase6-qa.md` §4。



