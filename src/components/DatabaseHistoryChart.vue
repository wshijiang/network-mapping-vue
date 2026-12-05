<script setup>
import { useRollingHistory } from '@/composables/useRollingHistory'
import { tr } from '../i18n/index.js'

import { useChartTheme } from '@/composables/useChartTheme'
import ChartCsvExport from '@/components/ChartCsvExport.vue'
import { formatTime as formatSystemClock, toLocalInputValue as systemInputValue, parseSystemDate } from '../i18n/time.js'
import { computed, defineAsyncComponent, onMounted, ref, shallowRef, useId } from 'vue'
import EmptyState from '@/components/EmptyState.vue'
import SystemMaintenanceTooltip from '@/components/SystemMaintenanceTooltip.vue'
import { formatChartTooltipTime, renderChartTooltip } from '@/utils/chartTooltip'
import { buildSystemMaintenanceAnnotations, loadSystemMaintenanceHistory, useSystemMaintenanceAnnotations } from '@/utils/systemMaintenanceAnnotations'

const formFieldId = useId()
const ApexChart = defineAsyncComponent(() => import('vue3-apexcharts/core'))
const emit = defineEmits(['error'])

const DEFAULT_RANGE_MILLISECONDS = 30 * 60 * 1000
const MAX_SELECTED_ITEMS = 6
const POSTGRESQL_PREFIX = 'postgresql:'
const ELASTICSEARCH_PREFIX = 'elasticsearch:'
const chartColors = ['#008ffb', '#00a76f', '#f59e0b', '#775dd0', '#ff4560', '#00b8d9', '#8bc34a', '#ff8f00']

const rangeOptions = [
  { value: '30m', get label() { return tr("最近 30 分钟") }, milliseconds: DEFAULT_RANGE_MILLISECONDS },
  { value: '1h', get label() { return tr("最近 1 小时") }, milliseconds: 60 * 60 * 1000 },
  { value: '6h', get label() { return tr("最近 6 小时") }, milliseconds: 6 * 60 * 60 * 1000 },
  { value: '24h', get label() { return tr("最近 24 小时") }, milliseconds: 24 * 60 * 60 * 1000 },
  { value: '7d', get label() { return tr("最近 7 天") }, milliseconds: 7 * 24 * 60 * 60 * 1000 },
  { value: '30d', get label() { return tr("最近 30 天") }, milliseconds: 30 * 24 * 60 * 60 * 1000 },
  { value: 'custom', get label() { return tr("自定义时间") }, milliseconds: null }
]
const granularityOptions = [
  { value: 'auto', get label() { return tr("自动") }, seconds: null },
  { value: '1m', get label() { return tr("1 分钟") }, seconds: 60 },
  { value: '5m', get label() { return tr("5 分钟") }, seconds: 300 },
  { value: '15m', get label() { return tr("15 分钟") }, seconds: 900 },
  { value: '30m', get label() { return tr("30 分钟") }, seconds: 1800 },
  { value: '1h', get label() { return tr("1 小时") }, seconds: 3600 },
  { value: '2h', get label() { return tr("2 小时") }, seconds: 7200 },
  { value: '6h', get label() { return tr("6 小时") }, seconds: 21600 }
]
const tableCategoryDefinitions = [
  {
    id: 'mapping',
    get label() { return tr("测绘数据") },
    tables: ['ips', 'ports', 'scaninfo', 'scan_result_batch', 'scan_observation']
  },
  {
    id: 'tasks',
    get label() { return tr("任务与扫描器") },
    tables: ['scan_task', 'scan_task_execution', 'automatic_target_state', 'scanner_info']
  },
  {
    id: 'logs',
    get label() { return tr("日志数据") },
    tables: ['system_status', 'login_logs', 'operation_audit', 'audit_event', 'request_log']
  },
  {
    id: 'network',
    get label() { return tr("网络情报") },
    tables: ['ip_list', 'country', 'org', 'asn', 'isp']
  },
  {
    id: 'system',
    get label() { return tr("系统与配置") },
    tables: ['users', 'session', 'setting', 'mail_template', 'mail_template_version']
  }
]

function compareNames(left, right) {
  return left.localeCompare(right, 'zh-CN', { numeric: true, sensitivity: 'base' })
}

function toLocalInputValue(date) {
  return systemInputValue(date)
}

function defaultCustomRange() {
  const end = new Date()
  return {
    start: toLocalInputValue(new Date(end.getTime() - DEFAULT_RANGE_MILLISECONDS)),
    end: toLocalInputValue(end)
  }
}

const initialCustomRange = defaultCustomRange()
const range = ref('30m')
const granularity = ref('auto')
const customStart = ref(initialCustomRange.start)
const customEnd = ref(initialCustomRange.end)
const points = shallowRef([])
const tableNames = ref([])
const elasticsearchIndexNames = ref([])
const selectedItems = ref([])
const meta = ref(null)
const { maintenanceAnnotations, maintenanceChartRef, maintenanceTooltip, showMaintenanceTooltip, hideMaintenanceTooltip, applyMaintenanceAnnotations } = useSystemMaintenanceAnnotations()

function unqualifiedTableName(name) {
  return name.split('.').at(-1)
}

function storageKey(engine, name) {
  return `${engine === 'postgresql' ? POSTGRESQL_PREFIX : ELASTICSEARCH_PREFIX}${name}`
}

function storageEngine(key) {
  return key.startsWith(ELASTICSEARCH_PREFIX) ? 'elasticsearch' : 'postgresql'
}

function storageName(key) {
  return key.slice(key.indexOf(':') + 1)
}

function storageLabel(key) {
  return `${storageEngine(key) === 'postgresql' ? 'PG' : 'ES'} · ${storageName(key)}`
}

function storageMetrics(point, key) {
  const name = storageName(key)
  return storageEngine(key) === 'postgresql'
    ? point?.tables?.[name]
    : point?.elasticsearch_indices?.[name]
}

const availableStorageItems = computed(() => [
  ...tableNames.value.map((name) => ({ key: storageKey('postgresql', name), name, engine: 'postgresql' })),
  ...elasticsearchIndexNames.value.map((name) => ({ key: storageKey('elasticsearch', name), name, engine: 'elasticsearch' }))
])

const categorizedTableNames = new Set(tableCategoryDefinitions.flatMap((category) => category.tables))

const availableStorageCategories = computed(() => {
  const categories = tableCategoryDefinitions
    .map((category) => ({
      ...category,
      itemKeys: tableNames.value
        .filter((name) => category.tables.includes(unqualifiedTableName(name)))
        .map((name) => storageKey('postgresql', name))
        .sort(compareNames)
    }))
    .filter((category) => category.itemKeys.length > 0)
  const uncategorizedTables = tableNames.value
    .filter((name) => !categorizedTableNames.has(unqualifiedTableName(name)))
    .map((name) => storageKey('postgresql', name))
    .sort(compareNames)

  if (uncategorizedTables.length > 0) {
    categories.push({ id: 'other', get label() { return tr("其他 PostgreSQL") }, tables: [], itemKeys: uncategorizedTables })
  }
  if (elasticsearchIndexNames.value.length > 0) {
    categories.push({
      id: 'elasticsearch',
      get label() { return tr("Elasticsearch 索引") },
      tables: [],
      itemKeys: elasticsearchIndexNames.value.map((name) => storageKey('elasticsearch', name)).sort(compareNames)
    })
  }
  return categories
})

let selectionInitialized = false
let clearedStorageSelection = false

function selectedRangeMilliseconds() {
  if (range.value !== 'custom') {
    return rangeOptions.find((item) => item.value === range.value)?.milliseconds ?? null
  }
  const start = parseSystemDate(customStart.value)
  const end = parseSystemDate(customEnd.value)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null
  return end.getTime() - start.getTime()
}

function granularityDisabled(option) {
  if (option.value === 'auto') return false
  const duration = selectedRangeMilliseconds()
  if (!duration || duration <= 0) return false
  return Math.ceil(duration / (option.seconds * 1000)) > 1500
}

function ensureValidGranularity() {
  const selected = granularityOptions.find((item) => item.value === granularity.value)
  if (selected && granularityDisabled(selected)) granularity.value = 'auto'
}

function handleRangeChange() {
  if (range.value === 'custom') {
    const nextRange = defaultCustomRange()
    customStart.value = nextRange.start
    customEnd.value = nextRange.end
  }
  ensureValidGranularity()
}

function buildRequestParams() {
  let start
  let end
  if (range.value === 'custom') {
    start = parseSystemDate(customStart.value)
    end = parseSystemDate(customEnd.value)
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new Error(tr("请选择有效的开始和结束时间。"))
    }
  } else {
    end = new Date()
    start = new Date(end.getTime() - selectedRangeMilliseconds())
  }
  if (start >= end) throw new Error(tr("开始时间必须早于结束时间。"))
  if (end.getTime() - start.getTime() > 30 * 24 * 60 * 60 * 1000) {
    throw new Error(tr("查询时间范围不能超过 30 天。"))
  }
  return {
    start_at: start.toISOString(),
    end_at: end.toISOString(),
    granularity: granularity.value
  }
}

function latestPointWithStorage(historyPoints) {
  return [...historyPoints].reverse().find((point) =>
    Object.keys(point.tables || {}).length > 0 || Object.keys(point.elasticsearch_indices || {}).length > 0
  ) || null
}

function defaultSelectedItems(keys, historyPoints) {
  const latest = latestPointWithStorage(historyPoints)
  return [...keys]
    .sort((left, right) => {
      const sizeDifference = Number(storageMetrics(latest, right)?.total || 0) - Number(storageMetrics(latest, left)?.total || 0)
      return sizeDifference || compareNames(storageLabel(left), storageLabel(right))
    })
    .slice(0, MAX_SELECTED_ITEMS)
    .sort(compareNames)
}

function updateStorageSelection(keys, historyPoints) {
  if (clearedStorageSelection) return
  const available = new Set(keys)
  const retained = selectedItems.value.filter((key) => available.has(key)).sort(compareNames)
  if (keys.length > 0 && (!selectionInitialized || retained.length === 0)) {
    selectedItems.value = defaultSelectedItems(keys, historyPoints)
    selectionInitialized = true
  } else {
    selectedItems.value = retained
  }
}

async function loadMaintenanceAnnotations(params, isCurrent) {
  const history = await loadSystemMaintenanceHistory()
  if (!isCurrent()) return
  maintenanceAnnotations.value = buildSystemMaintenanceAnnotations(history, {
    startAt: params.start_at,
    endAt: params.end_at,
    onLabelMouseEnter: showMaintenanceTooltip,
    onLabelMouseLeave: hideMaintenanceTooltip
  })
}

const { apply, loading, failed, hasLoaded, lastUpdatedAt } = useRollingHistory('/api/data/database-size-history', {
  update(nextPoints, nextMeta) {
    points.value = nextPoints
    meta.value = nextMeta
    const names = new Set()
    const indexNames = new Set()
    for (const point of nextPoints) {
      for (const name of Object.keys(point.tables || {})) names.add(name)
      for (const name of Object.keys(point.elasticsearch_indices || {})) indexNames.add(name)
    }
    tableNames.value = [...names].sort(compareNames)
    elasticsearchIndexNames.value = [...indexNames].sort(compareNames)
    updateStorageSelection([
      ...tableNames.value.map(name => storageKey('postgresql', name)),
      ...elasticsearchIndexNames.value.map(name => storageKey('elasticsearch', name)),
    ], nextPoints)
  },
  failedToLoad(error) {
    emit('error', {
      get title() { return tr("数据库趋势加载失败") },
      description: error.response?.data?.message || tr("请检查网络连接或服务器运行状态。"),
    })
  },
  updateAnnotations: loadMaintenanceAnnotations,
})

function loadHistory() {
  let params
  try {
    params = buildRequestParams()
  } catch (error) {
    emit('error', { get title() { return tr("数据库趋势查询失败") }, description: error.message })
    return
  }
  apply(params, range.value === 'custom' ? null : range.value, selectedRangeMilliseconds())
}

function toggleStorageItem(key) {
  if (selectedItems.value.includes(key)) {
    selectedItems.value = selectedItems.value.filter((item) => item !== key)
    clearedStorageSelection = selectedItems.value.length === 0
    return
  }
  if (selectedItems.value.length >= MAX_SELECTED_ITEMS) return
  selectedItems.value = [...selectedItems.value, key].sort(compareNames)
  clearedStorageSelection = false
}

function categorySelection(category) {
  const latest = latestPointWithStorage(points.value)
  return [...category.itemKeys]
    .sort((left, right) => {
      const sizeDifference = Number(storageMetrics(latest, right)?.total || 0) - Number(storageMetrics(latest, left)?.total || 0)
      return sizeDifference || compareNames(storageLabel(left), storageLabel(right))
    })
    .slice(0, MAX_SELECTED_ITEMS)
    .sort(compareNames)
}

function selectStorageCategory(category) {
  selectedItems.value = categorySelection(category)
  selectionInitialized = true
  clearedStorageSelection = false
}

function storageCategoryActive(category) {
  const categoryItems = categorySelection(category)
  return categoryItems.length === selectedItems.value.length
    && categoryItems.every((key, index) => key === [...selectedItems.value].sort(compareNames)[index])
}

function formatBytes(value) {
  const bytes = Number(value)
  if (!Number.isFinite(bytes) || bytes < 0) return '--'
  if (bytes === 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const precision = unitIndex === 0 ? 0 : 1
  return `${(bytes / (1024 ** unitIndex)).toFixed(precision)} ${units[unitIndex]}`
}

function formatGrowth(value) {
  const bytes = Number(value)
  if (!Number.isFinite(bytes)) return '--'
  if (bytes === 0) return '0 B'
  return `${bytes > 0 ? '+' : '-'}${formatBytes(Math.abs(bytes))}`
}

function colorForStorage(key) {
  let hash = 0
  for (const character of key) hash = ((hash << 5) - hash + character.codePointAt(0)) | 0
  return chartColors[Math.abs(hash) % chartColors.length]
}

const latestPoint = computed(() =>
  [...points.value].reverse().find((point) =>
    Number.isFinite(point.database_size)
    || Number.isFinite(point.connection_count)
    || Number.isFinite(point.elasticsearch_total_size)
    || Object.keys(point.tables || {}).length > 0
    || Object.keys(point.elasticsearch_indices || {}).length > 0
  ) || null
)

function combinedStorageSize(point, requireElasticsearch = false) {
  const postgresql = point?.database_size
  const elasticsearch = point?.elasticsearch_total_size
  if (!Number.isFinite(postgresql)) return null
  if (requireElasticsearch && !Number.isFinite(elasticsearch)) return null
  return postgresql + (Number.isFinite(elasticsearch) ? elasticsearch : 0)
}

const latestCombinedSize = computed(() => combinedStorageSize(latestPoint.value))
const firstCombinedSize = computed(() => {
  const requireElasticsearch = Number.isFinite(latestPoint.value?.elasticsearch_total_size)
  return points.value
    .map((point) => combinedStorageSize(point, requireElasticsearch))
    .find(Number.isFinite) ?? null
})

const databaseGrowth = computed(() => {
  if (!Number.isFinite(latestCombinedSize.value) || !Number.isFinite(firstCombinedSize.value)) return null
  return latestCombinedSize.value - firstCombinedSize.value
})

const databaseStats = computed(() => [
  {
    rawName: "PostgreSQL 总大小", get name() { return tr("PostgreSQL 总大小") },
    value: formatBytes(latestPoint.value?.database_size),
    get description() { return tr("数据库实际占用") },
    class: 'text-info'
  },
  {
    rawName: "Elasticsearch 实际占用", get name() { return tr("Elasticsearch 实际占用") },
    value: Number.isFinite(latestPoint.value?.elasticsearch_total_size)
      ? formatBytes(latestPoint.value.elasticsearch_total_size)
      : latestPoint.value?.elasticsearch_enabled ? '暂不可用' : '未启用',
    description: Number.isFinite(latestPoint.value?.elasticsearch_total_size)
      ? tr("主分片 {0} · 副本 {1}", [formatBytes(latestPoint.value.elasticsearch_primary_size), formatBytes(latestPoint.value.elasticsearch_replica_size)])
      : tr("仅统计本项目索引"),
    class: 'text-primary'
  },
  {
    rawName: "合计区间增长", get name() { return tr("合计区间增长") },
    value: formatGrowth(databaseGrowth.value),
    get description() { return tr("PostgreSQL 与 ES 实际占用") },
    class: databaseGrowth.value > 0 ? 'text-warning' : 'text-success'
  },
  {
    rawName: "PostgreSQL 当前连接数", get name() { return tr("PostgreSQL 当前连接数") },
    value: Number.isFinite(latestPoint.value?.connection_count) ? String(latestPoint.value.connection_count) : '--',
    get description() { return tr("当前容量快照") },
    class: 'text-secondary'
  }
])

const chartSeries = computed(() =>
  [...selectedItems.value].sort(compareNames).map((key) => ({
    name: storageLabel(key),
    color: colorForStorage(key),
    data: points.value.map((point) => ({
      x: point.timestamp_ms,
      y: Number.isFinite(storageMetrics(point, key)?.total) ? storageMetrics(point, key).total : null
    }))
  }))
)

const hasMetrics = computed(() =>
  chartSeries.value.some((series) => series.data.some((point) => Number.isFinite(point.y)))
)

const selectedStorageDetails = computed(() =>
  [...selectedItems.value]
    .sort(compareNames)
    .map((key) => {
      const engine = storageEngine(key)
      const metrics = storageMetrics(latestPoint.value, key) || {}
      return {
        key,
        engine,
        name: storageName(key),
        primary: engine === 'postgresql' ? metrics.data : metrics.primary,
        overhead: engine === 'postgresql' ? metrics.index : metrics.replica,
        total: metrics.total
      }
    })
)

const chartOptions = useChartTheme(() => ({
  chart: {
    type: 'line',
    height: 420,
    animations: { enabled: false },
    zoom: { enabled: true, type: 'x', autoScaleYaxis: true },
    toolbar: { show: true, autoSelected: 'zoom' }
  },
  dataLabels: { enabled: false },
  stroke: { curve: 'straight', width: 2 },
  markers: { size: 0, hover: { size: 4 } },
  legend: { position: 'top', horizontalAlign: 'left' },
  xaxis: { type: 'datetime', labels: { datetimeUTC: true, formatter: (value, timestamp) => formatSystemClock(timestamp ?? value) } },
  yaxis: { min: 0, labels: { formatter: formatBytes } },
  grid: { borderColor: 'rgba(128, 128, 128, 0.18)' },
  tooltip: {
    shared: true,
    intersect: false,
    custom({ dataPointIndex }) {
      const point = points.value[dataPointIndex]
      if (!point) return ''
      const rows = [...selectedItems.value]
        .sort(compareNames)
        .map((key) => ({
          label: storageLabel(key),
          value: formatBytes(storageMetrics(point, key)?.total),
          color: colorForStorage(key)
        }))
      return renderChartTooltip({
        title: formatChartTooltipTime(point.timestamp_ms),
        rows,
        footer: tr("样本数 {0}", [Number(point.sample_count).toLocaleString('zh-CN')])
      })
    }
  },
  responsive: [{ breakpoint: 640, options: { chart: { height: 360 } } }]
}))

const totalSamples = computed(() =>
  points.value.reduce((total, point) => total + (Number(point.sample_count) || 0), 0)
)

const statusLabel = computed(() => {
  if (!lastUpdatedAt.value) return tr("尚未完成加载")
  const granularityLabel = meta.value?.granularity || granularity.value
  return tr("粒度 {0} · {1} 个时间点 · {2} 个样本 · 更新于 {3}", [granularityLabel, points.value.length, totalSamples.value.toLocaleString('zh-CN'), formatSystemClock(lastUpdatedAt.value)])
})

onMounted(loadHistory)
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 class="text-lg font-semibold">{{ tr("数据库容量趋势") }}</h2>
        <p class="mt-1 text-xs text-base-content/60">{{ tr("展示 PostgreSQL 表与 Elasticsearch 索引的总大小；每个时间桶采用最后一次容量快照。") }}</p>
      </div>

      <div class="flex flex-wrap items-end justify-end gap-2">
        <details class="dropdown dropdown-end">
          <summary class="btn btn-outline btn-sm min-w-36">{{ tr("存储对象") }} {{ selectedItems.length }}/{{ availableStorageItems.length }}</summary>
          <div class="dropdown-content z-20 mt-2 w-80 rounded-box border border-base-300 bg-base-100 p-2 shadow-lg">
            <div v-if="availableStorageItems.length === 0" class="px-2 py-3 text-sm text-base-content/50">{{ tr("暂无存储对象") }}</div>
            <div v-else>
              <div class="px-2 pb-1">
                <div class="mb-1 text-xs font-medium">{{ tr("快捷选择") }}</div>
                <div class="mb-2 text-[11px] text-base-content/50">{{ tr("点击分类会替换当前选择，最多展示") }} {{ MAX_SELECTED_ITEMS }} {{ tr("个对象") }}</div>
                <div class="grid grid-cols-2 gap-1">
                  <button
                    v-for="category in availableStorageCategories"
                    :key="category.id"
                    type="button"
                    class="btn btn-ghost btn-sm h-auto min-h-8 justify-between px-2 font-normal"
                    :class="{ 'btn-active': storageCategoryActive(category) }"
                    @click="selectStorageCategory(category)"
                  >
                    <span class="truncate">{{ category.label }}</span>
                    <span class="badge badge-ghost badge-sm">{{ category.itemKeys.length }}</span>
                  </button>
                </div>
              </div>

              <div class="divider my-1 px-2 text-[11px] text-base-content/50">{{ tr("具体存储对象") }}</div>

              <div class="max-h-64 overflow-y-auto">
                <label v-for="item in availableStorageItems" :key="item.key" class="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-base-200">
                  <input
                    type="checkbox"
                    class="checkbox checkbox-sm"
                    :checked="selectedItems.includes(item.key)"
                    :disabled="!selectedItems.includes(item.key) && selectedItems.length >= MAX_SELECTED_ITEMS"
                    @change="toggleStorageItem(item.key)"
                  />
                  <span class="badge badge-sm" :class="item.engine === 'postgresql' ? 'badge-info' : 'badge-primary'">
                    {{ item.engine === 'postgresql' ? 'PG' : 'ES' }}
                  </span>
                  <span class="truncate text-sm" :title="item.name">{{ item.name }}</span>
                </label>
              </div>
            </div>
          </div>
        </details>

        <fieldset class="fieldset min-w-0 w-36">
          <legend class="fieldset-legend"><label :for="`${formFieldId}-1`">{{ tr("时间范围") }}</label></legend>
          <select :id="`${formFieldId}-1`" v-model="range" class="select select-bordered select-sm w-full" :disabled="loading" @change="handleRangeChange">
            <option v-for="option in rangeOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
        </fieldset>

        <fieldset class="fieldset min-w-0 w-32">
          <legend class="fieldset-legend"><label :for="`${formFieldId}-2`">{{ tr("时间粒度") }}</label></legend>
          <select :id="`${formFieldId}-2`" v-model="granularity" class="select select-bordered select-sm w-full" :disabled="loading">
            <option
              v-for="option in granularityOptions"
              :key="option.value"
              :value="option.value"
              :disabled="granularityDisabled(option)"
            >
              {{ option.label }}
            </option>
          </select>
        </fieldset>

        <ChartCsvExport
          filename="database-history"
          :series="chartSeries"
          :options="chartOptions"
          unit="字节"
          :disabled="loading || !hasMetrics"
        />
        <button class="btn btn-neutral btn-sm" :disabled="loading" @click="loadHistory()">
          <span v-if="loading" class="loading loading-spinner loading-xs"></span>
          {{ loading ? tr("加载中…") : tr("应用") }}
        </button>
      </div>
    </div>

    <div v-if="range === 'custom'" class="grid gap-3 rounded-box bg-base-200/60 p-3 sm:grid-cols-2">
      <fieldset class="fieldset min-w-0 w-full">
        <legend class="fieldset-legend"><label :for="`${formFieldId}-3`">{{ tr("开始时间") }}</label></legend>
        <SystemDateTimeInput :id="`${formFieldId}-3`" v-model="customStart" class="input input-bordered input-sm w-full" :disabled="loading" @change="ensureValidGranularity" />
      </fieldset>
      <fieldset class="fieldset min-w-0 w-full">
        <legend class="fieldset-legend"><label :for="`${formFieldId}-4`">{{ tr("结束时间") }}</label></legend>
        <SystemDateTimeInput :id="`${formFieldId}-4`" v-model="customEnd" class="input input-bordered input-sm w-full" :disabled="loading" @change="ensureValidGranularity" />
      </fieldset>
    </div>

    <div v-if="hasLoaded" class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <div v-for="item in databaseStats" :key="item.name" class="rounded-box border border-base-300 bg-base-200/40 px-4 py-3">
        <div class="text-xs text-base-content/60">{{ item.name }}</div>
        <div class="mt-1 text-xl font-semibold" :class="item.class">{{ item.value }}</div>
        <div class="mt-1 text-[11px] text-base-content/50">{{ item.description }}</div>
      </div>
    </div>

    <div v-if="loading && !hasLoaded" class="skeleton h-96 w-full rounded-box"></div>
    <EmptyState
      v-else-if="failed && !hasLoaded"
      type="error"
      :title="tr(&quot;数据库趋势加载失败&quot;)"
      :message="tr(&quot;无法从服务器读取数据库容量历史，请稍后重试。&quot;)"
    />
    <EmptyState
      v-else-if="selectedItems.length === 0"
      :title="tr(&quot;请选择存储对象&quot;)"
      :message="tr(&quot;当前范围内没有可展示的 PostgreSQL 表或 Elasticsearch 索引。&quot;)"
    />
    <EmptyState
      v-else-if="!hasMetrics"
      :title="tr(&quot;暂无容量数据&quot;)"
      :message="tr(&quot;所选存储对象在当前时间范围内没有可用于绘图的记录。&quot;)"
    />
    <div v-else class="relative">
      <ApexChart ref="maintenanceChartRef" type="line" height="420" :options="chartOptions" :series="chartSeries" @mounted="applyMaintenanceAnnotations" />
      <SystemMaintenanceTooltip :tooltip="maintenanceTooltip" />
      <span v-if="loading" class="loading loading-spinner loading-sm absolute top-2 right-2"></span>
    </div>

    <div v-if="selectedStorageDetails.length > 0" class="overflow-x-auto rounded-box border border-base-300">
      <table class="table table-sm">
        <thead>
          <tr>
            <th>{{ tr("存储") }}</th>
            <th>{{ tr("对象") }}</th>
            <th class="text-right">{{ tr("数据 / 主分片") }}</th>
            <th class="text-right">{{ tr("索引 / 副本") }}</th>
            <th class="text-right">{{ tr("总大小") }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in selectedStorageDetails" :key="item.key">
            <td>
              <span class="badge badge-sm" :class="item.engine === 'postgresql' ? 'badge-info' : 'badge-primary'">
                {{ item.engine === 'postgresql' ? 'PostgreSQL' : 'Elasticsearch' }}
              </span>
            </td>
            <td class="font-mono text-xs">{{ item.name }}</td>
            <td class="text-right">{{ formatBytes(item.primary) }}</td>
            <td class="text-right">{{ formatBytes(item.overhead) }}</td>
            <td class="text-right font-medium">{{ formatBytes(item.total) }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="text-right text-xs text-base-content/50">{{ statusLabel }}</div>
  </div>
</template>
