import { useRef } from 'react'
import { View } from 'react-native'
import FileSelect, { type FileSelectType } from '@/components/common/FileSelect'
import Image from '@/components/common/Image'
import Text from '@/components/common/Text'
import MediaAction from '@/components/MediaEdit/Action'
import { type LocalMedia } from '@/core/music/sidecar'
import { useI18n } from '@/lang'
import { createStyle } from '@/utils/tools'
import { getLyricPreviewEntries } from '@/utils/mediaMatch/lrcText'
import TextAreaItem from './TextAreaItem'

export type MediaOperation =
  | { type: 'coverSource', source: LX.Music.CoverSourcePreference }
  | { type: 'lyricSource', source: LX.Music.LyricSource }
  | { type: 'coverImport' | 'lyricImport', path: string }
  | { type: 'coverDelete' | 'lyricDelete' }

export default function MediaFiles({ media, busy, onOperation }: {
  media: LocalMedia
  busy: boolean
  onOperation: (operation: MediaOperation) => void
}) {
  const t = useI18n()
  const filePicker = useRef<FileSelectType>(null)
  const cover = media.coverSource === 'file' ? media.sidecarCover : media.embeddedCover
  const lyric = media.lyricSource === 'lrc' ? media.sidecarLyric : media.embeddedLyric
  const preview = lyric ? getLyricPreviewEntries(lyric.lyric, lyric.tlyric, lyric.rlyric, Infinity)
    .map(entry => entry.text).join('\n') : ''

  const sourceLabel = (label: string, available: boolean, active: boolean) => {
    if (!available) return t('metadata_media__missing', { source: label })
    return active ? t('metadata_media__active', { source: label }) : label
  }

  return (
    <>
      <View style={styles.section}>
        <Text size={14}>{t('metadata_edit_modal_form_pic')}</Text>
        <View style={styles.actions}>
          <MediaAction
            kind={media.coverSource === 'embedded' ? 'primary' : 'secondary'}
            disabled={busy || !media.embeddedCover}
            onPress={() => { if (media.coverSource !== 'embedded') onOperation({ type: 'coverSource', source: 'embedded' }) }}
          >{sourceLabel(t('metadata_media__embedded'), !!media.embeddedCover, media.coverSource === 'embedded')}</MediaAction>
          <MediaAction
            kind={media.coverSource === 'file' ? 'primary' : 'secondary'}
            disabled={busy || !media.sidecarCover}
            onPress={() => { if (media.coverSource !== 'file') onOperation({ type: 'coverSource', source: 'file' }) }}
          >{sourceLabel(t('metadata_media__sidecar'), !!media.sidecarCover, media.coverSource === 'file')}</MediaAction>
        </View>
        {cover ? <Image url={cover} style={styles.cover} resizeMode="contain" /> : <Text size={12}>{t('metadata_media__no_cover')}</Text>}
        <View style={styles.actions}>
          <MediaAction disabled={busy || !media.canWriteCover} onPress={() => {
            filePicker.current?.show({ title: t('metadata_edit_modal_form_select_pic_title'), filter: ['jpg', 'jpeg', 'png'] },
              path => { onOperation({ type: 'coverImport', path }) })
          }}>{t('metadata_edit_modal_form_select_pic')}</MediaAction>
          {media.hasCoverFile
            ? <MediaAction kind="danger" disabled={busy || !media.canWriteCover} onPress={() => { onOperation({ type: 'coverDelete' }) }}>
                {t('cover_match_delete')}
              </MediaAction>
            : null}
        </View>
      </View>

      <View style={styles.section}>
        <Text size={14}>{t('metadata_edit_modal_form_lyric')}</Text>
        <View style={styles.actions}>
          <MediaAction
            kind={media.lyricSource === 'embedded' ? 'primary' : 'secondary'}
            disabled={busy || !media.embeddedLyric}
            onPress={() => { if (media.lyricSource !== 'embedded') onOperation({ type: 'lyricSource', source: 'embedded' }) }}
          >{sourceLabel(t('metadata_media__embedded'), !!media.embeddedLyric, media.lyricSource === 'embedded')}</MediaAction>
          <MediaAction
            kind={media.lyricSource === 'lrc' ? 'primary' : 'secondary'}
            disabled={busy || !media.sidecarLyric}
            onPress={() => { if (media.lyricSource !== 'lrc') onOperation({ type: 'lyricSource', source: 'lrc' }) }}
          >{sourceLabel(t('metadata_media__sidecar'), !!media.sidecarLyric, media.lyricSource === 'lrc')}</MediaAction>
        </View>
        <TextAreaItem
          value={preview}
          label={t('metadata_media__lyric_preview')}
          placeholder={t('metadata_media__no_lyric')}
          editable={false}
          numberOfLines={6}
          scrollEnabled
        />
        <View style={styles.actions}>
          <MediaAction disabled={busy || !media.canWriteLyric} onPress={() => {
            filePicker.current?.show({ title: t('metadata_media__choose_lyric'), filter: ['lrc'] },
              path => { onOperation({ type: 'lyricImport', path }) })
          }}>{t('metadata_media__choose_lyric')}</MediaAction>
          {media.hasLrcFile
            ? <MediaAction kind="danger" disabled={busy || !media.canWriteLyric} onPress={() => { onOperation({ type: 'lyricDelete' }) }}>
                {t('lyrics_match_delete')}
              </MediaAction>
            : null}
        </View>
        <Text size={12}>{t('metadata_media__immediate')}</Text>
      </View>
      <FileSelect ref={filePicker} />
    </>
  )
}

const styles = createStyle({
  section: {
    gap: 8,
    marginBottom: 15,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  cover: {
    width: 180,
    height: 180,
  },
})
