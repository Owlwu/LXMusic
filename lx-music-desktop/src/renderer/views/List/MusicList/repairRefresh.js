import path from 'node:path'
import { defaultList, loveList, tempList, userLists } from '@renderer/store/list/state'
import { getListMusics, updateListMusics } from '@renderer/store/list/action'
import { playMusicInfo } from '@renderer/store/player/state'
import { setMusicInfo } from '@renderer/store/player/action'
import { toRaw } from '@common/utils/vueTools'

export const refreshRepaired = async results => {
  if (!results.length) return
  const files = new Map(results.map(item => [path.normalize(item.file), item.values]))
  const update = song => {
    if (song?.source !== 'local' || !song.meta.filePath) return
    const tags = files.get(path.normalize(song.meta.filePath))
    if (!tags) return
    return {
      ...toRaw(song),
      name: tags.title[0] || path.parse(song.meta.filePath).name,
      singer: tags.artist.join('、'),
      meta: { ...toRaw(song.meta), albumName: tags.album[0] ?? '' },
    }
  }
  const playing = update(playMusicInfo.musicInfo)
  if (playing) {
    playMusicInfo.musicInfo = playing
    setMusicInfo({ name: playing.name, singer: playing.singer, album: playing.meta.albumName })
  }
  for (const { id } of [defaultList, loveList, tempList, ...userLists]) {
    const changes = []
    for (const song of await getListMusics(id)) {
      const musicInfo = update(song)
      if (musicInfo) changes.push({ id, musicInfo })
    }
    if (changes.length) await updateListMusics(changes)
  }
}
