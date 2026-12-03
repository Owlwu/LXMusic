import iconv from 'iconv-lite'
import { detect } from 'jschardet'

export const MAX_LRC_BYTES = 10 * 1024 * 1024

export const decodeLrc = (data: Buffer): string => {
  if (data[0] === 0xff && data[1] === 0xfe) return data.subarray(2).toString('utf16le')
  if (data[0] === 0xfe && data[1] === 0xff) return iconv.decode(data, 'utf16be')
  const utf8 = data.toString('utf8').replace(/^\uFEFF/, '')
  if (!utf8.includes('\uFFFD')) return utf8
  const { confidence, encoding } = detect(data)
  return confidence > 0.8 && iconv.encodingExists(encoding) ? iconv.decode(data, encoding) : ''
}
