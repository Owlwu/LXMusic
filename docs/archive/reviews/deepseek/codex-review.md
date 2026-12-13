# 同步修复复审（2026-11-23）

复审范围为桌面端 `c6bb170b..2baf5970`、移动端 `aa392f1a..8c684f93` 和 [DS 审查请求](review-request.md)。**建议修完再合入。** 常规场景下，跳过的删除项下次仍列为删除，取消也已能阻止后续动作启动。

## 待修项

| 优先级 | 复现与验收 |
| --- | --- |
| P2 | **本地换目录后误判删除。** 同步 `song.flac` 后，把桌面同步根目录切到空目录，手机仍有这首歌。现有清单会把它列为删除对端文件。基线应绑定本地根目录，新目录首次比较应把歌曲列为可下载。[service.ts](../../../../lx-music-desktop/src/main/modules/sync/musicFile/service.ts#L22) |
| P2 | **设备名可能串用基线。** 同名设备使用同一远端路径时会命中同一基线。传输连接先选，基线设备名在异步扫描后重新查，连接列表变化时也可能错配。用实际执行 RPC 的连接提供稳定的配对 ID，覆盖同名设备和连接列表变化。[peer.ts](../../../../lx-music-desktop/src/main/modules/sync/musicFile/peer.ts#L38) |
| P2 | **Windows 上仅大小写不同的歌曲可能丢失共享封面。** 同目录有 `Song.mp3`、`song.flac` 和 `Song.jpg`，删除前者时计划也会删掉后者能读取的封面。在大小写不敏感的删除侧，应保留仍有音频使用的封面和歌词。[diff.ts](../../../../lx-music-desktop/src/main/modules/sync/musicFile/diff.ts#L710) |
| P3 | **最后一个目标执行期间点击取消，界面仍显示同步完成。** 复测中最后一个目标成功返回后，执行器保留了完成记录，但返回 `cancelled: false`。保留已完成动作的基线记录，并让收尾结果反映已受理的取消。[executor.ts](../../../../lx-music-desktop/src/main/modules/sync/musicFile/executor.ts#L74) |
| P3 | **移动端 Node 18 无法运行新增测试入口。** 仓库指定的 Node 18.20.8 下，5 套均报 `ERR_UNKNOWN_FILE_EXTENSION`。让入口兼容 Node 18，或在 README 标明已验证的测试版本。顺手把 README 的“已移除全部在线能力”改成与在线歌词、封面匹配一致的描述。[测试入口](../../../../lx-music-mobile/tests/run-all.mjs#L15) · [README](../../../../lx-music-mobile/README.md#L10) |

## 已复跑

Node 24 下，桌面 lint、构建和 9 套测试（715 条断言）通过，移动 lint、类型检查和 5 套测试（608 条断言）通过。两端测试在 Node 22.22.3 上也通过。伴生同步探针 21 项通过，语言包检查通过，两端 `diff.ts` 的 SHA-256 一致。Windows ↔ Android 真机及旧版本对端联调仍待验证。
