<script setup>
import { useResourceEvents } from '@/composables/useResourceEvents'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import AppAlert from '@/components/AppAlert.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { useUnsavedChanges } from '@/composables/useUnsavedChanges'
import { tr } from '@/i18n/index.js'
import http from '@/utils/http'
import { mergeRuleProgress, publicationModes, backfillLabel, cloneRules, importRules, maxRuleBytes, newRule, parseRules, ruleChanges, ruleRows, rulesText, upsertRule } from '@/utils/productRules'

const endpoint = '/api/product-rules'
const status = ref(null)
const document = ref(null)
const saved = ref('')
const savedReason = ref('')
const editorOpen = ref(false)
const packageOpen = ref(false)
const generation = ref(0)
const loading = ref(false)
const busy = ref(false)
const conflict = ref(false)
const alert = ref(null)
const confirmDialog = ref(null)
const editor = ref(null)
const editorGroup = ref('rules')
const originalId = ref(null)
const form = ref(null)
const matchText = ref('')
const referencesText = ref('')
const fingerprintsText = ref('')
const corroboratesText = ref('')
const editorError = ref('')
const query = ref('')
const tab = ref('all')
const section = ref('rules')
const reason = ref('')
const publishMode = ref('new_only')
const pageSize = ref(512)
const delayMs = ref(100)
const fileInput = ref(null)
const replayInput = ref(null)
const replayReport = ref(null)
const packageEditor = ref(null)
const packageText = ref('')
const packageError = ref('')
const editorInitial = ref('')
let disposed = false
let statusEpoch = 0
const requests = new AbortController()
const dirty = computed(() => document.value !== null && (rulesText(document.value) !== saved.value || reason.value !== savedReason.value))
const editorDirty = computed(() => form.value && editorState() !== editorInitial.value && editorOpen.value)
const unsaved = computed(() => dirty.value || editorDirty.value || (packageOpen.value && packageText.value !== rulesText(document.value)))
const changes = computed(() => ruleChanges(status.value?.document, document.value))
const pending = computed(() => Object.values(changes.value).some(Boolean))
const tabs = computed(() => ({ all: tr('全部规则'), tls: tr('证书规则'), http: tr('HTTP 规则'), jarm_rules: 'JARM', native_rules: tr('组合与专用判定') }))
const rows = computed(() => ruleRows(document.value).filter(({ group, rule }) => {
  const type = group === 'rules' ? rule.source === 'tls_leaf' ? 'tls' : 'http' : group
  return (tab.value === 'all' || tab.value === type) && `${rule.id} ${rule.name || ''} ${rule.product?.id || ''} ${rule.product?.name || ''}`.toLowerCase().includes(query.value.toLowerCase())
}))
const enabledCount = computed(() => ruleRows(document.value).filter(({ rule }) => rule.enabled !== false).length)
const loaded = computed(() => status.value?.loaded?.revision === status.value?.revision && status.value?.loaded?.sha256 === status.value?.sha256)
function notify(type, title, description = '') { alert.value = { type, title: tr(title), description } }
function fail(error) {
  if (error.code === 'ERR_CANCELED' || disposed) return
  if (error.response?.status === 409) conflict.value = true
  notify('error', '操作失败', tr(error.response?.data?.message || error.message || '请检查网络连接后重试。'))
}
function data(response) {
  if (!response.data?.success) throw new Error(response.data?.message || tr('服务响应无效'))
  return response.data.data
}
function apply(value) {
  statusEpoch++
  status.value = value
  document.value = cloneRules(value.draft)
  saved.value = rulesText(document.value)
  generation.value = value.generation
  reason.value = value.draft_reason || ''
  savedReason.value = reason.value
  conflict.value = false
  replayReport.value = null
}
async function load() {
  if (busy.value || loading.value) return
  if (dirty.value && !await confirmDialog.value.ask({ message: tr('重新加载会放弃未保存的修改，是否继续？'), confirmText: tr('放弃修改') })) return
  loading.value = true
  statusEpoch++
  const draftAtStart = rulesText(document.value)
  const reasonAtStart = reason.value
  try {
    const value = data(await http.get(endpoint, { signal: requests.signal }))
    if (!disposed && rulesText(document.value) === draftAtStart && reason.value === reasonAtStart) apply(value)
  }
  catch (error) { fail(error) }
  finally { loading.value = false }
}
async function refreshProgress() {
  try {
    if (!busy.value && !loading.value && status.value && window.document.visibilityState !== 'hidden') {
      const expectedEpoch = statusEpoch
      const value = data(await http.get(`${endpoint}/status`, { signal: requests.signal }))
      if (!disposed && !busy.value && statusEpoch === expectedEpoch) {
        status.value = mergeRuleProgress(status.value, value)
        if (generation.value !== value.generation) conflict.value = true
      }
    }
  } catch { /* Keep edits available; manual reload reports connection errors. */ }
}
async function saveDraft() {
  if (busy.value || conflict.value || !document.value) return false
  busy.value = true
  try {
    const value = data(await http.put(`${endpoint}/draft`, { generation: generation.value, document: rulesText(document.value), reason: reason.value }, { signal: requests.signal }))
    if (!disposed) { apply(value); notify('success', '草稿已保存，发布后生效') }
    return true
  } catch (error) { fail(error); return false }
  finally { busy.value = false }
}
async function validate(fixtures = null) {
  if (busy.value || !document.value) return
  busy.value = true
  try {
    const result = data(await http.post(`${endpoint}/validate`, { document: rulesText(document.value), ...(fixtures ? { fixtures } : {}) }, { signal: requests.signal }))
    replayReport.value = result.replay
    notify(result.replay?.[1] ? 'warning' : 'success', result.replay?.[1] ? '回放存在不符合预期的样本' : fixtures ? '样本回放通过' : '规则校验通过')
  } catch (error) { fail(error) }
  finally { busy.value = false }
}
async function publish() {
  if (busy.value || dirty.value || conflict.value || !pending.value) return
  if (!await confirmDialog.value.ask({ title: tr('发布识别规则'), message: tr('新增 {0} 条、修改 {1} 条、移除 {2} 条。应用方式：{3}。', [changes.value.added, changes.value.changed, changes.value.removed, tr(publicationModes.find(mode => mode.value === publishMode.value).label)]), confirmText: tr('发布规则') })) return
  busy.value = true
  try {
    const value = data(await http.post(`${endpoint}/publish`, { generation: generation.value, reason: reason.value, mode: publishMode.value, page_size: Number(pageSize.value), delay_ms: Number(delayMs.value) }, { signal: requests.signal }))
    if (!disposed) { apply(value); publishMode.value = 'new_only'; notify('success', '规则已发布，应用范围已按所选方式安排') }
  } catch (error) { fail(error) }
  finally { busy.value = false }
}
async function startBackfill() {
  if (busy.value || conflict.value || publishMode.value === 'new_only') return
  if (!await confirmDialog.value.ask({ title: tr('启动存量更新'), message: tr('按已发布版本 v{0} 执行：{1}。已有草稿不会参与本次更新。', [status.value.revision, tr(publicationModes.find(mode => mode.value === publishMode.value).label)]), confirmText: tr('启动更新') })) return
  busy.value = true
  try {
    const value = data(await http.post(`${endpoint}/backfill`, { revision: status.value.revision, mode: publishMode.value, page_size: Number(pageSize.value), delay_ms: Number(delayMs.value) }, { signal: requests.signal }))
    if (!disposed) { statusEpoch++; status.value = value; notify('success', '存量更新任务已创建') }
  } catch (error) { fail(error) } finally { busy.value = false }
}
async function controlBackfill(action) {
  const job = status.value?.backfill
  if (!job || busy.value) return
  if (action === 'cancel' && !await confirmDialog.value.ask({ message: tr('取消更新会保留已完成的结果，当前批次可能仍会完成。'), confirmText: tr('取消更新'), danger: true })) return
  busy.value = true
  try {
    const value = data(await http.post(`${endpoint}/backfill/${action}`, { revision: status.value.revision, run_id: job.run_id }, { signal: requests.signal }))
    if (!disposed) { statusEpoch++; status.value = value }
  } catch (error) { fail(error) } finally { busy.value = false }
}
async function restore(version) {
  if (busy.value || conflict.value) return
  if (!await confirmDialog.value.ask({ title: tr('恢复历史规则'), message: tr('载入版本 {0} 会替换当前草稿。检查后发布为新版本，当前生效规则暂不变化。', [version.revision]), confirmText: tr('载入草稿') })) return
  busy.value = true
  try {
    const value = data(await http.post(`${endpoint}/restore/${version.revision}`, { generation: generation.value, reason: '' }, { signal: requests.signal }))
    if (!disposed) { apply(value); section.value = 'rules'; notify('success', '历史规则已载入草稿') }
  } catch (error) { fail(error) }
  finally { busy.value = false }
}
function download(value, name) {
  const url = URL.createObjectURL(new Blob([rulesText(value)], { type: 'application/json' }))
  const a = window.document.createElement('a')
  a.href = url; a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
async function downloadVersion(revision) {
  try { const response = await http.get(`${endpoint}/download`, { params: { revision }, signal: requests.signal }); download(response.data, `product-rules-v${revision}.json`) }
  catch (error) { fail(error) }
}
async function readFile(event, replay = false) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file || busy.value) return
  try {
    if (file.size > (replay ? 1024 * 1024 : maxRuleBytes)) throw new Error(tr('文件超过大小限制'))
    const text = await file.text()
    if (disposed) return
    if (replay) { await validate(JSON.parse(text)); return }
    const parsed = JSON.parse(text)
    if (!parsed.group && !await confirmDialog.value.ask({ message: tr('导入完整规则包会替换当前草稿，发布后才会生效。'), confirmText: tr('导入草稿') })) return
    document.value = importRules(document.value, text)
    replayReport.value = null
    notify('info', '规则已导入，请校验并保存草稿')
  } catch (error) { fail(error) }
}
function editorState() { return JSON.stringify([form.value, matchText.value, referencesText.value, fingerprintsText.value, corroboratesText.value]) }
function openEditor(group, rule = null) {
  editorGroup.value = group
  originalId.value = rule?.id || null
  form.value = cloneRules(rule || newRule(group))
  matchText.value = rulesText(form.value.match || {})
  referencesText.value = (form.value.references || []).join('\n')
  fingerprintsText.value = (form.value.fingerprints || []).join('\n')
  corroboratesText.value = (form.value.corroborates || []).join('\n')
  editorError.value = ''
  editorInitial.value = editorState()
  form.value.enabled ??= true
  editorInitial.value = editorState()
  editorOpen.value = true
  editor.value.showModal()
}
async function closeEditor() {
  if (editorDirty.value && !await confirmDialog.value.ask({ message: tr('规则修改尚未加入草稿，是否放弃？'), confirmText: tr('放弃修改') })) return
  editorOpen.value = false
  editor.value.close()
}
function applyEditor() {
  try {
    const rule = cloneRules(form.value)
    const lines = text => text.split(/\n|,/).map(value => value.trim()).filter(Boolean)
    if (editorGroup.value === 'jarm_rules') {
      rule.fingerprints = lines(fingerprintsText.value).map(value => value.toLowerCase())
      if (!rule.fingerprints.length || rule.fingerprints.some(value => !/^[a-f0-9]{62}$/.test(value) || /^0+$/.test(value))) throw new Error(tr('请输入非全零的 62 位十六进制 JARM 指纹'))
      rule.corroborates = lines(corroboratesText.value)
      rule.source_url = rule.source_url?.trim() || null
    } else {
      rule.references = lines(referencesText.value)
      if (editorGroup.value === 'rules') rule.match = JSON.parse(matchText.value)
    }
    document.value = upsertRule(document.value, editorGroup.value, rule, originalId.value)
    editorOpen.value = false
    editor.value.close()
    replayReport.value = null
  } catch (error) { editorError.value = tr(error.message) }
}
function toggle(row) {
  document.value = upsertRule(document.value, row.group, { ...row.rule, enabled: row.rule.enabled === false }, row.rule.id)
  replayReport.value = null
}
async function remove(row) {
  if (!await confirmDialog.value.ask({ message: tr('从草稿移除规则 {0}？发布后生效。', [row.rule.id]), confirmText: tr('移除规则'), danger: true })) return
  document.value[row.group] = document.value[row.group].filter(rule => rule.id !== row.rule.id)
  replayReport.value = null
}
function openPackage() { packageText.value = rulesText(document.value); packageError.value = ''; packageOpen.value = true; packageEditor.value.showModal() }
function applyPackage() {
  try { document.value = parseRules(packageText.value); replayReport.value = null; packageOpen.value = false; packageEditor.value.close() }
  catch (error) { packageError.value = tr(error.message) }
}
async function closePackage() {
  if (packageText.value !== rulesText(document.value) && !await confirmDialog.value.ask({ message: tr('放弃规则包编辑中的修改？'), confirmText: tr('放弃修改') })) return
  packageOpen.value = false; packageEditor.value.close()
}
useUnsavedChanges(unsaved, async () => { if (editorDirty.value || packageOpen.value) return false; return saveDraft() }, confirmDialog)
onMounted(load)
onBeforeUnmount(() => { disposed = true; requests.abort() })
useResourceEvents(`${endpoint}/status/events`, () => status.value ? refreshProgress() : load(), { busy: () => busy.value || loading.value })
</script>

<template>
  <main class="page-shell space-y-5">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div><h1 class="page-title">{{ tr('识别规则') }}</h1><p class="mt-2 text-sm opacity-65">{{ tr('统一管理证书、HTTP 和 JARM 规则，保存草稿并发布后生效。') }}</p></div>
      <button type="button" class="btn btn-outline btn-sm" :disabled="loading || busy" @click="load">{{ tr('重新加载') }}</button>
    </div>
    <AppAlert v-if="alert" v-bind="alert" :timeout="0" @close="alert = null" />
    <div v-if="loading && !status" class="flex justify-center p-12" role="status"><span class="loading loading-spinner loading-md"></span><span class="sr-only">{{ tr('加载中') }}</span></div>
    <div v-else-if="!status" class="alert alert-error" role="alert">{{ tr('规则库读取失败，请重新加载。') }}</div>
    <template v-else>
      <div v-if="conflict" class="alert alert-warning" role="alert">{{ tr('规则库已被其他管理员更新。请先下载当前草稿，再重新加载。') }}<button class="btn btn-sm" @click="download(document, 'product-rules-local-draft.json')">{{ tr('下载当前草稿') }}</button></div>
      <div class="grid gap-4 md:grid-cols-3">
        <div class="card border border-base-300 bg-base-100 p-4"><p class="text-sm opacity-65">{{ tr('已发布版本') }}</p><div class="mt-2 flex items-center gap-2"><span class="text-2xl font-semibold">v{{ status.revision }}</span><span class="badge badge-sm" :class="loaded ? 'badge-success' : 'badge-warning'">{{ loaded ? tr('当前实例已加载') : tr('等待实例加载') }}</span></div><p class="mt-2 truncate font-mono text-xs opacity-55" :title="status.sha256">{{ status.sha256 }}</p></div>
        <div class="card border border-base-300 bg-base-100 p-4"><p class="text-sm opacity-65">{{ tr('草稿规则') }}</p><div class="mt-2 flex items-center gap-2"><span class="text-2xl font-semibold">{{ ruleRows(document).length }}</span><span class="badge badge-ghost badge-sm">{{ tr('启用 {0} 条', [enabledCount]) }}</span></div><p class="mt-2 text-xs opacity-65">{{ dirty ? tr('有未保存的修改') : pending ? tr('草稿已保存，等待发布') : tr('与已发布版本一致') }}</p></div>
        <div class="card border border-base-300 bg-base-100 p-4"><p class="text-sm opacity-65">{{ tr('存量搜索结果') }}</p><p class="mt-2 font-semibold">{{ status.backfill?.last_error && ['queued', 'running'].includes(status.backfill?.status) ? tr('更新失败，自动重试中') : tr(backfillLabel(status.backfill)) }}</p><p class="mt-2 text-xs opacity-65">{{ tr('已检查 {0} 条投影，更新 {1} 条', [status.backfill?.processed || 0, status.backfill?.updated || 0]) }}</p><p v-if="status.backfill?.skipped" class="mt-1 text-xs opacity-65">{{ tr('证据缺失、存在歧义或超限，跳过 {0} 条', [status.backfill.skipped]) }}</p><p v-if="status.backfill?.last_error" class="mt-2 break-words text-xs text-error">{{ status.backfill.last_error }}</p>
          <div v-if="status.backfill" class="mt-3 flex flex-wrap gap-2">
            <button v-if="['queued', 'running'].includes(status.backfill.status)" class="btn btn-outline btn-xs" :disabled="busy" @click="controlBackfill('pause')">{{ tr('暂停更新') }}</button>
            <button v-if="status.backfill.status === 'paused'" class="btn btn-outline btn-xs" :disabled="busy" @click="controlBackfill('resume')">{{ tr('继续更新') }}</button>
            <button v-if="['queued', 'running', 'paused'].includes(status.backfill.status)" class="btn btn-ghost btn-xs text-error" :disabled="busy" @click="controlBackfill('cancel')">{{ tr('取消更新') }}</button>
          </div>
        </div>
      </div>
      <div role="tablist" class="tabs tabs-border"><button type="button" role="tab" class="tab" :class="{ 'tab-active': section === 'rules' }" :aria-selected="section === 'rules'" @click="section = 'rules'">{{ tr('规则库') }}</button><button type="button" role="tab" class="tab" :class="{ 'tab-active': section === 'history' }" :aria-selected="section === 'history'" @click="section = 'history'">{{ tr('版本历史') }}</button></div>
      <template v-if="section === 'rules'">
        <div class="card border border-base-300 bg-base-100 p-4 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-3"><div><h2 class="font-semibold">{{ tr('规则草稿') }}</h2><p class="mt-1 text-sm opacity-65">{{ tr('新增 {0} 条、修改 {1} 条、移除 {2} 条', [changes.added, changes.changed, changes.removed]) }}</p></div><div class="flex flex-wrap gap-2"><button class="btn btn-outline btn-sm" :disabled="busy" @click="validate()">{{ tr('校验规则') }}</button><button class="btn btn-outline btn-sm" :disabled="busy" @click="replayInput.click()">{{ tr('样本回放') }}</button><button class="btn btn-outline btn-sm" :disabled="busy || conflict || !dirty" @click="saveDraft">{{ tr('保存草稿') }}</button><button class="btn btn-neutral btn-sm" :disabled="busy || dirty || conflict || !pending" @click="publish">{{ tr('发布规则') }}</button></div></div>
          <fieldset class="fieldset rounded-box border border-base-300 p-3">
            <legend class="fieldset-legend">{{ tr('发布应用范围') }}</legend>
            <div class="grid gap-3 lg:grid-cols-3">
              <label v-for="mode in publicationModes" :key="mode.value" class="flex cursor-pointer items-start gap-3 rounded-box border border-base-300 p-3" :class="{ 'bg-base-200': publishMode === mode.value }">
                <input v-model="publishMode" type="radio" name="product-rule-publication-mode" class="radio radio-sm radio-neutral mt-0.5 shrink-0" :value="mode.value" :disabled="busy" />
                <span><span class="block text-sm font-medium">{{ tr(mode.label) }}</span><span class="mt-1 block text-xs opacity-65">{{ tr(mode.description) }}</span></span>
              </label>
            </div>
            <p class="mt-1 text-xs opacity-65">{{ tr('默认只影响最新。查看旧详情不会自动重算；存量更新只读取实际保存结果的投影及对应证据。') }}</p>
            <div v-if="publishMode !== 'new_only'" class="mt-3 flex flex-wrap items-end gap-3">
              <label><span class="label">{{ tr('每页投影数') }}</span><input v-model.number="pageSize" type="number" min="64" max="2000" class="input input-sm w-28" /></label>
              <label><span class="label">{{ tr('批次间隔（毫秒）') }}</span><input v-model.number="delayMs" type="number" min="0" max="10000" class="input input-sm w-32" /></label>
              <button type="button" class="btn btn-outline btn-sm" :disabled="busy || conflict || ['queued', 'running', 'paused'].includes(status.backfill?.status)" @click="startBackfill">{{ tr('按已发布版本更新存量') }}</button>
            </div>
          </fieldset>
          <label class="form-control block"><span class="label text-sm">{{ tr('变更说明') }}</span><input v-model="reason" class="input input-bordered w-full" maxlength="1000" :disabled="busy || conflict" :placeholder="tr('记录此次修改的原因')" /></label>
          <div class="flex flex-wrap gap-2"><button class="btn btn-ghost btn-sm" :disabled="busy || conflict" @click="fileInput.click()">{{ tr('导入规则') }}</button><button class="btn btn-ghost btn-sm" @click="downloadVersion(status.revision)">{{ tr('下载已发布规则') }}</button><button class="btn btn-ghost btn-sm" @click="download(document, 'product-rules-draft.json')">{{ tr('下载当前草稿') }}</button><button class="btn btn-ghost btn-sm" :disabled="busy || conflict" @click="openPackage">{{ tr('编辑完整 JSON') }}</button></div>
          <input ref="fileInput" type="file" accept=".json,application/json" class="hidden" @change="readFile($event)" />
          <input ref="replayInput" type="file" accept=".json,application/json" class="hidden" @change="readFile($event, true)" />
        </div>
        <div class="flex flex-wrap items-center justify-between gap-3"><div role="tablist" class="tabs tabs-box flex-wrap"><button v-for="(label, key) in tabs" :key="key" type="button" role="tab" class="tab" :class="{ 'tab-active': tab === key }" :aria-selected="tab === key" @click="tab = key">{{ label }}</button></div><div class="flex flex-wrap gap-2"><input v-model="query" class="input input-bordered input-sm w-56 max-w-full" :aria-label="tr('搜索规则')" :placeholder="tr('搜索规则或产品')" /><button class="btn btn-outline btn-sm" :disabled="busy || conflict" @click="openEditor('rules')">{{ tr('新增识别规则') }}</button><button class="btn btn-neutral btn-sm" :disabled="busy || conflict" @click="openEditor('jarm_rules')">{{ tr('新增 JARM') }}</button></div></div>
        <div class="card overflow-x-auto border border-base-300 bg-base-100"><table class="table table-sm"><thead><tr><th>{{ tr('规则') }}</th><th>{{ tr('类型与产品') }}</th><th>{{ tr('状态') }}</th><th class="text-right">{{ tr('操作') }}</th></tr></thead><tbody>
          <tr v-for="row in rows" :key="`${row.group}/${row.rule.id}`"><td><p class="font-medium">{{ row.rule.name || row.rule.product?.name || row.rule.id }}</p><p class="mt-1 font-mono text-xs opacity-55">{{ row.rule.id }}</p></td><td><span class="badge badge-ghost badge-sm">{{ row.group === 'jarm_rules' ? 'JARM' : row.group === 'native_rules' ? tr('专用判定') : row.rule.source === 'tls_leaf' ? tr('证书') : 'HTTP' }}</span><p class="mt-1 text-xs opacity-65">{{ row.rule.product?.id || row.rule.corroborates?.join(', ') || (row.group === 'jarm_rules' ? tr('独立线索') : tr('受控判定器')) }}</p></td><td><span class="badge badge-sm" :class="row.rule.enabled === false ? 'badge-ghost' : 'badge-success'">{{ row.rule.enabled === false ? tr('已停用') : tr('已启用') }}</span></td><td><div class="flex justify-end gap-1"><button class="btn btn-ghost btn-xs" :disabled="busy || conflict" @click="openEditor(row.group, row.rule)">{{ tr('编辑') }}</button><button class="btn btn-ghost btn-xs" :disabled="busy || conflict" @click="toggle(row)">{{ row.rule.enabled === false ? tr('启用') : tr('停用') }}</button><button class="btn btn-ghost btn-xs" @click="download({ group: row.group, rule: row.rule }, `${row.rule.id}.json`)">{{ tr('下载') }}</button><button class="btn btn-ghost btn-xs text-error" :disabled="busy || conflict" @click="remove(row)">{{ tr('移除') }}</button></div></td></tr>
          <tr v-if="!rows.length"><td colspan="4" class="py-12 text-center opacity-60">{{ tr('没有符合条件的规则') }}</td></tr>
        </tbody></table></div>
        <div v-if="replayReport" class="card overflow-x-auto border border-base-300 bg-base-100 p-4"><h2 class="mb-3 font-semibold">{{ tr('样本回放结果') }}</h2><pre class="max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs">{{ rulesText(replayReport) }}</pre></div>
      </template>
      <div v-else class="card overflow-x-auto border border-base-300 bg-base-100"><table class="table table-sm"><thead><tr><th>{{ tr('版本') }}</th><th>{{ tr('发布人') }}</th><th>{{ tr('变更说明') }}</th><th>{{ tr('发布时间') }}</th><th>{{ tr('操作') }}</th></tr></thead><tbody><tr v-for="version in status.versions" :key="version.revision"><td><span class="font-mono">v{{ version.revision }}</span><span v-if="version.revision === status.revision" class="badge badge-success badge-sm ml-2">{{ tr('当前') }}</span></td><td>{{ version.author }}</td><td class="max-w-sm break-words">{{ version.reason || '—' }}</td><td class="text-xs">{{ version.created_at }}</td><td><div class="flex gap-1"><button class="btn btn-ghost btn-xs" @click="downloadVersion(version.revision)">{{ tr('下载') }}</button><button class="btn btn-ghost btn-xs" :disabled="busy || conflict" @click="restore(version)">{{ tr('载入草稿') }}</button></div></td></tr></tbody></table></div>
    </template>
    <dialog ref="editor" class="modal" @cancel.prevent="closeEditor"><div v-if="form" class="modal-box w-[calc(100vw-2rem)] max-w-3xl"><h2 class="text-lg font-semibold">{{ originalId ? tr('编辑规则') : tr('新增规则') }}</h2><form class="mt-4 space-y-4" @submit.prevent="applyEditor">
      <div v-if="editorError" class="alert alert-error" role="alert">{{ editorError }}</div>
      <div class="grid gap-4 sm:grid-cols-2"><label class="block"><span class="label">{{ tr('规则 ID') }}</span><input v-model="form.id" class="input input-bordered w-full font-mono" required maxlength="80" :readonly="Boolean(originalId)" pattern="[a-z][a-z0-9_\-]{0,79}" /></label><label v-if="editorGroup !== 'rules'" class="block"><span class="label">{{ tr('名称') }}</span><input v-model="form.name" class="input input-bordered w-full" required maxlength="160" /></label></div>
      <template v-if="editorGroup === 'rules'">
        <div class="grid gap-4 sm:grid-cols-2"><label class="block"><span class="label">{{ tr('产品 ID') }}</span><input v-model="form.product.id" class="input input-bordered w-full font-mono" required maxlength="80" /></label><label class="block"><span class="label">{{ tr('产品名称') }}</span><input v-model="form.product.name" class="input input-bordered w-full" required maxlength="160" /></label><label class="block"><span class="label">{{ tr('证据来源') }}</span><select v-model="form.source" class="select select-bordered w-full" @change="form.basis = form.source === 'tls_leaf' ? 'certificate_template' : 'http_management_fingerprint'"><option value="tls_leaf">{{ tr('TLS 叶证书') }}</option><option value="http_management_page">{{ tr('HTTP 管理页') }}</option></select></label><label class="block"><span class="label">{{ tr('识别依据') }}</span><select v-model="form.basis" class="select select-bordered w-full"><template v-if="form.source === 'tls_leaf'"><option value="certificate_template">{{ tr('证书模板') }}</option><option value="historical_certificate_heuristic">{{ tr('历史证书启发式') }}</option></template><option v-else value="http_management_fingerprint">{{ tr('HTTP 管理页指纹') }}</option></select></label></div>
        <label class="block"><span class="label">{{ tr('匹配条件 JSON') }}</span><textarea v-model="matchText" class="textarea textarea-bordered min-h-56 w-full font-mono text-xs" spellcheck="false" required></textarea><span class="mt-1 block text-xs opacity-60">{{ tr('支持 all、any、none 条件组，最终由服务端统一校验。') }}</span></label>
      </template>
      <template v-if="editorGroup === 'jarm_rules'"><label class="block"><span class="label">{{ tr('JARM 指纹，每行一个') }}</span><textarea v-model="fingerprintsText" class="textarea textarea-bordered w-full h-28 font-mono text-xs" required spellcheck="false"></textarea></label><label class="block"><span class="label">{{ tr('引用链接（HTTPS，可选）') }}</span><input v-model="form.source_url" type="url" class="input input-bordered w-full" /></label><label class="block"><span class="label">{{ tr('佐证的产品 ID，每行一个（可选）') }}</span><textarea v-model="corroboratesText" class="textarea textarea-bordered w-full h-20 font-mono text-xs" spellcheck="false"></textarea><span class="mt-1 block text-xs opacity-60">{{ tr('单独命中显示线索；同一观测和 SNI 下已有候选才能附加佐证。') }}</span></label></template>
      <label v-else class="block"><span class="label">{{ tr('参考链接，每行一个 HTTPS 链接') }}</span><textarea v-model="referencesText" class="textarea textarea-bordered w-full h-20 text-xs" required></textarea></label>
      <div v-if="editorGroup === 'native_rules'" class="alert alert-info text-sm">{{ tr('专用判定器保留字段关联和证据约束，可修改名称、参考来源和启停状态。') }}</div>
      <label class="flex items-center gap-3"><input v-model="form.enabled" type="checkbox" class="toggle toggle-sm" /><span class="text-sm">{{ tr('启用规则') }}</span></label>
      <div class="modal-action"><button type="button" class="btn btn-ghost" @click="closeEditor">{{ tr('取消') }}</button><button class="btn btn-neutral">{{ tr('加入草稿') }}</button></div>
    </form></div><form method="dialog" class="modal-backdrop"><button type="button" @click="closeEditor">{{ tr('关闭') }}</button></form></dialog>
    <dialog ref="packageEditor" class="modal" @cancel.prevent="closePackage"><form class="modal-box w-[calc(100vw-2rem)] max-w-4xl" @submit.prevent="applyPackage"><h2 class="text-lg font-semibold">{{ tr('编辑完整规则包') }}</h2><div v-if="packageError" class="alert alert-error mt-4">{{ packageError }}</div><label class="block mt-4"><span class="sr-only">{{ tr('完整规则 JSON') }}</span><textarea v-model="packageText" class="textarea textarea-bordered w-full h-96 font-mono text-xs" spellcheck="false"></textarea></label><div class="modal-action"><button type="button" class="btn btn-ghost" @click="closePackage">{{ tr('取消') }}</button><button class="btn btn-neutral">{{ tr('加入草稿') }}</button></div></form></dialog>
    <ConfirmDialog ref="confirmDialog" />
  </main>
</template>
