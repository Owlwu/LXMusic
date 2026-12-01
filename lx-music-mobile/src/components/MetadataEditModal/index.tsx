import { useRef, useImperativeHandle, forwardRef, useState } from 'react'
import { ScrollView, View } from 'react-native'
import Dialog, { type DialogType } from '@/components/common/Dialog'
import Text from '@/components/common/Text'
import MediaAction from '@/components/MediaEdit/Action'
import { mediaEditStyles } from '@/components/MediaEdit/styles'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { confirmDialog, TEMP_FILE_PATH, toast } from '@/utils/tools'
import { readMetadata, writeMetadata } from '@/utils/localMediaMetadata'
import { useUnmounted } from '@/utils/hooks'
import { unlink } from '@/utils/fs'
import { log } from '@/utils/log'
import { updateListMusics } from '@/core/list'
import { deleteCover, getCoverState, refreshPlayingCover, updateMusicCoverSource } from '@/core/coverMatch'
import { deleteLrc, updateMusicLyricSource } from '@/core/mediaMatch'
import { getLrcState } from '@/utils/lrcFile'
import { inspectLocalMedia, importSidecarCover, importSidecarLyric, type LocalMedia } from '@/core/music/sidecar'
import MetadataForm, { type Metadata, type MetadataFormType } from './MetadataForm'
import MediaFiles, { type MediaOperation } from './MediaFiles'

interface EditTarget {
  musicInfo: LX.Music.MusicInfoLocal
  listId: string
}

export interface MetadataEditType {
  show: (target: EditTarget) => void
}

export default forwardRef<MetadataEditType>((props, ref) => {
  const dialogRef = useRef<DialogType>(null)
  const formRef = useRef<MetadataFormType>(null)
  const session = useRef<EditTarget | null>(null)
  const busy = useRef(false)
  const t = useI18n()
  const theme = useTheme()
  const isUnmounted = useUnmounted()
  const [visible, setVisible] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [tags, setTags] = useState<{ path: string, data: Metadata } | null>(null)
  const [media, setMedia] = useState<LocalMedia | null>(null)
  const [mediaReadFailed, setMediaReadFailed] = useState(false)

  const readMedia = async(target: EditTarget) => {
    const next = await inspectLocalMedia(target.musicInfo)
    if (session.current === target && !isUnmounted.current) setMedia(next)
  }

  const load = async(target: EditTarget) => {
    const { musicInfo } = target
    const path = musicInfo.meta.filePath
    try {
      const info = await readMetadata(path).catch(() => null)
      if (session.current !== target || isUnmounted.current) return
      const current = {
        name: info?.name ?? musicInfo.name,
        singer: info?.singer ?? musicInfo.singer,
        albumName: info?.albumName ?? musicInfo.meta.albumName,
      }
      setTags({ path, data: current })
      await readMedia(target)
    } catch (error: any) {
      log.warn(`read local media failed: ${error?.message ?? error}`)
      if (session.current === target && !isUnmounted.current) setMediaReadFailed(true)
    }
  }

  useImperativeHandle(ref, () => ({
    show(info) {
      if (session.current) return
      const target = { ...info }
      session.current = target
      setVisible(true)
      requestAnimationFrame(() => {
        if (session.current !== target || isUnmounted.current) return
        dialogRef.current?.setVisible(true)
        void load(target)
      })
    },
  }))

  const close = () => {
    session.current = null
    setTags(null)
    setMedia(null)
    setMediaReadFailed(false)
    setVisible(false)
  }

  const run = async(task: (target: EditTarget) => Promise<void>, failureMessage: string) => {
    const target = session.current
    if (!target || busy.current) return
    busy.current = true
    setProcessing(true)
    try {
      await task(target)
    } catch (error: any) {
      log.warn(`save local media failed: ${error?.message ?? error}`)
      toast(failureMessage, 'long')
    } finally {
      busy.current = false
      if (!isUnmounted.current) setProcessing(false)
    }
  }

  const saveTags = async() => {
    const previous = tags?.data
    const next = formRef.current?.getForm()
    if (!previous || !next) return
    if (!next.name) {
      toast(t('metadata_edit_modal_tip'), 'long')
      return
    }
    await run(async({ listId, musicInfo }) => {
      if (next.name !== previous.name.trim() || next.singer !== previous.singer.trim() || next.albumName !== previous.albumName.trim()) {
        await writeMetadata(musicInfo.meta.filePath, next)
        await updateListMusics([{
          id: listId,
          musicInfo: { ...musicInfo, name: next.name, singer: next.singer, meta: { ...musicInfo.meta, albumName: next.albumName } },
        }])
        toast(t('metadata_edit_modal_success'), 'long')
      }
      dialogRef.current?.setVisible(false)
    }, t('metadata_edit_modal_failed'))
  }

  const editMedia = async(operation: MediaOperation) => {
    const pickedPath = 'path' in operation ? operation.path : undefined
    try {
      await run(async(target) => {
        const { listId, musicInfo } = target
        const audioPath = musicInfo.meta.filePath
        try {
          switch (operation.type) {
            case 'coverSource':
              target.musicInfo = await updateMusicCoverSource({ listId, musicInfo, source: operation.source })
              return
            case 'lyricSource':
              target.musicInfo = await updateMusicLyricSource({ listId, musicInfo, source: operation.source })
              return
            case 'coverImport': {
              const { imageExists } = await getCoverState(musicInfo)
              if (imageExists && !await confirmDialog({
                message: t('cover_match_replace_confirm'),
                confirmButtonText: t('cover_match_apply'),
              })) return
              await importSidecarCover(audioPath, operation.path)
              target.musicInfo = await updateMusicCoverSource({ listId, musicInfo, source: 'file' })
              return
            }
            case 'lyricImport': {
              const { lrcExists } = await getLrcState(audioPath)
              if (lrcExists && !await confirmDialog({
                message: t('lyrics_match_replace_confirm'),
                confirmButtonText: t('lyrics_match_apply'),
              })) return
              if (!await importSidecarLyric(audioPath, operation.path)) {
                toast(t('metadata_media__empty_lrc'), 'long')
                return
              }
              target.musicInfo = await updateMusicLyricSource({ listId, musicInfo, source: 'lrc' })
              return
            }
            case 'coverDelete':
              if (!await confirmDialog({
                message: t('cover_match_delete_confirm'),
                confirmButtonText: t('cover_match_delete'),
              })) return
              await deleteCover(musicInfo)
              await refreshPlayingCover(musicInfo)
              return
            case 'lyricDelete':
              if (!await confirmDialog({
                message: t('lyrics_match_delete_confirm'),
                confirmButtonText: t('lyrics_match_delete'),
              })) return
              await deleteLrc(musicInfo)
          }
        } finally {
          if (session.current === target && !isUnmounted.current) await readMedia(target)
        }
      }, t('metadata_media__failed'))
    } finally {
      if (pickedPath?.startsWith(TEMP_FILE_PATH + '/')) await unlink(pickedPath).catch(() => {})
    }
  }

  return visible
    ? <Dialog
        appearance="media"
        ref={dialogRef}
        title={t('metadata_edit_modal_title')}
        width="90%"
        height="78%"
        keyHide={!processing}
        bgHide={!processing}
        closeBtn={!processing}
        onHide={close}
      >
        <View style={mediaEditStyles.content}>
          <ScrollView keyboardShouldPersistTaps="handled">
            {tags ? <MetadataForm ref={formRef} path={tags.path} initialData={tags.data} /> : null}
            {media
              ? <MediaFiles media={media} busy={processing} onOperation={operation => { void editMedia(operation) }} />
              : <Text size={12}>{t(mediaReadFailed ? 'metadata_media__failed' : 'metadata_media__loading')}</Text>}
          </ScrollView>
          <View style={[mediaEditStyles.footer, { borderTopColor: theme['c-border-background'] }]}>
            <MediaAction disabled={processing} onPress={() => { dialogRef.current?.setVisible(false) }}>{t('cancel')}</MediaAction>
            <MediaAction kind="primary" onPress={() => { void saveTags() }} disabled={processing || !tags}>
              {processing ? t('metadata_edit_modal_processing') : t('metadata_edit_modal_confirm')}
            </MediaAction>
          </View>
        </View>
      </Dialog>
    : null
})
