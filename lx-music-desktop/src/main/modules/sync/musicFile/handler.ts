// 这个文件导出的方法将暴露给对方设备调用，第一个参数固定为当前 socket 对象
import { getDigest, getIndex, getRoot, readChunk, removeFile, writeChunk } from './service'

type HandlerSocket = LX.Sync.Client.Socket | LX.Sync.Server.Socket

/** 握手没有完成前拒绝一切文件读写，避免半握手状态被对端驱动 */
const assertReady = (socket: HandlerSocket) => {
  if (!socket.moduleReadys?.musicFile) throw new Error('musicFile feature is not ready')
}

/**
 * 两种角色都实现同一组方法：握手阶段不做任何传输，
 * 实际的文件读写由用户在某端的界面手动发起同步时调用。
 */
const handler: LX.Sync.ClientSyncHandlerMusicFilePeerActions<HandlerSocket> = {
  async musicFile_get_root(socket) {
    assertReady(socket)
    return getRoot()
  },

  async musicFile_get_index(socket, scope) {
    assertReady(socket)
    return getIndex(scope)
  },

  async musicFile_get_digest(socket, path, expectedRoot) {
    assertReady(socket)
    return getDigest(path, expectedRoot)
  },

  async musicFile_read_file(socket, path, offset, size, expectedRoot) {
    assertReady(socket)
    return readChunk(path, offset, size, expectedRoot)
  },

  async musicFile_write_file(socket, path, offset, data, isLast, meta) {
    assertReady(socket)
    await writeChunk(path, offset, data, isLast, meta, socket)
  },

  async musicFile_delete_file(socket, path, withLyric, expectedRoot) {
    assertReady(socket)
    await removeFile(path, withLyric, expectedRoot)
  },
}

export default handler
