import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { TextDecoder } from 'node:util'

export const digest = data => createHash('sha256').update(data).digest('hex')
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const names = new Map([['TITLE', 'title'], ['ALBUM', 'album'], ['ARTIST', 'artist']])
const markerName = 'LX_TAG_REPAIR'
const maxSize = 96 * 1024 * 1024

// 只解析原生 FLAC。除选中的注释项外，所有块及其顺序、大小写、未知值均按字节保留。
export const parseFlac = data => {
  let pos = 0
  const take = size => {
    if (pos + size > data.length) throw new Error('FLAC 数据截断')
    const bytes = data.subarray(pos, pos + size)
    pos += size
    return bytes
  }
  if (!take(4).equals(Buffer.from('fLaC'))) throw new Error('仅支持原生 FLAC')
  let comments
  let last = false
  const values = { title: [], album: [], artist: [] }
  let marker
  let blocks = 0
  while (!last) {
    const offset = pos
    const header = take(4)
    const type = header[0] & 127
    last = !!(header[0] & 128)
    const length = header.readUIntBE(1, 3)
    if (++blocks > 4096 || type > 6 || (blocks === 1 ? type !== 0 || length !== 34 : type === 0)) throw new Error('不支持的 FLAC 块结构')
    if (type !== 4) {
      take(length)
      continue
    }
    if (comments) throw new Error('多个注释块')
    const end = pos + length
    const number = () => take(4).readUInt32LE()
    take(number())
    const vendor = data.subarray(offset + 4, pos)
    const count = number()
    if (count > 65536) throw new Error('标签数量过多')
    const entries = []
    for (let i = 0; i < count; i++) {
      const bytes = take(number())
      const sep = bytes.indexOf(61)
      if (sep < 1 || bytes.subarray(0, sep).some(b => b < 32 || b > 125)) throw new Error('无效注释名')
      const key = bytes.toString('ascii', 0, sep).toUpperCase()
      const field = names.get(key)
      const value = decoder.decode(bytes.subarray(sep + 1))
      const index = field ? values[field].push(value) - 1 : 0
      if (key === markerName) {
        if (marker !== undefined) throw new Error('重复修复标记')
        marker = value
      }
      entries.push({ bytes, key, field, index, sep })
    }
    if (pos !== end) throw new Error('注释长度不一致')
    comments = { offset, end, vendor, entries }
  }
  const audio = data.subarray(pos)
  if (!comments || audio.length < 6 || audio[0] !== 255 || (audio[1] & 254) !== 248) throw new Error('缺少注释或音频帧')
  const metadata = data.subarray(0, pos)
  return { metadata, audio, values, comments, marker, hash: digest(data) }
}

export const readFlac = async file => {
  const handle = await fs.open(file, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > maxSize || info.nlink !== 1) throw new Error('不支持硬链接或超过 96 MiB 的文件')
    const data = Buffer.alloc(info.size)
    let pos = 0
    while (pos < data.length) {
      const { bytesRead } = await handle.read(data, pos, data.length - pos, pos)
      if (!bytesRead) throw new Error('读取期间文件变化')
      pos += bytesRead
    }
    const parsed = parseFlac(data)
    return { ...parsed, info }
  } finally {
    await handle.close()
  }
}

const fieldDigest = (values, changes) => digest(JSON.stringify(changes.map(({ field, index }) => [field, index, values[field][index]])))
export const activeMarker = parsed => {
  if (!parsed.marker) return null
  try {
    const marker = JSON.parse(parsed.marker)
    if (marker.format !== 1 || !/^[0-9a-f-]{36}$/.test(marker.id) || !Number.isInteger(marker.ruleVersion) ||
      !Number.isSafeInteger(marker.time) || !Array.isArray(marker.fields) || !marker.fields.length) return null
    for (const { field, index, strategy, version } of marker.fields) {
      if (!Object.hasOwn(parsed.values, field) || !Number.isInteger(index) || index < 0 || index >= parsed.values[field].length ||
        typeof strategy !== 'string' || !Number.isInteger(version)) return null
    }
    if (fieldDigest(parsed.values, marker.fields) === marker.digest) return marker
  } catch {}
  return null
}

const uint = n => {
  const result = Buffer.alloc(4)
  result.writeUInt32LE(n)
  return result
}

export const patchMetadata = (parsed, changes, record) => {
  const { metadata, comments, marker } = parsed
  if (marker !== undefined && !activeMarker(parsed)) throw new Error('已有未知或失效的修复标记，禁止覆盖')
  if (!Array.isArray(changes) || !changes.length || changes.length > 256) throw new Error('修改数量无效')
  if (parsed.values.title.length > 1 || parsed.values.album.length > 1) throw new Error('标题或专辑存在多值')
  const values = structuredClone(parsed.values)
  const edits = new Map()
  for (const change of changes) {
    const { field, index, original, text, strategy, version } = change
    if (!Object.hasOwn(values, field) || !Number.isSafeInteger(index) || index < 0 || index >= values[field].length ||
      typeof original !== 'string' || values[field][index] !== original || typeof text !== 'string' || !text.trim() ||
      text.length > 4096 || /[\p{Cc}\p{Cs}\uFFFD]/u.test(text) || text === original || typeof strategy !== 'string' ||
      !/^[a-z0-9-]{1,48}$/.test(strategy) || !Number.isSafeInteger(version) || version < 1) throw new Error('字段冲突、重复修复或无效内容')
    const key = field + index
    if (edits.has(key)) throw new Error('重复字段')
    edits.set(key, text)
    values[field][index] = text
  }
  const fields = changes.map(({ field, index, strategy, version }) => ({ field, index, strategy, version }))
  const tag = { format: 1, id: record.id, time: record.time, ruleVersion: record.ruleVersion, fields, digest: fieldDigest(values, fields) }
  const items = []
  for (const entry of comments.entries) {
    if (entry.key === markerName) continue
    const text = edits.get(entry.field + entry.index)
    items.push(text == null ? entry.bytes : Buffer.concat([entry.bytes.subarray(0, entry.sep + 1), Buffer.from(text)]))
  }
  items.push(Buffer.from(markerName + '=' + JSON.stringify(tag)))
  const payload = Buffer.concat([comments.vendor, uint(items.length), ...items.flatMap(item => [uint(item.length), item])])
  if (payload.length > 0xffffff) throw new Error('注释块过大')
  const head = Buffer.from(metadata.subarray(0, comments.offset + 4))
  head.writeUIntBE(payload.length, comments.offset + 1, 3)
  return { metadata: Buffer.concat([head, payload, metadata.subarray(comments.end)]), values }
}

// 独立比对写入前后非目标区域，不依赖补丁生成器的预期输出。
export const preserved = (before, after, changes) => {
  const left = before.comments
  const right = after.comments
  if (!before.metadata.subarray(0, left.offset + 1).equals(after.metadata.subarray(0, right.offset + 1)) ||
    !left.vendor.equals(right.vendor) || !before.metadata.subarray(left.end).equals(after.metadata.subarray(right.end))) return false
  const originals = left.entries.filter(e => e.key !== markerName)
  const results = right.entries.filter(e => e.key !== markerName)
  if (originals.length !== results.length) return false
  const targets = new Map(changes.map(c => [c.field + c.index, c.text]))
  return originals.every((entry, i) => {
    const result = results[i]
    const text = targets.get(entry.field + entry.index)
    if (text === undefined) return entry.bytes.equals(result.bytes)
    return entry.bytes.subarray(0, entry.sep + 1).equals(result.bytes.subarray(0, result.sep + 1)) &&
      result.bytes.subarray(result.sep + 1).equals(Buffer.from(text))
  })
}
