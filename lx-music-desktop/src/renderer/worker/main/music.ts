import { getLocalMusicFileEmbeddedLyric, getLocalMusicFileLrcLyric, getLocalMusicFilePic } from '@renderer/utils/music'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { checkPath } from '@common/utils/nodejs'

const getTempDir = async() => {
  const tempDir = path.join(os.tmpdir(), 'lxmusic_temp')
  if (!await checkPath(tempDir)) {
    await fs.mkdir(tempDir, { recursive: true })
  }
  return tempDir
}

export const getMusicFilePic = async(filePath: string, source?: LX.Music.CoverSourcePreference) => {
  const picture = await getLocalMusicFilePic(filePath, source)
  if (!picture) return ''
  if (typeof picture == 'string') {
    const url = pathToFileURL(picture)
    // 同名图片：带 mtime 查询串击穿 Chromium 图片缓存（覆盖封面后立即生效）
    try {
      const stats = await fs.stat(picture)
      url.searchParams.set('v', String(stats.mtimeMs))
    } catch {}
    return url.href
  }
  if (picture.data.length > 400_000) {
    try {
      const tempDir = await getTempDir()
      const key = createHash('sha256').update(filePath).update(picture.data).digest('hex')
      const tempFile = path.join(tempDir, key + '.' + picture.format.split('/')[1])
      await fs.writeFile(tempFile, picture.data)
      return pathToFileURL(tempFile).href
    } catch (err) {
      console.log(err)
    }
  }
  return `data:${picture.format};base64,${Buffer.from(picture.data).toString('base64')}`
}

export const parseLyric = (lrc: string): LX.Music.LyricInfo => {
  const verifyAwlrc = (lrc: string) => {
    return /(?:^|\s*)\[\d+:\d+(?:[.:]\d+)]<\d+,\d+>.+$/m.test(lrc)
  }
  const verifylrc = (lrc: string) => {
    return /(?:^|\s*)\[\d+:\d+(?:[.:]\d+)].+$/m.test(lrc)
  }
  const lrcTags = {
    awlrc: {
      name: 'lxlyric',
      verify: verifyAwlrc,
    },
    lrc: {
      name: 'lyric',
      verify: verifylrc,
    },
    tlrc: {
      name: 'tlyric',
      verify: verifylrc,
    },
    rlrc: {
      name: 'rlyric',
      verify: verifylrc,
    },
  } as const
  const tagRxp = /(?:^|\n\s*)\[awlrc:([^\]]+)]/i
  const lrcRxp = /^(lrc|awlrc|tlrc|rlrc):([^,]+)$/i
  const parse = (content: string) => {
    const lyricInfo: Partial<LX.Music.LyricInfo> = {}
    const lrcs = content.trim().split(',')
    for (const lrc of lrcs) {
      const result = lrcRxp.exec(lrc.trim())
      if (!result) continue
      const target = lrcTags[result[1].toLowerCase() as 'tlrc' | 'rlrc' | 'lrc' | 'awlrc']
      if (!target) continue
      const data = Buffer.from(result[2], 'base64').toString('utf-8').trim()
      if (target.verify(data)) lyricInfo[target.name] = data
    }
    return lyricInfo
  }
  let parsedInfo: Partial<LX.Music.LyricInfo> = {}
  let lyric = lrc.replace(tagRxp, (_: string, p1: string) => {
    parsedInfo = parse(p1)
    return ''
  }).trim()
  const lyricInfo = { lyric, ...parsedInfo }
  const tracks = ['lyric', 'tlyric', 'rlyric', 'lxlyric'] as const
  const leadingTags = /^[ \t]*(?:\[[\d:.]+])+/gm
  const colonTimeTag = /\[\d{1,3}:\d{1,3}:\d{1,3}]/
  const hasColonTime = tracks.some(track => lyricInfo[track]?.match(leadingTags)?.some(tags => colonTimeTag.test(tags)))
  if (hasColonTime) {
    // 兼容 [mm:ss:xx]，所有轨道统一为三位毫秒，供播放器按时间标签对齐。
    for (const track of tracks) {
      const text = lyricInfo[track]
      if (!text) continue
      lyricInfo[track] = text.replace(leadingTags, tags => tags
        .replace(/\[(\d{1,3}:\d{1,3})(?::(\d{1,3}))?]/g, (_tag, time: string, fraction = '0') => `[${time}.${fraction}]`)
        .replace(/\[((?:\d{1,3}:){0,2}\d{1,3})\.(\d{1,3})]/g, (_tag, time: string, fraction: string) => `[${time}.${fraction.padEnd(3, '0')}]`))
    }
  }
  return lyricInfo
}


export const getMusicFileLyric = async(filePath: string): Promise<{
  embedded: LX.Music.LyricInfo | null
  lrc: LX.Music.LyricInfo | null
}> => {
  const [embedded, lrc] = await Promise.all([
    getLocalMusicFileEmbeddedLyric(filePath),
    getLocalMusicFileLrcLyric(filePath),
  ])
  const parse = (info: LX.Music.LyricInfo | null): LX.Music.LyricInfo | null => {
    if (!info) return null
    const parsedInfo = parseLyric(info.lyric)
    return { ...info, ...parsedInfo }
  }
  return {
    embedded: parse(embedded),
    lrc: parse(lrc),
  }
}
