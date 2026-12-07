<script setup>
import { tr, uiText } from './i18n/index.js'

import SearchResultsTable from '@/components/SearchResultsTable.vue'
import SearchExportDialog from '@/components/SearchExportDialog.vue'
import SearchStatisticsPanel from '@/components/SearchStatisticsPanel.vue'
import SearchResultSummary from '@/components/SearchResultSummary.vue'
import SearchDomainAssets from '@/components/SearchDomainAssets.vue'
import { formatDateTime as formatSystemDateTime } from './i18n/time.js'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, watch } from 'vue'
import ThemeToggle from '@/components/ThemeToggle.vue'
import http from './utils/http'
import { useResourceEvents } from './composables/useResourceEvents.js'
import { federationMessage, isRunActive } from './utils/federation.js'
import { getSearchSyntaxHint, searchOperatorDescription, searchOperatorExamples } from './utils/searchSyntax.js'
import { searchFieldDescription, searchFields } from './utils/searchFields.js'
import { buildSearchValueSuggestions, quoteSearchValue, searchObservationField, supportsSearchValues } from './utils/searchValues.js'

const STORAGE_KEY = 'network_mapping_search_history'
const SEARCH_MODE_KEY = 'network_mapping_search_mode'
const MAX_HISTORY = 12
const PAGE_SIZE = 50
const MAX_RESULT_WINDOW = 10000

const searchParams = new URLSearchParams(window.location.search)
const initialQuery = searchParams.get('q')?.trim() || ''
const searchInput = ref(initialQuery)
const searchHistory = ref([])
const showSearchCard = ref(false)
const manualValueTarget = ref(null)
const tagCatalog = ref([])
const observedValueCatalog = shallowReactive(new Map())
const observedValuesController = new AbortController()
const manualValueHint = computed(() => {
  const target = manualValueTarget.value
  if (!target || searchMode.value === 'domains') return null
  const hint = getSearchSyntaxHint(searchInput.value, { includeValuePrefixes: true })
  const context = hint?.valueContext
  return context?.field === target.field && context.start === target.start ? hint : null
})
// Domain-asset mode uses its own field set, so the endpoint-oriented hints stay off.
const syntaxHint = computed(() => searchMode.value === 'domains' ? null : getSearchSyntaxHint(searchInput.value))
const automaticValueHint = computed(() => {
  if (searchMode.value === 'domains') return null
  if (syntaxHint.value?.valueContext) return syntaxHint.value
  const hint = getSearchSyntaxHint(searchInput.value, { includeValuePrefixes: true })
  const context = hint?.valueContext
  return context?.prefix && !context.quote && supportsSearchValues(context.field) ? hint : null
})
const valueHint = computed(() => manualValueHint.value ?? automaticValueHint.value)
const observedValueField = computed(() => searchObservationField(valueHint.value?.valueContext?.field))
const valueSuggestions = computed(() => buildSearchValueSuggestions(
  searchInput.value,
  valueHint.value?.valueContext,
  observedValueCatalog.get(observedValueField.value)?.values ?? [],
  tagCatalog.value,
  { suppressOnExactMatch: !manualValueHint.value && !syntaxHint.value?.valueContext },
))
const searchSyntaxHint = computed(() => manualValueHint.value ?? syntaxHint.value ?? (valueSuggestions.value.length ? valueHint.value : null))
const syntaxSuggestions = computed(() => {
  const values = valueSuggestions.value
  const valueContext = valueHint.value?.valueContext
  const syntaxContext = searchSyntaxHint.value?.valueContext
  const syntax = searchSyntaxHint.value?.suggestions ?? []
  const valueDescription = describeSearchField(valueContext?.field, valueContext?.operator)
  const valueOptions = values.map((suggestion) => ({ ...suggestion, description: valueDescription }))
  const syntaxOptions = syntax
    .filter((suggestion) => !values.some((value) => value.value === suggestion.value))
    .map((suggestion) => ({
      ...suggestion,
      description: describeSearchField(suggestion.field ?? syntaxContext?.field ?? suggestion.text, suggestion.operator ?? syntaxContext?.operator),
    }))
  return [...valueOptions, ...syntaxOptions]
})
const showSyntaxSuggestions = computed(() => showSearchCard.value && syntaxSuggestions.value.length > 0)
const syntaxListId = 'search-syntax-suggestions'
const syntaxListRef = ref(null)
const activeSuggestion = ref(-1)
const searchBoxRef = ref(null)
const searchInputRef = ref(null)
const loading = ref(false)
const exportDialogRef = ref(null)
const exportNotice = ref(null)
const errorMessage = ref('')
const errorSpan = ref(null)
const searchResult = ref(null)
const currentAccess = ref(null)
const searchMode = ref(loadSearchMode())
const statisticsGroup = ref('service')
const statisticsResult = ref(null)
const activeSearch = ref(null)
const offset = ref(0)
const sortField = ref('last_seen')
const sortOrder = ref('desc')
const syntaxDialogRef = ref(null)
const autoGeneration = ref(null)
const federation = ref(null)
const domainRun = ref(0)
watch([searchInput, showSearchCard], () => { activeSuggestion.value = -1 }, { flush: 'sync' })
watch(showSearchCard, (shown) => { if (!shown) manualValueTarget.value = null }, { flush: 'sync' })
watch(manualValueHint, (hint) => { if (!hint) manualValueTarget.value = null })
watch(() => showSearchCard.value ? observedValueField.value : null, (field) => {
  if (field) loadObservedValues(field)
})
watch(syntaxSuggestions, (suggestions, previous) => {
  const selected = previous[activeSuggestion.value]
  if (selected) activeSuggestion.value = suggestions.findIndex((suggestion) => suggestion.value === selected.value)
})
let searchSequence = 0
let searchRequest = null
watch(searchMode, (mode) => {
  resetSearch()
  try {
    if (mode === 'statistics' || mode === 'domains') localStorage.setItem(SEARCH_MODE_KEY, mode)
    else localStorage.removeItem(SEARCH_MODE_KEY)
  } catch { /* Keep the current choice usable without storage. */ }
}, { flush: 'sync' })
const federationText = computed(() => {
  const current = federation.value
  if (!current) return ''
  if (current.status === 'completed') {
    if (!Number.isFinite(current.merged_new)) return tr('联测完成，请刷新查看结果')
    return current.merged_new > 0
      ? tr('联测完成，新增 {0} 个端点', [current.merged_new])
      : tr('联测完成，无新增端点')
  }
  return tr(federationMessage(current))
})

useResourceEvents(() => {
  const current = federation.value
  return current?.run_id && (isRunActive(current.status) || current.status === 'timeout')
    ? `/api/federation/runs/${current.run_id}/events` : null
}, async () => {
  const current = federation.value, sequence = searchSequence
  if (!current?.run_id) return
  const response = await http.get(`/api/federation/runs/${current.run_id}`)
  if (sequence !== searchSequence || federation.value?.run_id !== current.run_id) return
  const run = response.data?.data
  if (run) federation.value = { ...current, status: run.status, merged_new: null }
})

const examples = [
  'ip IN 192.168.1.0/24 AND port IN (80, 443)',
  'service = "https" AND banner ~ "nginx"',
  'tech = "jquery@3.7.1"',
  'os.family = "windows" AND os.confidence = "medium"',
  'service = "smtps" AND tls.self_signed = true',
  'tls.not_after < "2026-10-01T00:00:00Z"',
  'domain = "www.example.com" AND port = 443',
  'domain.suffix = "example.com" AND port = 443',
  'tag = "生产环境" AND NOT tag.kind = malicious',
  'tag.category = "运行环境" AND tag = "生产环境"',
  'has_endpoint(port = 80) AND has_endpoint(port = 443)',
  'icon_md5 = "22eeab765346f14faf564a4709f98548"',
  'js_name ~ "jquery" AND port = 443',
]

const supportedSyntax = tr("支持域名、AND、OR、NOT、括号、IN、标签及资产服务组合条件")
const domainSyntax = tr('直接输入关键词，或 domain.suffix = "example.com" AND status = resolved')
const visibleTags = computed(() => tagCatalog.value.slice(0, 10))

function openSyntaxDialog() {
  syntaxDialogRef.value?.showModal()
}

function closeSyntaxDialog() {
  syntaxDialogRef.value?.close()
}

function loadSearchMode() {
  // Links with a query use the endpoint search dataset.
  if (initialQuery) return 'mapping'
  try {
    const saved = localStorage.getItem(SEARCH_MODE_KEY)
    if (saved === 'statistics' || saved === 'domains') return saved
  } catch { /* Use the default when storage is unavailable. */ }
  return 'mapping'
}

function loadHistory() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    searchHistory.value = Array.isArray(parsed)
      ? parsed.map((item) => typeof item === 'string' ? { keyword: item } : item).filter((item) => item.keyword)
      : []
  } catch {
    searchHistory.value = []
  }
}

function saveHistory() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(searchHistory.value))
}

function pushHistory(keyword, type) {
  searchHistory.value = [{ keyword, type }, ...searchHistory.value.filter((item) => item.keyword !== keyword)].slice(0, MAX_HISTORY)
  saveHistory()
}

function clearHistory() {
  searchHistory.value = []
  saveHistory()
}

function pickHistory(item) {
  searchInput.value = item.keyword
  showSearchCard.value = false
  doSearch()
}

function describeSearchField(field, operator) {
  const description = searchFieldDescription(field)
  if (!description) return ''
  const name = tr(description)
  const format = searchOperatorDescription(operator)
  return format ? tr(format, [name]) : name
}

async function fillSuggestion(suggestion) {
  manualValueTarget.value = null
  searchInput.value = suggestion.value
  await nextTick()
  searchInputRef.value?.focus()
  searchInputRef.value?.setSelectionRange(suggestion.value.length, suggestion.value.length)
}

function onSearchKeydown(event) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape') {
    showSearchCard.value = false
    return
  }
  const atEnd = event.target.selectionStart === searchInput.value.length && event.target.selectionEnd === searchInput.value.length
  if (atEnd && event.code === 'Space' && event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
    const context = getSearchSyntaxHint(searchInput.value, { includeValuePrefixes: true })?.valueContext
    if (context && supportsSearchValues(context.field)) {
      event.preventDefault()
      showSearchCard.value = true
      manualValueTarget.value = { field: context.field, start: context.start }
    }
    return
  }
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return

  const count = syntaxSuggestions.value.length
  if (atEnd && count && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault()
    showSearchCard.value = true
    const step = event.key === 'ArrowDown' ? 1 : -1
    const current = activeSuggestion.value
    if (current < 0) activeSuggestion.value = step > 0 ? 0 : count - 1
    else activeSuggestion.value = (current + step + count) % count
    nextTick(() => syntaxListRef.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }))
    return
  }

  if (event.repeat && event.key === 'Enter') return
  const selected = syntaxSuggestions.value[activeSuggestion.value]
  if (atEnd && showSyntaxSuggestions.value && selected && (event.key === 'ArrowRight' || event.key === 'Enter')) {
    event.preventDefault()
    fillSuggestion(selected)
  } else if (event.key === 'Enter') {
    doSearch()
  }
}

async function runSearch(nextOffset = 0, generateIfNeeded = false) {
  if (!activeSearch.value) return
  searchRequest?.abort()
  const request = new AbortController()
  searchRequest = request
  const sequence = ++searchSequence
  const isStatistics = searchMode.value === 'statistics'
  loading.value = true
  errorMessage.value = ''
  errorSpan.value = null
  if (isStatistics) statisticsResult.value = null
  try {
    const { query } = activeSearch.value
    if (isStatistics) {
      const response = await http.post('/api/search/statistics', {
        query,
        group_by: statisticsGroup.value,
      }, { signal: request.signal })
      if (!Array.isArray(response.data?.data?.buckets)) throw new Error('Invalid search statistics response')
      if (sequence === searchSequence) statisticsResult.value = response.data
      return
    }
    const response = await http.post('/api/search/v2', {
      query,
      limit: PAGE_SIZE,
      offset: nextOffset,
      sort_field: sortField.value,
      sort_order: sortOrder.value,
      generate_if_needed: generateIfNeeded,
    }, { signal: request.signal })
    if (sequence !== searchSequence) return
    if (generateIfNeeded) autoGeneration.value = response.data.auto_generation || null
    searchResult.value = response.data
    offset.value = nextOffset
    federation.value = response.data.federation || null
  } catch (error) {
    if (sequence !== searchSequence) return
    searchResult.value = null
    errorMessage.value = error.response?.data?.message
      || (isStatistics ? '搜索统计暂不可用，请稍后重试。' : '搜索失败，请稍后重试。')
    errorSpan.value = error.response?.data?.span || null
    if (errorSpan.value) {
      await nextTick()
      if (sequence !== searchSequence) return
      searchInputRef.value?.focus()
      searchInputRef.value?.setSelectionRange(errorSpan.value.start, errorSpan.value.end)
    }
  } finally {
    if (sequence === searchSequence) {
      loading.value = false
      searchRequest = null
    }
  }
}

function resetSearch() {
  ++searchSequence
  searchRequest?.abort()
  searchRequest = null
  loading.value = false
  showSearchCard.value = false
  activeSearch.value = null
  autoGeneration.value = null
  federation.value = null
  exportNotice.value = null
  searchResult.value = null
  statisticsResult.value = null
  errorMessage.value = ''
  errorSpan.value = null
}

function doSearch({ generateIfNeeded = true } = {}) {
  const query = searchInput.value.trim()
  if (!query) {
    resetSearch()
    errorMessage.value = '请输入搜索内容'
    return
  }
  activeSearch.value = { type: 'advanced', query }
  pushHistory(query, 'advanced')
  showSearchCard.value = false
  autoGeneration.value = null
  federation.value = null
  if (searchMode.value === 'domains') {
    errorMessage.value = ''
    errorSpan.value = null
    domainRun.value++
    return
  }
  runSearch(0, generateIfNeeded && searchMode.value === 'mapping')
}

function changeStatisticsGroup(group) {
  statisticsGroup.value = group
  runSearch()
}

function useExample(query) {
  searchInput.value = query
  showSearchCard.value = false
  searchInputRef.value?.focus()
}

function appendTag(tag) {
  const clause = `tag = ${quoteSearchValue(tag.name)}`
  const current = searchInput.value.trim()
  searchInput.value = current ? `${current} AND ${clause}` : clause
  showSearchCard.value = false
  searchInputRef.value?.focus()
}

async function loadTags() {
  try {
    const response = await http.get('/api/tags')
    tagCatalog.value = response.data?.data?.items || []
  } catch {
    tagCatalog.value = []
  }
}

async function loadObservedValues(field) {
  const previous = observedValueCatalog.get(field)
  if (previous?.loading || previous?.nextRequestAt > Date.now()) return
  observedValueCatalog.set(field, { values: previous?.values ?? [], loading: true })
  try {
    const { data } = await http.get('/api/search/values', {
      params: { field },
      timeout: 1500,
      signal: observedValuesController.signal,
    })
    if (!Array.isArray(data?.values) || !Number.isFinite(data.retry_after_ms)) throw new Error('Invalid search values response')
    const values = data.values.filter((value) => typeof value === 'string')
    const retryAfter = Math.min(Math.max(data.retry_after_ms, 1000), 120_000)
    observedValueCatalog.set(field, { values, nextRequestAt: Date.now() + retryAfter })
  } catch {
    observedValueCatalog.set(field, { values: [], nextRequestAt: Date.now() + 60_000 })
  }
}

function previousPage() {
  runSearch(Math.max(0, offset.value - PAGE_SIZE))
}

function nextPage() {
  if (searchResult.value && offset.value + PAGE_SIZE < Math.min(searchResult.value.total, MAX_RESULT_WINDOW)) runSearch(offset.value + PAGE_SIZE)
}

function changeSortField() {
  sortOrder.value = ['last_seen', 'first_seen'].includes(sortField.value) ? 'desc' : 'asc'
  runSearch(0)
}

function formatTime(timestamp) {
  if (!timestamp) return '-'
  return formatSystemDateTime(new Date(timestamp))
}

function openExportDialog() {
  if (!searchResult.value || !activeSearch.value) return
  exportNotice.value = null
  exportDialogRef.value?.open({
    query: activeSearch.value.query,
    page: { offset: offset.value, limit: PAGE_SIZE, count: searchResult.value.items.length },
    sortField: sortField.value,
    sortOrder: sortOrder.value,
  })
}

function onExportSubmitted(task) {
  exportNotice.value = task
}

function onDocumentClick(event) {
  if (searchBoxRef.value && !searchBoxRef.value.contains(event.target)) showSearchCard.value = false
}

onMounted(() => {
  loadHistory()
  loadTags()
  http.get('/api/access').then(response => { currentAccess.value = response.data?.data || null }).catch(() => {})
  document.addEventListener('mousedown', onDocumentClick)
  // 深链接：/search.html?q=<语句>（favicon「按此图标搜索」等入口使用）。
  if (initialQuery) doSearch({ generateIfNeeded: searchParams.get('generate') !== '0' })
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentClick)
  resetSearch()
  observedValuesController.abort()
})
</script>

<template>
  <nav class="absolute top-0 right-0 flex flex-wrap items-center justify-end gap-3 px-4 py-5 sm:gap-5 sm:px-8">
    <LanguageSelect />
          <ThemeToggle />
    <a class="link" target="_blank" href="/">{{ tr("仪表盘") }}</a>
    <a class="link" target="_blank" rel="noopener noreferrer" href="https://docs.abdc.world/s/SEARCH_SYNTAX/">{{ tr("搜索文档") }}</a>
  </nav>

  <main class="bg-base-200 min-h-screen px-4 py-24">
    <div class="mx-auto w-full max-w-[1600px]">
      <h1 class="mb-5 text-center text-3xl font-semibold md:text-4xl">Network-Mapping Search</h1>

      <div ref="searchBoxRef" class="relative mx-auto max-w-2xl">
        <div class="join w-full">
          <label class="input join-item w-full">
            <svg class="h-[1em] opacity-50" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2.5" /><path d="m20 20-3.5-3.5" fill="none" stroke="currentColor" stroke-width="2.5" /></svg>
            <input
              ref="searchInputRef"
              v-model="searchInput"
              type="text"
              role="combobox"
              class="grow font-mono"
              :placeholder="searchMode === 'domains' ? domainSyntax : supportedSyntax"
              :aria-label="tr('搜索')"
              aria-autocomplete="list"
              aria-keyshortcuts="Control+Space"
              :aria-expanded="showSyntaxSuggestions"
              :aria-controls="showSyntaxSuggestions ? syntaxListId : undefined"
              :aria-activedescendant="showSyntaxSuggestions && activeSuggestion >= 0 ? `${syntaxListId}-${activeSuggestion}` : undefined"
              :autofocus="!initialQuery"
              @focus="showSearchCard = true"
              @click="showSearchCard = true"
              @input="showSearchCard = true"
              @keydown="onSearchKeydown"
            />
          </label>
          <button class="btn btn-neutral join-item px-6" :disabled="loading" @click="doSearch">
            {{ searchMode === 'statistics' ? (loading ? tr('统计中') : tr('开始统计')) : (loading ? tr('搜索中') : tr('搜索')) }}
          </button>
        </div>
        <div class="mt-2 flex items-center justify-between gap-3 text-xs opacity-60">
          <span>{{ supportedSyntax }}</span>
          <button type="button" class="link link-hover shrink-0" @click="openSyntaxDialog">{{ tr("搜索语法说明") }}</button>
        </div>

        <!-- <div class="mt-3 flex flex-wrap gap-2">
          <button v-for="example in examples" :key="example" type="button" class="btn btn-ghost btn-xs h-auto min-h-7 max-w-full justify-start font-mono font-normal" :title="example" @click="useExample(example)">
            <span class="truncate">{{ example }}</span>
          </button>
        </div> -->

        <div class="mt-3 flex items-center gap-3 text-xs">
          <div class="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-1">
            <template v-if="visibleTags.length">
              <span class="shrink-0 opacity-60">{{ tr('标签：') }}</span>
              <button v-for="tag in visibleTags" :key="tag.id" type="button" class="badge badge-outline shrink-0 cursor-pointer" :title="tr('添加标签条件：{0}', [tag.name])" @click="appendTag(tag)">{{ tag.name }}</button>
            </template>
          </div>
          <div role="radiogroup" :aria-label="tr('搜索模式')" class="flex shrink-0 items-center gap-3">
            <label class="flex cursor-pointer items-center gap-1 whitespace-nowrap">
              <input v-model="searchMode" class="radio radio-xs" name="search-mode" type="radio" value="mapping" />
              {{ tr('测绘') }}
            </label>
            <label class="flex cursor-pointer items-center gap-1 whitespace-nowrap">
              <input v-model="searchMode" class="radio radio-xs" name="search-mode" type="radio" value="statistics" />
              {{ tr('统计') }}
            </label>
            <label class="flex cursor-pointer items-center gap-1 whitespace-nowrap">
              <input v-model="searchMode" class="radio radio-xs" name="search-mode" type="radio" value="domains" />
              {{ tr('域名资产') }}
            </label>
          </div>
        </div>

        <div v-if="showSearchCard" class="absolute z-20 mt-2 w-full rounded-xl border border-base-300 bg-base-100 shadow-lg">
          <div v-if="searchSyntaxHint">
            <p role="status" class="px-4 py-3 text-sm font-medium">{{ tr(valueSuggestions.length ? '字段值推荐' : searchSyntaxHint.message) }}</p>
            <template v-if="showSyntaxSuggestions">
              <ul :id="syntaxListId" ref="syntaxListRef" role="listbox" :aria-label="tr('搜索语法提示')" class="max-h-64 overflow-y-auto border-y border-base-300 p-2">
                <li
                  v-for="(suggestion, index) in syntaxSuggestions"
                  :id="`${syntaxListId}-${index}`"
                  :key="suggestion.value"
                  role="option"
                  :aria-selected="activeSuggestion === index"
                  class="flex cursor-pointer items-baseline justify-between gap-3 rounded-lg px-3 py-2 font-mono text-sm"
                  :class="activeSuggestion === index ? 'bg-primary/10' : 'hover:bg-base-200'"
                  @mousedown.prevent
                  @click="fillSuggestion(suggestion)"
                >
                  <span class="min-w-0 whitespace-pre-wrap wrap-anywhere"><span v-if="suggestion.matchLength" class="font-semibold text-primary">{{ suggestion.text.slice(0, suggestion.matchLength) }}</span>{{ suggestion.text.slice(suggestion.matchLength) }}</span>
                  <span v-if="suggestion.observed || suggestion.description" class="flex max-w-1/2 shrink-0 flex-wrap justify-end gap-x-2 text-right font-sans text-xs text-base-content/60">
                    <span v-if="suggestion.observed">{{ tr('已观测') }}</span>
                    <span v-if="suggestion.description">{{ suggestion.description }}</span>
                  </span>
                </li>
              </ul>
              <p class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs">
                <span class="inline-flex items-center gap-1">
                  <kbd class="kbd kbd-xs">↑</kbd>
                  <kbd class="kbd kbd-xs">↓</kbd>
                  <span class="text-base-content/60">{{ tr('选择') }}</span>
                </span>
                <span class="inline-flex items-center gap-1">
                  <kbd class="kbd kbd-xs">→</kbd>
                  <span class="text-base-content/60">{{ tr('或') }}</span>
                  <kbd class="kbd kbd-xs">Enter</kbd>
                  <span class="text-base-content/60">{{ tr('填入') }}</span>
                </span>
              </p>
            </template>
          </div>
          <template v-else>
            <div class="flex items-center justify-between border-b border-base-300 px-4 py-3"><span class="text-sm font-medium">{{ tr("搜索历史") }}</span><button class="btn btn-ghost btn-xs" @click="clearHistory">{{ tr("清空") }}</button></div>
            <div v-if="searchHistory.length === 0" class="px-4 py-6 text-center text-sm opacity-60">{{ tr("暂无搜索历史") }}</div>
            <ul v-else class="max-h-64 overflow-y-auto p-2"><li v-for="item in searchHistory" :key="item.keyword"><button class="btn btn-ghost w-full justify-start rounded-lg" @click="pickHistory(item)">{{ item.keyword }}</button></li></ul>
          </template>
        </div>
      </div>

      <div v-if="errorMessage" role="alert" class="alert alert-error mx-auto mt-6 max-w-2xl">
        <span>{{ uiText(errorMessage) }}<span v-if="errorSpan">{{ tr("（位置") }} {{ errorSpan.start + 1 }}）</span></span>
      </div>

      <div v-if="federationText" role="status" class="alert alert-info alert-soft mx-auto mt-3 max-w-2xl text-sm">
        <span>{{ federationText }}</span>
        <button v-if="['completed', 'partial'].includes(federation.status)" type="button" class="btn btn-outline btn-xs" @click="runSearch(offset)">{{ tr("刷新结果") }}</button>
        <a v-if="federation.run_id" href="/data/federation" class="link whitespace-nowrap">{{ tr("联测记录") }}</a>
      </div>

      <div v-if="exportNotice" role="status" class="alert alert-success alert-soft mx-auto mt-3 max-w-2xl text-sm">
        <span>{{ tr("导出任务已创建，后台执行中。") }}</span>
        <router-link class="link whitespace-nowrap" to="/data/export">{{ tr("前往数据管理 · 导出下载") }}</router-link>
      </div>

      <SearchStatisticsPanel
        v-if="searchMode === 'statistics' && activeSearch"
        :query="activeSearch.query"
        :group="statisticsGroup"
        :result="statisticsResult"
        :loading="loading"
        @update:group="changeStatisticsGroup"
      />

      <SearchDomainAssets v-if="searchMode === 'domains' && activeSearch" :query="activeSearch.query" :run="domainRun" />

      <p v-if="searchResult && currentAccess?.search_all_data && !currentAccess?.read_all_assets" class="alert alert-info mt-6" role="status">{{ tr('搜索包含所有测绘数据，但您未获授权查看所有资产详情；部分详情和图标可能无法访问。') }}</p>

      <section v-if="searchResult" class="mt-10 rounded-xl border border-base-300 bg-base-100 p-4 shadow-sm">
        <div class="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-lg font-semibold">{{ tr("组合搜索结果") }}</h2>
          <div class="flex min-w-0 flex-wrap items-center gap-3">
            <SearchResultSummary :query="searchResult.query" :total="searchResult.total" :result="searchResult" />
            <div role="group" :aria-label="tr('排序')" class="flex max-w-full items-center gap-1 text-sm">
              <span class="shrink-0 whitespace-nowrap">{{ tr('排序') }}</span>
              <select v-model="sortField" class="select select-bordered select-sm w-auto min-w-0" :aria-label="tr('排序字段')" :disabled="loading" @change="changeSortField">
                <option value="last_seen">{{ tr("扫描时间") }}</option>
                <option value="first_seen">{{ tr("首次发现") }}</option>
                <option value="ip">IP</option>
                <option value="port">{{ tr("端口") }}</option>
              </select>
              <select v-model="sortOrder" class="select select-bordered select-sm w-auto min-w-0" :aria-label="tr('排序方向')" :disabled="loading" @change="runSearch(0)">
                <option value="desc">{{ tr("降序") }}</option>
                <option value="asc">{{ tr("升序") }}</option>
              </select>
            </div>
            <button class="btn btn-outline btn-sm" :disabled="loading || searchResult.items.length === 0" @click="openExportDialog">
              {{ tr("导出") }}
            </button>
          </div>
        </div>
        <div v-if="searchResult.items.length === 0" class="py-12 text-center opacity-60">{{ tr("没有匹配的资产。") }}</div>
        <SearchResultsTable v-else :items="searchResult.items" />
        <div v-if="searchResult.total > PAGE_SIZE" class="mt-5 flex flex-wrap items-center justify-end gap-2">
          <span v-if="searchResult.total > MAX_RESULT_WINDOW" class="mr-auto text-xs opacity-60">{{ tr("最多可浏览前") }} {{ MAX_RESULT_WINDOW }} {{ tr("条结果。") }}</span>
          <button class="btn btn-sm" :disabled="loading || offset === 0" @click="previousPage">{{ tr("上一页") }}</button>
          <button class="btn btn-sm" :disabled="loading || offset + PAGE_SIZE >= Math.min(searchResult.total, MAX_RESULT_WINDOW)" @click="nextPage">{{ tr("下一页") }}</button>
        </div>
      </section>
    </div>
  </main>

  <SearchExportDialog ref="exportDialogRef" @submitted="onExportSubmitted" />

  <dialog ref="syntaxDialogRef" class="modal">
    <div class="modal-box w-[calc(100vw-2rem)] max-w-lg">
      <h3 class="text-lg font-bold">{{ tr("搜索语法说明") }}</h3>
      <p class="py-3 text-sm opacity-70">{{ tr("支持域名、布尔组合、括号、精确匹配、包含匹配、集合和资产标签；旧版单条件语法仍然兼容。") }}</p>
      <p class="mb-3 text-sm">
        <kbd class="kbd kbd-xs">Ctrl</kbd> + <kbd class="kbd kbd-xs">Space</kbd>
        {{ tr('在输入末尾打开字段值推荐') }}
      </p>

      <div class="space-y-3 text-sm">
        <div class="rounded-lg bg-base-200 p-3 space-y-2">
          <p class="font-medium">{{ tr("逻辑与运算符") }}</p>
          <p class="opacity-70"><code>NOT</code> {{ tr("优先于") }} <code>AND</code>，<code>AND</code> {{ tr("优先于") }} <code>OR</code>{{ tr("；可用括号改变顺序。") }}</p>
          <div class="flex flex-wrap gap-2">
            <code v-for="operator in searchOperatorExamples" :key="operator" class="rounded bg-base-300 px-2 py-1">{{ operator }}</code>
          </div>
        </div>
        <div class="rounded-lg bg-base-200 p-3 space-y-2">
          <p class="font-medium">{{ tr("资产字段") }}</p>
          <code class="block rounded bg-base-300 px-2 py-1">ip IN 221.233.151.0/24 AND country = CN</code>
          <code class="block rounded bg-base-300 px-2 py-1">asn = AS4134 AND tag = "生产环境"</code>
        </div>
        <div class="rounded-lg bg-base-200 p-3 space-y-2">
          <p class="font-medium">{{ tr("域名关联资产") }}</p>
          <code class="block rounded bg-base-300 px-2 py-1">domain = "www.example.com" AND port = 443</code>
          <code class="block rounded bg-base-300 px-2 py-1">domain.suffix = "example.com" AND port = 443</code>
          <p class="text-xs opacity-70">{{ tr("域名会关联当前 A/AAAA 记录及 CNAME 链后返回对应的 IP 端点。") }}</p>
        </div>
        <div class="rounded-lg bg-base-200 p-3 space-y-2">
          <p class="font-medium">{{ tr("端口与服务字段") }}</p>
          <code class="block rounded bg-base-300 px-2 py-1">port IN (80, 443) AND service ~ "http"</code>
          <code class="block rounded bg-base-300 px-2 py-1">service = "https" AND banner ~ "nginx"</code>
        </div>
        <div class="rounded-lg bg-base-200 p-3 space-y-2">
          <p class="font-medium">{{ tr("TLS 与证书字段") }}</p>
          <code class="block rounded bg-base-300 px-2 py-1">service = "smtps" AND tls.self_signed = true</code>
          <code class="block rounded bg-base-300 px-2 py-1">tls.not_after &lt; "2026-10-01T00:00:00Z"</code>
          <code class="block rounded bg-base-300 px-2 py-1">tls.san = "mail.example.com"</code>
        </div>
        <div class="rounded-lg bg-base-200 p-3 space-y-2">
          <p class="font-medium">{{ tr("网页资产字段（favicon / JS）") }}</p>
          <code class="block rounded bg-base-300 px-2 py-1">icon_md5 = "22eeab765346f14faf564a4709f98548"</code>
          <code class="block rounded bg-base-300 px-2 py-1">js_name ~ "jquery" AND js_md5 = "82ac3f14327a8b7ba49baa208d4eaa15"</code>
          <p class="text-xs opacity-70">{{ tr("icon_md5 与 Hunter web.icon / Quake favicon.hash 同值；js_md5 与 FOFA js_md5 同值。数据来自扫描器网页内容抓取（默认开启）。") }}</p>
        </div>
        <div class="rounded-lg bg-base-200 p-3 space-y-2">
          <p class="font-medium">{{ tr("同一资产的多个端点") }}</p>
          <code class="block rounded bg-base-300 px-2 py-1">has_endpoint(port = 80) AND has_endpoint(port = 443)</code>
        </div>
        <div class="rounded-lg border border-base-300 p-3">
          <p class="font-medium">{{ tr("支持字段") }}</p>
          <p class="mt-1 break-words font-mono text-xs opacity-70">{{ searchFields.join(', ') }}</p>
        </div>
      </div>

      <div class="modal-action">
        <a class="btn btn-ghost" target="_blank" rel="noopener noreferrer" href="https://docs.abdc.world/s/SEARCH_SYNTAX/">{{ tr("查看完整文档") }}</a>
        <button type="button" class="btn btn-neutral" @click="closeSyntaxDialog">{{ tr("知道了") }}</button>
      </div>
    </div>
    <form method="dialog" class="modal-backdrop">
      <button type="button" @click="closeSyntaxDialog">{{ tr("关闭") }}</button>
    </form>
  </dialog>
</template>
