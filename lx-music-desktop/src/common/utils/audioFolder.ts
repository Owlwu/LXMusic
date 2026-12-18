import fs from 'node:fs/promises'
import path from 'node:path'

// 支持的音频文件扩展名
const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  '.mp3', '.flac', '.ogg', '.oga', '.wav', '.m4a',
])

// 递归获取文件夹中的所有音频文件
export const getAudioFilesFromFolder = async(folderPath: string, canceled = () => false, onError?: () => void): Promise<string[]> => {
  const audioFiles: string[] = []

  const scanFolder = async(currentPath: string) => {
    try {
      const entries = await fs.readdir(currentPath, { withFileTypes: true })

      for (const entry of entries) {
        if (canceled()) break
        const fullPath = path.join(currentPath, entry.name)

        if (entry.isDirectory()) {
          // 递归扫描子文件夹
          await scanFolder(fullPath)
        } else if (entry.isFile()) {
          // 检查是否为支持的音频文件
          const ext = path.extname(entry.name).toLowerCase()
          if (SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
            audioFiles.push(fullPath)
          }
        }
      }
    } catch (error) {
      onError?.()
      console.error(`Failed to scan folder: ${currentPath}`, error)
    }
  }

  await scanFolder(folderPath)
  return audioFiles
}
