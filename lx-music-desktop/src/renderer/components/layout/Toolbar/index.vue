<template>
  <div :class="[$style.toolbar, { [$style.fullscreen]: isFullscreen }, appSetting['common.controlBtnPosition'] == 'left' ? $style.controlBtnLeft : $style.controlBtnRight]">
    <div :class="$style.title">{{ title }}</div>
    <button v-if="batchProgress.phase !== 'idle'" :class="$style.batch" @click="isShowBatchMatch = true">
      {{ batchLabel }}
    </button>
    <ControlBtns v-if="appSetting['common.controlBtnPosition'] != 'left'" />
  </div>
</template>

<script setup>
import { computed } from '@common/utils/vueTools'
import { useRoute } from '@common/utils/vueRouter'
import { useI18n } from '@renderer/plugins/i18n'
import { isFullscreen } from '@renderer/store'
import { appSetting } from '@renderer/store/setting'
import ControlBtns from './ControlBtns.vue'

import { batchProgress, isShowBatchMatch } from '@renderer/views/List/MusicList/useBatchMatch'

const t = useI18n()
const batchLabel = computed(() => {
  const { phase, current, total, canceled, canceling, notice, failed } = batchProgress
  if (canceling) return t('batch_match__canceling')
  if (phase === 'done') return t(canceled ? 'batch_match__stopped' : notice || failed ? 'batch_match__review' : 'batch_match__done')
  const label = phase === 'matching' ? t('batch_match__btn_short') : t('batch_match__scanning')
  return total ? `${label} ${current}/${total}` : label
})
const route = useRoute()

const title = computed(() => {
  switch (route.meta.name) {
    case 'List': return t('my_list')
    case 'Setting': return t('setting')
    default: return ''
  }
})
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.toolbar {
  display: flex;
  height: @height-toolbar;
  align-items: center;
  justify-content: flex-end;
  padding-left: 15px;
  -webkit-app-region: drag;
  z-index: 2;

  &.fullscreen {
    -webkit-app-region: no-drag;
    .title {
      visibility: hidden;
    }
  }
}

.batch {
  -webkit-app-region: no-drag;
  cursor: pointer;
  margin-right: 12px;
  padding: 4px 10px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--color-primary);
  background: var(--color-primary-background-hover);
  border-radius: 12px;
  &:hover { text-decoration: underline; }
}

.title {
  flex: 1 1 auto;
  min-width: 0;
  height: @height-toolbar;
  line-height: @height-toolbar;
  padding-left: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-font);
  opacity: .72;
  font-size: 14px;
}

</style>
