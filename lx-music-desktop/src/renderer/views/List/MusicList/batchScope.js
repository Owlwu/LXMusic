import path from 'node:path'
import { defaultList, loveList, userLists, tempList } from '@renderer/store/list/state'
import { getListMusics } from '@renderer/store/list/action'
import { isLocalMusicInfo } from '@common/utils/mediaMatch/batch'
import { getAudioFilesFromFolder } from '../MyList/actions'

export const collectScope = async({ scope, listId, selected, folder, canceled, onFolderError }) => {
  const songs = new Map()
  if (scope === 'folder') {
    const paths = await getAudioFilesFromFolder(folder, canceled, onFolderError)
    for (const file of paths) songs.set(file, [])
  } else {
    const ids = scope === 'all' ? [defaultList, loveList, tempList, ...userLists].map(list => list.id) : [listId]
    for (const id of ids) {
      if (canceled()) break
      const list = scope === 'selected' ? selected : await getListMusics(id)
      for (const song of list) {
        if (!isLocalMusicInfo(song)) continue
        const file = path.normalize(song.meta.filePath)
        if (!songs.has(file)) songs.set(file, [])
        songs.get(file).push({ id, song })
      }
    }
  }
  return songs
}

export const prepareMatching = async(songs, canceled, progress) => {
  const files = [...songs.keys()]
  const result = []
  for (let i = 0; i < files.length && !canceled(); i += 20) {
    const chunk = files.slice(i, i + 20)
    if (songs.get(chunk[0]).length) result.push(...chunk.map(file => songs.get(file)[0].song))
    else result.push(...await window.lx.worker.main.createLocalMusicInfos(chunk))
    progress(Math.min(i + 20, files.length))
  }
  return result
}
