# DATA_FLOW — 数据怎么走

> 分场景流程。先读 `ARCHITECTURE.md`。函数/文件名为真实实现。

## 1. 本地歌曲导入

```
Home → 我的列表 → 菜单（导入文件夹 / 导入文件）
  → screens/Home/Views/Mylist/MyList/actions.ts
      · 目录选择：utils/fs.ts（SAF / 授权目录）
      · 递归扫描音频扩展名（mp3/flac/ogg/oga/wav/m4a）
  → utils/music.ts createLocalMusicInfo(path)
      · utils/localMediaMetadata.ts 解析 title/artist/album/duration/内嵌封面
      · 生成 LX.Music.MusicInfoLocal：{ id: 文件路径, source: 'local', meta: { filePath, ext, ... } }
  → store/list/action addListMusics(listId, infos) → core/list.ts
  → utils/data.ts 写 AsyncStorage（分批、chunked）
```

要点：
- **本地歌曲 `id` 就是文件路径（Android 上可能是 `content://` 或授权目录路径）**；文件被移动/删除后
  该行会失效（播放时提示文件不存在）。
- 导入后支持排序、查重、重命名列表、导入导出 `.lxmc`（`LXM_FILE_EXT_RXP`）。

## 2. 播放（核心链路）

```
UI（PlayerBar / PlayDetail / 通知栏 / 锁屏 / 耳机键）
   │
   ▼
core/player/player.ts  playList / playListById / playNext / playPrev / play / togglePlay
   │  setPlayMusicInfo(playMusicInfo, isTempPlay?)   (core/player/playInfo.ts → store/player)
   ▼
handlePlay()
  ├─ setStop(); global.app_event.pause()
  ├─ setMusicUrl(musicInfo)      → getMusicPlayUrl() → core/music.getMusicUrl()
  ├─ getPicPath(musicInfo)       → 更新封面
  └─ getLyricInfo(musicInfo)     → 更新歌词
   ▼
core/music/index.ts → core/music/local.ts
  ├─ getLocalFilePath() 命中 → file:// 或 content:// 可被 TrackPlayer 播放的 URL
  └─ 不存在 → throw '文件不存在'（按设置自动跳过或报错）
   ▼
plugins/player setResource(url) → TrackPlayer
   ▼
plugins/player/service.ts（原生播放服务回调）→ global.app_event.player*
   ▼
store/player 更新 + state_event.playStateChanged / playProgressChanged
   ▼
UI（PlayerBar / PlayDetail）重渲染；播放进度写 utils/data.ts（节流）
```

- `getNextPlayMusicInfo()` 遵循 `MUSIC_TOGGLE_MODE`（listLoop / random / list / singleLoop / none），
  包含「稍后播放」临时队列与 `playedList` 历史。
- 播放失败看门狗：`core/player/timeoutExit.ts`（超时退出播放）+ 自动跳过（设置项）。
- 通知栏/锁屏控制经 `plugins/player/service.ts` 转 `app_event`，最终调用 `core/player` 同一批函数。

## 3. 歌词与封面

### 3.1 本地读取

| 资源 | 取法 |
| --- | --- |
| 封面 | `core/music/local.ts` 的 `getPicUrl` 读取同目录同名 `.jpg` 或 `.png`、内嵌封面与 `meta.picUrl`。同名图 URL 带 `?v=<mtime>`，使更新后的图片绕过旧缓存。 |
| 歌词 | `getLyricInfo` 按单曲 `meta.lyricSource` 或全局 `player.lyricSource` 在内嵌歌词和同名 `.lrc` 间选择，缺失时回退到另一来源。文件歌词均不可用时，常规读取可回退到 `@lyric__<id>` 缓存。 |
| 歌词时间微调 | `core/lyric.ts` 在定位歌词时把手动偏移加到音频位置。正值提前显示，负值延后显示。点击选中的歌词行跳转时，从行时间减去手动偏移，最低为 0。重置会移除该歌曲的本地偏移记录，歌词自带的 `[offset]` 继续生效。 |
| 桌面歌词 | `core/desktopLyric.ts` + 原生 `lyric` 悬浮窗模块 |

### 3.2 在线歌词匹配

1. `LyricsMatchModal` 调 `core/mediaMatch` 搜索候选，选中后取词、校验并预览。
2. 确认应用后，`applyLrcToMusic` 写入同目录同名 `.lrc`。网易云候选的翻译与罗马音可随扩展段写入。
3. `updateMusicLyricSource` 更新单曲来源。歌曲正在播放时，刷新当前歌词。

### 3.3 在线封面匹配

1. `CoverMatchModal` 调 `core/coverMatch` 搜索并预览候选。
2. 确认应用后，`applyCoverCandidate` 下载并校验图片，写入同目录同名 `.jpg` 或 `.png`。
3. `refreshPlayingCover` 刷新当前播放封面。写回需要可写的实际文件系统路径。

### 3.4 一键补全当前列表缺失歌词封面

1. 列表顶部的「补全」打开 `BatchMatchModal`。批量模块先扫描本地歌曲，只有内嵌和同名文件均缺失的可写资源才会列为待处理项。
2. 用户确认扫描结果后，`runBatchMatch` 逐首处理，先歌词后封面。写入前检查资源是否仍然缺失，保留已有内容。
3. 批次可以取消，已写入的结果会保留。低置信候选留给手动匹配，并与失败、跳过分开统计。

请求、结果和取消契约见 [接口与契约](INTERFACES.md)。

## 4. 列表持久化与事件

- 列表 CRUD：`store/list/action` → `core/list.ts` → `utils/listManage.ts`（内存缓存）→ `utils/data.ts`
  （AsyncStorage 键 `@list__<id>`、`@user_list` 等）。
- 变更后 `global.list_event.*` + `global.state_event.mylistUpdated` 通知 UI 与同步模块。

## 5. 同步（`list` / `dislike` / `musicFile`）

```
设置 → 同步（screens/Home/Views/Setting/settings/Sync/）
  → plugins/sync/client/index.ts（connectServer / disconnectServer）
  → plugins/sync/client（HTTP hello → id → auth → WebSocket RPC）
      ├─ modules/list    列表双向同步（listEvent）
      ├─ modules/dislike 不喜欢同步（dislikeEvent）
      └─ modules/musicFile 本地音乐文件同步（只做对端 RPC，由 PC 端发起）
```

- 认证：AES + RSA（`client/auth.ts`）；服务端由桌面端提供。
- `core/sync.ts` 经 `store/sync` 更新设置页状态。已配对设备遇到 `Connect service failed` 或连接意外断开时，依次等待 2、4、8、16、30 秒再试，之后间隔保持 30 秒。收到 `finished` 后重置计数。手动关闭同步会取消重试，配对码不会自动重放。
- `client.ts` 等待 WebSocket 打开最多 15 秒。桌面每 30 秒发送心跳，连接打开后连续 70 秒未收到文本消息会触发重连。返回前台时，若正等待重试则立即尝试，否则检查连接是否超时。旧连接的迟到事件不能更新新连接。
- 诊断时开启「记录同步日志」，按 `[sync #编号]` 查看认证、打开、就绪和断开原因。

### 5.1 本地音乐文件同步（`musicFile`）

```
PC 设置 → 音乐文件同步 → 扫描/比较/开始同步（发起方在 PC）
  → RPC 驱动手机端：
      plugins/sync/client/modules/musicFile/handler.ts
      service.ts（getRoot / getIndex(scope) / readChunk / writeChunk / removeFile）
      ├─ localFs.ts  扫描 root（scope 由 PC 传入）、分块读写、删除（含同名 .lrc）、算内容签名
      └─ diff.ts     纯函数：索引构建（与桌面端逐字节一致，含变更分类等纯逻辑）
```

- 手机端**只设置 `sync.musicFile.root`**（同步歌曲存放路径）；同步一律在 PC 端发起，
  「参与同步的文件夹」也在 PC 端勾选，PC 会把自己的 scope 一起传给手机端
  （`peer.musicFile_get_index(scope)`），因此手机端不再有自己的 scope 设置。
- 变更清单、进度、同步基线都在发起方（PC）；手机端没有 compare/apply。
- 路径相对各自 `sync.musicFile.root`、`/` 分隔，过 `assertSafeRelPath` 校验。
- 相等判定：文件大小 + 内容签名（首/尾 4 KiB 的 fnv1a32+djb2_32）；签名失败退回「仅大小」。
- 冲突默认不勾选，预选方向为对端覆盖桌面。中断后需重新比较，不支持断点续传。
- 签名由 `UtilsModule.readMusicFileSignatures` 调用 `MusicFileSignature.java` 批量计算，分片读取走 `UtilsModule.readMusicFileSlice`。磁盘路径保留字面字符，展示和播放用 `utils/fileUri.ts` 转换为 URI。
- 同步契约见 [本地音乐文件同步设计](../../docs/design/本地音乐文件同步-设计.md)。

## 6. 文件管理器打开音频（deeplink）

```
Android Intent (ACTION_VIEW, file:// / content://)
  → 原生把 URL 交给 JS（启动或运行中）
  → core/init/deeplink/index.ts
      ├─ file://  → 加入列表并播放
      └─ content:// → 解析真实路径（utils/fs.ts）后同样处理
```

（`lxmusic://` 分享协议已删除，AndroidManifest 不再有该 scheme。）

## 7. 启动

`index.js` → `src/app.ts`：
1. `config/globalData.ts` 建 `global.lx` + 事件枢纽
2. 读字体大小、窗口尺寸
3. `navigation/regLaunchedEvent.ts` 等原生启动事件
4. `core/init/index.ts` 顺序初始化：
   `setting` → `theme` → `i18n` → 本地媒体 → player service → player → `dataInit` → `common` →
   `sync` → `deeplink`
5. `navigations.pushHomeScreen()`

`core/init/player/*` 负责把 `playerState`、进度、播放状态与 TrackPlayer 引擎接起来；
`core/init/dataInit.ts` 加载用户列表、上次播放、同步数据。

## 8. 退出 / 后台

- `utils/nativeModules/utils.ts`（`exitApp`、生命周期）；`react-native-background-timer` 维持重试与延迟。
- 播放服务在通知栏常驻；`playbackHeartbeat.ts` 记录播放心跳用于诊断。
