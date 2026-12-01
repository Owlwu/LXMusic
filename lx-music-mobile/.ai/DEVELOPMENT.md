# DEVELOPMENT

## 前置条件
- Node.js `>= 18`（CI 用 Node 20），npm `>= 8.5.2`
- Android SDK + JDK（Gradle 8.8，`android/local.properties` 指向 SDK）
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
| 命令 | 作用 |
| --- | --- |
| `npm run pack:android` | `cd android && gradlew.bat assembleRelease`（release APK） |
| `npm run pack:android:debug` | `gradlew.bat assembleDebug`（**改原生后用它验证**） |
| `npm run pack` | 等同 `pack:android` |
| `npm run clear` | `cd android && gradlew.bat clean` |
| `npm run clear:full` | 深度清理（保留 keystore 配置） |
| `npm run bundle-android` | 把 JS 打进 `android/app/src/main/assets/index.android.bundle` |
| `npm run build-test` | 在仓库根输出 `index.android.bundle`（CI 校验用） |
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
| `cd android && gradlew.bat assembleDebug` | 原生改动后的编译验证 |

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

## CI（GitHub Actions）
| 工作流 | 作用 |
| --- | --- |
| [PR 构建校验](../.github/workflows/build-test.yml) | 使用 Node 20，执行 `npm ci`、`npm run lint`、`npm run build-test`。类型检查和业务测试由本地单独运行。 |
| `release.yml` / `beta-pack.yml` | release / beta 打包 |
| `publish-version-info.yml` | 发布版本信息（上游用；本 fork 已无应用内更新检查） |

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
