import fs from 'node:fs/promises'
import path from 'node:path'
import { METADATA_EDIT_EVENT_NAME } from '@common/ipcNames'
import { mainHandle } from '@common/mainIpc'
import { decodeLrc, MAX_LRC_BYTES } from '@common/utils/mediaMatch/lrcEncoding'
import { applyCoverImage, MAX_IMAGE_BYTES } from '../coverMatch/coverFile'
import { applyLrc } from '../mediaMatch/lrcFile'
import { createRepairStore } from './repair.js'
import { withSidecarWrite } from '../sidecarWrite'
import { saveAudioTags } from './tags'

interface RepairRequest {
  action: 'history' | 'cancel' | 'repair' | 'undo'
  batch: string
  file: string
  undoOf?: string
  hash?: string
  ruleVersion?: number
  changes?: unknown[]
}

export default () => {
  const store = createRepairStore(path.join(global.lxDataPath, 'tag-repairs'))
  let running = ''
  const release = () => { running = '' }
  let stopped = false
  const startup = store.history(true).catch((err: unknown) => { console.error('Tag repair recovery failed', err) })
  mainHandle<RepairRequest, unknown>(METADATA_EDIT_EVENT_NAME.tag_repair, async({ params }) => {
    if (params.action === 'cancel') {
      if (running && params.batch === running) stopped = true
      return
    }
    await startup
    if (running) throw new Error('修复进行中')
    if (params.action === 'history') {
      running = 'history'
      try { return await store.history(true) } finally { release() }
    }
    if (!/^[a-f0-9-]{36}$/.test(params.batch) || typeof params.file !== 'string' ||
      (params.action === 'undo' ? !params.undoOf : params.action !== 'repair' || !!params.undoOf || !Number.isInteger(params.ruleVersion))) throw new Error('无效修复请求')
    running = params.batch
    stopped = false
    try {
      return await withSidecarWrite(params.file, async() => store.apply(params, () => stopped))
    } finally {
      release()
    }
  })

  mainHandle<{ filePath: string, tags: Partial<LX.Music.EditableTags> }>(METADATA_EDIT_EVENT_NAME.save_tags, async({ params }) => {
    const { filePath, tags } = params
    const { name, singer, albumName } = tags
    if ([name, singer, albumName].some(value => value !== undefined && (typeof value !== 'string' || value.length > 150 || value.includes('\0')))) {
      throw new Error('Invalid tags')
    }
    if (name !== undefined && !name.trim()) throw new Error('Empty title')
    await saveAudioTags(filePath, { name, singer, albumName })
  })

  mainHandle<{ filePath: string, inputPath: string, type: 'cover' | 'lyric' }, boolean>(METADATA_EDIT_EVENT_NAME.import_media, async({ params }) => {
    const { filePath, inputPath, type } = params
    if (!path.isAbsolute(inputPath) || (type !== 'cover' && type !== 'lyric')) throw new Error('Invalid media input')
    const limit = type === 'cover' ? MAX_IMAGE_BYTES : MAX_LRC_BYTES
    const input = await fs.open(inputPath, 'r')
    let data: Buffer
    try {
      const info = await input.stat()
      if (!info.isFile() || info.size > limit) throw new Error('Invalid media file')
      data = await input.readFile()
      if (data.length > limit) throw new Error('Media file too large')
    } finally {
      await input.close()
    }
    if (type === 'cover') {
      await applyCoverImage(filePath, data)
      return true
    }
    const lyric = decodeLrc(data)
    if (!lyric.trim() || lyric.includes('\0')) return false
    await applyLrc(filePath, lyric)
    return true
  })
}
