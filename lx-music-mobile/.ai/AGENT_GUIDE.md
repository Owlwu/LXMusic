# 代理开发指南

从这里按任务查阅 Android 端文档。源码路径默认相对 `lx-music-mobile/`，标注为源码任务的步骤从 [src/](../src/) 开始。Git 工作区见 [LXMusic 首页](../../README.md)。

## 文档导航

- [项目概览](PROJECT.md) — 功能范围、技术栈与应用入口
- [架构](ARCHITECTURE.md) — 运行边界、依赖与状态
- [模块地图](MODULES.md) — 目录、模块职责与源码位置
- [数据流](DATA_FLOW.md) — 导入、播放、媒体匹配、持久化与同步
- [接口与契约](INTERFACES.md) — 内部调用、跨端协议与数据约定
- [编码约定](CONVENTIONS.md) — 新代码应遵循的项目规则
- [风险与注意事项](RISKS.md) — 修改高风险模块前查阅
- [开发与验证](DEVELOPMENT.md) — 环境、构建与测试
- [Git 提交](DEVELOPMENT.md#git-提交) — AI 创建提交时的署名要求

## 常见任务

### 加一个屏幕
1. `screens/` 新建组件目录
2. `navigation/screenNames.ts` 加名字，`registerScreens.tsx` 注册（包 `<Provider>`）
3. `navigation/navigation.ts` 加 `pushXxxScreen`
4. 文案加到 `lang/{zh-cn,zh-tw,en-us}.json`

### 加一个设置项
1. `config/setting.ts`（`LX.AppSetting` 类型）+ `config/defaultSetting.ts`（默认值）
2. `screens/Home/Views/Setting/settings/<分组>/` 加 UI 并登记到该分组列表
3. 读：`useSettingValue('group.key')`；写：`core/common.updateSetting({ 'group.key': v })`
4. 老用户迁移：`config/migrateSetting.ts`

### 加一个状态字段（最容易做错）
1. `store/<domain>/state.ts` 加字段
2. `store/<domain>/action.ts` 加 action：改 state + `global.state_event.xxx(...)`
3. `event/stateEvent.ts` 加事件方法（需通知 UI 时）
4. `store/<domain>/hook.ts` 加 hook
5. 需持久化 → `utils/data.ts` 加读写函数（键放 `storageDataPrefix`）

### 加一个同步动作
- 客户端：`plugins/sync/client/modules/<feature>/` 的 `handler.ts` / `localEvent.ts`，并在 `modules/index.ts` 注册
- 桌面端 `server/` 也要加（镜像实现）；能力变更同步 `plugins/sync/constants.ts` 与桌面端 `constants_sync.ts`

### 改原生（android/）
- 按 [原生验证说明](DEVELOPMENT.md#校验) 检查编译；JS 侧 `NativeModules` 访问要守卫
- 新原生模块要在 `MainApplication.java` 的 `getPackages()` 注册

### 修改在线歌词或封面匹配
- 单首匹配沿用 [歌词模块](../src/core/mediaMatch/) 与 [封面模块](../src/core/coverMatch/)；列表补全沿用 [批量模块](../src/core/batchMatch/)。
- 写回流程见 [数据流](DATA_FLOW.md)，请求与调用约定见 [接口与契约](INTERFACES.md)。
