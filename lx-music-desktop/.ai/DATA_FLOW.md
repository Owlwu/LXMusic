# DATA_FLOW.md — 数据怎么走

> 按场景的分步流程。先读 `ARCHITECTURE.md`。文中函数/文件名为真实实现。

## 1. 本地歌曲导入（我的列表）

```
views/List/MyList/useMenu.js  (菜单：local_file / local_folder)
  → views/List/MyList/actions.ts
      · addLocalFile  : showSelectDialog(openFile, multiSelections, 音频白名单)
      · addLocalFolder: 递归扫描目录，过滤 .mp3/.flac/.ogg/.oga/.wav/.m4a
  → 分批（每批 200 条）调用 window.lx.worker.main.createLocalMusicInfos(paths)
      → renderer/worker/main/list.ts → utils/music.ts createLocalMusicInfo()
          · music-metadata 解析 title/artists/album/duration
          · 生成 MusicInfoLocal：{ id: filePath, source: 'local', meta: { filePath, albumName, ext, ... } }
  → store/list/action addListMusics(listId, infos)
  → IPC → main → dbService.list 写入 my_list_music_info
```

要点：
- **本地歌曲的 `id` 就是文件绝对路径**；文件移动/改名会导致播放失败（见 `RISKS.md`）。
- 导入后列表 UI 可按名称/歌手/专辑/时长排序、查重、导出 `.lxmc`。

## 2. 播放一首歌（核心链路）

```
UI（双击/播放按钮/快捷键/托盘） / 自动切歌
        │
        ▼
core/player/action.ts  playList() / playListById() / playNext() / playPrev() / play() / togglePlay()
        │  setPlayMusicInfo(listId, musicInfo, isTempPlay?)   (store/player/action)
        ▼
handlePlay()
  ├─ resetRandomNextMusicInfo()
  ├─ setStop(); window.app_event.pause()
  ├─ setMusicUrl(musicInfo)                    → getMusicPlayUrl()
  ├─ getPicPath({ musicInfo, listId })         → picUpdated 事件
  └─ getLyricInfo({ musicInfo })               → lyricUpdated 事件
        │
        ▼
core/music/index.ts getMusicUrl({ musicInfo, isRefresh })
        ▼
core/music/local.ts getMusicUrl()
  ├─ getLocalFilePath() 命中 → encodePath(path) → file://
  └─ 文件不存在 → throw '本地文件不存在'
        │
        ▼
setResource(url) (plugins/player) → HTMLAudioElement.src → play()
        │
        ▼
plugins/player 音频事件 → core/useApp/usePlayer/* → store/player 更新
        │
        ▼
window.app_event.player* → UI（播放栏 / 播放详情 / 状态栏歌词）
        │
        ▼
sendPlayerStatus(partial) → IPC `player_status` → main 更新 global.lx.player_status
                                                        │
                             托盘 / 任务栏进度 / 桌面歌词通道 ◄
```

`getMusicPlayUrl`（`core/player/action.ts`）已去掉换源与在线重试，只保留：
- 5s「延迟自动下一首」与 100s「加载超时」两个看门狗（`createDelayNextTimeout`）；
- `diffCurrentMusicInfo()` 防止用户切歌后旧请求覆盖新状态；
- 失败时按 `player.autoSkipOnError` 决定是否自动跳过。

切歌顺序：`getNextPlayMusicInfo()` / `playNext()` / `playPrev()`，遵循
`player.togglePlayMethod`（`listLoop | random | list | singleLoop | none`）、
「稍后播放」临时队列与 `playedList`（最近播放）环形表，`filterList()` 过滤已播/失效项。

## 3. 封面与歌词解析（本地）

`core/music/local.ts`：

| 资源 | 取法 |
| --- | --- |
| 封面 | 优先 `renderer/worker/main/music.ts getMusicFilePic(filePath)`（内嵌封面 `selectCover`；先找同名 `.jpg`/`.png`，返回路径带 `?v=<mtimeMs>` 以击穿图片缓存）；其次 `musicInfo.meta.picUrl`（历史缓存/匹配结果） |
| 歌词 | `getCachedLyricInfo(musicInfo)`（DB `lyric` 的 raw/edited）与 `getMusicFileLyric(filePath)` 并行取：worker 一次返回 `{ embedded, lrc }`，`embedded` 为内嵌（ID3 `USLT`/`LYRICS`、FLAC `LYRICS`），`lrc` 为同名 `.lrc`（`jschardet` 探测编码 + `iconv-lite` 解码）→ 无则同名 `.krc`（`decodeKrc`）；`core/music/local.ts` 按 `meta.lyricSource ?? player.lyricSource`（默认 `embedded`）选择，所选来源为空时自动回退另一来源。优先级：**DB `edited`（用户手动编辑/调过偏移，`isEdited=true`）> 文件歌词 > DB `raw` 缓存兜底**；旧 raw 缓存不得盖住文件，否则在线匹配应用后看不到变化（应用/回退 LRC 时清 raw+edited 行） |
| 显示转换 | `buildLyricInfo()` 处理繁简转换（`player.isS2t`）并补齐 `rawlrcInfo` |

### 3.1 在线歌词匹配（外挂 LRC）

```
列表右键「在线匹配歌词」 / 播放详情歌词菜单「匹配歌词」
  → views/List/MusicList/useLyricsMatch.js（状态）+ components/common/LyricsMatchModal.vue（UI）
  → IPC media_match_search { musicInfo, keyword? }
      → main/modules/mediaMatch/rendererEvent.ts → matcher.ts
          ├─ providers/lrclib.ts（结构化 → q= 回退；进程内 LRU 缓存搜索内联歌词）
          ├─ providers/qq.ts（client_search_cp 搜索；取词时才请求 fcg_query_lyric_new，必须 Referer）
          └─ providers/netease.ts（网易云搜索；取词时 lrc + tlyric + romalrc/yromalrc，行级翻译/罗马音）
      → 聚合 → common/utils/mediaMatch/score.ts 打分 → 去重 → 排序（≤30）
  → 选中候选 → IPC media_match_get_lyric { candidate }（QQ 无歌词时前端自动试下 1–2 个候选；netease 结果带 tlyric/rlyric）
  → QQ 候选并行 IPC media_match_get_word_sync { candidate }
      → providers/qq.getWordSync POST musicu.fcg（qrc:1 + crypt:1）→ qrc.js decodeQrc → qrcLyric.parseQrcLyric
      → 返回 { lyric, lxlyric }；失败返回 null（静默降级行级）
  → 应用 → IPC media_match_apply_lrc
      → 有逐字：正文 = QRC 行级歌词（+本地头部）+ buildAwlrcLrcText 的 [awlrc:lrc,awlrc]（不合并翻译）
        无逐字：走一期 buildLrcText；netease 候选再经 buildExtendedLrcText 写
                [awlrc:lrc,<tlrc> ,<rlrc>]（无翻译/罗马音时输出与旧版一致）
      → main lrcFile.applyLrc()：同名 .lrc 已存在且无 .bak 先备份 → 写 .tmp → rename
      → 返回 { lrcPath, backupCreated, hasWordSync, hasTranslation?, hasRomaji? }；失败自动恢复备份并返回错误码
  → 渲染：meta.lyricSource='lrc' → updateListMusics 持久化 → 若为当前歌曲 refreshPlayLyric()
```

- 回退：歌词菜单「恢复原始 LRC」→ `media_match_rollback_lrc`（删除当前 `.lrc`，`.lrc.bak` 改回）。
- 来源切换：歌词菜单单选写入 `meta.lyricSource`，不写文件；菜单展示实际生效来源。
- 逐字：`[awlrc:]` 由桌面 `worker/main/music.ts parseLyric` 解析出 `lxlyric`，`player.isPlayLxlrc` 开启时逐字渲染；
  同一标签里的 `tlrc:`/`rlrc:` 会解析为翻译/罗马音，播放页按「显示歌词翻译/罗马音」设置渲染（翻译默认开、罗马音默认关）；
  移动端同样兼容这些段。
- 约束：绝不改音频、不写封面；所有路径由主进程校验；日志不打印歌词正文/密文。

### 3.2 在线封面匹配（外挂同名图片）

```
列表右键「匹配封面」
  → views/List/MusicList/useCoverMatch.js（状态）+ components/common/CoverMatchModal.vue（UI）
  → IPC cover_match_search { musicInfo, keyword? }
      → main/modules/coverMatch/rendererEvent.ts → matcher.ts
          ├─ providers/qq.ts（client_search_cp 搜索 → albummid → R500/R150 封面 URL）
          └─ providers/itunes.ts（entity=song，CJK 用 country=jp，否则 us；100x100bb → 600x600bb）
      → common/utils/coverMatch/score.ts 打分（标题/歌手/时长 + 专辑加分）→ 专辑去重 → ≤20
  → 应用 → IPC cover_match_apply { musicInfo, candidate }
      → matcher.downloadCoverImage（10s / ≤8MB / 1 retry / LRU10）
      → coverFile.applyCoverImage：magic + 宽高校验 → 旧 jpg/png 备份 .bak → .tmp + rename
      → 返回 { imagePath, format, backupCreated }
  → 渲染：若为当前歌曲 refreshPlayCover()（getPicPath → setMusicInfo({pic}) → picUpdated）
```

- 回退：弹窗「恢复原封面」→ `cover_match_rollback`（`.bak` 原子写回，删除备份）。
- 状态：`cover_match_get_state` 返回 imageExists/backupExists/size/mtime。
- 约束：不内嵌、不改音频；只写同目录同名 `.jpg`/`.png`（小写）；webp 拒绝（读取链路只认 jpg/png）。

### 3.3 一键补全当前列表缺失歌词/封面

```
列表顶部工具条「一键补全缺失歌词/封面」（MusicList/index.vue）
  → views/List/MusicList/useBatchMatch.js：getListMusics(listId) 统计本地歌曲 → dialog.confirm(batch_match__confirm)
  → components/common/BatchMatchModal.vue：显示扫描/补全阶段、进度、歌曲名、计数、取消、结束汇总
  → common/utils/mediaMatch/batch.createBatchMatcher(deps)（纯逻辑、串行、每首 ~200ms、可取消）
      ├─ 扫描：IPC media_match_get_file_state { filePath }（每首一次）
      │    → main/modules/mediaMatch/fileState.ts → common/utils/mediaMatch/fileState.ts
      │       ├─ fs.stat 同目录 .lrc/.LRC/.krc/.KRC、.jpg/.png（>0 字节）
      │       ├─ 同目录歌词+封面都存在 → 跳过 music-metadata 解析
      │       └─ 否则 parseFile 一次拿内嵌歌词（common.lyrics / native LYRICS/USLT）+ 内嵌封面（common.picture）
      │    → 缺失判定：歌词缺失 = 无内嵌且无独立文件；封面同理；fileExists=false 计 skipped
      └─ 补全：仅处理缺失项
           ├─ 歌词：media_match_search → media_match_get_lyric（第 1 个候选；无效时沿排序最多再试 4 个
           │        score>=0.6 且非 instrumental）→ media_match_apply_lrc
           │        → 成功后 setMusicLyricSource(musicInfo,'lrc',listId) + refreshPlayLyric()
           └─ 封面：cover_match_search → cover_match_apply（第 1 个；失败最多再试后续 2 个）
                    → 成功后 refreshPlayCover()
  → 结束：没有缺失 → batch_match__none；有处理 → batch_match__summary；
          中途取消（不再开始新歌曲，当前歌曲做完收尾）→ batch_match__canceled
```

- 所有跨 IPC 参数必须转普通对象（`toPlainMusicInfo` / `toPlainLyricCandidate` / `toPlainCoverCandidate`），
  Vue 响应式 Proxy 无法 structured clone。
- 单曲任意异常 catch 后计 `failed` 并继续下一首；文件不存在计 `skipped`；非本地歌曲直接忽略。
- 只新增文件、不覆盖已有独立文件（参与歌曲本来就没有 `.lrc`/封面），`applyLrc`/`applyCoverImage` 的备份与原子写逻辑不变。

## 4. IPC 通用往返

```
renderer:  rendererInvoke(name, params)   等待返回值
           rendererSend(name, params)     单向
           rendererOn(name, listener) / rendererOff(...)
main:      mainHandle(name, handler)      可返回值
           mainOn(name, handler)          单向
           sendEvent(name, params)        主 → 渲染推送
```

- 渲染侧调用清单：`src/renderer/utils/ipc.ts`（设置、歌词、列表数据、同步、窗口、快捷键、主题、音效预设、播放状态）。
- 主侧处理器：`src/main/modules/winMain/rendererEvent/*`（+ `winLyric/rendererEvent.ts`、`commonRenderers/*`、
  `mediaMatch/rendererEvent.ts`、`coverMatch/rendererEvent.ts`）。
- `save_data`/`get_data` 承担小型 blob 持久化（键见 `DATA_KEYS`）。

## 5. 持久化流程

- **设置**：`getSetting()`（主进程读 `config_v2`）→ 渲染 `initSetting()` 合并进 `appSetting`；
  `updateSetting(partial)` 写回；主进程 `on_config_change` → 自身总线 `updated_config`
  （`app.ts` 据此重设代理/音量/主题等）。
- **列表**：`store/list` action → IPC → `dbService.list`（`my_list`、`my_list_music_info`）；
  变更同时广播主进程 `event_list` 与渲染进程 `myListUpdate`，各视图刷新。
- **不喜欢列表**：`core/dislikeList.ts` + `dbService.dislike_list`；用于播放过滤（同步特性保留）。
- **DB 初始化与迁移**：`initAppSetting()`：`dbService.init()` → 结构校验失败（`null`）时备份
  `lx.data.db*` 并重建 → `initSetting()` → `migrateDBData()`（一次性旧 JSON 数据迁移）。

## 6. 跨端同步

`src/main/modules/sync/`，由 `appSetting['sync.mode']` 决定角色：

- **Server**（`server/`）：`startServer/stopServer`、`generateCode`、设备列表、鉴权。
- **Client**（`client/`）：`connectServer/disconnectServer`、AES+RSA 握手、`message2call` RPC。
- 动作走 `sendSyncAction`/`onSyncAction` IPC（`sync_action`），列表/不喜欢子事件
  （`listEvent.ts`、`dislikeEvent.ts`）与 `migrate.ts`。UI：`views/Setting/components/SettingSync/`。
- **特性协商**（`FeaturesList`，`common/constants_sync.ts`）：`list`、`dislike`、`musicFile`。
  `list`/`dislike` 认证后自动双向同步；`musicFile` 只协商能力，传输由用户手动触发。

### 6.1 本地音乐文件同步（`musicFile`）

目标：在 PC 与 Android 之间同步本地音乐库的**一个子集**（含同名 `.lrc`），并让用户决定
新增/删除如何应用。

```
设置页 SettingSync/MusicFileSync.vue
  → IPC：musicFileGetConfig / GetFolders / Compare / Apply / Cancel（sync_action）
  → main: modules/sync/musicFile/service.ts（驱动）
       ├─ localFs.ts  扫描目录、分块读写、删除（含 .lrc）
       ├─ diff.ts     纯函数：变更分类与执行计划（与 lx-music-mobile 1:1 镜像）
       ├─ baseline.ts <lxDataPath>/sync/musicFile/baseline.json（上次同步认同的路径）
       └─ peer.ts     对端 socket（server 角色取首个就绪 client；client 角色用自己的连接）
  → 对端 RPC：musicFile_get_index / read_file / write_file / delete_file
  → 进度回推：`musicFile_progress`
```

要点：
- 文件读写和删除均使用相对各自 `sync.musicFile.root` 的路径，以 `/` 分隔，两端用 `assertSafeRelPath` 校验。单独取得的对端根目录用于展示和区分基线。
- 生成清单、执行前复核、正常完成后更新基线时，桌面端都通过 `scanBoth` 同时扫描两端。日志中的 `remoteMs` 包含 RPC 往返耗时。
- 桌面端按配对设备和两端根目录保存基线。删除和冲突默认不勾选。完整规则见 [本地音乐文件同步设计](../../docs/design/本地音乐文件同步-设计.md)。
- `diff.ts` 不依赖任何运行时，可直接用 node 单测（`tests/music-file-*.test.ts`）。

## 7. 桌面歌词窗口

```
主窗口播放 → 通过 (a) 普通 IPC 与 (b) 专用 MessagePort 推送
        ▼
renderer-lyric/core/mainWindowChannel.ts handleDesktopLyricMessage(action):
  set_info / set_lyric / set_status / set_offset / set_playbackRate / set_pause / set_play / set_stop
        ▼
renderer-lyric/store + core/lyric → 滚动歌词（可选音频可视化）
```

主进程侧：`winLyric/main.ts` 创建窗口、`rendererEvent.ts` 处理启用/锁定/置顶等操作；窗口会回请求
`get_info` / `get_status` / analyser 数据（同一 MessagePort）。

## 8. 启动流程（主进程）

`src/main/index.ts` → `initGlobalData()`（构建 `global.lx`、`global.envParams`、`global.staticPath`）→
`applyElectronEnvParams()`（CLI：`dha` 关硬件加速、`proxy-server` 等）→ 单实例锁 →
`setUserDataPath()`（portable 探测）→ `listenerAppEvent()` → 注册模块 →
`app.whenReady` → `initAppSetting()`（DB + 设置 + 主题）→ 创建主窗口。
渲染进程完成后 `sendInited()`，主进程置 `global.lx.inited`。

## 9. 渲染进程启动流程

`src/renderer/main.ts`：
`getSetting()` → 语言初始化 → `initSetting()` → 创建 Vue app（router / i18n / 组件注册）→ 挂载 `#root`。

`App.vue` 中 `useApp()`（`core/useApp/index.ts`）：
代理/主题/全屏恢复 → `useEventListener` → `usePlayer` → `getEnvParams` → `getViewPrevState` 恢复路由 →
`useDataInit()`（用户列表、远端不喜欢事件、上次播放）→ `useSync` → `useStatusbarLyric` → `sendInited()`。
