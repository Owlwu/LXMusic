import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

// 运行真实 compare/apply，手动控制两端扫描的结束顺序，不依赖计时精度。
const source = readFileSync(new URL('../src/main/modules/sync/musicFile/service.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: false },
})
const events: string[] = []
let finishLocal!: () => void
const peer = {
  musicFile_get_root: async () => '/remote',
  musicFile_get_index: async () => {
    events.push('remote')
    throw Error('offline')
  },
}
const mocks = {
  '@main/modules/winMain': { sendSyncAction() {} },
  './peer': { getPeerRef: () => ({ peer }) },
  './logger': { default: { info() {} } },
  './diff': { normalizeScope: () => [] },
  './localFs': {
    getRootPath: () => '/local',
    getScope: () => [],
    rootExists: async () => true,
    scanIndex: () => new Promise(resolve => {
      events.push('local')
      finishLocal = () => resolve({ files: [], folders: [] })
    }),
  },
  './baseline': {
    loadBaselineState() { events.push('load') },
    saveBaseline() { events.push('save') },
  },
  './executor': { runActions() { events.push('transfer') } },
}
const service: any = {}
new Function('require', 'exports', outputText)((key: keyof typeof mocks) => mocks[key], service)

for (const start of [() => service.compare(), () => service.apply({ checked: {} })]) {
  events.length = 0
  const failed = assert.rejects(start(), /offline/)
  await assert.rejects(service.compare(), /同步正在进行中/)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(events, ['local', 'remote'])
  assert.equal(service.getProgress().running, true)
  finishLocal()
  await failed
  assert.equal(service.getProgress().running, false)
  assert.deepEqual(events, ['local', 'remote'])
}
console.log('Concurrent scans and failure cleanup passed')
