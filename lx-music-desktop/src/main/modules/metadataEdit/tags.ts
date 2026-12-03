import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import { type TagLib } from 'taglib-wasm'
import { withSidecarWrite } from '../sidecarWrite'

let tagLib: Promise<TagLib> | undefined

export const saveAudioTags = async(filePath: string, tags: Partial<LX.Music.EditableTags>): Promise<void> => {
  if (!path.isAbsolute(filePath)) throw new Error('Invalid audio path')
  const target = await fs.realpath(filePath)
  await withSidecarWrite(target, async() => {
    const original = await fs.stat(target)
    if (!original.isFile()) throw new Error('Invalid audio file')
    await fs.access(target, constants.W_OK)
    const directory = await fs.mkdtemp(path.join(path.dirname(target), '.lx-tags-'))
    const copy = path.join(directory, path.basename(target))
    try {
      await fs.copyFile(target, copy)
      tagLib ??= import('taglib-wasm').then(async({ TagLib }) => TagLib.initialize()).catch(error => {
        tagLib = undefined
        throw error
      })
      const file = await (await tagLib).open(copy, { partial: false })
      try {
        const tag = file.tag()
        if (tags.name != null) tag.setTitle(tags.name)
        if (tags.singer != null) tag.setArtist(tags.singer)
        if (tags.albumName != null) tag.setAlbum(tags.albumName)
        await file.saveToFile()
      } finally {
        file.dispose()
      }
      const completed = await fs.open(copy, 'r+')
      try {
        await completed.sync()
      } finally {
        await completed.close()
      }
      const current = await fs.stat(target)
      if (current.ino !== original.ino || current.size !== original.size || current.ctimeMs !== original.ctimeMs || current.mtimeMs !== original.mtimeMs) {
        throw new Error('Audio file changed during tag edit')
      }
      await fs.rename(copy, target)
    } finally {
      await fs.unlink(copy).catch(() => {})
      await fs.rmdir(directory).catch(() => {})
    }
  })
}
