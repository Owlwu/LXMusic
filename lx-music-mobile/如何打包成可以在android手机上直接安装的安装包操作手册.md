# Android 安装包打包手册

从 LXMusic 仓库的 `lx-music-mobile/` 目录执行本页命令。直接安装到手机试用时，使用已签名的 Release APK。

## 构建环境

| 项目 | 配置 |
| --- | --- |
| Java 和 Gradle | JDK 17。使用项目内的 [Gradle Wrapper](android/gradle/wrapper/gradle-wrapper.properties) |
| Node.js 和 npm | 依赖安装版本见 [.nvmrc](.nvmrc) 和 [package.json](package.json)。业务测试使用 [测试运行器](tests/run-all.mjs) 要求的 Node 版本 |
| Android SDK | Platform 36、Build-Tools 35.0.0、NDK 26.1.10909125。以 [android/build.gradle](android/build.gradle) 为准 |
| Android 最低版本 | Android 6.0（API 23） |
| APK 版本及应用 ID | 版本读取 [package.json](package.json)。应用 ID 为 `cn.toside.music.mobile`，见 [android/app/build.gradle](android/app/build.gradle) |

如果 Gradle 找不到 SDK，在本机的 `android/local.properties` 中将 `sdk.dir` 设为实际安装路径。macOS 默认路径为用户目录下的 `Library/Android/sdk`。Windows 路径可以用正斜杠，如 `sdk.dir=C:/Android/Sdk`。

## Release 签名

覆盖升级时，复用与已安装版本相同的签名密钥。在本机的 `android/keystore.properties` 配置以下四项。相对的 `storeFile` 路径以 `android/app/` 为基准。

```properties
storeFile=release.keystore
storePassword=<密钥库密码>
keyAlias=<签名别名>
keyPassword=<签名密钥密码>
```

首次独立签名可用 JDK 的 `keytool` 生成密钥库，按提示设置密码并备份密钥库。签名文件、密码和 SDK 本机路径留在本机，提交前用 `git status` 检查。

## macOS 和 Linux 打包

```sh
npm ci
(cd android && ./gradlew assembleRelease)
```

只需要 ARM64 真机包时，为 `assembleRelease` 加上 `-PreactNativeArchitectures=arm64-v8a`。

## Windows 打包

安装依赖并构建 Release。

```powershell
npm ci
npm run pack:android
```

只需要 ARM64 真机包时，可以限制为该架构。

```powershell
Push-Location android
try {
  .\gradlew.bat assembleRelease -PreactNativeArchitectures=arm64-v8a
} finally {
  Pop-Location
}
```

## 验证与安装

1. 构建成功后，从 `android/app/build/outputs/apk/release/` 选择适配设备的 APK。默认生成各架构包和通用包，指定单一架构时优先取对应架构的文件。
2. 用 SDK Build-Tools 中的 `apksigner verify --print-certs <APK路径>` 验证签名。覆盖安装前可以与现有发布包核对签名证书。
3. 将 APK 传到手机安装，或使用 `adb install -r <APK路径>`。启动后检查版本和本次修改的功能。

Gradle 报 SDK、Build-Tools 或 NDK 缺失时，对照上面的配置安装所需组件。遇到签名不匹配时先核对旧包和新包的证书，确认签名配置后再重新构建。

Windows 上如需用 Metro 调试，运行 `npm run pack:android:debug` 构建 Debug APK，并启动 `npm start`。独立安装验证使用 Release APK。
