package cn.toside.music.mobile.utils;

import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;

/** 与 musicFile/diff.ts 的 getSignatureRanges、buildSignature 共用 mf1 协议。每批复用取样缓冲区。 */
final class MusicFileSignature {
  private static final int SAMPLE = 4096;
  private final byte[] buffer = new byte[SAMPLE * 2];

  String read(String path, long size) throws IOException {
    if (size <= 0) return null;
    int count = (int) Math.min(size, buffer.length);
    // 直接使用文件路径，避免 URI 解码把 #、% 等文件名字符当成控制符。
    try (RandomAccessFile file = new RandomAccessFile(path, "r")) {
      if (file.length() != size) return null;
      if (size <= buffer.length) {
        file.readFully(buffer, 0, count);
      } else {
        file.readFully(buffer, 0, SAMPLE);
        file.seek(size - SAMPLE);
        file.readFully(buffer, SAMPLE, SAMPLE);
      }
    }

    // Java int 溢出与 Math.imul 的低 32 位一致。字节必须按无符号值参与计算。
    byte[] prefix = ("mf1:" + size + ":").getBytes(StandardCharsets.US_ASCII);
    int a = 0x811c9dc5;
    int b = 5381;
    for (int i = -prefix.length; i < count; i++) {
      int value = (i < 0 ? prefix[i + prefix.length] : buffer[i]) & 0xff;
      a = (a ^ value) * 16777619;
      b = b * 33 + value;
    }
    return hex32(a) + hex32(b);
  }

  private static String hex32(int value) {
    String hex = Integer.toHexString(value);
    return "00000000".substring(hex.length()) + hex;
  }
}
