// 用桌面端共用的 JS 算法核对 Android 实现，无需模拟器。
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSignature, getSignatureRanges } from '../src/plugins/sync/client/modules/musicFile/diff.ts'

if (spawnSync('javac', ['-version']).error?.code === 'ENOENT') {
  console.log('SKIP: native signature parity needs a JDK')
  process.exit(0)
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lx-mf1-'))
try {
  const scanner = fileURLToPath(new URL('../android/app/src/main/java/cn/toside/music/mobile/utils/MusicFileSignature.java', import.meta.url))
  const runner = path.join(dir, 'Parity.java')
  fs.writeFileSync(runner, `
package cn.toside.music.mobile.utils;
import java.io.File;
class Parity {
  public static void main(String[] args) throws Exception {
    MusicFileSignature scanner = new MusicFileSignature();
    for (String file : args) {
      long length = new File(file).length();
      System.out.println(scanner.read(file, length));
      if (scanner.read(file, length + 1) != null) throw new AssertionError("size changed");
    }
  }
}`)
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', dir, scanner, runner])
  const expected = []
  const files = [0, 1, 4095, 4096, 4097, 8191, 8192, 8193, 1048576, 17].map(size => {
    const file = path.join(dir, '音乐 #% ' + size + '.flac')
    const bytes = randomBytes(size)
    fs.writeFileSync(file, bytes)
    const { headLength, tailOffset, tailLength } = getSignatureRanges(size)
    expected.push(size ? buildSignature(size, bytes.subarray(0, headLength), bytes.subarray(tailOffset, tailOffset + tailLength)) : 'null')
    return file
  })
  const actual = execFileSync('java', ['-cp', dir, 'cn.toside.music.mobile.utils.Parity', ...files], { encoding: 'utf8' })
  assert.deepEqual(actual.trim().split(/\r?\n/), expected)
  console.log('Android mf1 parity passed')
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
