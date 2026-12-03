# DEVELOPMENT.md — 安装、运行、构建、打包

> 在 `lx-music-desktop/` 执行本页的 npm 命令。应用版本、Electron 依赖和可用脚本见 [package.json](../package.json)。
> **Node `>= 22`、npm `>= 8.5.2`（硬性 `engines`）。**

## 环境

- **Node.js `>= 22`**；`postinstall` 会跑 `electron-builder install-app-deps`，为当前 Electron ABI
  重建原生依赖（`better-sqlite3`、`bufferutil`、`utf-8-validate`），需要可用的 C++ 工具链或预编译缓存。
- GitHub fork 依赖（`eslint-formatter-friendly`、`spinnies`、`webpack-hot-middleware` 等）在
  `package.json` 里按 commit 锁定，安装时需要 GitHub 访问。
- `browserslist` 记录 renderer 的转译目标，`devDependencies.electron` 记录运行时版本。
- **开发/CI 环境若注入 `ELECTRON_RUN_AS_NODE=1`，Electron 会以纯 Node 运行并抛
  `Not running in an Electron environment!`。** `build-config/runner-dev.js` 已在启动子进程前
  显式移除该变量；如果你自己写脚本启动 `dist/main.js`，请同样处理。

## 安装

```
npm install      # 安装依赖并执行 postinstall（原生依赖重建）
```

## 开发

```
npm run dev
```
- `build-config/runner-dev.js` 并行起 **三个** webpack 构建，然后启动 Electron：
  - `main` — `target: electron-main`，watch；主进程改动会重启 Electron（inspector `--inspect=5858`）
  - `renderer` — `webpack-dev-server` **9080** 端口 + HMR（`src/renderer/main.ts`）
  - `renderer-lyric` — `webpack-dev-server` **9081** 端口（桌面歌词窗口）
- 会调用 `replaceLib`（`build-before-pack.js`）接好原生库
- 端口 9080/9081 需空闲

> 没有 `renderer-scripts` 目标（userApi 默认脚本已随功能删除）。

## 构建（只出 bundle，不打安装包）

```
npm run build               # = node build-config/pack.js，三个 bundle 输出到 dist/
npm run build:main          # 仅主进程
npm run build:renderer      # 仅主窗口
npm run build:renderer-lyric
```
直接调用打包脚本时先生成 `dist/`。例如 Windows x64 安装包脚本已包含构建，便携版脚本需先运行 `npm run build`。

## 打包

在具备目标平台所需工具链及签名配置的机器上执行以下命令。

`build-config/build-pack.js` 从 argv 读取 `target= arch= type= [publish=]` 并调用 electron-builder。

```
npm run pack:win:setup:x64      # Windows x64 安装包（含 build）
npm run build
npm run pack:win:portable:x64   # Windows x64 便携包
npm run pack:win                # win 全部：setup x86_64/x64/x86/arm64 + 7z
npm run pack:linux              # deb(amd64/arm64/armv7l) + appImage + rpm + pacman
npm run pack:mac                # dmg x64 + arm64
npm run pack:dir                # 未打包目录
```
Windows 产物位于桌面子项目的 `build/`。签名见 [签名配置](../build-config/signing/README.md)。自动发布脚本的目标配置需迁移到当前单仓库后再使用。

## Lint

```
npm run lint        # eslint (ts/js/vue)，friendly formatter，扫描 src/
npm run lint:fix    # 自动修复并写回源文件
```
**每个 webpack 构建内也跑 ESLint（`eslint-webpack-plugin`）**，lint 错误会让 `npm run build` 失败。

## 其他脚本
- `npm run build:theme` — `node src/common/theme/createThemes.js` 重新生成主题

## Bundle 与产物（webpack）

| 目标 | 入口 | 产物 | 配置 |
| --- | --- | --- | --- |
| main | `src/main/index.ts` | `dist/main.js` | `build-config/main/webpack.config.{base,dev,prod}.js` |
| renderer | `src/renderer/main.ts` | `dist/renderer.js`、`dist/index.html` | `build-config/renderer/...` |
| renderer-lyric | `src/renderer-lyric/main.ts` | `dist/renderer-lyric.js`、`dist/lyric.html` | `build-config/renderer-lyric/...` |

`main` 用 `target: electron-main` + `commonjs2`；renderer 用 `electron-renderer`，配
`vue-loader`、`pug-plain-loader`、`less-loader`、`svg-sprite-loader`（`src/renderer/assets/svgs`）、
`postcss-pxtorem`（rem 自适应，见 `css-loader.config.js`）。

## 路径别名（webpack `resolve.alias` 为准）

| 别名 | 指向 |
| --- | --- |
| `@root` | `src/` |
| `@main` | `src/main/` |
| `@renderer` | `src/renderer/` |
| `@lyric` | `src/renderer-lyric/` |
| `@common` | `src/common/` |
| `@static` | `src/static/`（仅 renderer/lyric bundle） |

tsconfig 的 `paths` 是注释状态，**构建以 webpack 别名为准**。

## TypeScript

- `tsconfig.json` 继承 `@tsconfig/recommended`；`allowJs: true`（少量 `.js` 工具/composable）
- 全局 `LX` 命名空间在 `src/common/types/*.d.ts`（ambient，无需 import）
- **没有独立的 typecheck 脚本**：类型错误由 `ts-loader` 在 webpack 构建中暴露

## Lint 配置

根 `.eslintrc.cjs` 继承 `.eslintrc.base.cjs`（`standard` / `standard-with-typescript` /
`plugin:vue/vue3-recommended` + `vue-pug`）；`main/`、`renderer/`、`renderer-lyric/`、`common/`、`lang/`
各有 overrides。关键规则：禁 `var`、关闭 camelcase、2 空格、`comma-dangle: always-multiline`、
函数括号前不留空格。

## 测试

业务测试用 Node 的内置 TypeScript 类型擦除，运行器接受 Node 22.18+（22.x）、23.6+（23.x）或 24+。

~~~sh
npm test
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/music-file-sync.test.ts
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/music-file-fs.test.ts
~~~

全量入口会发现 [tests/](../tests/) 中的所有 `.test.ts` 脚本。文件同步测试会读取同级的 `lx-music-mobile/`，以检查两端的 `diff.ts` 是否一致。

## 校验与 CI

- 应用代码交付前运行 `npm run lint` 和 `npm run build`；涉及有业务测试覆盖的路径时运行 `npm test` 或对应单项。
- 当前单仓库使用本地校验。子项目内的 [旧 PR 工作流](../.github/workflows/build-test.yml) 可供后续迁移参考。
- 需要验证窗口或播放行为时，用 `npm run dev` 手动走查。

## Git 提交

- AI 创建 Git 提交时，作者（Author）和提交者（Committer）都必须使用当前 AI 工具或代理的名称（例如 Codex、Claude Code），并使用对应的 AI 邮箱。没有专用邮箱时可使用 `codex@ai.invalid` 这类占位地址。禁止沿用用户的账号名或邮箱。
- 仅为当前提交命令设置 `GIT_AUTHOR_NAME`、`GIT_AUTHOR_EMAIL`、`GIT_COMMITTER_NAME`、`GIT_COMMITTER_EMAIL`，保留用户的 Git 配置。提交后用 `git log -1 --format=fuller` 核对署名。
