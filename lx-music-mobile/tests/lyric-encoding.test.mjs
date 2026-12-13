import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const { Buffer: MobileBuffer } = require('buffer/')
const source = readFileSync(new URL('../src/utils/localMediaMetadata.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
})
const metadata = {}
const mocks = {
  'iconv-lite': require('iconv-lite'),
  '@/utils/fs': { readFile: async () => encoded },
}
// 模拟真机 Hermes 返回普通 Uint8Array 的 subarray 行为。
const mobile = {
  from(...args) {
    const data = MobileBuffer.from(...args)
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    data.subarray = (start, end) => bytes.subarray(start, end)
    return data
  },
}
new Function('require', 'exports', 'Buffer', outputText)(key => mocks[key] ?? {}, metadata, mobile)

const text = '[00:01.23]ぼ #100% 🎵 中文'
let encoded
for (const encoding of ['utf16le', 'utf16be', 'utf8']) {
  const data = Buffer.from(encoding === 'utf8' ? text : '\ufeff' + text, encoding === 'utf8' ? 'utf8' : 'utf16le')
  if (encoding === 'utf16be') data.swap16()
  encoded = data.toString('base64')
  assert.equal(await metadata.readLrcFileDirect('/test.lrc'), text)
}
console.log('Lyric encoding tests passed')
