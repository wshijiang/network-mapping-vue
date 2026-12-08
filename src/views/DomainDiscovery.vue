<script setup>
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Plus, Play, Settings2, Trash2, EllipsisVertical } from '@lucide/vue'
import { tr } from '@/i18n'
import { formatDateTime } from '@/i18n/time.js'
import http from '@/utils/http'
import { useResourceEvents } from '@/composables/useResourceEvents.js'
import { useUnsavedChanges } from '@/composables/useUnsavedChanges'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import EmptyState from '@/components/EmptyState.vue'
import DomainScopeForm from '@/components/DomainScopeForm.vue'
import DomainQuickDiscovery from '@/components/DomainQuickDiscovery.vue'
import DomainDiscoverySettings from './DomainDiscoverySettings.vue'
import { defaultScopeForm, formToPayload, scopeError, scopeModes, validateScopeForm } from '@/utils/domainScope.js'

const route = useRoute(), router = useRouter()
const tab = ref(route.params.domain ? 'quick' : 'scopes')
const isAdmin = inject('isAdmin', ref(false))
const settingsVisited = ref(false)
const discoverySettings = ref(null)
const settingsDirty = ref(false)
const scopes = ref([]), canManage = ref(false), assetsAvailable = ref(true)
const loading = ref(true), error = ref(''), notice = ref(''), busy = ref(false)
const search = ref(''), modeFilter = ref('')
const confirmDialog = ref(null), createDialog = ref(null)
const wizardStep = ref(0), draft = ref(defaultScopeForm()), draftErrors = ref([]), resolvers = ref([])
const requests = new AbortController()
let disposed = false

const steps = [
  { key: 'seeds', get label() { return tr('种子与模式') } },
  { key: 'discovery', get label() { return tr('发现模块') } },
  { key: 'boundary', get label() { return tr('边界与预算') } },
]

const filtered = computed(() => scopes.value.filter(scope => {
  const term = search.value.trim().toLowerCase()
  const haystack = [scope.name, ...(scope.config.domains || []), ...(scope.config.networks || [])].join(' ').toLowerCase()
  return (!term || haystack.includes(term)) && (!modeFilter.value || scope.config.mode === modeFilter.value)
}))
const totals = computed(() => scopes.value.reduce((sum, scope) => ({
  assets: sum.assets + (scope.assets?.total || 0),
  resolved: sum.resolved + (scope.assets?.resolved || 0),
  fresh: sum.fresh + (scope.assets?.new_24h || 0),
}), { assets: 0, resolved: 0, fresh: 0 }))

const modeBadge = { paused: 'badge-ghost', discover: 'badge-info', resolve: 'badge-primary', scan: 'badge-secondary' }

function fail(e) { if (!disposed && e?.code !== 'ERR_CANCELED') error.value = scopeError(e) }

async function load() {
  try {
    const { data } = await http.get('/api/domain-scopes', { signal: requests.signal })
    if (disposed) return
    scopes.value = data.data.scopes
    canManage.value = data.data.can_manage
    assetsAvailable.value = data.data.assets_available
    error.value = ''
  } catch (e) { fail(e) } finally { if (!disposed) loading.value = false }
}

async function loadResolvers() {
  try {
    const { data } = await http.get('/api/dns/resolvers', { signal: requests.signal })
    resolvers.value = Array.isArray(data?.data) ? data.data : []
  } catch { resolvers.value = [] }
}

function openCreate() {
  draft.value = defaultScopeForm()
  draftErrors.value = []
  wizardStep.value = 0
  loadResolvers()
  createDialog.value?.showModal()
}

function next() {
  draftErrors.value = []
  if (wizardStep.value === 0 && !draft.value.name.trim()) { draftErrors.value = [tr('名称长度须为 1～128 个字符')]; return }
  wizardStep.value = Math.min(wizardStep.value + 1, steps.length - 1)
}

async function create() {
  draftErrors.value = validateScopeForm(draft.value)
  if (draftErrors.value.length || busy.value) return
  busy.value = true
  try {
    const { data } = await http.post('/api/domain-scopes', formToPayload(draft.value), { signal: requests.signal })
    createDialog.value?.close()
    router.push(`/domain-discovery/scopes/${data.data.id}`)
  } catch (e) { draftErrors.value = [scopeError(e)] } finally { busy.value = false }
}

async function runNow(scope) {
  busy.value = true; notice.value = ''; error.value = ''
  try {
    const { data } = await http.post(`/api/domain-scopes/${scope.id}/runs`, {}, { signal: requests.signal })
    notice.value = tr('已提交「{0}」的 {1} 个发现作业。', [scope.name, data.data.jobs.length])
  } catch (e) { fail(e) } finally { busy.value = false }
}

async function remove(scope) {
  if (!await confirmDialog.value.ask({ message: tr('删除范围「{0}」后将停止自动运行，并清除其域名资产。确定删除？', [scope.name]), confirmText: tr('删除'), danger: true })) return
  busy.value = true
  try {
    await http.delete(`/api/domain-scopes/${scope.id}`, { signal: requests.signal })
    await load()
  } catch (e) { fail(e) } finally { busy.value = false }
}

function seedSummary(scope) {
  const items = [...(scope.config.domains || []), ...(scope.config.networks || [])]
  return { first: items.slice(0, 2).join('、'), more: Math.max(0, items.length - 2) }
}

function openSettings() {
  settingsVisited.value = true
  tab.value = 'settings'
}

watch(() => route.params.domain, domain => { if (domain) tab.value = 'quick' })
watch(isAdmin, value => {
  if (value) return
  if (tab.value === 'settings') tab.value = 'scopes'
  settingsVisited.value = false
  settingsDirty.value = false
})
useUnsavedChanges(settingsDirty, () => discoverySettings.value?.save(), confirmDialog)
useResourceEvents('/api/domain-scopes/events', load)
onMounted(load)
onBeforeUnmount(() => { disposed = true; requests.abort() })
</script>

<template>
  <main class="page-shell space-y-5">
    <ConfirmDialog ref="confirmDialog" />
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 class="page-title">{{ tr('域名发现') }}</h1>
        <p class="mt-2 text-sm opacity-65">{{ tr('按范围持续发现域名资产：多来源发现、自动解析、授权网段内端口扫描，结果可检索。') }}</p>
      </div>
      <button v-if="canManage && tab === 'scopes'" type="button" class="btn btn-neutral btn-sm" @click="openCreate"><Plus class="size-4" />{{ tr('新建范围') }}</button>
    </div>

    <div role="tablist" class="tabs tabs-border">
      <button type="button" role="tab" class="tab" :class="{ 'tab-active': tab === 'scopes' }" :aria-selected="tab === 'scopes'" @click="tab = 'scopes'">{{ tr('发现范围') }}</button>
      <button v-if="canManage" type="button" role="tab" class="tab" :class="{ 'tab-active': tab === 'quick' }" :aria-selected="tab === 'quick'" @click="tab = 'quick'">{{ tr('快速查询') }}</button>
      <button v-if="isAdmin" id="domain-discovery-settings-tab" type="button" role="tab" class="tab" :class="{ 'tab-active': tab === 'settings' }" :aria-selected="tab === 'settings'" aria-controls="domain-discovery-settings" @click="openSettings">{{ tr('设置') }}</button>
    </div>

    <DomainQuickDiscovery v-if="tab === 'quick'" />

    <template v-else-if="tab === 'scopes'">
      <div v-if="error" class="alert alert-error alert-soft" role="alert">{{ error }}</div>
      <div v-if="notice" class="alert alert-info alert-soft" role="status">{{ notice }}</div>
      <div v-if="!assetsAvailable && scopes.length" class="alert alert-warning alert-soft text-sm" role="status">{{ tr('域名资产存储（Elasticsearch）暂不可用，资产数量无法显示。') }}</div>

      <div class="stats stats-vertical w-full border border-base-300 bg-base-100 sm:stats-horizontal">
        <div class="stat"><div class="stat-title">{{ tr('发现范围') }}</div><div class="stat-value text-2xl">{{ scopes.length }}</div><div class="stat-desc">{{ tr('{0} 个启用', [scopes.filter(s => s.enabled).length]) }}</div></div>
        <div class="stat"><div class="stat-title">{{ tr('域名资产') }}</div><div class="stat-value text-2xl">{{ totals.assets.toLocaleString() }}</div><div class="stat-desc">{{ tr('{0} 个已解析', [totals.resolved.toLocaleString()]) }}</div></div>
        <div class="stat"><div class="stat-title">{{ tr('24 小时新增') }}</div><div class="stat-value text-2xl text-success">{{ totals.fresh.toLocaleString() }}</div></div>
      </div>

      <section class="card border border-base-300 bg-base-100 p-4 space-y-3">
        <div class="flex flex-wrap items-center gap-3">
          <input v-model="search" class="input input-bordered input-sm w-64 max-w-full" :aria-label="tr('搜索范围')" :placeholder="tr('搜索名称、根域或网段')" />
          <select v-model="modeFilter" class="select select-bordered select-sm w-auto" :aria-label="tr('按运行模式筛选')">
            <option value="">{{ tr('全部模式') }}</option>
            <option v-for="(label, key) in scopeModes" :key="key" :value="key">{{ label }}</option>
          </select>
        </div>
        <div v-if="loading" class="skeleton h-32" role="status" :aria-label="tr('加载中')"></div>
        <EmptyState v-else-if="!scopes.length" :title="tr('还没有发现范围')" :message="canManage ? tr('新建一个范围，填入根域或网段即可开始持续发现。') : tr('暂无可查看的发现范围。')" />
        <div v-else class="overflow-x-auto">
          <table class="table table-sm table-zebra">
            <thead><tr><th>{{ tr('名称') }}</th><th>{{ tr('种子') }}</th><th>{{ tr('模式') }}</th><th class="text-right">{{ tr('域名资产') }}</th><th class="text-right">{{ tr('24 小时新增') }}</th><th>{{ tr('更新时间') }}</th><th><span class="sr-only">{{ tr('操作') }}</span></th></tr></thead>
            <tbody>
              <tr v-for="scope in filtered" :key="scope.id">
                <td>
                  <router-link class="link link-hover font-medium" :to="`/domain-discovery/scopes/${scope.id}`">{{ scope.name }}</router-link>
                  <span v-if="!scope.enabled" class="badge badge-ghost badge-sm ml-2">{{ tr('已停用') }}</span>
                  <span v-if="scope.legacy" class="badge badge-outline badge-sm ml-2">{{ tr('迁移') }}</span>
                  <div v-if="scope.owner" class="text-xs opacity-50">{{ scope.owner }}</div>
                </td>
                <td class="font-mono text-xs">{{ seedSummary(scope).first }}<span v-if="seedSummary(scope).more" class="opacity-60"> +{{ seedSummary(scope).more }}</span></td>
                <td><span class="badge badge-sm badge-soft" :class="modeBadge[scope.config.mode]">{{ scopeModes[scope.config.mode] }}</span></td>
                <td class="text-right tabular-nums">{{ scope.assets ? scope.assets.total.toLocaleString() : '—' }}<div v-if="scope.assets" class="text-xs opacity-60">{{ tr('{0} 已解析', [scope.assets.resolved.toLocaleString()]) }}</div></td>
                <td class="text-right tabular-nums"><span :class="{ 'text-success': scope.assets?.new_24h }">{{ scope.assets ? `+${scope.assets.new_24h}` : '—' }}</span></td>
                <td class="text-xs whitespace-nowrap">{{ formatDateTime(scope.updated_at) }}</td>
                <td class="text-right">
                  <div v-if="canManage" class="dropdown dropdown-end">
                    <button type="button" tabindex="0" class="btn btn-ghost btn-xs btn-square" :aria-label="tr('{0}的操作', [scope.name])"><EllipsisVertical class="size-4" /></button>
                    <ul tabindex="0" class="dropdown-content menu z-10 w-40 rounded-box border border-base-300 bg-base-100 p-1 shadow">
                      <li><button type="button" :disabled="busy || !scope.enabled || scope.config.mode === 'paused'" @click="runNow(scope)"><Play class="size-4" />{{ tr('立即运行') }}</button></li>
                      <li><router-link :to="{ path: `/domain-discovery/scopes/${scope.id}`, query: { tab: 'config' } }"><Settings2 class="size-4" />{{ tr('配置') }}</router-link></li>
                      <li><button type="button" class="text-error" :disabled="busy" @click="remove(scope)"><Trash2 class="size-4" />{{ tr('删除') }}</button></li>
                    </ul>
                  </div>
                </td>
              </tr>
              <tr v-if="!filtered.length"><td colspan="7" class="text-center opacity-60">{{ tr('没有匹配的范围') }}</td></tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>

    <DomainDiscoverySettings
      v-if="isAdmin && settingsVisited"
      v-show="tab === 'settings'"
      id="domain-discovery-settings"
      ref="discoverySettings"
      role="tabpanel"
      aria-labelledby="domain-discovery-settings-tab"
      @dirty="settingsDirty = $event"
    />

    <dialog ref="createDialog" class="modal">
      <div class="modal-box max-w-4xl space-y-4">
        <h3 class="text-lg font-semibold">{{ tr('新建发现范围') }}</h3>
        <ul class="steps w-full">
          <li v-for="(step, index) in steps" :key="step.key" class="step" :class="{ 'step-neutral': index <= wizardStep }">{{ step.label }}</li>
        </ul>
        <DomainScopeForm v-model="draft" :resolvers="resolvers" :step="steps[wizardStep].key" />
        <div v-if="draftErrors.length" class="alert alert-error alert-soft text-sm" role="alert"><ul class="list-disc pl-4"><li v-for="message in draftErrors" :key="message">{{ message }}</li></ul></div>
        <div class="modal-action">
          <button type="button" class="btn btn-ghost" @click="createDialog?.close()">{{ tr('取消') }}</button>
          <button v-if="wizardStep > 0" type="button" class="btn" @click="wizardStep--">{{ tr('上一步') }}</button>
          <button v-if="wizardStep < steps.length - 1" type="button" class="btn btn-neutral" @click="next">{{ tr('下一步') }}</button>
          <button v-else type="button" class="btn btn-neutral" :disabled="busy" @click="create"><span v-if="busy" class="loading loading-spinner loading-xs"></span>{{ tr('创建范围') }}</button>
        </div>
      </div>
      <form method="dialog" class="modal-backdrop"><button>{{ tr('关闭') }}</button></form>
    </dialog>
  </main>
</template>
