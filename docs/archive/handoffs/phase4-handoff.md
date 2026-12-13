# Phase 4 交付记录：在线歌词匹配补中文翻译 / 罗马音（两端）

> 本文记录 2026-11-13 的交付。下方提交和构建信息属于当时的快照，当前工作区和构建入口见 [项目首页](../../../README.md)。

> 需求（2026-11-13，用户）：匹配歌词目前只有主歌词，要补中文翻译（主要）和罗马音；**两端都做**，
> **只默认打开翻译**（罗马音默认仍关）。
> 状态：**已交付**（2026-11-13）。桌面 `lx-music-desktop` 功能提交 `e66f689b`（v2.12.7）+ 文档提交 `afffaa3f`；
> 移动 `lx-music-mobile` 功能提交 `4bcca4bd`（v1.9.3 / versionCode 80）+ 文档提交 `b244c313`；均**未 push**。
> 后续移动端补丁：`6335fc88`（v1.9.4，歌曲菜单短标签）、`eb79bbe1`（v1.9.5，移除歌曲连带清理封面/歌词及备份 + P3）
> 见 [交付后修复记录](post-acceptance-fixes.md)。
> 后续桌面端补丁：`bb8247fb`（v2.12.8，匹配歌词弹窗固定尺寸）。
> 契约：`docs/phase4-lyrics-translation-contract.md`；QA 报告：`docs/archive/qa/phase4-qa.md`（通过，0 阻断，7 条 P3）。
> 安装包在功能提交上构建（`.ai` 文档不影响运行时）。

---

## 1. 为什么之前只有单行

1. 一期/二期匹配只写主歌词：`buildLrcText` 输出纯 `[mm:ss]正文`，没有 `tlrc/rlrc` 段。
   QQ/LRCLIB 都不提供翻译；一期实测 QQ `trans` 为空/`//` 占位，因此翻译/罗马音被列为非目标。
2. 播放器本身支持翻译/罗马音（`.lrc` 扩展段 `[awlrc:lrc:<b64>,tlrc:<b64>,rlrc:<b64>]`，
   两端 `parseLyric` 都解析），但显示开关 `player.isShowLyricTranslation` / `isShowLyricRoma` 默认是关的。

## 2. 本轮做法

- 新增**网易云歌词源**（`music.163.com` 非官方、无 key）：搜索候选 + 取词；取词额外返回行级
  `tlyric`（中文翻译）与 `romalrc`（罗马音），失败静默降级，不影响 QQ/LRCLIB。
- 应用时把翻译/罗马音写入歌曲**同目录同名** `.lrc` 的扩展段：
  `[awlrc:lrc:<b64>,tlrc:<b64>,rlrc:<b64>]`；不写音频、不内嵌、无新增依赖。
  无翻译/罗马音时输出与旧版**逐字节一致**（QA 用 `git show` 基线对照）。
- 匹配弹窗：候选来源新增「网易云音乐」；预览在主行后插翻译行、再罗马音行（小字弱色，≤30 行），
  并显示「含中文翻译 / 含罗马音」标签。
- 默认：`player.isShowLyricTranslation` 改为 `true`（新装 + 老配置迁移各一次）；罗马音仍 `false`，
  用户需要时在 设置 → 播放 → 显示歌词罗马音 打开。
- QQ 逐字（word-sync）路径保持二期行为不变，不合并第三方翻译（时间轴可能错位，已知取舍）。

> 因此：想要翻译时选「网易云音乐」候选；QQ/LRCLIB 候选行为与以前完全一致。

## 3. 代码与测试

| 端 | 主要改动 |
|---|---|
| desktop | `src/main/modules/mediaMatch/providers/netease.ts`（新）；`matcher/rendererEvent` 接入；`common/utils/mediaMatch/lrcText.ts` 新增扩展段/清洗/预览纯函数；`qrcLyric.ts` 薄封装兼容；`LyricsMatchModal.vue` 预览/标签；四语 i18n；`defaultSetting`/`migrateSetting`；`tests/lyrics-translation.test.ts`（79 断言） |
| mobile | `src/core/mediaMatch/providers/netease.ts`（新）；`core/mediaMatch/index.ts` 第三源（整体超时 15s→20s）+ 写盘传递；`utils/mediaMatch/lrcText.ts` 扩展段/清洗/预览；`LyricsMatchModal` 预览/标签；三语 i18n；`config/defaultSetting`/`migrateSetting`；`tests/lyrics-translation.test.mjs`（112 断言） |

## 4. 门禁与独立 QA

| 项 | 结果 |
|---|---|
| desktop `npm run lint` | exit 0 |
| desktop 测试 | media-match 87 / word-sync 77 / cover-match 90 / **lyrics-translation 79**，全 0 failed |
| desktop `npm run build` | exit 0（main / renderer / renderer-lyric 三 bundle） |
| mobile `npm run tsc` / `npm run lint` | 0 / 0 |
| mobile 测试 | cover-match 212 / **lyrics-translation 112**，全 0 failed |
| mobile `npm run build-test` | exit 0（产物已清理） |
| i18n | `check-i18n.mjs` 通过（desktop 4 语 / mobile 3 语） |
| 独立 QA | **383 断言 0 失败**（provider 90 / 扩展段回读 102 / 默认迁移 48 / 静态回归 143），P0/P1/P2 = 0 |

QA 重点：两端真实 `parseLyric` 回读 tlyric/rlyric、**跨端交叉回读**（mobile 写→desktop 解析、desktop 写→mobile 解析）、
无扩展数据与基线逐字节一致、旧 `.lrc`/逐字 `.lrc` 兼容、真实迁移模块验证。

## 5. 交付物

- 桌面安装包：`lx-music-desktop/build/lx-music-desktop-v2.12.7-x64-Setup.exe`
  - 120,355,582 B；SHA256 `7712A41AFD7D8E0E607BE1DFBBA1CE7DC157C0809BBB1B4E29F7B9FFC7FC89EC`
  - 在最终提交 `e66f689b` 上重新打包（含三 bundle 全量构建 + electron-builder NSIS）
- 移动 APK（v1.9.3 / versionCode 80，Phase 4 主体）：
  `lx-music-mobile/android/app/build/outputs/apk/release/lx-music-mobile-v1.9.3-{universal,arm64-v8a,armeabi-v7a,x86,x86_64}.apk`
  - universal 26,654,202 B；SHA256 `6F4B9CAF5B7746A042102DE16815F61EFAA7951F1B8FC0C5B17342CCA9EFB812`
  - arm64-v8a 13,371,728 B；SHA256 `2BF20D1B344051715B9F32F883F41EDE765B4369D12810E7730F1926D5A0DE3A`

## 6. 需要用户手测

### 6.1 移动端
- [ ] 日文歌（打上花火 / Lemon / 夜に駆ける）：匹配歌词 → 选「网易云音乐」候选 → 预览能看到中文翻译 →
      应用 → 播放页显示主歌词 + 中文翻译（翻译开关默认已开）。
- [ ] 设置 → 播放 → 显示歌词罗马音（默认关）：打开后日文歌显示罗马音。
- [ ] 英文歌（Shape of You）：翻译显示、无罗马音。
- [ ] 中文歌（晴天）：无翻译，不出现空行/`//`。
- [ ] 已有 `.lrc` 的歌再次应用：旧文件变 `.bak`、回退可用；`.lrc` 尾部出现 `[awlrc:lrc:…,tlrc:…,rlrc:…]`。
- [ ] 断网/网易云不可达：QQ/LRCLIB 候选仍可用，不报错。

### 6.2 桌面端
- [ ] 同上：选网易云候选 → 预览含翻译行 → 应用 → 播放页/桌面歌词显示翻译；罗马音开关打开后显示。
- [ ] 设置 → 播放：确认「显示歌词翻译」已默认勾选（老配置迁移）。
- [ ] 与移动端交叉：移动端写入的 `.lrc` 在桌面能显示翻译，反之亦然。

## 7. 残余风险 / 已知取舍

1. 网易云是**非官方接口**，可能改版/限流；失败静默降级（只影响翻译/罗马音候选，不影响 QQ/LRCLIB 主流程）。
2. 翻译/罗马音**只在选择网易云候选时**写入；QQ 逐字路径不合并第三方翻译（避免时间轴错位）。
3. `parseLyric` 的既有校验要求翻译行带小数时间（`[mm:ss.xx]`）；网易云实测满足。若某首歌翻译只有整秒标签，
   扩展段会写入但回读不到翻译（P3，未改解析行为）。后续可在清洗阶段补毫秒。
4. 中文歌通常没有翻译（正常）；网易云候选可能包含翻唱/错配，UI 显示歌名/歌手/时长供用户选择（评分与一期一致）。
5. 迁移会覆盖老用户已存的「显示歌词翻译=false」；这是本 fork 明确的默认策略，罗马音不被覆盖。
6. 真机/桌面运行期尚未手测（本环境无设备），需按 §6 验证。
