<template lang="pug">
material-modal(:show="show" width="720px" max-width="92%" max-height="90%" :close-btn="!busy" @close="close")
  main(:class="$style.modal")
    h2 {{ $t('metadata_edit_modal_title') }}
    div(:class="['scroll', $style.body]")
      p(:class="$style.file" :title="filePath") {{ fileName }}
      form(:class="$style.tags" @submit.prevent="saveTags")
        label
          span {{ $t('music_name') }}
          base-input(v-model="tags.name" :trim="false" :disabled="busy || loadingTags" maxlength="150")
        label
          span {{ $t('music_singer') }}
          base-input(v-model="tags.singer" :trim="false" :disabled="busy || loadingTags" maxlength="150")
        label
          span {{ $t('music_album') }}
          base-input(v-model="tags.albumName" :trim="false" :disabled="busy || loadingTags" maxlength="150")
        div(v-if="fileName" :class="$style.actions")
          base-btn(min type="button" :disabled="busy || loadingTags" @click="parseName(false)") {{ $t('metadata_edit_modal_form_parse_name_singer') }}
          base-btn(min type="button" :disabled="busy || loadingTags" @click="parseName(true)") {{ $t('metadata_edit_modal_form_parse_singer_name') }}
      div(v-if="media" :class="$style.media")
        section
          h3 {{ $t('metadata_edit_modal_form_pic') }}
          div(:class="$style.actions")
            base-btn(v-for="source in coverSources" :key="source" min :disabled="busy || !media.covers[source] || coverSource === source" @click="setSource('cover', source)") {{ sourceLabel(source, !!media.covers[source], coverSource === source) }}
          img(v-if="coverUrl" :class="$style.cover" :src="coverUrl" :alt="$t('metadata_edit_modal_form_pic')")
          p(v-else :class="$style.preview") {{ $t('metadata_media__no_cover') }}
          div(:class="$style.actions")
            base-btn(min :disabled="busy" @click="importMedia('cover')") {{ $t('metadata_edit_modal_form_select_pic') }}
            base-btn(v-if="media.hasCoverFile" min :disabled="busy" @click="deleteMedia('cover')") {{ $t('cover_match__delete') }}
        section
          h3 {{ $t('metadata_media__lyric_preview') }}
          div(:class="$style.actions")
            base-btn(v-for="source in lyricSources" :key="source" min :disabled="busy || !media.lyrics[source]?.lyric || lyricSource === source" @click="setSource('lyric', source)") {{ sourceLabel(source, !!media.lyrics[source]?.lyric, lyricSource === source) }}
          pre(:class="['scroll', $style.preview]") {{ lyricPreview || $t('metadata_media__no_lyric') }}
          div(:class="$style.actions")
            base-btn(min :disabled="busy" @click="importMedia('lyric')") {{ $t('metadata_media__choose_lyric') }}
            base-btn(v-if="media.hasLrcFile" min :disabled="busy" @click="deleteMedia('lyric')") {{ $t('lyrics_match_delete') }}
      p(v-else role="status") {{ $t(mediaFailed ? 'metadata_media__failed' : 'metadata_media__loading') }}
    footer(:class="$style.footer")
      p(v-if="error" role="alert" :class="$style.error") {{ error }}
      p(v-else-if="media") {{ $t('metadata_media__immediate') }}
      div(:class="$style.actions")
        base-btn(min :disabled="busy" @click="close") {{ $t('btn_cancel') }}
        base-btn(min :disabled="busy || loadingTags" @click="saveTags") {{ $t(busy ? 'metadata_edit_modal_processing' : 'btn_save') }}
</template>

<script setup lang="ts">
import { basename, extname } from 'node:path'
import { computed, ref, shallowRef, watch } from '@common/utils/vueTools'
import { getPreferredLyricSource, resolveLyricSource } from '@common/utils/mediaMatch/source'
import { refreshPlayCover } from '@renderer/core/music/cover'
import { refreshPlayLyric } from '@renderer/core/music/lyricSource'
import { dialog } from '@renderer/plugins/Dialog'
import { useI18n } from '@renderer/plugins/i18n'
import { getListMusicsFromCache, updateListMusics } from '@renderer/store/list/action'
import { setMusicInfo } from '@renderer/store/player/action'
import { playMusicInfo } from '@renderer/store/player/state'
import { appSetting } from '@renderer/store/setting'
import { coverMatchDelete, coverMatchGetState, importLocalMedia, mediaMatchDeleteLrc, mediaMatchGetLrcState, saveAudioTags, showSelectDialog } from '@renderer/utils/ipc'
import { createLocalMusicInfo } from '@renderer/utils/music'

type Tags = LX.Music.EditableTags
type MediaType = 'cover' | 'lyric'
type Source = LX.Music.CoverSourcePreference | LX.MediaMatch.LyricSource
interface Media {
  covers: Record<LX.Music.CoverSourcePreference, string>
  lyrics: Record<LX.MediaMatch.LyricSource, LX.Music.LyricInfo | null>
  hasCoverFile: boolean
  hasLrcFile: boolean
}

const props = defineProps<{ show: boolean, musicInfo: LX.Music.MusicInfo | null, listId: string }>()
const emit = defineEmits<{ 'update:show': [show: boolean] }>()
const t = useI18n()
const coverSources = ['embedded', 'file'] as const
const lyricSources = ['embedded', 'lrc'] as const
const tagFields = ['name', 'singer', 'albumName'] as const
const tags = ref<Tags>({ name: '', singer: '', albumName: '' })
let originalTags = { ...tags.value }
const target = shallowRef<LX.Music.MusicInfo | null>(null)
const media = shallowRef<Media | null>(null)
const error = ref('')
const busy = ref(false)
const loadingTags = ref(true)
const mediaFailed = ref(false)
const filePath = computed(() => target.value?.meta.filePath ?? '')
const fileName = computed(() => basename(filePath.value))
const coverSource = computed(() => {
  if (target.value?.meta.coverSource === 'embedded' && media.value?.covers.embedded) return 'embedded'
  return media.value?.covers.file ? 'file' : 'embedded'
})
const lyricSource = computed(() => resolveLyricSource(
  !!media.value?.lyrics.embedded?.lyric,
  !!media.value?.lyrics.lrc?.lyric,
  getPreferredLyricSource(target.value?.meta.lyricSource, appSetting['player.lyricSource']),
))
const lyricPreview = computed(() => lyricSource.value && media.value?.lyrics[lyricSource.value]?.lyric)
const coverUrl = computed(() => media.value?.covers[coverSource.value])

const sourceLabel = (source: Source, available: boolean, active: boolean) => {
  const name = t(source === 'embedded' ? 'metadata_media__embedded' : 'metadata_media__sidecar')
  if (!available) return t('metadata_media__missing', { source: name })
  return active ? t('metadata_media__active', { source: name }) : name
}

const inspectMedia = async(path: string): Promise<Media> => {
  const worker = window.lx.worker.main
  const [embedded, file, lyrics, cover, lrc] = await Promise.all([
    worker.getMusicFilePic(path, 'embedded'),
    worker.getMusicFilePic(path, 'file'),
    worker.getMusicFileLyric(path),
    coverMatchGetState(path),
    mediaMatchGetLrcState(path),
  ])
  return { covers: { embedded, file }, lyrics, hasCoverFile: cover.imageExists, hasLrcFile: lrc.lrcExists }
}

watch(() => props.show, async(show, _, onCleanup) => {
  const item = show ? props.musicInfo : null
  target.value = item
  media.value = null
  error.value = ''
  mediaFailed.value = false
  loadingTags.value = true
  if (!item) return
  let cancelled = false
  onCleanup(() => { cancelled = true })
  const path = item.meta.filePath
  const readMedia = inspectMedia(path).then(result => {
    if (!cancelled) media.value = result
  }).catch(err => {
    console.error(err)
    if (!cancelled) mediaFailed.value = true
  })
  const info = await createLocalMusicInfo(path).catch(() => null) ?? item
  if (!cancelled) {
    originalTags = { name: info.name, singer: info.singer, albumName: info.meta.albumName ?? '' }
    tags.value = { ...originalTags }
    loadingTags.value = false
  }
  await readMedia
})

const close = () => {
  if (!busy.value) emit('update:show', false)
}

const parseName = (artistFirst: boolean) => {
  const [first, second] = basename(filePath.value, extname(filePath.value)).split(/\s*-\s*(.*)/s, 2)
  if (artistFirst) {
    tags.value.singer = first.trim().slice(0, 150)
    if (second) tags.value.name = second.trim().slice(0, 150)
  } else {
    tags.value.name = first.trim().slice(0, 150)
    if (second) tags.value.singer = second.trim().slice(0, 150)
  }
}

const run = async(failure: 'metadata_edit_modal_failed' | 'metadata_media__failed', action: () => Promise<void>) => {
  if (busy.value || !target.value) return
  busy.value = true
  error.value = ''
  try {
    await action()
  } catch (err) {
    console.error(err)
    error.value = t(failure)
  } finally {
    busy.value = false
  }
}

const persist = async(item: LX.Music.MusicInfo, listId: string, changes: Partial<Tags>, meta: Partial<LX.Music.MusicInfoMeta> = {}) => {
  const latest = getListMusicsFromCache(listId).find(music => music.id === item.id) ?? item
  const updated = { ...latest, name: changes.name ?? latest.name, singer: changes.singer ?? latest.singer, meta: { ...latest.meta, ...meta } }
  if (changes.albumName != null) updated.meta.albumName = changes.albumName
  await updateListMusics([{ id: listId, musicInfo: updated }])
  if (target.value?.id === item.id) target.value = updated
  const playing = playMusicInfo.musicInfo
  if (playing?.id !== item.id) return
  playMusicInfo.musicInfo = {
    ...playing,
    name: changes.name ?? playing.name,
    singer: changes.singer ?? playing.singer,
    meta: { ...playing.meta, ...meta, albumName: changes.albumName ?? playing.meta.albumName },
  }
  setMusicInfo({ name: changes.name, singer: changes.singer, album: changes.albumName })
}

const saveTags = async() => {
  const item = target.value
  if (!item || loadingTags.value) return
  const listId = props.listId
  await run('metadata_edit_modal_failed', async() => {
    if (!tags.value.name.trim()) {
      error.value = t('metadata_edit_modal_tip')
      return
    }
    const changes: Partial<Tags> = {}
    for (const field of tagFields) {
      const next = tags.value[field].trim()
      if (next !== originalTags[field].trim()) changes[field] = next
    }
    if (Object.keys(changes).length) {
      await saveAudioTags(item.meta.filePath, changes)
      await persist(item, listId, changes)
    }
    emit('update:show', false)
  })
}

const applySource = async(item: LX.Music.MusicInfo, listId: string, type: MediaType, source: Source) => {
  if (type === 'cover' && source !== 'lrc') {
    await persist(item, listId, {}, { coverSource: source })
    await refreshPlayCover(item)
  } else if (type === 'lyric' && source !== 'file') {
    await persist(item, listId, {}, { lyricSource: source })
    await refreshPlayLyric(item, source)
  }
}

const setSource = async(type: MediaType, source: Source) => {
  const item = target.value
  if (item) await run('metadata_media__failed', async() => applySource(item, props.listId, type, source))
}

const editFile = async(type: MediaType, shouldImport: boolean) => {
  const item = target.value
  if (!item) return
  const listId = props.listId
  const path = item.meta.filePath
  const cover = type === 'cover'
  await run('metadata_media__failed', async() => {
    let inputPath: string | undefined
    if (shouldImport) {
      const { canceled, filePaths } = await showSelectDialog({
        title: t(cover ? 'metadata_edit_modal_form_select_pic_title' : 'metadata_media__choose_lyric'),
        filters: [{ name: cover ? 'JPEG / PNG' : 'LRC', extensions: cover ? ['jpg', 'jpeg', 'png'] : ['lrc'] }],
        properties: ['openFile'],
      })
      if (canceled || !filePaths[0]) return
      const exists = cover ? (await coverMatchGetState(path)).imageExists : (await mediaMatchGetLrcState(path)).lrcExists
      if (exists && !await dialog.confirm({ message: t(cover ? 'cover_match__replace_confirm' : 'lyrics_match_replace_confirm') })) return
      inputPath = filePaths[0]
    } else if (!await dialog.confirm({
      message: t(cover ? 'cover_match__delete_confirm' : 'lyrics_match_delete_confirm'),
      confirmButtonText: t(cover ? 'cover_match__delete' : 'lyrics_match_delete'),
    })) return

    try {
      if (inputPath) {
        const imported = await importLocalMedia(path, inputPath, type)
        if (imported) await applySource(item, listId, type, cover ? 'file' : 'lrc')
        else error.value = t('metadata_media__empty_lrc')
      } else if (cover) {
        await coverMatchDelete(path)
        await refreshPlayCover(item)
      } else {
        await mediaMatchDeleteLrc(path)
        await refreshPlayLyric(item)
      }
    } finally {
      if (target.value?.id === item.id) media.value = await inspectMedia(path)
    }
  })
}
const importMedia = async(type: MediaType) => editFile(type, true)
const deleteMedia = async(type: MediaType) => editFile(type, false)
</script>

<style lang="less" module>
.modal {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  padding: 20px;
}
.body { overflow: auto; }
.file {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-bottom: 12px;
}
.tags, .media {
  display: grid;
  gap: 10px;
  margin-bottom: 12px;
}
.tags {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  label { display: grid; gap: 4px; }
  input { width: 100%; box-sizing: border-box; }
  .actions { grid-column: 1 / -1; }
}
.media {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  section { display: grid; align-content: start; gap: 8px; }
}
.actions { display: flex; flex-wrap: wrap; gap: 6px; }
.cover, .preview { height: 128px; }
.cover { width: 100%; object-fit: contain; }
.preview {
  box-sizing: border-box;
  overflow: auto;
  padding: 8px;
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  border: 1px solid var(--color-primary-alpha-900);
  font: inherit;
}
.footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.footer .actions { margin-left: auto; }
.error { color: var(--color-font-label); }
</style>
