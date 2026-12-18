import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { analyze, readTrack, ruleVersion } from '../src/common/utils/tagScan/index.ts'
import { parseFile } from 'music-metadata'
import { readFlac, activeMarker, digest } from '../src/common/utils/tagScan/flac.js'
import { createRepairStore } from '../src/main/modules/metadataEdit/repair.js'

const block = (type: number, data: Buffer) => {
  const header = Buffer.alloc(4)
  header[0] = type
  header.writeUIntBE(data.length, 1, 3)
  return Buffer.concat([header, data])
}
const uint = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}
const strings = ['title=原曲', 'artist=Artist A', 'ArTiSt=ÈÌ', 'ALBUM=旧', 'LYRICS=歌词🎵', 'X_UNKNOWN=A=B', 'X_UNKNOWN=2']
const comments = Buffer.concat([uint(0), uint(strings.length), ...strings.flatMap(s => [uint(Buffer.byteLength(s)), Buffer.from(s)])])
const picture = block(6, Buffer.from('preserve-picture-bytes'))
const source = Buffer.concat([Buffer.from('fLaC'), block(0, Buffer.alloc(34)), picture, block(4, comments),
  block(129, Buffer.alloc(20)), Buffer.from([255, 248, 1, 2, 3, 4, 5, 6])])
const changes = [{ field: 'artist', index: 1, original: 'ÈÌ', text: '忍', strategy: 'latin1-gbk', version: 1 }]
const batch = randomUUID()
const request = (file: string) => ({ file, batch, hash: digest(source), ruleVersion: 2, changes })
const childPhase = process.argv[2]
if (childPhase) {
  const base = process.argv[3]
  const crash = createRepairStore(path.join(base, 'journal'), async (step: string) => {
    if ('crash-' + step === childPhase) process.exit(77)
  })
  await crash.apply(request(path.join(base, childPhase + '.flac')))
  process.exit(1)
}

const base = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'lx-flac-'))
const journal = path.join(base, 'journal')
const store = createRepairStore(journal)
const make = async(name: string) => {
  const file = path.join(base, name + '.flac')
  await fs.writeFile(file, source)
  return file
}
try {
  const first = await make('first')
  const original = await readFlac(first)
  const result = await store.apply(request(first))
  const changed = await readFlac(first)
  assert.deepEqual(changed.values.artist, ['Artist A', '忍'])
  assert.equal(activeMarker(changed)?.id, result.id)
  assert.equal(activeMarker({ ...changed, values: { artist: ['Artist A', 'other'] } }), null)
  assert.ok(changed.metadata.includes(picture))
  assert.deepEqual(changed.comments.entries.slice(0, -1).map((e: any) => e.bytes.toString()), strings.map((s, i) => i === 2 ? 'ArTiSt=忍' : s))
  assert.ok(changed.audio.equals(original.audio))
  assert.deepEqual(await fs.readFile(path.join(journal, result.id + '.bin')), original.metadata)
  await assert.rejects(store.apply(request(first)), /文件已变化/)
  await assert.rejects(store.apply({ ...request(first), hash: changed.hash }), /字段冲突/)
  await store.apply({ file: first, batch: randomUUID(), undoOf: result.id })
  assert.deepEqual(await fs.readFile(first), source)
  assert.ok((await store.history()).every((r: any) => r.pendingSync))
  const multi = randomUUID()
  for (const name of ['one', 'two', 'three']) await store.apply({ ...request(await make(name)), batch: multi })
  const rows = (await store.history()).filter((r: any) => r.batch === multi)
  assert.equal(rows.length, 3)
  const undoBatch = randomUUID()
  for (const r of rows) {
    await store.apply({ file: r.file, batch: undoBatch, undoOf: r.id })
    assert.deepEqual(await fs.readFile(r.file), source)
  }
  const external = await make('external')
  const fixed = await store.apply(request(external))
  await fs.appendFile(external, 'edit')
  const edited = await fs.readFile(external)
  await assert.rejects(store.apply({ file: external, batch, undoOf: fixed.id }), /文件已变化/)
  assert.deepEqual(await fs.readFile(external), edited)
  for (const phase of ['backup', 'prepared', 'written', 'verified', 'cancel', 'corrupt', 'external-edit']) {
    const file = await make(phase)
    let canceled = false
    const faulty = createRepairStore(journal, async (step: string, r: any, copy: string) => {
      if (phase === step) throw new Error('ENOSPC')
      if (phase === 'corrupt' && step === 'written') await fs.appendFile(copy, 'bad')
      if (phase === 'cancel' && step === 'verified') canceled = true
      if (phase === 'external-edit' && step === 'verified') await fs.appendFile(file, 'edit')
    })
    await assert.rejects(faulty.apply(request(file), () => canceled), /ENOSPC|校验|已取消|变化/)
    assert.deepEqual(await fs.readFile(file), phase === 'external-edit' ? Buffer.concat([source, Buffer.from('edit')]) : source)
  }
  const damaged = await make('damaged')
  const repair = await store.apply(request(damaged))
  const repairedBytes = await fs.readFile(damaged)
  await fs.appendFile(path.join(journal, repair.id + '.bin'), 'bad')
  await assert.rejects(store.apply({ file: damaged, batch, undoOf: repair.id }), /备份/)
  assert.deepEqual(await fs.readFile(damaged), repairedBytes)
  const broken = await make('broken')
  const brokenStore = createRepairStore(path.join(broken, 'invalid'))
  await assert.rejects(brokenStore.apply(request(broken)))
  assert.deepEqual(await fs.readFile(broken), source)
  for (const phase of ['prepared', 'written', 'renamed']) {
    const file = await make('crash-' + phase)
    const script = fileURLToPath(import.meta.url)
    const child = spawnSync(process.execPath, [script, 'crash-' + phase, base], { encoding: 'utf8' })
    assert.equal(child.status, 77, child.stderr)
    const recovered = (await store.history(true)).find((r: any) => r.file === file)
    assert.equal(recovered.status, phase === 'renamed' ? 'done' : 'aborted')
    if (phase === 'renamed') await store.apply({ file, batch, undoOf: recovered.id })
    assert.deepEqual(await fs.readFile(file), source)
  }
  const manual = await make('manual')
  const manualRequest = { ...request(manual), changes: [...changes, {
    field: 'album', index: 0, original: '旧', text: '新しい', strategy: 'manual', version: 1,
  }] }
  const manualResult = await store.apply(manualRequest)
  assert.deepEqual(manualResult.values.album, ['新しい'])
  assert.deepEqual(manualResult.values.artist, ['Artist A', '忍'])
  assert.equal(activeMarker(await readFlac(manual)).fields.length, 2)
  const sample = process.env.LX_TAG_SAMPLE
  if (sample) {
    const file = path.join(base, 'real.flac')
    await fs.copyFile(sample, file)
    const before = await readFlac(file)
    const tags = await parseFile(file)
    const fixed = await store.apply({ ...request(file), hash: before.hash, changes: [{ ...changes[0], index: 0 }] })
    const after = await parseFile(file)
    assert.equal(after.common.artist, '忍')
    assert.equal(after.common.album, tags.common.album)
    assert.deepEqual(after.common.picture, tags.common.picture)
    assert.ok((await readFlac(file)).audio.equals(before.audio))
    await store.apply({ file, batch, undoOf: fixed.id })
    assert.equal((await readFlac(file)).hash, before.hash)
    console.log('Real FLAC copy independently parsed, audio and rollback verified')
  }
  const album = process.env.LX_TAG_ALBUM
  if (album) {
    const folder = await fs.mkdtemp(path.join(base, 'album-'))
    const names = (await fs.readdir(album)).filter(name => /\.flac$/i.test(name))
    const tracks = []
    for (const name of names) {
      const copy = path.join(folder, name)
      await fs.copyFile(path.join(album, name), copy)
      tracks.push(await readTrack(copy))
    }
    const albumBatch = randomUUID()
    const started = Date.now()
    let total = 0
    for (const { file, findings, snapshot } of analyze(tracks)) {
      assert.ok(snapshot)
      const changes = []
      let artist = 0
      for (const row of findings) {
        const index = row.field === 'artist' ? artist++ : 0
        if (!row.candidates.length) continue
        const { text, strategy, version } = row.candidates[0]
        changes.push({ field: row.field, index, original: row.original, text, strategy, version })
      }
      if (!changes.length) continue
      const fixed = await store.apply({ file, hash: snapshot.hash, changes, batch: albumBatch, ruleVersion })
      const check = await parseFile(file, { skipCovers: true })
      assert.equal(check.common.album, fixed.values.album[0])
      assert.equal(check.common.artist, fixed.values.artist[0])
      assert.equal(check.common.title, fixed.values.title[0])
      total += changes.length
    }
    const repaired = Date.now()
    const albumUndo = randomUUID()
    const records = (await store.history()).filter((r: any) => r.batch === albumBatch)
    for (const r of records) {
      assert.equal(path.dirname(r.file), folder)
      await store.apply({ file: r.file, batch: albumUndo, undoOf: r.id })
      assert.equal((await readFlac(r.file)).hash, r.before)
    }
    const ended = Date.now()
    for (const [i, name] of names.entries()) {
      assert.equal((await readFlac(path.join(album, name))).hash, tracks[i].snapshot?.hash)
    }
    console.log('Real album copies: %d tracks, %d edits, repair+parse %d ms, undo+verify %d ms', records.length, total, repaired - started, ended - repaired)
  }
  const start = Date.now()
  for (let i = 0; i < 100; i++) await store.apply(request(await make('bulk-' + i)))
  console.log('100 synthetic transactions in %d ms', Date.now() - start)
  assert.ok(!(await fs.readdir(base)).some(name => name.startsWith('.lx-repair-')))
  console.log('FLAC verification, conflicts, cancellation, failure and crash recovery passed')
} finally {
  await fs.rm(base, { recursive: true, force: true })
}
