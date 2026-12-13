const uriSchemeRxp = /^[a-z][a-z0-9+.-]*:/i

/**
 * 将本地文件路径转换为可播放的 URL。
 * 直接使用原始路径时，路径中的 `#` 会被 Uri.parse 当作 fragment 分隔符导致文件无法播放，
 * 因此这里对路径进行百分号编码并添加 `file://` 前缀（已是 URI 的 content:// 等不处理）。
 */
export const formatLocalFilePathToUrl = (filePath: string): string => {
  if (uriSchemeRxp.test(filePath)) return filePath
  return `file://${filePath.split('/').map(encodeURIComponent).join('/')}`
}
