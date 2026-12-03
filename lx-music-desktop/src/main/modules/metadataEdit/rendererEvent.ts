import fs from 'node:fs/promises'
import path from 'node:path'
import { METADATA_EDIT_EVENT_NAME } from '@common/ipcNames'
import { mainHandle } from '@common/mainIpc'
import { decodeLrc, MAX_LRC_BYTES } from '@common/utils/mediaMatch/lrcEncoding'
import { applyCoverImage, MAX_IMAGE_BYTES } from '../coverMatch/coverFile'
import { applyLrc } from '../mediaMatch/lrcFile'
import { saveAudioTags } from './tags'

export default () => {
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
