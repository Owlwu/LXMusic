<template>
  <div :class="ui.line">
    <template v-if="preview">
      <strong>{{ undo ? '撤销预览' : '写入预览' }} · {{ preview.length }} 首 · {{ fieldCount }} 项</strong>
      <span :class="ui.fill">逐首备份标签并替换文件，请关闭其他编辑器</span>
      <base-btn min :disabled="running" @click="preview = null">返回</base-btn>
      <base-btn v-if="!running" min @click="run">{{ undo ? '确认撤销' : '确认写入' }}</base-btn>
      <base-btn v-else min :disabled="stopped" @click="cancel">{{ stopped ? '取消中…' : '取消' }}</base-btn>
    </template>
    <template v-else>
      <input v-model.trim="query" :class="ui.fill" placeholder="搜索文件名、字段内容或方案 ID">
      <template v-if="!undo">
        <label><input v-model="includeNormal" type="checkbox"> 含正常字段</label>
        <base-btn min @click="select(filtered, true)">选高可信</base-btn>
        <base-btn min @click="select(filtered)">选全部候选</base-btn>
        <base-btn min @click="clear">清空选择</base-btn>
        <base-btn min :disabled="!selected.length" @click="prepare">预览 {{ selected.length }} 项</base-btn>
      </template>
      <base-btn v-else min @click="reload">重新核对</base-btn>
    </template>
  </div>
  <div v-if="notice" role="status" :class="[ui.notice, ui.text]" style="max-height:90px;overflow:auto">{{ notice }}</div>
  <p v-if="!preview && !undo">仅本次扫描的原生 FLAC 可写。已排除 {{ excluded }} 首不支持或已处理的文件。批选仅包含候选，手填后请勾选。</p>
  <p v-if="!preview && undo">本机完整备份位于应用数据目录 LxDatas/tag-repairs。撤销要求文件摘要仍匹配。整批撤销包含搜索范围外的同批记录。</p>
  <div ref="list" :class="ui.scroll" class="scroll">
    <template v-if="preview">
      <div v-for="item in preview" :key="item.file" :class="ui.row">
        <strong :class="ui.text">{{ item.file }}</strong>
        <p v-for="change in item.changes" :key="change.field + change.index" :class="ui.text">
          {{ labels[change.field] }} #{{ change.index + 1 }} · {{ change.strategy }} v{{ change.version }} ·
          {{ undo ? change.text : change.original }} → {{ undo ? change.original : change.text }}
        </p>
      </div>
    </template>
    <template v-else-if="undo">
      <div v-for="item in visible" :key="item.id" :class="ui.row">
        <strong :class="ui.text">{{ item.file }}</strong>
        <small>{{ new Date(item.time).toLocaleString() }} · {{ item.undoOf ? '撤销' : '修复' }} · {{ item.undone ? '已撤销' : states[item.status] }} · 批次 {{ item.batch }} · 规则 v{{ item.ruleVersion }}</small>
        <p v-for="c in item.changes" :key="c.field + c.index" :class="ui.text">{{ labels[c.field] }} · {{ c.strategy }} v{{ c.version }} · {{ item.undoOf ? c.text : c.original }} → {{ item.undoOf ? c.original : c.text }}</p>
        <div v-if="canUndo(item)" :class="ui.line">
          <base-btn min @click="prepareUndo(item, false)">撤销单首</base-btn>
          <base-btn min @click="prepareUndo(item, true)">撤销整批</base-btn>
        </div>
      </div>
    </template>
    <template v-else>
      <div v-for="row in visible" :key="row.id" :class="ui.row">
        <div :class="ui.line">
          <label :class="[ui.fill, ui.ellipsis]" :title="row.path">
            <input v-model="row.checked" type="checkbox" style="width:auto"> #{{ row.track }} {{ row.file }} · {{ labels[row.field] }} #{{ row.index + 1 }}
          </label>
          <b>{{ statuses[row.status] }} {{ row.repaired ? '· 已修复' : '' }}</b>
          <base-btn min @click="select(rows.filter(r => r.track === row.track))">选本曲候选</base-btn>
        </div>
        <p :class="ui.text">原文 {{ row.original }}</p>
        <select v-model="row.choice" style="max-width:100%" aria-label="选择修复方案">
          <option v-for="(c, i) in row.candidates" :key="i" :value="i">{{ c.text }} · {{ c.strategy }} v{{ c.version }}</option>
          <option :value="-1">手动填写</option>
        </select>
        <input v-if="row.choice < 0" v-model="row.manual" placeholder="正确内容">
        <p v-else :class="ui.text">候选 {{ row.candidates[row.choice].text }}</p>
        <small>{{ [...row.reasons, ...(row.candidates[row.choice]?.reasons ?? [])].join(' · ') }}</small>
      </div>
    </template>
    <p v-if="!preview && !filtered.length">{{ undo ? '暂无匹配记录' : '暂无可修复字段，请先扫描 FLAC 或调整筛选。' }}</p>
  </div>
  <div v-if="!preview" :class="ui.line">
    <base-btn min :disabled="page <= 1" @click="page--">上一页</base-btn>
    {{ page }} / {{ pages }} · {{ filtered.length }} 项
    <base-btn min :disabled="page >= pages" @click="page++">下一页</base-btn>
  </div>
</template>

<script>
import { randomUUID } from 'node:crypto'
import { tagRepair } from '@renderer/utils/ipc'
import { refreshRepaired } from '../repairRefresh'

export default {
  props: {
    ui: { type: Object, required: true },
    labels: { type: Object, required: true },
    statuses: { type: Object, required: true },
    undo: Boolean,
    report: { type: Object, default: null },
    sources: { type: Array, required: true },
  },
  emits: ['busy', 'invalidate'],
  data() {
    return {
      rows: [],
      history: [],
      query: '',
      includeNormal: false,
      page: 1,
      preview: null,
      notice: '',
      running: false,
      stopped: false,
      batch: '',
      states: { done: '完成', pending: '待核对', conflict: '文件冲突', aborted: '未替换' },
    }
  },
  computed: {
    excluded() { return this.sources.filter(s => !s?.hash).length },
    selected() { return this.rows.filter(r => r.checked) },
    filtered() {
      const query = this.query.toLowerCase()
      return (this.undo ? this.history : this.rows).filter(r => {
        if (!this.undo && !this.includeNormal && r.status === 'normal') return false
        const values = this.undo ? r.changes : r.candidates
        return !query || [r.file, r.original, ...values.flatMap(c => [c.strategy, c.original, c.text])].some(v => v?.toLowerCase().includes(query))
      })
    },
    pages() { return Math.max(1, Math.ceil(this.filtered.length / 30)) },
    visible() { return this.filtered.slice((this.page - 1) * 30, this.page * 30) },
    fieldCount() { return this.preview.reduce((n, r) => n + r.changes.length, 0) },
  },
  watch: {
    query() { this.page = 1 },
    includeNormal() { this.page = 1 },
    pages: 'clampPage',
    page: 'scrollTop',
    preview: 'scrollTop',
  },
  created() {
    if (this.undo) {
      void this.reload()
      return
    }
    const artists = new Map()
    for (const row of this.report?.rows ?? []) {
      const source = this.sources[row.track - 1]
      if (!source?.hash) continue
      const index = row.field === 'artist' ? artists.get(row.track) ?? 0 : 0
      if (row.field === 'artist') artists.set(row.track, index + 1)
      if (!(row.field === 'artist' ? source.artistCount : row.field === 'title' ? source.hasTitle : source.hasAlbum)) continue
      const repaired = source.repaired.includes(row.field + index)
      this.rows.push({
        ...row,
        index,
        path: source.file,
        repaired,
        checked: false,
        choice: row.candidates.length ? 0 : -1,
        manual: '',
      })
    }
  },
  beforeUnmount() { if (this.running) this.cancel() },
  methods: {
    scrollTop() { if (this.$refs.list) this.$refs.list.scrollTop = 0 },
    clampPage(n) { if (this.page > n) this.page = n },
    async reload() {
      try { this.history = await tagRepair({ action: 'history' }) } catch { this.notice = '修复记录读取失败，请检查本机数据目录。' }
    },
    select(rows, high = false) {
      for (const r of rows) {
        if (!r.repaired && r.choice >= 0 && (!high || r.status === 'high')) r.checked = true
      }
    },
    clear() { for (const r of this.rows) r.checked = false },
    canUndo(r) { return !r.undoOf && !r.undone && r.status === 'done' },
    prepareUndo(item, batch) {
      this.notice = ''
      this.preview = this.history.filter(r => this.canUndo(r) && (batch ? r.batch === item.batch : r.id === item.id))
    },
    prepare() {
      const requests = new Map()
      for (const row of this.selected) {
        const { field, index, original, track } = row
        const { text, strategy, version } = row.candidates[row.choice] ?? { text: row.manual, strategy: 'manual', version: 1 }
        if (!text.trim() || text === original || text.length > 4096) {
          this.notice = '请检查第 ' + track + ' 首的修改内容，不能为空、与原文相同或超过 4096 个字符。'
          return
        }
        const { file, hash } = this.sources[track - 1]
        if (!requests.has(file)) requests.set(file, { file, hash, ruleVersion: this.report.ruleVersion, changes: [] })
        requests.get(file).changes.push({ field, index, original, text, strategy, version })
      }
      this.notice = ''
      this.preview = [...requests.values()]
    },
    cancel() {
      this.stopped = true
      void tagRepair({ action: 'cancel', batch: this.batch }).catch(() => {})
    },
    async run() {
      if (this.running) return
      this.batch = randomUUID()
      this.running = true
      this.stopped = false
      this.$emit('busy', true)
      const processed = new Set()
      const completed = []
      const errors = []
      try {
        for (const item of this.preview) {
          if (this.stopped) break
          this.notice = '正在处理 ' + (completed.length + errors.length + 1) + ' / ' + this.preview.length
          try {
            const params = this.undo ? { action: 'undo', file: item.file, undoOf: item.id } : { action: 'repair', ...item }
            completed.push(await tagRepair(JSON.parse(JSON.stringify({ ...params, batch: this.batch }))))
          } catch (err) { errors.push(item.file + ' · ' + err.message) }
          processed.add(item.file)
        }
        this.notice = (this.stopped ? '已取消 · ' : '') + '完成 ' + completed.length + ' 首 · 未完成 ' + (this.preview.length - completed.length) + ' 首 ' + errors.join('\n')
        try { await refreshRepaired(completed) } catch { this.notice += ' 歌单刷新失败，请重新读取标签。' }
        if (this.undo) await this.reload()
      } finally {
        this.$emit('invalidate', processed)
        if (!this.undo) this.rows = this.rows.filter(row => !processed.has(row.path))
        this.running = false
        this.preview = null
        this.$emit('busy', false)
      }
    },
  },
}
</script>
