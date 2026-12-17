<template>
  <material-modal :show="show" width="900px" max-width="94%" height="640px" max-height="93%" :close-btn="!busy" @close="close">
    <main :class="$style.panel">
      <nav :class="$style.line">
        <h2>批量处理</h2>
        <button v-for="(label, key) in tabs" :key="key" :disabled="busy" :class="{ [$style.active]: tab === key }" @click="tab = key">{{ label }}</button>
      </nav>
      <div v-if="tab !== 'history'" :class="$style.line">
        <span>范围</span>
        <select v-model="scope" :disabled="busy" aria-label="处理范围">
          <option value="list">当前歌单</option>
          <option value="selected" :disabled="!selected.length">已选歌曲 ({{ selected.length }})</option>
          <option value="all">全部本地歌曲</option>
          <option value="folder">指定文件夹（含子目录）</option>
        </select>
        <template v-if="scope === 'folder'">
          <base-btn min :disabled="busy" @click="choose">选择目录</base-btn>
          <span :class="$style.ellipsis" :title="folder">{{ folder || '尚未选择' }}</span>
        </template>
        <span :class="$style.fill" />
        <base-btn v-if="busy" min :disabled="stopped" @click="stopped = true">{{ stopped ? '取消中…' : '取消' }}</base-btn>
        <base-btn v-else min :disabled="tab === 'match' && !lyric && !cover" @click="start">{{ tab === 'scan' ? '开始扫描' : '开始补全' }}</base-btn>
      </div>
      <div v-if="busy" :class="$style.line">
        <progress :class="$style.fill" :value="done" :max="total || 1" />
        {{ total ? done + ' / ' + total : '正在整理文件…' }}
      </div>
      <div v-if="notice" role="status" :class="$style.notice">{{ notice }}</div>
      <section v-if="tab === 'match'" :class="$style.intro">
        <h3>补全缺失的内容</h3>
        <p>仅当内嵌和同目录文件都缺失时，才联网匹配并写入同名伴生文件。请先核对标签，避免匹配到其他歌曲。</p>
        <div :class="$style.line">
          <label><input v-model="lyric" type="checkbox" :disabled="busy"> 歌词</label>
          <label><input v-model="cover" type="checkbox" :disabled="busy"> 封面</label>
        </div>
      </section>
      <template v-else-if="tab === 'history'">
        <p>本机保留最近 10 次扫描的统计、异常字段和手动标注。导出包含文件名和标签，不含完整路径。不会自动上传。</p>
        <div :class="$style.scroll" class="scroll">
          <div v-for="item in history" :key="item.time" :class="[$style.row, $style.line]">
            <div :class="$style.fill">
              <strong>{{ new Date(item.time).toLocaleString() }} · {{ scopes[item.scope] }} {{ item.canceled ? '（已取消）' : '' }}</strong>
              <p>扫描 {{ item.scanned }} 首 · 异常 {{ item.affected }} · 失败 {{ item.failed }} · 标注 {{ item.rows.filter(r => r.feedback).length }} 项</p>
              <small>{{ feedbackStats(item.rows) }}</small>
            </div>
            <base-btn min @click="review(item)">查看样本</base-btn>
            <base-btn min @click="download([item])">导出</base-btn>
          </div>
          <p v-if="!history.length">暂无本地记录</p>
        </div>
        <div v-if="history.length" :class="$style.line">
          <base-btn min outline @click="clear">清空记录</base-btn>
          <span :class="$style.fill" />
          <base-btn min @click="download(history)">导出全部 JSON</base-btn>
        </div>
      </template>
      <template v-else>
        <div v-if="!report" :class="$style.intro">
          <h3>检查歌曲名、艺术家与专辑名</h3>
          <p>直接读取本地文件，对比 GBK 和 UTF-8 还原结果。只显示建议，不修改文件或歌单。</p>
          <p>异常样本和反馈仅保存在本机，可在「分析记录」中查看、导出或清除。</p>
        </div>
        <template v-else>
          <div :class="$style.line">
            <strong>{{ archived ? '历史样本' : scopes[report.scope] }} · {{ report.scanned }} 首{{ report.canceled ? '（已取消）' : '' }}</strong>
            <span>异常 {{ report.affected }} 首 · 读取失败 {{ report.failed }} 首</span>
            <span :class="$style.fill" />
            <span>只读预览 · 标注仅存本机</span>
          </div>
          <div :class="$style.line">
            <select v-model="filter" aria-label="筛选结果">
              <option value="issues">全部异常</option>
              <option v-for="(name, key) in statuses" :key="key" :value="key" :disabled="archived && key === 'normal'">{{ name }} ({{ report.counts[key] || 0 }})</option>
              <option value="marked">已标注</option>
              <option value="all">{{ archived ? '全部样本' : '全部字段' }}</option>
            </select>
            <input v-model.trim="query" :class="$style.fill" placeholder="搜索文件名、原文或候选" aria-label="搜索">
            <span>{{ filtered.length }} 项</span>
          </div>
          <div ref="results" :class="$style.scroll" class="scroll">
            <div v-for="row in visible" :key="row.id" :class="$style.row">
              <div :class="$style.line">
                <strong :class="[$style.ellipsis, $style.fill]" :title="paths[row.track - 1] || row.file">#{{ row.track }} {{ row.file }}</strong>
                <span>{{ fields[row.field] }}</span>
                <b>{{ statuses[row.status] }}</b>
                <select v-if="row.status !== 'error'" v-model="row.feedback" :disabled="busy" aria-label="标注判断结果" @change="mark(row)">
                  <option value="">标注结果</option>
                  <option value="correct">判断正确</option>
                  <option v-if="row.status !== 'normal'" value="falsePositive">误报</option>
                  <option v-if="row.candidates.length" value="wrongCandidate">候选错误</option>
                  <option v-if="row.status === 'normal'" value="missed">漏报</option>
                </select>
              </div>
              <p v-if="row.field !== 'file'" :class="$style.text">原文 {{ row.original || '（空）' }}</p>
              <div v-for="c in row.candidates" :key="c.strategy + c.text">
                <p :class="$style.text"><b>候选 {{ c.text }}</b></p>
                <small>{{ c.strategy }} v{{ c.version }} · 可逆 {{ c.reasons.join(' · ') }}</small>
              </div>
              <small v-if="row.reasons.length">{{ row.reasons.join(' · ') }}</small>
              <input v-if="row.feedback && row.feedback !== 'correct'" v-model="row.expected" placeholder="正确值（可选，仅用于分析）" :disabled="busy" @change="persist">
            </div>
            <p v-if="!visible.length">没有符合条件的字段{{ !archived ? '，可切换到正常字段抽查漏报。' : '。' }}</p>
          </div>
          <footer :class="$style.line">
            <base-btn min :disabled="page <= 1" @click="page--">上一页</base-btn>
            {{ page }} / {{ pages }}
            <base-btn min :disabled="page >= pages" @click="page++">下一页</base-btn>
            <span :class="$style.fill" />
            <base-btn min :disabled="busy" @click="download([compact()])">导出分析 JSON</base-btn>
          </footer>
        </template>
      </template>
    </main>
  </material-modal>
</template>

<script>
import fs from 'node:fs/promises'
import { markRaw, toRaw } from '@common/utils/vueTools'
import { scanTracks, ruleVersion, strategies } from '@common/utils/tagScan'
import { summarize, samples } from '@common/utils/tagScan/report'
import { openSaveDir, showSelectDialog } from '@renderer/utils/ipc'
import { dialog } from '@renderer/plugins/Dialog'
import { collectScope, prepareMatching } from '../batchScope'
import { loadReports, clearReports, saveReport } from '../scanHistory'

const pageSize = 30
export default {
  props: {
    show: Boolean,
    listId: { type: String, required: true },
    selected: { type: Array, required: true },
    match: { type: Function, required: true },
  },
  emits: ['update:show'],
  data() {
    return {
      tabs: { scan: '标签扫描', match: '歌词与封面', history: '分析记录' },
      scopes: { selected: '已选歌曲', all: '全部本地歌曲', folder: '指定文件夹', list: '当前歌单' },
      fields: { title: '歌曲名', artist: '艺术家', album: '专辑名', file: '文件' },
      statuses: { high: '高可信', review: '需确认', suspect: '疑似乱码', loss: '可能丢失', error: '读取失败', normal: '正常' },
      scope: 'list',
      folder: '',
      tab: 'scan',
      lyric: true,
      cover: true,
      busy: false,
      stopped: false,
      done: 0,
      total: 0,
      notice: '',
      history: [],
      report: null,
      paths: [],
      archived: false,
      filter: 'issues',
      query: '',
      page: 1,
    }
  },
  computed: {
    filtered() {
      const query = this.query.toLowerCase()
      if (!this.report) return []
      return this.report.rows.filter(row => {
        if (this.filter === 'issues' ? row.status === 'normal'
          : this.filter === 'marked' ? !row.feedback
            : this.filter !== 'all' && row.status !== this.filter) return false
        return !query || [row.file, row.original, ...row.candidates.map(c => c.text)].some(value => value.toLowerCase().includes(query))
      })
    },
    pages() { return Math.max(1, Math.ceil(this.filtered.length / pageSize)) },
    visible() { return this.filtered.slice((this.page - 1) * pageSize, this.page * pageSize) },
  },
  watch: {
    show(value) {
      if (!value) return
      this.scope = this.selected.length ? 'selected' : 'list'
      this.tab = 'scan'
      this.notice = ''
    },
    tab(value) {
      this.notice = ''
      if (value === 'history') void this.reload()
    },
    filter() { this.page = 1; this.scrollTop() },
    query() { this.page = 1; this.scrollTop() },
    pages(value) { this.page = Math.min(value, this.page) },
    page: 'scrollTop',
  },
  beforeUnmount() { this.stopped = true },
  methods: {
    scrollTop() { if (this.$refs.results) this.$refs.results.scrollTop = 0 },
    close() { if (!this.busy) this.$emit('update:show', false) },
    async choose() {
      const { canceled, filePaths } = await showSelectDialog({ properties: ['openDirectory'] })
      if (!canceled) this.folder = filePaths[0]
    },
    async start() {
      if (this.busy) return
      this.notice = ''
      this.busy = true
      this.stopped = false
      this.done = this.total = 0
      if (this.tab === 'scan') {
        this.report = null
        this.paths = []
      }
      let skipped = 0
      try {
        if (this.scope === 'folder' && !this.folder) {
          await this.choose()
          if (!this.folder) return
        }
        const canceled = () => this.stopped
        const progress = done => { this.done = done }
        const listId = this.listId
        const started = Date.now()
        const songs = await collectScope({
          scope: this.scope, listId, selected: this.selected, folder: this.folder, canceled, onFolderError: () => { skipped++ },
        })
        if (canceled()) return
        if (skipped) this.notice = '无法访问 ' + skipped + ' 个目录。'
        this.total = songs.size
        if (!songs.size) {
          this.notice += '所选范围内没有本地歌曲。'
          return
        }
        if (this.tab === 'match') {
          const musics = await prepareMatching(songs, canceled, progress)
          if (canceled()) return
          if (musics.length !== songs.size) this.notice += '无法读取 ' + (songs.size - musics.length) + ' 首。'
          if (musics.length) await this.match({ songs, musics, listId, lyric: this.lyric, cover: this.cover })
          return
        }
        const { parseFile } = await import('music-metadata')
        const files = [...songs.keys()]
        const results = await scanTracks(files, async file => {
          const { common } = await parseFile(file, { skipCovers: true, duration: false })
          return { file, title: common.title ?? '', artists: common.artists?.length ? common.artists : [common.artist ?? ''], album: common.album ?? '' }
        }, canceled, progress)
        this.paths = markRaw(files)
        const summary = summarize(results)
        this.review({
          time: started,
          durationMs: Date.now() - started,
          version: process.versions.app,
          ruleVersion,
          scope: this.scope,
          skipped,
          strategies: strategies.map(({ id, version }) => ({ id, version })),
          total: files.length,
          canceled: canceled(),
          ...summary,
          rows: summary.rows.map((row, id) => ({ ...row, id, feedback: '', expected: '' })),
        }, false)
        await this.persist()
      } catch {
        this.notice = '处理失败，请检查文件权限或重新选择范围。'
      } finally {
        this.busy = false
      }
    },
    review(item, archived = true) {
      this.archived = archived
      if (archived) this.paths = []
      this.report = item
      this.filter = archived ? 'all' : 'issues'
      this.page = 1
      this.query = ''
      this.tab = 'scan'
      this.scrollTop()
    },
    feedbackStats(rows) {
      const labels = { correct: '正确', falsePositive: '误报', wrongCandidate: '候选错误', missed: '漏报' }
      const counts = {}
      for (const row of rows) {
        if (row.feedback) counts[row.feedback] = (counts[row.feedback] ?? 0) + 1
      }
      return Object.entries(labels).map(([key, label]) => label + ' ' + (counts[key] ?? 0)).join(' · ')
    },
    compact() {
      const data = toRaw(this.report)
      return { ...data, rows: samples(data.rows) }
    },
    mark(row) {
      if (!row.feedback || row.feedback === 'correct') row.expected = ''
      void this.persist()
    },
    async persist() {
      try {
        await saveReport(this.compact())
      } catch {
        this.notice = '本机保存失败，请直接导出本次分析。'
      }
    },
    async reload() {
      try {
        this.history = await loadReports()
      } catch {
        this.notice = '无法读取本机分析记录。'
      }
    },
    async clear() {
      if (!await dialog.confirm({ message: '永久清除本机标签扫描记录和全部标注？' })) return
      try {
        await clearReports()
        this.history = []
        this.report = null
        this.paths = []
      } catch {
        this.notice = '清除失败。'
      }
    },
    async download(data) {
      try {
        const { canceled, filePath } = await openSaveDir({
          defaultPath: 'LX-tag-scan-' + Date.now() + '.json',
          filters: [{ name: 'JSON', extensions: ['json'] }],
        })
        if (canceled || !filePath) return
        const target = /\.json$/i.test(filePath) ? filePath : filePath + '.json'
        await fs.writeFile(target, JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 })
        this.notice = '分析记录已导出。'
      } catch {
        this.notice = '导出失败，请使用新文件名并检查写入权限。'
      }
    },
  },
}
</script>

<style lang="less" module>
.panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 4px 18px 14px;
  min-height: 0;
  flex: 1;
  font-size: 13px;
  color: var(--color-font);
  line-height: 1.5;

  h2, h3 { font-size: 16px; font-weight: 600; margin: 0 12px 0 0; }
  nav { border-bottom: 1px solid var(--color-primary-light-300-alpha-700); }
  nav button {
    padding: 7px 9px;
    font-size: 14px;
    cursor: pointer;
    color: var(--color-font-label);
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    &.active { color: var(--color-primary); border-color: currentColor; }
  }
  select, input {
    border: 1px solid var(--color-primary-light-300-alpha-700);
    border-radius: 4px;
    padding: 4px 6px;
    background: var(--color-content-background);
    color: inherit;
    font: inherit;
    min-width: 0;
    accent-color: var(--color-primary);
  }
  input[type=checkbox] { appearance: auto; vertical-align: middle; }
  label { cursor: pointer; }
  p { margin: 4px 0; }
  small { display: block; color: var(--color-font-label); font-size: 12px; }
  b { color: var(--color-primary); }
  progress { accent-color: var(--color-primary); }
}
.line { display: flex; gap: 10px; align-items: center; flex: none; white-space: nowrap; }
.fill { flex: 1; min-width: 0; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; }
.scroll { overflow-y: auto; flex: 1; min-height: 0; }
.intro {
  margin: auto;
  max-width: 450px;
  p { margin: 12px 0; line-height: 1.8; color: var(--color-font-label); }
}
.row, .notice { background: var(--color-primary-background-hover); border-radius: 6px; padding: 9px 12px; }
.row { margin-bottom: 8px; input { width: 70%; margin-top: 6px; } }
.text { user-select: text; overflow-wrap: anywhere; white-space: pre-wrap; }
</style>
