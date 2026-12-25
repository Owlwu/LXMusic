import { forwardRef, useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore } from 'react'
import { View } from 'react-native'

import Dialog, { type DialogType } from '@/components/common/Dialog'
import Text from '@/components/common/Text'
import MediaAction from '@/components/MediaEdit/Action'
import { mediaEditStyles } from '@/components/MediaEdit/styles'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { createStyle } from '@/utils/tools'
import { cancelBatchTask, confirmBatchTask, dismissBatchResult, getBatchTask, startBatchTask, subscribeBatchTask } from '@/core/batchMatch/task'

export interface BatchMatchModalType {
  show: (info: { listId: string, listName: string }) => void
}

export default forwardRef<BatchMatchModalType>((props, ref) => {
  const t = useI18n()
  const theme = useTheme()
  const dialogRef = useRef<DialogType>(null)
  const [visible, setVisible] = useState(false)
  const task = useSyncExternalStore(subscribeBatchTask, getBatchTask)

  useImperativeHandle(ref, () => ({
    show({ listId, listName }) {
      void startBatchTask(listId, listName)
      setVisible(true)
    },
  }))

  useEffect(() => {
    if (visible) dialogRef.current?.setVisible(true)
  }, [visible])

  if (!visible || !task) return null
  const { view, listName } = task
  const hide = () => { dialogRef.current?.setVisible(false) }
  const close = () => {
    setVisible(false)
    if (view.type === 'result' || view.type === 'error') dismissBatchResult()
  }
  const confirm = () => {
    confirmBatchTask()
    hide()
  }

  const message = () => {
    switch (view.type) {
      case 'canceling':
        return t('batch_match__canceling')
      case 'review':
        return t('batch_match__confirm', { ...view.review })
      case 'error':
        return t('batch_match__error')
      case 'result': {
        const { result } = view
        if (result.canceled) return t('batch_match__canceled', { done: result.processed })
        if (!result.localTotal) return t('batch_match__no_local')
        if (!result.total) return t('batch_match__none')
        return t('batch_match__summary', { ...result })
      }
      case 'progress': {
        const { progress } = view
        return t(progress.phase === 'scanning' ? 'batch_match__scan_current' : 'batch_match__match_current', {
          current: progress.current,
          total: progress.total,
          name: progress.name,
        })
      }
      default:
        return t('batch_match__scanning')
    }
  }

  const isFinished = view.type === 'result' || view.type === 'error'

  return (
    <Dialog appearance="media" ref={dialogRef} title={t('batch_match__title')} width="90%" onHide={close}>
      <View style={styles.content}>
        <Text size={13} numberOfLines={1} color={theme['c-font-label']}>{listName}</Text>
        <Text size={14} style={styles.detail}>{message()}</Text>
        {view.type === 'progress' && view.progress.phase === 'matching'
          ? <Text size={12} color={theme['c-font-label']} style={styles.detail}>{t('batch_match__progress_counts', { ...view.progress })}</Text>
          : null}
        <View style={[mediaEditStyles.footer, { borderTopColor: theme['c-border-background'] }]}>
          {!isFinished && view.type !== 'canceling'
            ? <MediaAction onPress={cancelBatchTask}>{t('batch_match__cancel')}</MediaAction>
            : null}
          {view.type === 'review'
            ? <MediaAction kind="primary" onPress={confirm}>{t('batch_match__start')}</MediaAction>
            : <MediaAction kind="primary" onPress={hide}>{t(isFinished ? 'close' : 'batch_match__hide')}</MediaAction>}
        </View>
      </View>
    </Dialog>
  )
})

const styles = createStyle({
  content: {
    padding: 12,
  },
  detail: {
    marginTop: 8,
  },
})
