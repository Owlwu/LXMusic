import type { WriteMeta } from './receiver'

export interface MusicFileRPC<Index, Chunk> {
  musicFile_get_root: () => string
  musicFile_get_index: (scope: string[]) => Index
  musicFile_get_digest: (path: string, expectedRoot: string) => string
  musicFile_read_file: (path: string, offset: number, size: number, expectedRoot?: string) => Chunk
  musicFile_write_file: (path: string, offset: number, data: string, isLast: boolean, meta?: WriteMeta) => void
  musicFile_delete_file: (path: string, withLyric: boolean, expectedRoot?: string) => void
}
