import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = mkdtempSync(path.join(tmpdir(), 'lx-stage-'))
try {
  const source = fileURLToPath(new URL('../android/app/src/main/java/cn/toside/music/mobile/utils/MusicFileStage.java', import.meta.url))
  const runner = path.join(dir, 'TestStage.java')
  writeFileSync(runner, `
package cn.toside.music.mobile.utils;
import java.io.*;
import java.nio.file.*;

class TestStage {
  static final MusicFileStage.Replace move = (a,b) -> Files.move(a.toPath(), b.toPath(), StandardCopyOption.REPLACE_EXISTING);
  static final String sha = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  public static void main(String[] args) throws Exception {
    Path song = Paths.get(args[0], "音乐 #测试 %.flac");
    Path lyric = Path.of(args[0], "song.lrc");
    Files.writeString(lyric, "generated");
    try {
      new MusicFileStage(args[0], lyric.toString());
      throw new AssertionError("existing lyric accepted");
    } catch (IOException expected) {}
    MusicFileStage cover = new MusicFileStage(args[0], Path.of(args[0], "song.jpg").toString());
    cover.append("abc".getBytes(), 0);
    Files.writeString(Path.of(args[0], "song.png"), "generated");
    try {
      cover.commit(3, sha, "", move);
      throw new AssertionError("second cover accepted");
    } catch (IOException expected) { cover.discard(); }
    for (int test = 0; test <= 6; test++) {
      Files.writeString(song, "original");
      MusicFileStage stage = new MusicFileStage(args[0], song.toString());
      stage.append("ab".getBytes(), 0);
      if (!Files.readString(song).equals("original")) throw new AssertionError("early replacement");
      try {
        stage.append("c".getBytes(), test == 0 ? 3 : 2);
        if (test == 4) Files.writeString(song, "edited");
        stage.commit(test == 1 ? 4 : 3, test == 2 ? "bad" : sha, test == 3 ? sha : "",
          test == 5 ? (a,b) -> { throw new IOException("rename failed"); } : move);
        if (test != 6) throw new AssertionError("unexpected success " + test);
      } catch (IOException e) {
        if (test == 6) throw e;
        stage.discard();
      }
      String expected = test == 4 ? "edited" : test == 6 ? "abc" : "original";
      if (!expected.equals(Files.readString(song))) throw new AssertionError("target changed");
      if (song.getParent().toFile().listFiles(f -> f.getName().endsWith(".part")).length != 0)
        throw new AssertionError("orphan stage");
    }
  }
}`)
  execFileSync('javac', ['-encoding', 'UTF-8', '-d', dir, source, runner])
  execFileSync('java', ['-cp', dir, 'cn.toside.music.mobile.utils.TestStage', dir])
  console.log('Android staged writes and failure recovery passed')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
