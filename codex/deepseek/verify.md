# 复跑手册：门禁、业务脚本与探针

> 本机环境：Windows 11，Node `24.16.0`，npm `11.13.0`。两个仓库使用各自已安装的依赖，不需要在 `docs/` 下安装任何东西。
> 命令都在工作区根目录 `LXMusic/` 下执行，除非注明「仓库内」。

## 1. 两端门禁

| 端 | 命令（仓库内） | 说明 |
| --- | --- | --- |
| 桌面 | `npm run lint` | 只扫 `src`。npm 会对 `electron_mirror`、`electron_builder_binaries_mirror` 报未知配置警告，不算失败 |
| 移动 | `npm run lint` | 扫描整个仓库 |
| 移动 | `npm run tsc` | `tsc --noEmit`，桌面没有独立的 tsc 脚本 |

## 2. 两端业务脚本

业务脚本需要 Node >= 22.18（或 >= 23.6）：测试直接导入 `.ts` 源码，依赖 Node 内置的 TypeScript 类型擦除。移动 RN 构建仍按 `.nvmrc` 的 Node 18，两者不是同一个环境。`tests/run-all.mjs` 会先校验版本并给出明确错误。

推荐在仓库内一行跑全部（任一脚本失败即退出非 0）：

```bash
cd lx-music-desktop
npm run test
```

需要单跑某个脚本时，桌面要带 Node 的取模块类型警告开关：

```bash
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/<name>.test.ts
```

9 个脚本：`batch-match`、`cover-match`、`local-music-remove`、`lyrics-translation`、`media-match`、`music-file-fs`、`music-file-sync`、`music-file-baseline`、`word-sync`。

移动同样用 `npm run test`，单跑时直接 `node tests/<name>.test.mjs`。

5 个脚本：`batch-match`、`cover-match`、`lyrics-translation`、`music-file-sync`、`music-sidecar`。

`npm run test` 最后一行是按文件汇总的 `PASSED: 9/9`（或 `FAILED: x/9`）。每个脚本自己打印断言数，例如 `result: 163 passed, 0 failed`；统计断言总数时用这一行，不要数 `ok` 的个数。

## 3. 文档侧检查与探针（工作区根目录）

| 命令 | 作用 |
| --- | --- |
| `node docs/qa/tests/check-i18n.mjs` | 比对双端语言包新增 key、占位符和代码引用，末尾输出 `i18n result: 全部通过` |
| `node docs/qa/tests/run-pure-logic.mjs` | 跨端纯逻辑对照 |
| `node docs/qa/tests/run-reverify.mjs` | 历史修复点复验 |
| `node docs/qa/tests/batch-scan-probe.mjs` | 批量补全的扫描与写盘探针，在临时目录内验证，不改 `localmusic/` 原文件 |
| `node docs/qa/tests/sync-sidecar-probe.mjs` | 伴生文件同步的本地目录模拟，不连生产同步服务 |
| `node docs/qa/tests/run-net-probe.mjs` | 真实网络抽检，会访问外部接口，按需再跑 |

## 4. 最近一次结果

2026-11-22 Codex 复核快照（完整明细见 [Codex 复核](../review.md)）：

| 项目 | 结果 |
| --- | --- |
| 桌面 lint | exit 0 |
| 移动 lint、tsc | 均 exit 0 |
| 桌面 8 套脚本（旧） | 合计 679 通过，0 失败 |
| 移动 5 套脚本 | 合计 608 通过，0 失败 |
| i18n | 通过 |
| 两端 `diff.ts` | SHA-256 一致，算法未分叉（2026-11-23 后仍保持逐字节一致） |

2026-11-23 本文档建立时的抽查：`check-i18n.mjs` 通过；桌面 `batch-match` 163 通过、移动 `music-sidecar` 20 通过。同日完成 P1/P2 与两轮 Codex 复审修复后已重跑：桌面 `lint` / `build` 与 9 套脚本（合计 729 assertions）全过，移动 `lint` / `tsc` 与 5 套脚本（608 assertions）全过；`sync-sidecar-probe.mjs` 21 通过。完整套件与构建的重跑记录以这一行为准。

## 5. 构建与打包

- 桌面：`npm run build` 走 `build-config/pack.js`；Windows 安装包用 `npm run pack:win:setup:x64`。
- 移动：`npm run pack:android:debug`（`gradlew assembleDebug`）或 `npm run pack:android`（release，需要 `android/keystore.properties`）。
- 构建产物和打包过程依赖本机环境，本轮未验证；发布和推送状态以新的 Git 快照为准。

## 6. 未覆盖的范围

- 未做 GUI 手测、真机联调、在线源长时间压测。
- CI 未接入 `npm run test`：两份 `build-test.yml` 仍只跑 lint + 构建，且只监听目标为 `dev` 的 PR。
- 桌面 `browserslist` 仍是 `Electron 22.3.0`，实际依赖 42.11.6；是否保留旧目标待定。
- 实机验收范围是本机 Windows 11 和小米 Android 17；其他设备留到有需求时再评估。
- 音乐同步的验收条件是音频文件完整到达接收端；歌词和封面是可选的伴生文件，漏传可以接受，接收端有离线匹配需求时再评估补传。
