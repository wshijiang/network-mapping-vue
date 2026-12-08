<script setup>
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, Download, Play, RefreshCw, Upload, Search, X } from '@lucide/vue'
import { tr } from '@/i18n'
import { formatDateTime } from '@/i18n/time.js'
import http from '@/utils/http'
import { downloadBlob } from '@/utils/statistics.js'
import { useResourceEvents } from '@/composables/useResourceEvents.js'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import EmptyState from '@/components/EmptyState.vue'
import DomainScopeForm from '@/components/DomainScopeForm.vue'
import {
  assetSources, assetStatusBadges, assetStatuses, buildAssetQuery, federationRunReasons, formToPayload, jobStatusBadges, jobStatuses,
  parseLines, passiveModules, pendingReasons, relationLabels, rootInclusionModes, rootStatusBadges, rootStatuses, scopeError, scopeModes,
  scopeModules, scopeToForm, sortOptions, validateScopeForm,
} from '@/utils/domainScope.js'

const route = useRoute(), router = useRouter()
const id = computed(() => String(route.params.id))
const fieldId = useId()
const tabs = {
  get overview() { return tr('概览') },
  get assets() { return tr('域名资产') },
  get roots() { return tr('关联根域') },
  get changes() { return tr('变化') },
  get runs() { return tr('运行记录') },
  get config() { return tr('配置') },
}
const tab = ref(Object.hasOwn(tabs, route.query.tab) ? route.query.tab : 'overview')
const scope = ref(null), overview = ref(null), runs = ref([])
const loading = ref(true), error = ref(''), notice = ref(''), busy = ref(false)
const confirmDialog = ref(null), importDialog = ref(null)
const requests = new AbortController()
let disposed = false

// Assets tab state.
const filters = ref({ query: '', status: '', source: '', minConfidence: 0, authorizedOnly: false })
const sort = ref('first_seen'), order = ref('desc')
const assets = ref([]), total = ref(0), cursors = ref([null]), nextCursor = ref(null)
const assetsLoading = ref(false), assetsError = ref(''), selected = ref([])
const detail = ref(null), detailLoading = ref(false), drawerOpen = ref(false)
const importText = ref(''), importResult = ref(null)
// Changes tab state.
const diffSince = ref('24h'), diff = ref(null), diffLoading = ref(false), diffError = ref('')
const diffWindows = { get '24h'() { return tr('最近 24 小时') }, get '7d'() { return tr('最近 7 天') }, get '30d'() { return tr('最近 30 天') }, get '90d'() { return tr('最近 90 天') } }
const diffSections = [
  { key: 'new', get title() { return tr('新增域名') } },
  { key: 'changed', get title() { return tr('状态变化') } },
  { key: 'disappeared', get title() { return tr('消失或无法解析') } },
]
// Config tab state.
const form = ref(null), formErrors = ref([]), resolvers = ref([])
const runModules = ref(passiveModules.filter(module => module !== 'federation'))
// Related roots tab state.
const roots = ref([]), rootsInfo = ref(null), rootsLoading = ref(false), rootStatus = ref('')
const rootsPage = ref(1), runsPage = ref(1)
const rootsTotal = ref(0), runsTotal = ref(0), pendingRoots = ref(0)
const runsLoading = ref(false)
const pageSize = 20
let rootsVersion = 0, runsVersion = 0
const wordlists = ref([]), wordlistName = ref(''), wordlistInput = ref(null)

const canManage = computed(() => Boolean(scope.value?.can_manage))
const rootInclusionLabel = computed(() => rootInclusionModes[scope.value?.config?.root_inclusion] || '')
const resolving = computed(() => ['resolve', 'scan'].includes(scope.value?.config?.mode))
const dnsResolutionWarning = computed(() => {
  switch (scope.value?.dns_resolution_blocker) {
    case 'scope_disabled': return tr('该范围已停用，DNS 解析任务暂停调度。')
    case 'maintenance': return tr('系统正在维护，DNS 解析任务暂停调度。')
    case 'discovery_disabled': return tr('域名发现全局调度已关闭，DNS 解析任务暂停调度。')
    case 'resolver_unavailable': return tr('该范围配置的 DNS 解析器不可用，DNS 解析任务暂停调度。')
    case 'no_dns_scanner': return tr('当前没有可为该范围接单的在线 DNS 扫描器，候选域名正在等待验证。')
    default: return ''
  }
})
const moduleLabels = computed(() => Object.fromEntries(scopeModules.map(module => [module, assetSources[module]])))
const page = computed(() => cursors.value.length)
const latestModules = computed(() => scopeModules.map(module => ({
  module, enabled: scope.value?.config?.modules?.[module]?.enabled,
  job: scope.value?.activity?.modules?.find(job => job.module === module) || null,
})))

function fail(e, target = error) { if (!disposed && e?.code !== 'ERR_CANCELED') target.value = scopeError(e) }
function percent(count) { return overview.value?.total ? Math.round((count / overview.value.total) * 100) : 0 }

async function loadScope() {
  try {
    const { data } = await http.get(`/api/domain-scopes/${id.value}`, { signal: requests.signal })
    if (disposed) return
    scope.value = data.data
    if (!form.value || form.value.revision !== data.data.revision) form.value = scopeToForm(data.data)
    error.value = ''
  } catch (e) { fail(e) } finally { if (!disposed) loading.value = false }
}

async function loadOverview() {
  try {
    const { data } = await http.get(`/api/domain-scopes/${id.value}/overview`, { signal: requests.signal })
    if (!disposed) overview.value = data.data
  } catch (e) { if (!disposed && e?.code !== 'ERR_CANCELED') overview.value = null }
}

async function loadRuns() {
  const version = ++runsVersion
  runsLoading.value = true
  try {
    const { data } = await http.get(`/api/domain-scopes/${id.value}/runs`, { signal: requests.signal, params: { page: runsPage.value, page_size: pageSize } })
    if (disposed || version !== runsVersion) return
    runs.value = data.data.items
    runsTotal.value = data.data.total
    const last = Math.max(1, Math.ceil(runsTotal.value / pageSize))
    if (runsPage.value > last) { runsPage.value = last; return loadRuns() }
  } catch (e) { if (version === runsVersion) fail(e) } finally { if (version === runsVersion) runsLoading.value = false }
}

let assetVersion = 0
async function loadAssets(after = null) {
  const version = ++assetVersion
  assetsLoading.value = true
  assetsError.value = ''
  try {
    const { data } = await http.get('/api/domain-assets/search', {
      signal: requests.signal,
      params: { scope: id.value, q: buildAssetQuery(filters.value), sort: sort.value, order: order.value, size: 50, after: after ? JSON.stringify(after) : undefined },
    })
    if (disposed || version !== assetVersion) return
    assets.value = data.data.items
    total.value = data.data.total ?? 0
    nextCursor.value = data.data.next
  } catch (e) { if (version === assetVersion) fail(e, assetsError) } finally { if (version === assetVersion) assetsLoading.value = false }
}

function search() { cursors.value = [null]; selected.value = []; loadAssets() }
function nextPage() { if (!nextCursor.value) return; cursors.value = [...cursors.value, nextCursor.value]; loadAssets(nextCursor.value) }
function previousPage() { if (cursors.value.length < 2) return; cursors.value = cursors.value.slice(0, -1); loadAssets(cursors.value.at(-1)) }
function resetFilters() { filters.value = { query: '', status: '', source: '', minConfidence: 0, authorizedOnly: false }; search() }

async function openAsset(asset) {
  drawerOpen.value = true
  detail.value = { ...asset }
  if (!asset.detail_allowed) return
  detailLoading.value = true
  try {
    const { data } = await http.get(`/api/domain-scopes/${id.value}/assets/${encodeURIComponent(asset.domain)}`, { signal: requests.signal })
    if (!disposed && drawerOpen.value && detail.value?.domain === asset.domain) detail.value = data.data
  } catch (e) { fail(e, assetsError) } finally { detailLoading.value = false }
}

let diffVersion = 0
async function loadDiff() {
  const version = ++diffVersion
  diffLoading.value = true
  diffError.value = ''
  try {
    const { data } = await http.get(`/api/domain-scopes/${id.value}/diff`, { signal: requests.signal, params: { since: diffSince.value } })
    if (!disposed && version === diffVersion) diff.value = data.data
  } catch (e) { if (version === diffVersion) fail(e, diffError) } finally { if (version === diffVersion) diffLoading.value = false }
}

async function loadRoots() {
  const version = ++rootsVersion
  rootsLoading.value = true
  try {
    const { data } = await http.get(`/api/domain-scopes/${id.value}/related-roots`, { signal: requests.signal, params: { status: rootStatus.value || undefined, page: rootsPage.value, page_size: pageSize } })
    if (disposed || version !== rootsVersion) return
    roots.value = data.data.items
    rootsTotal.value = data.data.total
    pendingRoots.value = data.data.pending
    rootsInfo.value = { policy: data.data.policy, quotaUsed: data.data.quota_used }
    const last = Math.max(1, Math.ceil(rootsTotal.value / pageSize))
    if (rootsPage.value > last) { rootsPage.value = last; return loadRoots() }
  } catch (e) { if (version === rootsVersion) fail(e) } finally { if (version === rootsVersion) rootsLoading.value = false }
}

async function decideRoot(root, action) {
  if (busy.value) return
  if (action === 'revoke' && !await confirmDialog.value.ask({ message: tr('撤销纳入「{0}」后，其下的域名资产将被标记为已排除，在途任务会被作废。确定撤销？', [root.root]), confirmText: tr('撤销'), danger: true })) return
  busy.value = true; notice.value = ''; error.value = ''
  try {
    await http.post(`/api/domain-scopes/${id.value}/related-roots/${encodeURIComponent(root.root)}`, { action }, { signal: requests.signal })
    await Promise.all([loadRoots(), loadScope()])
  } catch (e) { fail(e) } finally { busy.value = false }
}

async function loadWordlists() {
  try {
    const { data } = await http.get('/api/discovery-wordlists', { signal: requests.signal })
    if (!disposed) wordlists.value = data.data.items
  } catch { /* the form falls back to the built-in list */ }
}

async function uploadWordlist(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file || busy.value) return
  busy.value = true; notice.value = ''; formErrors.value = []
  try {
    const name = wordlistName.value.trim() || file.name.replace(/\.[^.]+$/, '')
    const { data } = await http.post('/api/discovery-wordlists', await file.text(), { signal: requests.signal, params: { name }, headers: { 'Content-Type': 'text/plain' } })
    notice.value = tr('字典「{0}」已上传，共 {1} 个标签。', [data.data.name, data.data.line_count])
    wordlistName.value = ''
    await loadWordlists()
  } catch (e) { formErrors.value = [scopeError(e)] } finally { busy.value = false }
}

async function resolveSelected() {
  if (!selected.value.length || busy.value) return
  busy.value = true
  try {
    const { data } = await http.post(`/api/domain-scopes/${id.value}/assets/resolve`, { domains: selected.value }, { signal: requests.signal })
    notice.value = tr('已将 {0} 个域名标记为待解析。', [data.data.queued])
    selected.value = []
    await loadScope()
  } catch (e) { fail(e) } finally { busy.value = false }
}

async function exportInBackground() {
  if (busy.value) return
  busy.value = true; notice.value = ''; error.value = ''
  try {
    await http.post('/api/data-export/tasks', {
      dataset: 'domain_assets', scope: 'all', query: buildAssetQuery({ ...filters.value, scopeId: id.value }),
    }, { signal: requests.signal })
    notice.value = tr('后台导出任务已创建，可在数据导出页下载。')
  } catch (e) { fail(e) } finally { busy.value = false }
}

async function exportAssets(format) {
  if (busy.value) return
  busy.value = true; notice.value = ''; error.value = ''
  try {
    const response = await http.get(`/api/domain-scopes/${id.value}/export`, {
      signal: requests.signal, responseType: 'blob', params: { q: buildAssetQuery(filters.value), format },
    })
    downloadBlob(response.data, `domain-assets-${id.value}.${format === 'json' ? 'ndjson' : 'csv'}`)
    if (response.headers?.['x-export-truncated'] === 'true') notice.value = tr('导出已达 50000 条上限，结果被截断；请缩小查询范围后重试。')
  } catch (e) { fail(e) } finally { busy.value = false }
}

function openImport() { importText.value = ''; importResult.value = null; importDialog.value?.showModal() }
async function importDomains() {
  const domains = parseLines(importText.value)
  if (!domains.length || busy.value) return
  busy.value = true
  try {
    const { data } = await http.post(`/api/domain-scopes/${id.value}/assets/import`, { domains }, { signal: requests.signal })
    importResult.value = data.data
    search()
    loadOverview()
  } catch (e) { importResult.value = { error: scopeError(e) } } finally { busy.value = false }
}

async function runNow(modules = runModules.value) {
  if (busy.value) return
  busy.value = true; notice.value = ''; error.value = ''
  try {
    const { data } = await http.post(`/api/domain-scopes/${id.value}/runs`, { modules }, { signal: requests.signal })
    notice.value = tr('已提交 {0} 个发现作业。', [data.data.jobs.length])
    loadRuns()
  } catch (e) { fail(e) } finally { busy.value = false }
}

async function save() {
  formErrors.value = validateScopeForm(form.value)
  if (formErrors.value.length || busy.value) return
  busy.value = true
  try {
    const { data } = await http.put(`/api/domain-scopes/${id.value}`, formToPayload(form.value), { signal: requests.signal })
    form.value = scopeToForm(data.data)
    notice.value = tr('配置已保存，新配置立即生效。')
    await loadScope()
  } catch (e) { formErrors.value = [scopeError(e)] } finally { busy.value = false }
}

async function remove() {
  if (!await confirmDialog.value.ask({ message: tr('删除范围「{0}」后将停止自动运行，并清除其域名资产。确定删除？', [scope.value.name]), confirmText: tr('删除'), danger: true })) return
  busy.value = true
  try {
    await http.delete(`/api/domain-scopes/${id.value}`, { signal: requests.signal })
    router.push('/domain-discovery')
  } catch (e) { fail(e) } finally { busy.value = false }
}

function loadTab(name) {
  if (name === 'overview') loadOverview()
  if (name === 'assets' && !assets.value.length) search()
  if (name === 'runs') loadRuns()
  if (name === 'roots') loadRoots()
  if (name === 'changes') loadDiff()
  if (name === 'config') loadWordlists()
  if (name === 'config' && !resolvers.value.length) {
    http.get('/api/dns/resolvers', { signal: requests.signal }).then(({ data }) => { resolvers.value = data?.data || [] }).catch(() => {})
  }
}

watch(tab, name => {
  router.replace({ query: { ...route.query, tab: name === 'overview' ? undefined : name } })
  loadTab(name)
})
useResourceEvents(() => `/api/domain-scopes/${id.value}/events`, async () => {
  await loadScope()
  if (tab.value === 'overview') loadOverview()
  if (tab.value === 'runs') loadRuns()
  if (tab.value === 'roots') loadRoots()
})
onMounted(async () => { await loadScope(); loadTab(tab.value) })
onBeforeUnmount(() => { disposed = true; requests.abort() })
</script>

<template>
  <div class="drawer drawer-end">
    <input :id="`${fieldId}-drawer`" v-model="drawerOpen" type="checkbox" class="drawer-toggle" :aria-label="tr('域名详情')" />
    <div class="drawer-content">
      <main class="page-shell space-y-5">
        <ConfirmDialog ref="confirmDialog" />
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <router-link to="/domain-discovery" class="btn btn-ghost btn-xs mb-1"><ArrowLeft class="size-3.5" />{{ tr('全部范围') }}</router-link>
            <h1 class="page-title flex flex-wrap items-center gap-2">{{ scope?.name || tr('发现范围') }}
              <span v-if="scope" class="badge badge-soft badge-sm">{{ scopeModes[scope.config.mode] }}</span>
              <span v-if="scope && !scope.enabled" class="badge badge-ghost badge-sm">{{ tr('已停用') }}</span>
            </h1>
            <p v-if="scope" class="mt-1 text-xs opacity-60">{{ tr('所有者 {0} · 修订 {1} · 更新于 {2}', [scope.owner || scope.owner_id, scope.revision, formatDateTime(scope.updated_at)]) }}</p>
          </div>
          <div v-if="canManage" class="flex flex-wrap gap-2">
            <button type="button" class="btn btn-neutral btn-sm" :disabled="busy || !scope?.enabled || scope?.config.mode === 'paused'" @click="runNow(scopeModules)"><Play class="size-4" />{{ tr('立即运行') }}</button>
          </div>
        </div>

        <div v-if="error" class="alert alert-error alert-soft" role="alert">{{ error }}</div>
        <div v-if="notice" class="alert alert-info alert-soft" role="status">{{ notice }}<button type="button" class="btn btn-ghost btn-xs ml-auto" :aria-label="tr('关闭')" @click="notice = ''"><X class="size-3.5" /></button></div>
        <div v-if="dnsResolutionWarning" class="alert alert-warning alert-soft text-sm" role="status">{{ dnsResolutionWarning }}</div>
        <div v-if="scope?.config.mode === 'scan' && !scope.port_follow_up_enabled" class="alert alert-warning alert-soft text-sm" role="status">{{ tr('平台「DNS 后续扫描」策略未开启，端口扫描不会执行。请管理员在运行时设置中开启并配置授权网段。') }}</div>
        <div v-if="scope?.legacy" class="alert alert-info alert-soft text-sm" role="status">{{ tr('该范围由旧版「自动域名发现」配置迁移而来。') }}</div>

        <div v-if="loading" class="skeleton h-40" role="status" :aria-label="tr('加载中')"></div>
        <template v-else-if="scope">
          <div role="tablist" class="tabs tabs-border">
            <button v-for="(label, key) in tabs" :key="key" type="button" role="tab" class="tab" :class="{ 'tab-active': tab === key }" :aria-selected="tab === key" @click="tab = key">{{ label }}</button>
          </div>

          <!-- 概览 -->
          <section v-if="tab === 'overview'" class="space-y-4">
            <div v-if="!overview" class="alert alert-warning alert-soft text-sm">{{ tr('域名资产存储暂不可用，统计无法显示。') }}</div>
            <div v-else class="stats stats-vertical w-full border border-base-300 bg-base-100 lg:stats-horizontal">
              <div class="stat"><div class="stat-title">{{ tr('域名资产') }}</div><div class="stat-value text-2xl">{{ overview.total.toLocaleString() }}</div></div>
              <div class="stat"><div class="stat-title">{{ tr('已解析') }}</div><div class="stat-value text-2xl">{{ (overview.status.find(s => s.key === 'resolved')?.count || 0).toLocaleString() }}</div></div>
              <div class="stat"><div class="stat-title">{{ tr('授权网段内') }}</div><div class="stat-value text-2xl">{{ (overview.authorized || 0).toLocaleString() }}</div></div>
              <div class="stat"><div class="stat-title">{{ tr('24 小时新增') }}</div><div class="stat-value text-2xl text-success">{{ overview.new_24h }}</div><div class="stat-desc">{{ tr('7 天新增 {0}', [overview.new_7d]) }}</div></div>
            </div>
            <div class="grid gap-4 lg:grid-cols-3">
              <div v-for="group in [{ key: 'status', title: tr('按状态'), labels: assetStatuses }, { key: 'sources', title: tr('按来源'), labels: assetSources }, { key: 'suffixes', title: tr('按根域'), labels: {} }]" :key="group.key" class="card border border-base-300 bg-base-100 p-4">
                <h2 class="mb-2 text-sm font-semibold">{{ group.title }}</h2>
                <ul v-if="overview?.[group.key]?.length" class="space-y-1 text-sm">
                  <li v-for="bucket in overview[group.key]" :key="bucket.key" class="flex items-center justify-between gap-2">
                    <span class="truncate" :class="{ 'font-mono': group.key === 'suffixes' }">{{ group.labels[bucket.key] || bucket.key || tr('（网段匹配）') }}</span>
                    <span class="tabular-nums opacity-80">{{ bucket.count.toLocaleString() }} <span class="text-xs opacity-60">{{ percent(bucket.count) }}%</span></span>
                  </li>
                </ul>
                <p v-else class="text-sm opacity-60">{{ tr('暂无数据') }}</p>
              </div>
            </div>
            <div class="grid gap-4 lg:grid-cols-2">
              <div class="card border border-base-300 bg-base-100 p-4 space-y-3">
                <h2 class="text-sm font-semibold">{{ tr('发现模块') }}</h2>
                <div v-for="item in latestModules" :key="item.module" class="flex flex-wrap items-center justify-between gap-2 border-b border-base-200 pb-2 last:border-0">
                  <div>
                    <div class="font-medium">{{ moduleLabels[item.module] }} <span v-if="!item.enabled" class="badge badge-ghost badge-xs">{{ tr('未启用') }}</span></div>
                    <div v-if="item.job" class="text-xs opacity-60">{{ formatDateTime(item.job.updated_at) }} · {{ tr('写入 {0}，新增 {1}', [item.job.summary?.stored ?? '—', item.job.summary?.new_domains ?? '—']) }}</div>
                    <div v-else class="text-xs opacity-60">{{ tr('尚未运行') }}</div>
                  </div>
                  <div class="flex items-center gap-2">
                    <span v-if="item.job" class="badge badge-sm badge-soft" :class="jobStatusBadges[item.job.status]">{{ jobStatuses[item.job.status] }}</span>
                    <button v-if="canManage && item.enabled" type="button" class="btn btn-ghost btn-xs" :disabled="busy" :aria-label="tr('运行{0}', [moduleLabels[item.module]])" @click="runNow([item.module])"><RefreshCw class="size-3.5" /></button>
                  </div>
                </div>
              </div>
              <div class="card border border-base-300 bg-base-100 p-4 space-y-3">
                <h2 class="text-sm font-semibold">{{ tr('扫描任务') }}</h2>
                <p class="text-sm">{{ tr('DNS 解析任务进行中 {0} / 累计 {1}；端口扫描任务进行中 {2} / 累计 {3}', [scope.activity.tasks.dns_active, scope.activity.tasks.dns_total, scope.activity.tasks.port_active, scope.activity.tasks.port_total]) }}</p>
                <ul v-if="scope.activity.recent_tasks.length" class="timeline timeline-vertical timeline-compact">
                  <li v-for="(task, index) in scope.activity.recent_tasks.slice(0, 6)" :key="task.task_id">
                    <hr v-if="index > 0" />
                    <div class="timeline-middle"><span class="badge badge-xs" :class="task.stage === 'dns' ? 'badge-info' : 'badge-secondary'"></span></div>
                    <div class="timeline-end timeline-box py-1 text-xs">
                      <router-link class="link" :to="`/task/${task.task_id}`">{{ task.stage === 'dns' ? tr('DNS 解析') : tr('端口扫描') }}</router-link>
                      · {{ tr('{0} 个域名', [task.domains ?? 0]) }} · {{ jobStatuses[task.status] || task.status }} · {{ formatDateTime(task.created_at) }}
                    </div>
                    <hr v-if="index < Math.min(scope.activity.recent_tasks.length, 6) - 1" />
                  </li>
                </ul>
                <p v-else-if="!dnsResolutionWarning" class="text-sm opacity-60">{{ resolving ? tr('等待调度生成解析任务。') : tr('当前模式不生成扫描任务。') }}</p>
              </div>
            </div>
          </section>

          <!-- 域名资产 -->
          <section v-if="tab === 'assets'" class="card border border-base-300 bg-base-100 p-4 space-y-3">
            <form class="flex flex-wrap items-end gap-2" @submit.prevent="search">
              <label class="input input-bordered input-sm min-w-64 grow font-mono">
                <Search class="size-4 opacity-50" />
                <input v-model="filters.query" type="search" :aria-label="tr('域名资产查询')" :placeholder="tr('admin 或 domain.suffix = &quot;example.com&quot; AND confidence >= 60')" />
              </label>
              <select v-model="filters.status" class="select select-bordered select-sm w-auto" :aria-label="tr('状态')"><option value="">{{ tr('全部状态') }}</option><option v-for="(label, key) in assetStatuses" :key="key" :value="key">{{ label }}</option></select>
              <select v-model="filters.source" class="select select-bordered select-sm w-auto" :aria-label="tr('来源')"><option value="">{{ tr('全部来源') }}</option><option v-for="(label, key) in assetSources" :key="key" :value="key">{{ label }}</option></select>
              <label class="flex items-center gap-2 text-xs"><span class="opacity-70">{{ tr('置信度 ≥ {0}', [filters.minConfidence]) }}</span><input v-model.number="filters.minConfidence" type="range" min="0" max="100" step="10" class="range range-xs w-28" :aria-label="tr('最低置信度')" /></label>
              <label class="flex items-center gap-2 text-xs"><input v-model="filters.authorizedOnly" type="checkbox" class="checkbox checkbox-xs" />{{ tr('仅授权网段内') }}</label>
              <select v-model="sort" class="select select-bordered select-sm w-auto" :aria-label="tr('排序')"><option v-for="(label, key) in sortOptions" :key="key" :value="key">{{ label }}</option></select>
              <select v-model="order" class="select select-bordered select-sm w-auto" :aria-label="tr('排序方向')"><option value="desc">{{ tr('降序') }}</option><option value="asc">{{ tr('升序') }}</option></select>
              <button type="submit" class="btn btn-neutral btn-sm" :disabled="assetsLoading">{{ tr('查询') }}</button>
              <button type="button" class="btn btn-ghost btn-sm" @click="resetFilters">{{ tr('重置') }}</button>
            </form>
            <div class="collapse collapse-arrow border border-base-200 text-xs">
              <input type="checkbox" :aria-label="tr('查询语法')" />
              <div class="collapse-title min-h-0 py-2 text-xs">{{ tr('查询语法') }}</div>
              <div class="collapse-content space-y-1 opacity-80">
                <p>{{ tr('字段：domain、suffix、label、status、source、confidence、depth、first_seen、last_seen、last_resolved、ip、cname、authorized。') }}</p>
                <p>{{ tr('操作符：= != ~（包含）!~ > >= < <= IN (…) NOT IN、EXISTS(字段)，用 AND / OR / NOT 与括号组合；直接输入关键词按域名包含匹配。') }}</p>
                <p class="font-mono">domain.suffix = "example.com" AND status = resolved · ip = 203.0.113.0/24 · first_seen >= now-7d · source IN (ct_crtsh, local_inventory)</p>
              </div>
            </div>
            <div v-if="assetsError" class="alert alert-error alert-soft text-sm" role="alert">{{ assetsError }}</div>
            <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{{ tr('共 {0} 个匹配', [Number(total).toLocaleString()]) }}<span v-if="selected.length" class="ml-2 opacity-70">{{ tr('已选 {0}', [selected.length]) }}</span></span>
              <div v-if="canManage" class="flex flex-wrap gap-2">
                <button v-if="resolving" type="button" class="btn btn-sm" :disabled="busy || !selected.length || selected.length > 500" @click="resolveSelected"><RefreshCw class="size-4" />{{ tr('重新解析（{0}/500）', [selected.length]) }}</button>
                <button type="button" class="btn btn-sm" @click="openImport"><Upload class="size-4" />{{ tr('导入域名') }}</button>
                <button type="button" class="btn btn-sm" :disabled="busy" @click="exportAssets('csv')"><Download class="size-4" />{{ tr('导出 CSV') }}</button>
                <button type="button" class="btn btn-sm" :disabled="busy" :title="tr('不受 50000 行限制，后台生成文件')" @click="exportInBackground"><Download class="size-4" />{{ tr('后台导出全部') }}</button>
              </div>
            </div>
            <div class="overflow-x-auto" :aria-busy="assetsLoading">
              <table class="table table-sm table-pin-rows">
                <thead><tr>
                  <th v-if="canManage"><span class="sr-only">{{ tr('选择') }}</span></th>
                  <th>{{ tr('域名') }}</th><th>{{ tr('状态') }}</th><th>{{ tr('来源') }}</th><th class="text-right">{{ tr('置信度') }}</th><th>{{ tr('解析地址') }}</th><th>{{ tr('首次发现') }}</th><th>{{ tr('最近解析') }}</th>
                </tr></thead>
                <tbody>
                  <tr v-for="asset in assets" :key="asset.domain" class="hover cursor-pointer" @click="openAsset(asset)">
                    <td v-if="canManage" @click.stop><input v-model="selected" type="checkbox" class="checkbox checkbox-xs" :value="asset.domain" :aria-label="tr('选择 {0}', [asset.domain])" :disabled="!selected.includes(asset.domain) && selected.length >= 500" /></td>
                    <td class="font-mono">{{ asset.domain }}<span v-if="asset.depth" class="badge badge-ghost badge-xs ml-1">{{ tr('深度 {0}', [asset.depth]) }}</span></td>
                    <td><span class="badge badge-sm badge-soft" :class="assetStatusBadges[asset.status]">{{ assetStatuses[asset.status] || asset.status }}</span></td>
                    <td><span v-for="source in asset.sources" :key="source" class="badge badge-outline badge-xs mr-1">{{ assetSources[source] || source }}</span></td>
                    <td class="text-right tabular-nums">{{ asset.confidence }}</td>
                    <td class="font-mono text-xs">{{ (asset.addresses || []).slice(0, 2).join(', ') }}<span v-if="(asset.addresses || []).length > 2" class="opacity-60"> +{{ asset.addresses.length - 2 }}</span><span v-if="asset.in_authorized_network" class="badge badge-success badge-xs ml-1">{{ tr('授权') }}</span></td>
                    <td class="text-xs whitespace-nowrap">{{ formatDateTime(asset.first_seen_at) }}</td>
                    <td class="text-xs whitespace-nowrap">{{ asset.last_resolved_at ? formatDateTime(asset.last_resolved_at) : '—' }}</td>
                  </tr>
                  <tr v-if="!assets.length && !assetsLoading"><td :colspan="canManage ? 8 : 7"><EmptyState :title="tr('没有匹配的域名资产')" :message="tr('调整查询条件，或等待发现模块运行。')" /></td></tr>
                </tbody>
              </table>
            </div>
            <div class="flex items-center justify-between text-sm">
              <span>{{ tr('第 {0} 页', [page]) }}</span>
              <div class="join">
                <button type="button" class="btn btn-sm join-item" :disabled="assetsLoading || page <= 1" @click="previousPage">{{ tr('上一页') }}</button>
                <button type="button" class="btn btn-sm join-item" :disabled="assetsLoading || !nextCursor" @click="nextPage">{{ tr('下一页') }}</button>
              </div>
            </div>
          </section>

          <!-- 关联根域 -->
          <section v-if="tab === 'roots'" class="card border border-base-300 bg-base-100 p-4 space-y-3">
            <div v-if="rootsInfo" class="alert alert-info alert-soft text-sm">
              <span v-if="rootsInfo.policy.root_inclusion === 'manual'">{{ tr('当前策略为人工确认：所有关联根域都需要手动纳入。') }}</span>
              <span v-else>{{ tr('当前策略为{0}：强关系根域会自动纳入，今日已自动纳入 {1} / {2} 个，扩展深度上限 {3}。', [rootInclusionLabel, rootsInfo.quotaUsed, rootsInfo.policy.max_auto_roots_per_day, rootsInfo.policy.max_depth]) }}</span>
            </div>
            <div class="flex flex-wrap items-center gap-3">
              <select v-model="rootStatus" class="select select-bordered select-sm" :aria-label="tr('状态筛选')" @change="rootsPage = 1; loadRoots()">
                <option value="">{{ tr('全部状态') }}</option>
                <option v-for="(label, key) in rootStatuses" :key="key" :value="key">{{ label }}</option>
              </select>
              <button type="button" class="btn btn-ghost btn-sm" :disabled="rootsLoading" @click="loadRoots"><RefreshCw class="size-4" />{{ tr('刷新') }}</button>
              <span v-if="pendingRoots" class="badge badge-warning badge-soft">{{ tr('{0} 个待处理', [pendingRoots]) }}</span>
            </div>
            <div v-if="rootsLoading && !roots.length" class="skeleton h-24" role="status" :aria-label="tr('加载中')"></div>
            <EmptyState v-else-if="!roots.length" :title="tr('暂无关联根域')" :message="tr('被动回流模块在 DNS 引用和证书中发现范围外的根域后会出现在这里。')" />
            <div v-else class="overflow-x-auto">
              <table class="table table-sm table-zebra">
                <thead><tr><th>{{ tr('根域') }}</th><th>{{ tr('关系') }}</th><th>{{ tr('依据') }}</th><th>{{ tr('状态') }}</th><th>{{ tr('更新时间') }}</th><th v-if="canManage"></th></tr></thead>
                <tbody>
                  <tr v-for="root in roots" :key="root.root">
                    <td class="font-mono text-sm">{{ root.root }}<span v-if="root.passive_only" class="badge badge-ghost badge-xs ml-1">{{ tr('仅被动') }}</span></td>
                    <td><span class="badge badge-sm badge-soft" :class="root.strong ? 'badge-success' : 'badge-ghost'">{{ root.strong ? tr('强') : tr('弱') }}</span><span class="ml-1 text-xs opacity-60">{{ tr('深度 {0}', [root.depth]) }}</span></td>
                    <td class="max-w-md text-xs">
                      <div v-for="reason in root.reasons.slice(-3)" :key="`${reason.module}-${reason.relation}-${reason.sample}`" class="truncate">
                        {{ relationLabels[reason.relation] || reason.relation }} · <span class="font-mono">{{ reason.sample }}</span>
                      </div>
                    </td>
                    <td>
                      <span class="badge badge-sm badge-soft" :class="rootStatusBadges[root.status]">{{ rootStatuses[root.status] || root.status }}</span>
                      <span v-if="root.status === 'included' || root.status === 'auto_included'" class="ml-1 text-xs opacity-60">{{ root.automatic ? tr('系统') : tr('人工') }}</span>
                      <div v-if="root.pending_reason" class="text-xs text-warning">{{ pendingReasons[root.pending_reason] || root.pending_reason }}</div>
                    </td>
                    <td class="whitespace-nowrap text-xs">{{ formatDateTime(root.decided_at || root.updated_at) }}</td>
                    <td v-if="canManage" class="whitespace-nowrap text-right">
                      <button v-if="['pending', 'ignored', 'revoked'].includes(root.status)" type="button" class="btn btn-ghost btn-xs" :disabled="busy" @click="decideRoot(root, 'include')">{{ tr('纳入') }}</button>
                      <button v-if="root.status === 'pending'" type="button" class="btn btn-ghost btn-xs" :disabled="busy" @click="decideRoot(root, 'ignore')">{{ tr('忽略') }}</button>
                      <button v-if="['included', 'auto_included'].includes(root.status)" type="button" class="btn btn-ghost btn-xs text-error" :disabled="busy" @click="decideRoot(root, 'revoke')">{{ tr('撤销') }}</button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="rootsTotal > pageSize" class="flex items-center justify-between text-sm">
              <span>{{ tr('第 {0} 页', [rootsPage]) }} · {{ tr('共 {0} 个', [rootsTotal]) }}</span>
              <div class="join">
                <button type="button" class="btn btn-sm join-item" :disabled="rootsLoading || rootsPage <= 1" @click="rootsPage--; loadRoots()">{{ tr('上一页') }}</button>
                <button type="button" class="btn btn-sm join-item" :disabled="rootsLoading || rootsPage * pageSize >= rootsTotal" @click="rootsPage++; loadRoots()">{{ tr('下一页') }}</button>
              </div>
            </div>
          </section>

          <!-- 运行记录 -->
          <section v-if="tab === 'changes'" class="card border border-base-300 bg-base-100 p-4 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <p class="text-sm opacity-70">{{ tr('对比所选时间窗口内域名资产的新增与状态变化。') }}</p>
              <select v-model="diffSince" class="select select-bordered select-sm w-auto" :aria-label="tr('时间窗口')" :disabled="diffLoading" @change="loadDiff">
                <option v-for="(label, key) in diffWindows" :key="key" :value="key">{{ label }}</option>
              </select>
            </div>
            <div v-if="diffError" class="alert alert-error alert-soft text-sm" role="alert">{{ diffError }}</div>
            <div v-for="section in diffSections" :key="section.key" class="collapse collapse-arrow border border-base-200" :aria-busy="diffLoading">
              <input type="checkbox" :checked="section.key === 'new'" :aria-label="section.title" />
              <div class="collapse-title flex items-center gap-2 py-2 text-sm font-medium">
                {{ section.title }}<span class="badge badge-sm badge-soft">{{ Number(diff?.[section.key]?.count ?? 0).toLocaleString() }}</span>
              </div>
              <div class="collapse-content">
                <div class="overflow-x-auto">
                  <table class="table table-sm">
                    <thead><tr><th>{{ tr('域名') }}</th><th>{{ tr('状态') }}</th><th>{{ tr('来源') }}</th><th>{{ tr('解析地址') }}</th><th>{{ tr('变化时间') }}</th></tr></thead>
                    <tbody>
                      <tr v-for="item in diff?.[section.key]?.items || []" :key="item.domain" class="hover">
                        <td class="font-mono">{{ item.domain }}</td>
                        <td><span class="badge badge-sm badge-soft" :class="assetStatusBadges[item.status]">{{ assetStatuses[item.status] || item.status }}</span></td>
                        <td><span v-for="source in item.sources" :key="source" class="badge badge-outline badge-xs mr-1">{{ assetSources[source] || source }}</span></td>
                        <td class="font-mono text-xs">{{ (item.addresses || []).slice(0, 2).join(', ') }}</td>
                        <td class="whitespace-nowrap text-xs">{{ formatDateTime(item.status_changed_at || item.first_seen_at) }}</td>
                      </tr>
                      <tr v-if="!(diff?.[section.key]?.items || []).length && !diffLoading"><td colspan="5" class="py-4 text-center text-sm opacity-60">{{ tr('该时间窗口内没有变化') }}</td></tr>
                    </tbody>
                  </table>
                </div>
                <p v-if="(diff?.[section.key]?.count ?? 0) > (diff?.[section.key]?.items || []).length" class="mt-2 text-xs opacity-70">{{ tr('仅显示最近 {0} 条，完整结果请在“域名资产”页用 first_seen 等条件查询。', [(diff?.[section.key]?.items || []).length]) }}</p>
              </div>
            </div>
          </section>

          <section v-if="tab === 'runs'" class="card border border-base-300 bg-base-100 p-4 space-y-3">
            <div v-if="canManage" class="flex flex-wrap items-center gap-3">
              <span class="text-sm opacity-70">{{ tr('立即运行：') }}</span>
              <label v-for="module in scopeModules" v-show="module !== 'federation' || scope.config.modules?.federation?.enabled" :key="module" class="flex items-center gap-2 text-sm"><input v-model="runModules" type="checkbox" class="checkbox checkbox-sm" :value="module" />{{ moduleLabels[module] }}</label>
              <button type="button" class="btn btn-neutral btn-sm" :disabled="busy || !runModules.length || !scope.enabled" @click="runNow()"><Play class="size-4" />{{ tr('运行') }}</button>
            </div>
            <div class="overflow-x-auto">
              <table class="table table-sm table-zebra">
                <thead><tr><th>{{ tr('模块') }}</th><th>{{ tr('种子') }}</th><th>{{ tr('触发') }}</th><th>{{ tr('状态') }}</th><th class="text-right">{{ tr('发现') }}</th><th class="text-right">{{ tr('新增') }}</th><th>{{ tr('原因') }}</th><th>{{ tr('时间') }}</th></tr></thead>
                <tbody>
                  <tr v-for="run in runs" :key="run.id">
                    <td>{{ moduleLabels[run.module] || run.module }}</td>
                    <td class="font-mono text-xs">{{ run.seed === '*' ? tr('全部种子') : run.seed }}</td>
                    <td class="text-xs">{{ run.trigger === 'manual' ? tr('手动') : tr('调度') }}</td>
                    <td><span class="badge badge-sm badge-soft" :class="jobStatusBadges[run.status]">{{ jobStatuses[run.status] || run.status }}</span></td>
                    <td class="text-right tabular-nums">{{ run.summary?.domains ?? '—' }}</td>
                    <td class="text-right tabular-nums">{{ run.summary?.new_domains ?? '—' }}</td>
                    <td class="text-xs">
                      <div class="text-warning">{{ run.last_error || federationRunReasons[run.summary?.skipped] || (run.summary?.truncated ? tr('结果被截断') : '') }}</div>
                      <div v-for="source in run.module === 'federation' ? run.summary?.sources || [] : []" :key="source.source_id" class="mt-1">
                        <span class="font-medium">{{ source.name }}</span>
                        <span v-if="source.remaining != null" class="ml-1 opacity-70">{{ tr('查询前剩余额度 {0}', [source.remaining]) }}</span>
                        <span v-if="source.reason || source.error_code" class="ml-1 text-warning">{{ federationRunReasons[source.reason] || source.error_code }}</span>
                        <span v-if="source.pages" class="ml-1 opacity-70">{{ tr('读取 {0} 页', [source.pages]) }}</span>
                      </div>
                    </td>
                    <td class="text-xs whitespace-nowrap">{{ formatDateTime(run.updated_at) }}</td>
                  </tr>
                  <tr v-if="!runs.length"><td colspan="8" class="text-center opacity-60">{{ tr('暂无运行记录') }}</td></tr>
                </tbody>
              </table>
            </div>
            <div v-if="runsTotal > pageSize" class="flex items-center justify-between text-sm">
              <span>{{ tr('第 {0} 页', [runsPage]) }} · {{ tr('共 {0} 个', [runsTotal]) }}</span>
              <div class="join">
                <button type="button" class="btn btn-sm join-item" :disabled="runsLoading || runsPage <= 1" @click="runsPage--; loadRuns()">{{ tr('上一页') }}</button>
                <button type="button" class="btn btn-sm join-item" :disabled="runsLoading || runsPage * pageSize >= runsTotal" @click="runsPage++; loadRuns()">{{ tr('下一页') }}</button>
              </div>
            </div>
          </section>

          <!-- 配置 -->
          <section v-if="tab === 'config' && form" class="card border border-base-300 bg-base-100 p-4 space-y-4">
            <p v-if="!canManage" class="alert alert-info alert-soft text-sm">{{ tr('你可以查看该范围，但没有修改权限。') }}</p>
            <DomainScopeForm v-model="form" :resolvers="resolvers" :wordlists="wordlists" :readonly="!canManage" />
            <div v-if="canManage" class="flex flex-wrap items-end gap-3 rounded-box border border-base-300 p-3">
              <fieldset class="fieldset">
                <legend class="fieldset-legend"><label :for="`${fieldId}-wordlist-name`">{{ tr('上传爆破字典') }}</label></legend>
                <input :id="`${fieldId}-wordlist-name`" v-model="wordlistName" class="input input-bordered input-sm w-56" maxlength="128" :placeholder="tr('字典名称（默认取文件名）')" />
              </fieldset>
              <input ref="wordlistInput" type="file" accept=".txt,text/plain" class="hidden" :aria-label="tr('选择字典文件')" @change="uploadWordlist" />
              <button type="button" class="btn btn-outline btn-sm" :disabled="busy" @click="wordlistInput?.click()"><Upload class="size-4" />{{ tr('选择文件') }}</button>
              <p class="basis-full text-xs opacity-60">{{ tr('每行一个 DNS 标签，最大 20 MiB / 200 万行；含非法行的文件会被整体拒绝。') }}</p>
            </div>
            <div v-if="formErrors.length" class="alert alert-error alert-soft text-sm" role="alert"><ul class="list-disc pl-4"><li v-for="message in formErrors" :key="message">{{ message }}</li></ul></div>
            <div v-if="canManage" class="flex flex-wrap justify-between gap-2">
              <button type="button" class="btn btn-error btn-outline btn-sm" :disabled="busy" @click="remove">{{ tr('删除范围') }}</button>
              <div class="flex gap-2">
                <button type="button" class="btn btn-ghost btn-sm" :disabled="busy" @click="form = scopeToForm(scope); formErrors = []">{{ tr('还原') }}</button>
                <button type="button" class="btn btn-neutral btn-sm" :disabled="busy" @click="save"><span v-if="busy" class="loading loading-spinner loading-xs"></span>{{ tr('保存配置') }}</button>
              </div>
            </div>
          </section>
        </template>

        <dialog ref="importDialog" class="modal">
          <div class="modal-box space-y-3">
            <h3 class="text-lg font-semibold">{{ tr('导入域名') }}</h3>
            <p class="text-sm opacity-70">{{ tr('每行一个域名，单次最多 10000 个。仅保留范围内的域名，来源记为「手动导入」。') }}</p>
            <textarea v-model="importText" class="textarea textarea-bordered h-48 w-full font-mono text-sm" :aria-label="tr('待导入域名')" placeholder="www.example.com"></textarea>
            <div v-if="importResult?.error" class="alert alert-error alert-soft text-sm">{{ importResult.error }}</div>
            <div v-else-if="importResult" class="alert alert-success alert-soft text-sm">{{ tr('提交 {0}，接受 {1}，新增 {2}，忽略 {3}（范围外或被排除）。', [importResult.submitted, importResult.accepted, importResult.new, importResult.rejected]) }}</div>
            <div class="modal-action">
              <button type="button" class="btn btn-ghost" @click="importDialog?.close()">{{ tr('关闭') }}</button>
              <button type="button" class="btn btn-neutral" :disabled="busy || !importText.trim()" @click="importDomains"><span v-if="busy" class="loading loading-spinner loading-xs"></span>{{ tr('导入') }}</button>
            </div>
          </div>
          <form method="dialog" class="modal-backdrop"><button>{{ tr('关闭') }}</button></form>
        </dialog>
      </main>
    </div>
    <div class="drawer-side z-40">
      <label :for="`${fieldId}-drawer`" class="drawer-overlay" :aria-label="tr('关闭')"></label>
      <aside class="min-h-full w-full max-w-md space-y-4 bg-base-100 p-5">
        <div class="flex items-start justify-between gap-2">
          <h2 class="break-all font-mono text-lg font-semibold">{{ detail?.domain }}</h2>
          <button type="button" class="btn btn-ghost btn-sm btn-square" :aria-label="tr('关闭')" @click="drawerOpen = false"><X class="size-4" /></button>
        </div>
        <template v-if="detail">
          <div class="flex flex-wrap gap-2">
            <span class="badge badge-soft" :class="assetStatusBadges[detail.status]">{{ assetStatuses[detail.status] || detail.status }}</span>
            <span class="badge badge-outline">{{ tr('置信度 {0}', [detail.confidence]) }}</span>
            <span v-if="detail.in_authorized_network" class="badge badge-success badge-soft">{{ tr('授权网段内') }}</span>
          </div>
          <p v-if="!detail.detail_allowed && detail.detail_allowed !== undefined" class="alert alert-warning alert-soft text-sm">{{ tr('没有「访问所有资产详情」权限，仅显示列表中的信息。') }}</p>
          <dl class="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-sm">
            <dt class="opacity-60">{{ tr('所属根域') }}</dt><dd class="font-mono">{{ detail.suffix || tr('（网段匹配）') }}</dd>
            <dt class="opacity-60">{{ tr('来源') }}</dt><dd><span v-for="source in detail.sources" :key="source" class="badge badge-outline badge-sm mr-1">{{ assetSources[source] || source }}</span></dd>
            <dt class="opacity-60">{{ tr('扩展深度') }}</dt><dd>{{ detail.depth }}</dd>
            <dt class="opacity-60">{{ tr('解析地址') }}</dt><dd class="font-mono text-xs break-all">{{ (detail.addresses || []).join(', ') || '—' }}</dd>
            <dt class="opacity-60">CNAME</dt><dd class="font-mono text-xs break-all">{{ detail.cname || '—' }}</dd>
            <dt class="opacity-60">{{ tr('首次发现') }}</dt><dd>{{ formatDateTime(detail.first_seen_at) }}</dd>
            <dt class="opacity-60">{{ tr('最近发现') }}</dt><dd>{{ formatDateTime(detail.last_seen_at) }}</dd>
            <dt class="opacity-60">{{ tr('最近解析') }}</dt><dd>{{ detail.last_resolved_at ? formatDateTime(detail.last_resolved_at) : '—' }}</dd>
            <dt class="opacity-60">{{ tr('下次解析') }}</dt><dd>{{ detail.next_resolve_at ? formatDateTime(detail.next_resolve_at) : '—' }}</dd>
            <dt class="opacity-60">{{ tr('最近端口扫描') }}</dt><dd>{{ detail.last_scanned_at ? formatDateTime(detail.last_scanned_at) : '—' }}</dd>
          </dl>
          <div v-if="detailLoading" class="skeleton h-16"></div>
          <div v-else-if="detail.tasks?.length" class="space-y-1">
            <h3 class="text-sm font-semibold">{{ tr('关联扫描任务') }}</h3>
            <ul class="space-y-1 text-xs">
              <li v-for="task in detail.tasks" :key="task.task_id"><router-link class="link" :to="`/task/${task.task_id}`">{{ task.stage === 'dns' ? tr('DNS 解析') : tr('端口扫描') }}</router-link> · {{ jobStatuses[task.status] || task.status }} · {{ formatDateTime(task.created_at) }}</li>
            </ul>
          </div>
          <a v-if="detail.addresses?.length" class="btn btn-sm btn-outline" :href="`/search.html?q=${encodeURIComponent(`domain = &quot;${detail.domain}&quot;`)}`">{{ tr('在资产搜索中查看') }}</a>
        </template>
      </aside>
    </div>
  </div>
</template>
