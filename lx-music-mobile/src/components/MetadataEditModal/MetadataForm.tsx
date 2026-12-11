import { useImperativeHandle, forwardRef, useState, useCallback, useEffect } from 'react'
import { View } from 'react-native'
import { createStyle } from '@/utils/tools'
import InputItem from './InputItem'
import { useI18n } from '@/lang'
import Text from '@/components/common/Text'
import { mediaEditStyles } from '@/components/MediaEdit/styles'
import { useTheme } from '@/store/theme/hook'
import ParseName from './ParseName'
import { stat } from '@/utils/fs'
import { useUnmounted } from '@/utils/hooks'

export interface Metadata {
  name: string // 歌曲名
  singer: string // 艺术家名
  albumName: string // 歌曲专辑名称
}
export interface MetadataFormType {
  getForm: () => Metadata
}

export default forwardRef<MetadataFormType, { path: string, initialData: Metadata }>(({ path, initialData }, ref) => {
  const t = useI18n()
  const [fileName, setFileName] = useState('')
  const [data, setData] = useState(initialData)
  const theme = useTheme()
  const isUnmounted = useUnmounted()

  useEffect(() => {
    void stat(path).then(info => {
      if (!isUnmounted.current) setFileName(info.name)
    }).catch(() => {})
  }, [isUnmounted, path])

  useImperativeHandle(ref, () => ({
    getForm() {
      return {
        name: data.name.trim(),
        singer: data.singer.trim(),
        albumName: data.albumName.trim(),
      }
    },
  }))

  const handleUpdateName = useCallback((name: string) => {
    if (name.length > 150) name = name.substring(0, 150)
    setData(data => {
      return { ...data, name }
    })
  }, [])
  const handleUpdateSinger = useCallback((singer: string) => {
    if (singer.length > 150) singer = singer.substring(0, 150)
    setData(data => {
      return { ...data, singer }
    })
  }, [])
  const handleUpdateAlbumName = useCallback((albumName: string) => {
    if (albumName.length > 150) albumName = albumName.substring(0, 150)
    setData(data => {
      return { ...data, albumName }
    })
  }, [])
  return (
    <View style={styles.container}>
      <View style={styles.fileNameField}>
        <Text size={14} style={styles.fileNameLabel}>{t('metadata_edit_modal_file_name')}</Text>
        <Text
          selectable
          size={14}
          color={theme['c-primary-font']}
          selectionColor={theme['c-primary-light-100-alpha-300']}
          style={[mediaEditStyles.field, styles.fileNameText, { backgroundColor: theme['c-primary-input-background'] }]}
        >
          {fileName}
        </Text>
      </View>

      <InputItem
        value={data.name}
        label={t('metadata_edit_modal_form_name')}
        onChanged={handleUpdateName}
        keyboardType="name-phone-pad" />
      <InputItem
        value={data.singer}
        label={t('metadata_edit_modal_form_singer')}
        onChanged={handleUpdateSinger}
        keyboardType="name-phone-pad" />
      <ParseName
        fileName={fileName}
        onNameChanged={handleUpdateName}
        onSingerChanged={handleUpdateSinger}
      />
      <InputItem
        value={data.albumName}
        label={t('metadata_edit_modal_form_album_name')}
        onChanged={handleUpdateAlbumName}
        keyboardType="name-phone-pad" />

    </View>
  )
})

const styles = createStyle({
  container: {
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'column',
  },
  fileNameField: {
    marginBottom: 15,
  },
  fileNameLabel: {
    marginBottom: 2,
  },
  fileNameText: {
    minHeight: 60,
    borderRadius: 2,
    paddingVertical: 3,
  },
})


