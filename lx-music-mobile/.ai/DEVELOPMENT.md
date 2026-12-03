# DEVELOPMENT

在 `lx-music-mobile/` 执行本页的 npm 命令。

## 前置条件
- Node.js 版本见 [package.json](../package.json) 和 [.nvmrc](../.nvmrc)。业务测试另有版本要求。
- Android SDK 和 JDK 17。Gradle 使用项目内的 Wrapper，SDK 路径可由 `android/local.properties` 指定。
- 已连接的 Android 设备或模拟器（`run-android` 需要）
- 不需要 iOS 工具链

## 安装
```bash
npm install            # 或 npm ci
```
Metro 按扩展名顺序解析平台文件（`babel.config.js` / `metro.config.js`）；`@` 别名指向 `./src`。

## 开发
| 命令 | 作用 |
| --- | --- |
| `npm start` | 启动 Metro |
| `npm run dev` | `react-native run-android --active-arch-only`（构建+安装） |
| `npm run sc` | `react-native start --reset-cache` |
| `npm run menu` | `adb shell input keyevent 82`（打开开发者菜单） |
| `npm run rd` | React DevTools |

典型循环：一个终端 `npm start`，另一个 `npm run dev`（改 JS 后热更新，改原生需重新 `run-android`）。

## 构建

在 macOS 或 Linux 上，从移动子项目运行 `(cd android && ./gradlew assembleRelease)` 构建签名 APK。验证原生变更时，将任务改为 `assembleDebug`。

| 命令 | 作用 |
| --- | --- |
| `npm run pack:android` | Windows Release APK |
| `npm run pack:android:debug` | Windows Debug APK |
| `npm run pack` | Windows 上等同 `pack:android` |
| `npm run clear` | Windows 上执行 `gradlew.bat clean` |
| `npm run clear:full` | 深度清理（保留 keystore 配置） |
| `npm run bundle-android` | 把 JS 打进 `android/app/src/main/assets/index.android.bundle` |
| `npm run build-test` | 在移动子项目根目录输出 `index.android.bundle` 以校验 Metro 构建 |
| `npm run build:theme` | `node src/theme/themes/createThemes.js`（重新生成主题） |

> release 签名依赖 `android/keystore.properties`（git-ignored）与 keystore 文件。
> Android 最低版本为 6.0（`minSdk 23`）。`targetSdk` 为 29，`compileSdk` 为 36，应用 ID 为 `cn.toside.music.mobile`。

## 校验
| 命令 | 作用 |
| --- | --- |
| `npm run lint` | ESLint 检查 |
| `npm run lint:fix` | 自动修复并写回源文件 |
| `npm run tsc`（= `typecheck`） | `tsc --noEmit` |
| `npm run build-test` | Metro 打包（能发现悬空 import / 语法错误） |
| `assembleDebug` | 使用上面的 Gradle Wrapper 验证原生改动 |

应用代码交付前运行 `npm run tsc`、`npm run lint` 和 `npm run build-test`。改 Android 原生代码时再做 `assembleDebug`，涉及设备交互时用 `npm run dev` 真机走查。

ESLint 配置：`.eslintrc.cjs`（standard + standard-with-typescript + react + react-hooks）。
忽略项包含 `src/utils/simplify-chinese-main/`、主题生成脚本、`publish/` 与 bundle 产物。

## 测试

`npm test` 运行 [tests/](../tests/) 中所有 `.test.mjs` 业务脚本，包括批量匹配、封面匹配、歌词翻译、暂停定位和歌词时间微调、跨端同步，以及同名资源清理。
测试运行器接受 Node 22.18+（22.x）、23.6+（23.x）或 24+。单项测试可用同一版本的 Node 直接运行，例如：

```sh
node tests/cover-match.test.mjs
node tests/lyrics-translation.test.mjs
node tests/music-sidecar.test.mjs
```

## 打包与 CI

在具备 Android 工具链和发布签名配置的机器上构建发布包。子项目保留 [旧工作流](../.github/workflows/) 供迁移参考。签名、产物目录及安装说明见 [Android 打包手册](../如何打包成可以在android手机上直接安装的安装包操作手册.md)。

## 原生（android/）
- `android/build.gradle` 将 Track Player 和本地媒体元数据模块的 `androidx.media3` 依赖统一到 1.9.0，用于修复部分 FLAC 播放停顿。该版本要求 API 23 或更高。
- 原生模块：`crypto`、`cache`、`lyric`（悬浮歌词）、`utils`、`diagnostics`，
  路径 `android/app/src/main/java/cn/toside/music/mobile/`，在 `MainApplication.java` 的 `getPackages()` 注册。
- **`userApi/`（QuickJS 自定义音源）与 `wang.harlon.quickjs:wrapper-android` 依赖已删除**；
  新增原生模块时记得同步 `build.gradle` 依赖与 Package 注册。
- `process.env` 注入在 `metro.config.js`（`LX_VERSION`、`LX_VERSION_CODE`、`LX_DEBUG_MODE`）。

## Git 提交

- AI 创建 Git 提交时，作者（Author）和提交者（Committer）都必须使用当前 AI 工具或代理的名称（例如 Codex、Claude Code），并使用对应的 AI 邮箱。没有专用邮箱时可使用 `codex@ai.invalid` 这类占位地址。禁止沿用用户的账号名或邮箱。
- 仅为当前提交命令设置 `GIT_AUTHOR_NAME`、`GIT_AUTHOR_EMAIL`、`GIT_COMMITTER_NAME`、`GIT_COMMITTER_EMAIL`，保留用户的 Git 配置。提交后用 `git log -1 --format=fuller` 核对署名。
