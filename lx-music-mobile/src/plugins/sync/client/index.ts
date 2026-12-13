import { AppState } from 'react-native'
import handleAuth from './auth'
import { connect, disconnect, sendSyncStatus, checkTimeout } from './client'
import log from '../log'
import { parseUrl } from './utils'
import { SYNC_CODE } from '../constants'

let connectId = 0
let failures = 0
let retryTimer: ReturnType<typeof setTimeout> | null = null
let retry: (() => void) | null = null

const clearRetry = () => {
  if (retryTimer != null) clearTimeout(retryTimer)
  retryTimer = null
  retry = null
}

const scheduleRetry = (id: number, host: string) => {
  if (id != connectId || retry) return
  const delay = Math.min(2000 * 2 ** Math.min(failures++, 4), 30000)
  log.info(`[sync #${id}] retry in ${delay}ms`)
  retry = () => {
    if (id != connectId || !retry) return
    clearRetry()
    void attempt(host).catch(() => {})
  }
  retryTimer = setTimeout(retry, delay)
}

AppState.addEventListener('change', state => {
  if (state != 'active') return
  if (retry) {
    log.info('[sync] foreground retry')
    retry()
  } else checkTimeout()
})

const attempt = async(host: string, authCode?: string) => {
  const id = ++connectId
  log.info(`[sync #${id}] authenticating`)
  sendSyncStatus({ status: false, message: SYNC_CODE.connecting })
  try {
    const urlInfo = parseUrl(host)
    const keyInfo = await handleAuth(urlInfo, authCode)
    if (id != connectId) return
    connect(urlInfo, keyInfo, id, () => {
      failures = 0
    }, () => {
      scheduleRetry(id, host)
    })
  } catch (err: any) {
    if (id != connectId) return
    sendSyncStatus({ status: false, message: err.message })
    log.warn(`[sync #${id}] connection failed`, err.message)
    // Never replay a pairing code or retry a rejected credential.
    if (!authCode && err.message == SYNC_CODE.connectServiceFailed) scheduleRetry(id, host)
    throw err
  }
}

const reset = () => {
  clearRetry()
  failures = 0
  disconnect()
}

export const connectServer = async(host: string, authCode?: string) => {
  reset()
  await attempt(host, authCode)
}

export const disconnectServer = async() => {
  connectId++
  reset()
  sendSyncStatus({ status: false, message: '' })
}

export { getStatus } from './client'
