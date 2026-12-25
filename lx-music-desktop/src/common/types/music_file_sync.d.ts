declare namespace LX {
  namespace Sync {
    /**
     * 本地音乐文件同步（PC ↔ Android）
     * 协议与判定规则见 `docs/design/本地音乐文件同步-设计.md`
     */
    namespace MusicFile {
      interface LyricItem {
        size: number
        mtime: number
      }

      /** 同目录同名的封面（jpg 优先于 png） */
      interface CoverItem {
        format: 'jpg' | 'png'
        size: number
        mtime: number
      }

      /**
       * 跟随歌曲传输/删除的伴生文件。
       * `path` 是相对同步根目录的 POSIX 路径，落点由两端按同一规则从音频路径推导。
       */
      interface SidecarItem {
        path: string
        size: number
        kind: 'lyric' | 'cover'
      }

      interface FileItem {
        /** 相对同步根目录的路径，使用 `/` 分隔 */
        path: string
        size: number
        mtime: number
        /**
         * 内容签名（首尾各取 4096 字节算出，见 `diff.ts` 的 `buildSignature`）。
         * 用于发现「字节数相同但内容不同」的文件；对端版本较旧或取样失败时为空。
         */
        sig?: string
        /** 同目录同名的 .lrc，不存在时为 null */
        lyric: LyricItem | null
        /** 同目录同名的 .jpg/.png（jpg 优先），不存在时为 null */
        cover: CoverItem | null
        /**
         * 同 stem 的全部封面（jpg / png 同时存在时都保留，jpg 在前）。
         * 旧对端没有该字段时按 `cover` 单值处理；删除靠它避免漏删另一种格式。
         */
        covers?: CoverItem[]
      }

      interface FileIndex {
        folders: string[]
        files: FileItem[]
        /**
         * 本端扫描器是否支持封面索引（新版本恒为 true）。
         * 旧对端没有该字段，发起端因此不传/不删对端封面，避免覆盖旧对端已有封面。
         */
        coverSupport?: boolean
        repairDigestSupport?: boolean
        stagedWriteSupport?: boolean
        missingOnlySupport?: boolean
      }

      type FileGroupKey = 'remoteAdded' | 'localAdded' | 'remoteDeleted' | 'localDeleted' | 'conflict'

      type TransferDirection = 'push' | 'pull'

      interface PlanItem {
        repairComparison?: 'equal' | 'repair' | 'undo' | 'diverged'
        group: FileGroupKey
        path: string
        localSize: number | null
        remoteSize: number | null
        localHasLyric: boolean
        remoteHasLyric: boolean
        localHasCover: boolean
        remoteHasCover: boolean
        /** 方向为 upload 时要顺带传的伴生文件（源本地有、对端没有；cover 需 remoteCoverSupport） */
        uploadSidecars: SidecarItem[]
        /** 方向为 download 时要顺带传的伴生文件（源对端有、本地没有；cover 需 remoteCoverSupport） */
        downloadSidecars: SidecarItem[]
        /** delete_local 时要删除的本地伴生文件（歌词 + 全部封面；同 stem 还有其他音频时为空） */
        localSidecars: SidecarItem[]
        /** delete_remote 时要删除的对端伴生文件（歌词 + 全部封面；cover 需 remoteCoverSupport） */
        remoteSidecars: SidecarItem[]
        defaultChecked: boolean
        defaultDirection: TransferDirection
        /** conflict 专用：true 表示两端字节数相同、只是内容不同（否则是大小不同） */
        sameSize?: boolean
      }

      type PlanGroups = Record<FileGroupKey, PlanItem[]>

      type TransferActionKind = 'download' | 'upload' | 'delete_local' | 'delete_remote'

      interface ReadFileResult {
        /** base64 分片 */
        data: string
        eof: boolean
      }

      interface FolderNode {
        name: string
        /** 相对同步根目录的路径 */
        path: string
        /** 当前文件夹内的音频数量 */
        audioCount: number
        /** 含子文件夹的音频总数 */
        totalCount: number
        children: FolderNode[]
      }

      interface Config {
        /** 同步歌曲存放路径（本机绝对路径） */
        root: string
        /** 已勾选的文件夹相对路径，空数组表示根目录全部 */
        scope: string[]
      }

      interface CompareResult {
        plan: PlanGroups
        localRoot: string
        remoteRoot: string
        /** 旧版基线迁移后的提示文案；有值时本次清单不做默认勾选 */
        notice?: string
      }

      type ProgressStage = 'idle' | 'comparing' | 'transferring' | 'finishing' | 'done' | 'error'

      interface Progress {
        running: boolean
        stage: ProgressStage
        /** 当前动作类型 */
        kind: TransferActionKind | ''
        /** 当前处理的相对路径 */
        path: string
        /** 已完成的动作数 */
        actionIndex: number
        /** 需要执行的动作总数 */
        actionTotal: number
        /** 当前文件已传输字节数 */
        fileBytes: number
        /** 当前文件总字节数 */
        fileBytesTotal: number
        /** 全部动作的总字节数 */
        totalBytes: number
        /** 已传输的总字节数 */
        doneBytes: number
        message: string
        errors: string[]
      }

      interface Selection {
        /** key 为 `${group}:${path}` */
        checked: Record<string, boolean>
        /** key 为 `${group}:${path}` */
        direction: Record<string, TransferDirection>
      }

      interface ApplyResult {
        downloaded: number
        uploaded: number
        deletedLocal: number
        deletedRemote: number
        errors: string[]
      }
    }
  }
}
