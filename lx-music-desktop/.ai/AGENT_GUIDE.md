# 代理开发指南

从这里按任务查阅桌面端文档。源码路径默认相对 `lx-music-desktop/`，Git 工作区见 [LXMusic 首页](../../README.md)。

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

### 修改本地音乐库或在线媒体匹配
- 例如「音乐库扫描/路径修复」：复用 `src/main/modules/sync/musicFile/localFs.ts` 的
  `scanEntries/scanIndex` 与 `diff.ts` 的纯函数逻辑；列表写入走 `src/renderer/store/list/action`。
- 修改在线歌词或封面匹配时，沿用现有的 [歌词匹配模块](../src/main/modules/mediaMatch/)、
  [封面匹配模块](../src/main/modules/coverMatch/) 及其 [IPC 契约](INTERFACES.md)。
  写回和刷新流程见 [数据流](DATA_FLOW.md)。

### 加一个 IPC 处理器（渲染进程调用主进程）
1. `src/common/ipcNames.ts` 加事件名（放对分组）
2. 渲染侧：`src/renderer/utils/ipc.ts` 加封装（`rendererInvoke`/`rendererSend`）
3. 主侧：在对应模块的 `rendererEvent*.ts` 里注册 `mainHandle`/`mainOn`
4. `npm run dev` 验证往返

### 加一个设置项
1. `src/common/defaultSetting.ts` 加默认值，`src/common/types/app_setting.d.ts` 加类型
2. 渲染侧读写：`appSetting['<group>.<key>']` / `updateSetting({ '<group>.<key>': v })`
3. UI 放在 `src/renderer/views/Setting/components/`，并在 `views/Setting/index.vue` 的 `tocList` 里登记
4. 主进程需要该值时读 `global.lx.appSetting`（变更通过 `updated_config` 事件到达）
5. 老版本迁移逻辑放 `src/common/utils/migrateSetting.ts`

### 加一个视图/路由
1. `src/renderer/views/<Feature>/index.vue`
2. `src/renderer/router.ts` 加路由（`require('...').default`）
3. 侧栏 `components/layout/Aside/NavBar.vue` 加导航项（`id/name` 与 `route.meta.name` 对应）
4. `src/lang` 三个语言文件加文案
5. 注意：工具栏标题按 `route.meta.name` 映射（`components/layout/Toolbar/index.vue`），需要时补映射

### 加一个主进程模块
1. `src/main/modules/<name>/index.ts` 默认导出 `registerX()`（幂等）+ `rendererEvent.ts`
2. 在 `src/main/modules/index.ts` 注册（顺序固定）
3. 若需要主进程事件，在 `src/main/event/` 加事件方法

### 改数据库
- DAO 在 `src/main/worker/dbService/modules/`；表结构在 `tables.ts`，迁移在 `migrate.ts`。
- **改表结构必须同时处理 `verifyDB` 与迁移**，否则 `init()` 返回 `null`，主进程备份旧库并重建（用户数据丢失）。


### 改跨端同步
- 协议与特性协商：`src/common/constants_sync.ts`、`src/main/modules/sync/`
- `musicFile` 的 `diff.ts` 与移动端 1:1 镜像，改动必须两边同步（`tests/` 会比对）
- 回归验证见 [同步单项测试](DEVELOPMENT.md#测试)。
