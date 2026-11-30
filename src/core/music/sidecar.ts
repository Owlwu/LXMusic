import { getPreferredLyricSource, parseLyric, readEmbeddedCover, readSidecarCover } from './local'
import { readEmbeddedLyric, readLrcFile, readLrcFileDirect } from '@/utils/localMediaMetadata'
import { applyCoverImage, checkCoverMatchablePath, getCoverState } from '@/utils/coverFile'
import { readFile, stat } from '@/utils/fs'
import { MAX_IMAGE_BYTES } from '@/utils/coverMatch/image'
import { checkLrcMatchablePath, getLrcState, writeLrcFile } from '@/utils/lrcFile'
import { hasLyricContent } from '@/utils/mediaMatch/lrcText'

export const inspectLocalMedia = async(musicInfo: LX.Music.MusicInfoLocal) => {
  const path = musicInfo.meta.filePath
  const [embeddedCover, sidecarCover, rawEmbeddedLyric, rawSidecarLyric, lrcState, coverState] = await Promise.all([
    readEmbeddedCover(path),
    readSidecarCover(path),
    readEmbeddedLyric(path),
    readLrcFile(path),
    getLrcState(path).catch(() => ({ lrcExists: false })),
    getCoverState(path).catch(() => ({ imageExists: false })),
  ])
  const toLyric = (text: string) => {
    const lyric = parseLyric(text)
    return hasLyricContent(lyric.lyric) ? lyric : null
  }
  const embeddedLyric = toLyric(rawEmbeddedLyric)
  const sidecarLyric = toLyric(rawSidecarLyric)
  const coverSource = effectiveSource(musicInfo.meta.coverSource ?? 'file', 'embedded', 'file', !!embeddedCover, !!sidecarCover)
  const lyricSource = effectiveSource(getPreferredLyricSource(musicInfo), 'embedded', 'lrc', !!embeddedLyric, !!sidecarLyric)
  return {
    coverSource,
    lyricSource,
    embeddedCover,
    sidecarCover,
    embeddedLyric,
    sidecarLyric,
    hasLrcFile: lrcState.lrcExists,
    hasCoverFile: coverState.imageExists,
    canWriteCover: checkCoverMatchablePath(path) === 'ok',
    canWriteLyric: checkLrcMatchablePath(path) === 'ok',
  }
}

const effectiveSource = <T extends string>(preferred: T, embedded: T, sidecar: T, hasEmbedded: boolean, hasSidecar: boolean): T | null => {
  if (hasEmbedded && hasSidecar) return preferred
  if (hasEmbedded) return embedded
  return hasSidecar ? sidecar : null
}

/** 导入复用匹配封面使用的校验、命名和原子写入。 */
export const importSidecarCover = async(audioPath: string, selectedPath: string) => {
  if (checkCoverMatchablePath(audioPath) !== 'ok') throw new Error('Cover path is not writable')
  const info = await stat(selectedPath)
  if (!info.isFile || info.size > MAX_IMAGE_BYTES) throw new Error('Invalid cover file or image exceeds 8 MB')
  const data = await readFile(selectedPath, 'base64')
  return applyCoverImage(audioPath, Buffer.from(data, 'base64'))
}

/** 保留所选 LRC 中的翻译、罗马音及时间标签，并以 UTF-8 写入同名文件。 */
export const importSidecarLyric = async(audioPath: string, selectedPath: string) => {
  if (checkLrcMatchablePath(audioPath) !== 'ok' || !(await stat(audioPath)).isFile) throw new Error('Lyric path is not writable')
  const lyric = await readLrcFileDirect(selectedPath)
  if (!hasLyricContent(parseLyric(lyric).lyric)) return null
  return writeLrcFile(audioPath, lyric)
}

export type LocalMedia = Awaited<ReturnType<typeof inspectLocalMedia>>
