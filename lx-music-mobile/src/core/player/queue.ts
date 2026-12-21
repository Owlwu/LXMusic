/** 预取、上一首、下一首共用同一套边界规则，手动切歌忽略单曲循环和停止模式。 */
export const adjacentIndex = (
  mode: string, index: number, length: number, step: 1 | -1, automatic: boolean,
  random: (min: number, max: number) => number,
) => {
  if (!length) return -1
  if (index < 0) index = 0
  if (mode === 'random') return random(0, length)
  if (automatic) {
    if (mode === 'singleLoop') return index
    if (mode === 'list' && step === 1 && index === length - 1) return -1
    if (mode !== 'listLoop' && mode !== 'list') return -1
  }
  return (index + step + length) % length
}

// remove 会原地 splice。向前播放时下一项会移到原下标，不能再加一。
export const adjacentHistory = (
  history: LX.Player.PlayMusicInfo[], currentId: string | undefined, listId: string,
  list: ReadonlyArray<{ id: string }>, step: 1 | -1, remove: (index: number) => void,
) => {
  let index = history.findIndex(item => item.musicInfo.id === currentId) + step
  while (index >= 0 && index < history.length) {
    const item = history[index]
    if (item.listId !== listId || list.some(track => track.id === item.musicInfo.id)) return item
    remove(index)
    if (step < 0) index--
  }
  return null
}

// 切歌或更改模式会使正在异步筛选的旧预取失效。同一轮并发预取共享首个结果。
export const createNextTrackCache = <T>() => {
  let current = { value: null as T | null }
  return {
    snapshot: () => current,
    reset: () => { current = { value: null } },
    save: (snapshot: typeof current, value: T) => {
      if (snapshot !== current) return null
      current.value ??= value
      return current.value
    },
  }
}
