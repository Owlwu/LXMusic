package cn.toside.music.mobile.utils;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** 只在同步工作线程使用。临时文件始终与目标同目录。 */
final class MusicFileStage {
  interface Replace {
    void move(File from, File to) throws Exception;
  }

  private final File target;
  private final File temp;
  private final long initialSize;
  private final long initialTime;

  MusicFileStage(String root, String path) throws IOException {
    File requested = new File(path);
    target = requested.getCanonicalFile();
    File parent = target.getParentFile();
    String base = new File(root).getCanonicalPath() + File.separator;
    if (parent == null || !target.getCanonicalPath().startsWith(base) ||
        !requested.getName().equals(target.getName())) {
      throw new IOException("Invalid sync target");
    }
    if (!parent.isDirectory() && !parent.mkdirs()) throw new IOException("Cannot create music directory");
    if (target.exists() && !target.isFile()) throw new IOException("Invalid target file");
    checkMissingSidecar();
    initialSize = target.exists() ? target.length() : -1;
    initialTime = target.lastModified();
    temp = File.createTempFile(".lx-sync-", ".part", parent);
  }

  private void checkMissingSidecar() throws IOException {
    String name = target.getName();
    int dot = name.lastIndexOf('.');
    if (dot < 0) return;
    String ext = name.substring(dot);
    String stem = name.substring(0, dot);
    String[] suffixes;
    if (ext.equalsIgnoreCase(".lrc")) suffixes = new String[]{".lrc", ".LRC"};
    else if (ext.equalsIgnoreCase(".jpg") || ext.equalsIgnoreCase(".png")) suffixes = new String[]{".jpg", ".png"};
    else return;
    for (String suffix : suffixes) {
      if (target.exists() || new File(target.getParentFile(), stem + suffix).exists()) {
        throw new IOException("Lyrics or cover already exists");
      }
    }
  }

  void append(byte[] data, long offset) throws IOException {
    try (RandomAccessFile file = new RandomAccessFile(temp, "rw")) {
      if (file.length() != offset) throw new IOException("Unexpected chunk offset");
      file.seek(offset);
      file.write(data);
    }
  }

  private static String digest(File file) throws IOException, NoSuchAlgorithmException {
    MessageDigest sha = MessageDigest.getInstance("SHA-256");
    try (FileInputStream stream = new FileInputStream(file)) {
      byte[] buffer = new byte[65536];
      int n;
      while ((n = stream.read(buffer)) != -1) sha.update(buffer, 0, n);
    }
    StringBuilder hex = new StringBuilder(64);
    for (byte b : sha.digest()) hex.append(Integer.toHexString((b & 255) + 256).substring(1));
    return hex.toString();
  }

  void commit(long size, String expected, String targetDigest, Replace replace) throws Exception {
    try (RandomAccessFile file = new RandomAccessFile(temp, "rw")) {
      if (file.length() != size) throw new IOException("Incomplete file");
      file.getFD().sync();
    }
    if (!expected.isEmpty() && !expected.equals(digest(temp))) throw new IOException("File checksum mismatch");
    if ((!targetDigest.isEmpty() && !targetDigest.equals(digest(target))) ||
        (target.exists() ? target.length() : -1) != initialSize || target.lastModified() != initialTime) {
      throw new IOException("Sync target changed");
    }
    checkMissingSidecar();
    replace.move(temp, target);
  }

  void discard() throws IOException {
    if (!temp.delete() && temp.exists()) throw new IOException("Cannot remove temporary file");
  }
}
