import { useEffect, useState } from 'react'
import { View } from 'react-native'

import Text from '@/components/common/Text'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { usePlayMusicInfo } from '@/store/player/hook'
import { useSettingValue } from '@/store/setting/hook'
import { getLyricInfo } from '@/core/music/local'
import { getLrcState } from '@/utils/lrcFile'
import { log } from '@/utils/log'
import styles from './style'

export default () => {
  const t = useI18n()
  const theme = useTheme()
  const { musicInfo } = usePlayMusicInfo()
  const defaultSource = useSettingValue('player.lyricSource')
  const [status, setStatus] = useState<{ source: LX.Music.LyricSource | 'edited' | null, lrcExists: boolean } | null>(null)

  const getSourceLabel = (source: LX.Music.LyricSource | 'edited' | null | undefined): string => {
    switch (source) {
      case 'embedded':
        return t('lyrics_match_source_embedded')
      case 'lrc':
        return t('lyrics_match_source_lrc')
      case 'edited':
        return t('lyrics_match_source_edited')
      default:
        return t('lyrics_match_source_none')
    }
  }

  useEffect(() => {
    setStatus(null)
    if (!musicInfo) return
    let request = 0
    const refresh = () => {
      const current = ++request
      void Promise.all([
        getLyricInfo({ musicInfo, isRefresh: false }),
        getLrcState(musicInfo.meta.filePath),
      ]).then(([info, lrc]) => {
        if (current !== request) return
        setStatus({
          source: info.source ?? (info.lyric?.trim() ? 'edited' : null),
          lrcExists: lrc.lrcExists,
        })
      }).catch((error: any) => {
        log.warn(`get lyric source status failed: ${error?.message ?? error}`)
      })
    }
    refresh()
    global.app_event.on('lyricUpdated', refresh)
    return () => {
      request++
      global.app_event.off('lyricUpdated', refresh)
    }
  }, [musicInfo, defaultSource])

  if (!musicInfo) return null
  const preferredSource = musicInfo.meta.lyricSource ?? defaultSource

  return (
    <View style={styles.container}>
      <Text>{t('lyrics_match_source_title')}</Text>
      {status
        ? <Text size={12} color={theme['c-font-label']}>
            {t('lyrics_match_source_current', { source: getSourceLabel(status.source) })}
          </Text>
        : null}
      <Text size={12} color={theme['c-font-label']}>
        {t('lyrics_match_source_default_hint', { source: getSourceLabel(defaultSource) })}
      </Text>
      {preferredSource === 'lrc' && status && !status.lrcExists
        ? <Text size={12} color={theme['c-primary-font']}>{t('lyrics_match_source_lrc_missing')}</Text>
        : null}
    </View>
  )
}
