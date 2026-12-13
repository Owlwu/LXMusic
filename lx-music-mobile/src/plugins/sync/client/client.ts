import { encryptMsg, decryptMsg } from './utils'
import { callObj } from './sync'
import log from '../log'
import { aesEncrypt } from '../utils'
import { setSyncStatus } from '@/core/sync'
import { createMsg2call } from 'message2call'
import { toast } from '@/utils/tools'
import { SYNC_CLOSE_CODE, SYNC_CODE } from '../constants'

let status: LX.Sync.Status = {
  status: false,
  message: '',
}

export const sendSyncStatus = (newStatus: Omit<LX.Sync.Status, 'address'>) => {
  status.status = newStatus.status
  status.message = newStatus.message
  setSyncStatus(status)
}

// The desktop sends application pings every 30s. Allow one missed ping and jitter.
const heartbeatMs = 70000
const handshakeMs = 15000
let client: LX.Sync.Socket | null = null
let dispose: (() => void) | null = null
let checkDeadline: (() => void) | null = null

export const disconnect = () => dispose?.()
export const checkTimeout = () => checkDeadline?.()

export const connect = (urlInfo: LX.Sync.UrlInfo, keyInfo: LX.Sync.KeyInfo, id: number, onReady: () => void, onRetry: () => void) => {
  const socket = new WebSocket(`${urlInfo.wsProtocol}//${urlInfo.hostPath}/socket?i=${encodeURIComponent(keyInfo.clientId)}&t=${encodeURIComponent(aesEncrypt(SYNC_CODE.msgConnect, keyInfo.key))}`) as LX.Sync.Socket
  socket.data = { keyInfo, urlInfo }
  client = socket
  const closeEvents: Array<(err: Error) => void | Promise<void>> = []
  const tag = `[sync #${id}]`
  let timer: ReturnType<typeof setTimeout>
  let deadline: number

  // Detach immediately. Android may deliver close late, or never deliver it.
  const stop = (reason: string, retry = true) => {
    if (client !== socket) return
    client = null
    dispose = null
    checkDeadline = null
    clearTimeout(timer)
    log.info(tag, reason, 'ready', socket.isReady)
    socket.isReady = false
    try {
      if (socket.readyState < WebSocket.CLOSING) socket.close(SYNC_CLOSE_CODE.normal)
    } catch (err) {
      log.warn(tag, 'close failed', err)
    }
    const error = new Error('closed')
    for (const handler of closeEvents.splice(0)) {
      try {
        void handler(error)
      } catch (err) {
        log.error(tag, 'cleanup failed', err)
      }
    }
    message2read.destroy()
    if (retry) {
      sendSyncStatus({ status: false, message: 'Disconnected, retrying...' })
      onRetry()
    }
  }
  dispose = () => { stop('manual disconnect', false) }
  const watch = (timeout: number) => {
    clearTimeout(timer)
    deadline = Date.now() + timeout
    timer = setTimeout(() => { stop(timeout == handshakeMs ? 'open timeout' : 'heartbeat timeout') }, timeout)
  }
  checkDeadline = () => {
    if (Date.now() >= deadline) stop('expired on foreground')
  }
  watch(handshakeMs)

  const message2read = createMsg2call<LX.Sync.ServerSyncActions>({
    funcsObj: {
      ...callObj,
      finished() {
        if (client !== socket) return
        socket.isReady = true
        onReady()
        log.info(tag, 'ready')
        toast('Sync connected')
        sendSyncStatus({ status: true, message: '' })
      },
    },
    timeout: 120 * 1000,
    sendMessage(data) {
      if (client !== socket) throw new Error('disconnected')
      void encryptMsg(keyInfo, JSON.stringify(data)).then(data => {
        if (client === socket) socket.send(data)
      }).catch(() => { stop('send failed') })
    },
    onCallBeforeParams(rawArgs) {
      return [socket, ...rawArgs]
    },
    onError(error, path, groupName) {
      log.r_error(`sync call ${groupName ?? ''} ${path.join('.')} error:`, error)
    },
  })

  socket.remote = message2read.remote
  socket.remoteQueueList = message2read.createQueueRemote('list')
  socket.remoteQueueDislike = message2read.createQueueRemote('dislike')
  socket.onClose = handler => {
    closeEvents.push(handler)
    return () => {
      const index = closeEvents.indexOf(handler)
      if (index >= 0) closeEvents.splice(index, 1)
    }
  }
  socket.addEventListener('open', () => {
    if (client !== socket) return
    log.info(tag, 'open')
    watch(heartbeatMs)
    socket.isReady = false
    socket.moduleReadys = { list: false, dislike: false, musicFile: false }
    sendSyncStatus({ status: false, message: 'Wait syncing...' })
  })
  socket.addEventListener('message', ({ data }) => {
    if (client !== socket || typeof data !== 'string') return
    watch(heartbeatMs)
    if (data == 'ping') return
    void decryptMsg(keyInfo, data).then(data => {
      if (client === socket) message2read.message(JSON.parse(data))
    }).catch(() => { stop('receive failed') })
  })
  socket.addEventListener('close', ({ code }) => { stop(`close code=${code}`) })
  socket.addEventListener('error', ({ message }) => {
    if (client !== socket) return
    // Native errors can contain the full URL, including authentication parameters.
    const category = /timeout|timed out/i.test(message) ? 'timeout' : /refused/i.test(message) ? 'refused' : 'other'
    stop(`socket error: ${category}`)
  })
}

export const getStatus = (): LX.Sync.Status => status
export const getSocket = () => client
