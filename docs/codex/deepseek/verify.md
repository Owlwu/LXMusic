# 复跑手册：门禁、业务脚本与探针

> 从 `LXMusic/` 根目录执行命令。两端依赖分别装在各自子项目，`docs/` 的共用探针从仓库根运行。

## 1. 两端门禁

| 端 | 命令 | 说明 |
| --- | --- | --- |
| 桌面 | `npm --prefix lx-music-desktop run lint` | 检查桌面端 `src/` |
| 移动 | `npm --prefix lx-music-mobile run lint` | 检查移动端代码 |
| 移动 | `npm --prefix lx-music-mobile run tsc` | 执行 `tsc --noEmit` |

## 2. 两端业务脚本

业务脚本需要 Node >= 22.18（或 >= 23.6）：测试直接导入 `.ts` 源码，依赖 Node 内置的 TypeScript 类型擦除。移动 RN 构建仍按 `.nvmrc` 的 Node 18，两者不是同一个环境。`tests/run-all.mjs` 会先校验版本并给出明确错误。

全量入口会自动发现测试脚本，并在任一脚本失败时返回非零退出码。

```bash
npm --prefix lx-music-desktop test
npm --prefix lx-music-mobile test
```

单跑时进入对应子项目目录。桌面运行 `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/<name>.test.ts`，移动运行 `node tests/<name>.test.mjs`。

`npm test` 末尾汇总通过的测试文件。各文件的 `result:` 行汇总通过和失败的断言。

## 3. 文档侧检查与探针（工作区根目录）

| 命令 | 作用 |
| --- | --- |
| `node docs/qa/tests/check-i18n.mjs` | 比对双端语言包新增 key、占位符和代码引用，末尾输出 `i18n result: 全部通过` |
| `node docs/qa/tests/run-pure-logic.mjs` | 跨端纯逻辑对照 |
| `node docs/qa/tests/run-reverify.mjs` | 历史修复点复验 |
| `node docs/qa/tests/batch-scan-probe.mjs` | 批量补全的扫描与写盘探针，在临时目录内验证，不改 `localmusic/` 原文件 |
| `node docs/qa/tests/sync-sidecar-probe.mjs` | 伴生文件同步的本地目录模拟，不连生产同步服务 |
| `node docs/qa/tests/run-net-probe.mjs` | 真实网络抽检，会访问外部接口，按需再跑 |

## 4. 构建与验收

构建与打包命令见 [项目首页](../../../README.md)。本地回归和独立探针的结果按当次执行记录，旧快照见 [2026-11-22 复核](../review.md)和[第三轮复审](codex-review-3-response.md)。真机验收与文件同步的范围见 [双端接手索引](../README.md)。
