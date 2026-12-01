# 下一轮交接：移动端专辑封面匹配（Phase 3）

> **本阶段已交付（2026-11-13）**：移动端提交 `c16c5695`，APK `v1.9.2`；后续 Phase 4（歌词翻译/罗马音）与收尾
> 补丁已交付，移动端 HEAD 已推进到 `eb79bbe1`（`v1.9.5`）。本文件保留为 Phase 3 启动/交付上下文；最新待办见
> `docs/phase4-next-round-handoff.md`、交付记录见 `docs/phase4-handoff.md`。
>
> 交接对象：下一轮新会话的 Lead / 开发
> 当前工作目录：`E:\WorkSpace\LXMusic`
> 本文件是 Phase 3 的启动上下文；先读它，再读 `docs/phase3-mobile-cover-plan.md`（详细计划）、
> `docs/phase2-design.md` §2（桌面封面实现，可直接参考）、`docs/qa/phase2-qa.md`（Q1 跨扩展名备份修复）。
> 关联：`docs/phase2-handoff.md`（二期交接）、`docs/online-lyrics-match-design.md`（一期契约）。

---

## 0. 当前仓库状态（2026-11-12，开工前先复核）

### 桌面端 `lx-music-desktop`（工作区干净）
```
84b108e5 feat: 桌面端专辑封面匹配与逐字歌词     ← 二期，已交付
23cb3100 feat: 在线歌词匹配（外挂 LRC）与歌词来源切换  ← 一期
```
- 二期门禁：lint 0；build 0（main/renderer/renderer-lyric）；单测 `media-match 87 / cover-match 90 / word-sync 77` 全过；四语 i18n 通过。
- 二期 QA：**通过**（Q1 已修复复验），报告 `docs/qa/phase2-qa.md`。
- 安装包：`lx-music-desktop/build/lx-music-desktop-v2.12.6-x64-Setup.exe`（2026-11-12 22:30，约 115MB）。

### 移动端 `lx-music-mobile`（有与本轮无关的遗留改动）
```
c3095eb1 feat(mobile): 在线歌词匹配（外挂 LRC）与歌词来源切换  ← 一期
ab5a8b95 fix(mobile): 区分音频焦点抑制与暂停，修正音频卸载重启提示
```
工作区仍有 2026-11-12 的「播放进度卡死看门狗」未提交改动，**与 Phase 3 无关，不要动、不要误提交**：
```
 M src/app.ts
 M src/plugins/player/service.ts
 M src/utils/diagnostics.ts
 M src/utils/playbackHeartbeat.ts
?? .diagnosis/playback-progress-stall-2026-11-12.md
?? src/utils/playbackStallGuard.ts
```
处理建议：开工时先 `git -C lx-music-mobile status`；如需干净树，先问用户是否单独提交这批卡死修复，不要擅自回退。

### 文档
- `docs/phase3-mobile-cover-plan.md` —— 本轮详细计划（范围/文件规则/数据源/UI/任务/验收/风险）。
- `docs/phase2-design.md` —— 桌面二期契约（封面 §2、逐字 §3）。
- `docs/qa/phase2-qa.md` —— 二期 QA 报告（含 Q1 备份边界修复，移动端要复用）。
- `docs/source/cover/README.md` —— 封面源实测（QQ 17/17、iTunes 16/17、MusicBrainz/Deezer 不接）。
- `docs/source/wordsync/README.md` —— 逐字源（本轮不需要，但移动端读 `.lrc` 时会遇到 `[awlrc:]`）。
- 注意：以上都在仓库根 `docs/`，根目录不是 git 仓库；两个子仓库各自独立提交。

---

## 1. 已交付、可复用的基础

### 桌面二期（封面）
- 主进程：`src/main/modules/coverMatch/{index,rendererEvent,matcher,coverFile}.ts`、`providers/{qq,itunes}.ts`。
- 纯逻辑：`src/common/utils/coverMatch/score.ts`。
- 渲染：`CoverMatchModal.vue`、`core/music/cover.ts`、`views/List/MusicList/useCoverMatch.js`。
- 可搬结论：
  1. QQ 封面走 `client_search_cp` 的 `albummid` → `T002R500x500M000<albummid>.jpg`（缩略图 R150）；下载必须
     `Accept: image/jpeg,image/png`，否则可能拿到 WebP。
  2. iTunes：`entity=song`，CJK 用 `country=jp`、否则 `us`；0 结果换 store 一次；`100x100bb` → `600x600bb`。
  3. 同名图只认小写 `.jpg/.png`；读链路优先 jpg 再 png；webp 不认。
  4. 备份/覆盖：`.bak` 只保留第一次；另一扩展名旧图若已有 `.bak`，先暂存 `<image>.bak.replaced.tmp`，写成功后删、
     失败恢复（**这是二期 QA 的 Q1，移动端必须照做**）。
  5. 覆盖后刷新：桌面用 `?v=mtime` 查询串击穿 Chromium 缓存；移动端可用同样思路，但需真机验证 Fresco 行为。
  6. 评分：0.5 标题 + 0.3 歌手 + 0.2 时长 + 专辑 +0.05，伴奏 `*0.5`，专辑维度去重，≤20 条。

### 移动一期（歌词，可复用）
- `src/core/mediaMatch/`：provider 编排、节流/超时/AbortSignal、QQ 搜索。
- `src/utils/lrcFile.ts`：**真实路径判定**（`content://`/缓存/私有目录禁用）、备份、tmp+rename、回退、状态，Phase 3 直接照搬。
- `src/utils/fs.ts`：`react-native-file-system` 封装，`writeFile`/`readFile` 支持 base64。
- `src/components/LyricsMatchModal/`：候选弹窗结构（搜索/列表/预览/应用/错误恢复）。
- `src/screens/Home/Views/Mylist/MusicList/ListMenu.tsx`：本地歌曲菜单插入方式。
- `src/utils/localMediaMetadata.ts readPic`：只读内嵌封面（Phase 3 只加“先读同名图”，不改内嵌逻辑）。

---

## 2. Phase 3 目标（移动端封面匹配）

一句话：给移动端本地歌曲加「在线匹配封面」→ 多候选 → 预览 → 选中后写**歌曲同目录同名** `Song.jpg` / `Song.png`；
不内嵌音频、不改音频；播放页能立即看到新封面。

范围 / 非目标 / 文件规则 / UI / 验收：见 **`docs/phase3-mobile-cover-plan.md`**（本文件不重复全文）。

关键约束：
- 只处理真实文件系统路径；`content://`、App 缓存/私有副本、SAF 一律禁用入口并提示。
- 只接受 JPEG/PNG（magic + 200–4000px + ≤8MB）；webp 拒绝。
- 旧图备份 `.bak`（只留第一次），tmp+rename 原子写，失败不破坏原图；支持「恢复原封面」。
- 应用/回退后刷新当前播放封面（若命中），不打断播放。
- 不新增 npm 依赖（网络/文件/图片头解析都用现有能力）。
- 三语 i18n（zh-cn / zh-tw / en-us），key 命名与桌面一致。

---

## 3. 建议实施顺序（3–5 人日）

| 顺序 | 任务 | 产出 |
|---|---|---|
| T1 | 纯逻辑：`src/utils/coverMatch/score.ts`、`image.ts`（magic/尺寸） | 可单测的评分/校验 |
| T2 | 文件规则：`src/utils/coverFile.ts`（路径/状态/备份/原子写/回退/跨扩展名暂存） | 与 `lrcFile.ts` 同模式 |
| T3 | 数据源：`src/core/coverMatch/providers/{qq,itunes}.ts` + `index.ts` 编排 | 搜索/下载/去重/评分 |
| T4 | 接线：`getPicUrl` 同名图优先、`CoverMatchModal`、`ListMenu`、`MusicList`、i18n、刷新封面 | 可用闭环 |
| T5 | 验证：`tsc` / `lint` / `build-test`、纯逻辑测试、真机手测（写盘/显示/回退/只读目录/SAF 拦截） | 证据 |
| T6 | QA + 打包 release APK + 文档更新 | 交付 |

团队建议（若用 Agent Teams）：
- Lead：共享契约（类型/i18n/入口）+ 最终复核 + 打包；
- mobile-dev：T1–T4；
- qa：独立复跑 T5、写 `docs/qa/phase3-qa.md`；
- 写范围按文件拆分（core/coverMatch、utils/coverFile、components/CoverMatchModal、ListMenu 等），共享文件由 Lead 先落地。

---

## 4. 验收标准（详见计划 §8）

- [ ] `npm run tsc` / `npm run lint` / `npm run build-test` 全过（build-test 后清理 `index.android.bundle`、`res/`）。
- [ ] 真实路径歌曲菜单可用；`content://`/缓存路径禁用并提示。
- [ ] 多候选、缩略图/预览、应用后生成同名 jpg/png、旧图变 `.bak`、音频 hash/mtime 不变。
- [ ] 当前播放歌曲应用后封面立即刷新；「恢复原封面」生效。
- [ ] 只读目录/磁盘满提示且不破坏原图。
- [ ] 移动端读桌面二期 `.lrc`（含 `[awlrc:]`）仍只显示行级、不露标签（回归）。
- [ ] 三语 key 完整。
- [ ] 真机手测清单（用户配合）：写盘/显示/回退/SAF 拦截/卸载重装后仍显示。

---

## 5. 风险与开放问题

1. Android 11+ scoped storage：写用户目录可能失败；沿用一期 `.lrc` 的失败提示，必要时引导换目录/后续接 SAF。
2. SAF/`content://` 写回：v1 不做，入口禁用。
3. 图片缓存：`?v=mtime` 在 Fresco 上是否生效需真机验证；退化方案是复制到缓存目录用带 mtime 的新文件名。
4. iTunes 在移动网络可能超时：失败静默降级 QQ。
5. 删除歌曲是否连带删同名图/`.bak`：待用户确认，避免误删自有图片。
6. iOS 未验证，不承诺。
7. 跨端同步：同名图不在 musicFile 同步范围，换端需重新匹配。
8. QQ 非官方接口长期稳定性；失败降级，不批量预取、不落盘密文。

---

## 6. 新会话起步动作

1. `git -C lx-music-desktop status`（应为干净）与 `git -C lx-music-mobile status`（应只剩播放卡死遗留，别动）。
2. 读本文件 → `docs/phase3-mobile-cover-plan.md` → `docs/phase2-design.md` §2 → `docs/qa/phase2-qa.md` Q1 部分。
3. 确认移动端沿用的现有能力：`src/utils/lrcFile.ts`、`src/utils/fs.ts`、`src/core/mediaMatch/`、`LyricsMatchModal`。
4. 按 T1→T6 推进；先纯逻辑/文件规则，再接 provider，最后 UI；每步跑 `tsc`/`lint`。
5. 真机不可用时，静态门禁 + 纯逻辑测试先过，真机清单交用户；完成后独立 QA + release APK + 更新文档。
6. 完成后：移动端提交（不 push，除非用户要求）、更新 `docs/phase3-mobile-cover-plan.md` 状态与本文、写 `docs/qa/phase3-qa.md`。

---

## 7. 下一轮新对话提示词（可直接粘贴）

```text
继续 LXMusic Phase 3（移动端专辑封面匹配）：先读 docs/phase3-handoff.md，再读 docs/phase3-mobile-cover-plan.md 与 docs/phase2-design.md 的封面部分。目标：移动端本地歌曲在线匹配封面，写成同目录同名 jpg/png（不内嵌音频、不改音频），QQ 主源 + iTunes 回退；复用移动一期 src/utils/lrcFile.ts 的真实路径判定/备份/原子写模式，SAF/content:// 与缓存副本禁用；应用/回退后刷新当前播放封面。先确认 git 状态：桌面已提交 84b108e5，移动端一期已提交 c3095eb1，工作区还有与本轮无关的播放卡死遗留改动，不要动。按计划的 T1–T6 组织开发与独立 QA，门禁 tsc/lint/build-test，真机手测需用户配合，完成后提交代码并打 release APK。
```

---

## 8. 交付记录（2026-11-13，Phase 3 已完成）

> 本文件原为「开工交接」，Phase 3 已于 2026-11-13 交付；以下为最终状态，后续会话无需再开工。

### 8.1 仓库状态

- 移动仓库 `lx-music-mobile`：`c16c5695 feat(mobile): 在线匹配专辑封面（同目录同名图，QQ 主源 + iTunes 回退）`
  - 基线 `7eece7f5`（播放卡死修复与歌词弹窗修复已在此前提交，本轮未触碰）；
  - 23 files changed, 2777 insertions(+), 24 deletions(-)；工作区干净；**未 push**。
- 桌面仓库 `lx-music-desktop`：无改动，保持 `84b108e5`。
- 根目录 `docs/` 不是 git 仓库，本轮文档（契约/QA/计划状态）直接落盘。

### 8.2 交付内容（与 §3 任务对应）

| 任务 | 产出 |
|---|---|
| T1 | `src/utils/coverMatch/{score,image}.ts`、`src/utils/localPathCheck.ts` |
| T2 | `src/utils/coverFile.ts`（备份/原子写/回退/跨扩展名暂存，平移桌面二期含 Q1 修复）；`lrcFile.ts` 改为复用路径判定 |
| T3 | `src/core/coverMatch/{index.ts,providers/qq.ts,providers/itunes.ts}`；`getPicUrl` 同名图优先（`?v=mtime`） |
| T4 | `src/components/CoverMatchModal/{index.tsx,CandidateItem.tsx}`、`ListMenu.tsx`、`MusicList/index.tsx`、37 个三语 key、`refreshPlayingCover` |
| T5 | `tests/cover-match.test.mjs`（212 断言）；tsc/lint/build-test 全 0 |
| T6 | 独立 QA `docs/qa/phase3-qa.md`（Pass，0 阻断）；release APK v1.9.2（versionCode 79） |

### 8.3 门禁/QA 结论

- `npm run tsc` / `npm run lint` / `npm run build-test`：全部 exit 0（build-test 产物已清理）。
- 开发测试 212 passed；独立 QA A1–A4 190 断言 + A5–A6/A8/A9/UI 159 断言，全 0 失败；i18n 三语齐全。
- QA 非阻断问题：C1 `invalid_file` 未映射文案、C2 provider 日志多记 message、C3 未使用错误码/重复校验（均 P3，见 QA 报告 §5）。
- 契约偏差 9 项已由 QA 逐条确认（`docs/qa/phase3-qa.md` §6）。

### 8.4 剩余事项（用户配合）

- 真机手测：`docs/qa/phase3-qa.md` §8，重点「应用后立即刷新」「只读目录/SAF 拦截」「卸载重装后仍显示」；
- `?v=mtime` 若在 Fresco 上无效，退化方案为缓存目录复制带 mtime 新文件名（计划 §5）；
- 删除歌曲是否连带清理同名图/`.bak` 仍未决（本轮不做，避免误删用户自有图片）。

