import { View } from 'react-native'
import ButtonPrimary from '@/components/common/ButtonPrimary'
import Text from '@/components/common/Text'
import { adjustLyricOffset } from '@/core/lyric'
import { useI18n } from '@/lang'
import { useLrcSet } from '@/plugins/lyric'
import { useLyricOffset, usePlayerMusicInfo } from '@/store/player/hook'
import { toast } from '@/utils/tools'
import styles from './style'

const STEP = 100

export default () => {
  const t = useI18n()
  const { id } = usePlayerMusicInfo()
  const lines = useLrcSet()
  const offset = useLyricOffset()
  const value = offset?.id === id ? offset.value : 0
  const disabled = !id || offset?.id !== id || !lines.length

  const adjust = (delta: number | null) => {
    if (!id) return
    void adjustLyricOffset(id, delta).catch(() => {
      toast(t('play_detail_setting_lyric_offset_save_failed'))
    })
  }

  return (
    <View style={styles.container}>
      <Text>{t('play_detail_setting_lyric_offset', { offset: value > 0 ? `+${value}` : value })}</Text>
      <View style={styles.list}>
        <ButtonPrimary disabled={disabled} onPress={() => { adjust(STEP) }}>{t('play_detail_setting_lyric_offset_earlier')}</ButtonPrimary>
        <ButtonPrimary disabled={disabled} onPress={() => { adjust(-STEP) }}>{t('play_detail_setting_lyric_offset_later')}</ButtonPrimary>
        <ButtonPrimary disabled={disabled || value === 0} onPress={() => { adjust(null) }}>{t('play_detail_setting_lyric_offset_reset')}</ButtonPrimary>
      </View>
    </View>
  )
}
