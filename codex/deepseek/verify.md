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

桌面在仓库内逐个跑，需要带 Node 的取模块类型警告开关：

```bash
cd lx-music-desktop
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/<name>.test.ts
```

9 个脚本：`batch-match`、`cover-match`、`local-music-remove`、`lyrics-translation`、`media-match`、`music-file-fs`、`music-file-sync`、`music-file-baseline`、`word-sync`。

移动在仓库内直接跑：

```bash
cd lx-music-mobile
node tests/<name>.test.mjs
```

5 个脚本：`batch-match`、`cover-match`、`lyrics-translation`、`music-file-sync`、`music-sidecar`。

脚本输出末尾一行是各自的断言数，例如 `result: 163 passed, 0 failed`；比对总数时用这一行，不要数 `ok` 的个数。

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
| 桌面 8 套脚本 | 合计 679 通过，0 失败 |
| 移动 5 套脚本 | 合计 608 通过，0 失败 |
| i18n | 通过 |
| 两端 `diff.ts` | SHA-256 一致，算法未分叉 |

2026-11-23 本文档建立时的抽查：`check-i18n.mjs` 通过；桌面 `batch-match` 163 通过、移动 `music-sidecar` 20 通过。同日 P1 修复后已重跑：桌面 `lint` / `build` 与 9 套脚本（合计 710 assertions）全过，移动 `lint` / `tsc` 通过。完整套件与构建的重跑记录以这一行为准。

## 5. 构建与打包

- 桌面：`npm run build` 走 `build-config/pack.js`；Windows 安装包用 `npm run pack:win:setup:x64`。
- 移动：`npm run pack:android:debug`（`gradlew assembleDebug`）或 `npm run pack:android`（release，需要 `android/keystore.properties`）。
- 构建产物和打包过程依赖本机环境，本轮未验证；发布和推送状态以新的 Git 快照为准。

## 6. 未覆盖的范围

- 未做 GUI 手测、真机联调、在线源长时间压测。
- 实机验收范围是本机 Windows 11 和小米 Android 17；其他设备留到有需求时再评估。
- 音乐同步的验收条件是音频文件完整到达接收端；歌词和封面是可选的伴生文件，漏传可以接受，接收端有离线匹配需求时再评估补传。
