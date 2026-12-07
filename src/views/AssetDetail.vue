<script setup>
import { tr } from '../i18n/index.js'

import ServiceLabel from '@/components/ServiceLabel.vue'
import { formatDateTime as formatSystemDateTime } from '../i18n/time.js'
import { computed, markRaw, onMounted, ref, watch } from 'vue'
import { Bolt, ChevronDown, ChevronsUpDown, ChevronUp } from '@lucide/vue'
import ApexMaps from 'vue-apexmaps'
import 'apexmaps/apexmaps.css'
import AssetTags from '../components/AssetTags.vue'
import IntelEvidence from '../components/IntelEvidence.vue'
import WebTechnologies from '@/components/WebTechnologies.vue'
import WebTechnologyTrademarkNotice from '@/components/WebTechnologyTrademarkNotice.vue'
import AssetFavicon from '@/components/AssetFavicon.vue'
import AssetDomains from '@/components/AssetDomains.vue'
import OsFingerprint from '@/components/OsFingerprint.vue'
import CellText from '@/components/CellText.vue'
import ColumnSettingsModal from '@/components/ColumnSettingsModal.vue'
import PortDetailPanel from '@/components/PortDetailPanel.vue'
import ServiceProducts from '@/components/ServiceProducts.vue'
import C2ServiceFingerprint from '@/components/C2ServiceFingerprint.vue'
import ThemeToggle from '@/components/ThemeToggle.vue'
import { useTheme } from '@/composables/useTheme'
import { useTableSort } from '@/composables/useTableSort'
import { useColumnVisibility } from '@/composables/useColumnVisibility'
import http from '../utils/http'
import { formatLocation } from '../utils/location'
import ChartCsvExport from '@/components/ChartCsvExport.vue'

const { isDark, resolvedTheme } = useTheme()
const HISTORY_PAGE_SIZE = 50
const PORT_PAGE_SIZE = 20
const MAP_COUNTRY_NAMES = {
  US: 'United States of America',
  CD: 'Dem. Rep. Congo',
  CF: 'Central African Rep.',
  DO: 'Dominican Rep.',
  PS: 'Palestine',
  TL: 'Timor-Leste',
  HK: 'Hong Kong（China）',
  MO: 'Macao（China）',
  TW: 'Taiwan（China）',
}
const MAP_UNIT_DISPLAY_NAMES = {
  'Hong Kong': 'Hong Kong（China）',
  Macao: 'Macao（China）',
  Macau: 'Macao（China）',
  Taiwan: 'Taiwan（China）',
}

const ipInput = ref('')
const loading = ref(false)
const errorMessage = ref('')
const summary = ref(null)
const ports = ref([])
const portsLoading = ref(false)
const portsTotal = ref(0)
const portsOffset = ref(0)
const selectedPort = ref(null)
const historyLoading = ref(false)
const historyError = ref('')
const historyItems = ref([])
const historyTotal = ref(0)
const historyOffset = ref(0)
const expandedHistoryItemId = ref(null)
const historyDialogRef = ref(null)
const tagDialogRef = ref(null)
const tagCatalog = ref([])
const tagCatalogLoading = ref(false)
const tagActionLoading = ref(false)
const tagError = ref('')
const selectedTagId = ref('')
const mapError = ref('')
const worldCountriesGeometry = ref(null)
const assetMapRef = ref(null)
const mapRenderKey = ref(0)

// 端口表：列显隐记忆（不过期）、页内排序（与搜索页一致的 无→升→降→无）、
// 行尾展开更多观察信息。computed 表头随语言切换更新。
const portColumns = computed(() => [
  { key: 'port', label: tr("端口") },
  { key: 'service', label: tr("协议 / 服务") },
  { key: 'banner', label: 'Banner' },
  { key: 'os', label: tr("系统线索") },
  { key: 'tech', label: tr("技术栈") },
  { key: 'first_seen_at', label: tr("首次发现") },
  { key: 'last_seen_at', label: tr("最近发现") },
  { key: 'source', label: tr("来源") },
])
const { hiddenKeys: portHiddenKeys, visibleColumns: visiblePortColumns, isDefault: portColumnsDefault, toggle: togglePortColumn, reset: resetPortColumns } = useColumnVisibility('network_mapping_asset_port_columns', portColumns)
// table-fixed + 固定列宽：展开行的 colspan 内容不再参与列宽计算，
// 打开/关闭展开行不会引起数据列宽度抖动。
const PORT_COLUMN_WIDTHS = { port: 70, service: 190, banner: 200, os: 140, tech: 160, first_seen_at: 150, last_seen_at: 150, source: 120 }
const portSettingsOpen = ref(false)
const portSettingsRef = ref(null)
function openPortSettings() {
  portSettingsOpen.value = true
  portSettingsRef.value?.open()
}
const portsRef = computed(() => ports.value)
const { pageSort: portSort, displayItems: displayPorts, toggle: togglePortSort } = useTableSort(portsRef)
function portSortIcon(key) {
  if (portSort.value.key !== key) return ChevronsUpDown
  return portSort.value.direction === 1 ? ChevronUp : ChevronDown
}
function portSortState(key) {
  if (portSort.value.key !== key) return 'none'
  return portSort.value.direction === 1 ? 'asc' : 'desc'
}
function portAriaSort(key) {
  if (portSort.value.key !== key) return 'none'
  return portSort.value.direction === 1 ? 'ascending' : 'descending'
}
const expandedPortKey = ref(null)
function portRowKey(port) {
  return `${port.protocol || 'unknown'}:${port.port}`
}
function togglePortExpand(port) {
  const key = portRowKey(port)
  expandedPortKey.value = expandedPortKey.value === key ? null : key
}
watch(ports, () => { expandedPortKey.value = null })

const assetIp = ref(new URLSearchParams(window.location.search).get('ip')?.trim() || '')
const portsPage = computed(() => Math.floor(portsOffset.value / PORT_PAGE_SIZE) + 1)
const portsPages = computed(() => Math.max(1, Math.ceil(portsTotal.value / PORT_PAGE_SIZE)))
const historyPage = computed(() => Math.floor(historyOffset.value / HISTORY_PAGE_SIZE) + 1)
const historyPages = computed(() => Math.max(1, Math.ceil(historyTotal.value / HISTORY_PAGE_SIZE)))
const assignedTags = computed(() => summary.value?.tags || [])
const assignedTagIds = computed(() => new Set(assignedTags.value.map((tag) => tag.id)))
const availableTags = computed(() => tagCatalog.value.filter((tag) => !assignedTagIds.value.has(tag.id)))
const networkOwner = computed(() => {
  if (!summary.value) return '-'
  const asn = summary.value.asn
    ? (/^AS/i.test(summary.value.asn) ? summary.value.asn : `AS${summary.value.asn}`)
    : ''
  return [asn, summary.value.as_org || summary.value.isp].filter(Boolean).join(' · ') || '-'
})
const location = computed(() => {
  if (!summary.value) return '-'
  return formatLocation(summary.value)
})
const mapPoint = computed(() => {
  if (!summary.value) return null
  const latitude = validCoordinate(summary.value.latitude, 90)
  const longitude = validCoordinate(summary.value.longitude, 180)
  if (latitude !== null && longitude !== null) {
    return {
      lat: latitude,
      lon: longitude,
      name: summary.value.ip,
      value: 1,
      location: location.value,
      precision: summary.value.city_name ? tr("城市级定位") : tr("坐标定位"),
    }
  }

  const countryCode = String(summary.value.country_code || '').trim().toUpperCase()
  const countryName = String(summary.value.country_name || '').trim()
  const country = MAP_COUNTRY_NAMES[countryCode] || MAP_UNIT_DISPLAY_NAMES[countryName] || countryName
  if (!country) return null
  return {
    country,
    name: summary.value.ip,
    value: 1,
    location: location.value,
    get precision() { return tr("国家/地区级定位") },
  }
})
const mapCoordinates = computed(() => {
  const point = mapPoint.value
  return point ? pointCoordinates(point) : null
})
const mapCsvData = computed(() => ({
  headers: [tr("IP 地址"), tr("地理位置"), tr("定位精度"), tr("纬度"), tr("经度")],
  rows: mapPoint.value ? [[
    mapPoint.value.name,
    mapPoint.value.location,
    mapPoint.value.precision,
    mapPoint.value.lat ?? null,
    mapPoint.value.lon ?? null
  ]] : []
}))
const countryTooltipSeries = computed(() => ({
  type: 'choropleth',
  rawName: "国家和地区", get name() { return tr("国家和地区") },
  joinBy: 'name',
  data: (worldCountriesGeometry.value?.features || [])
    .filter((feature) => feature.properties?.name)
    .map((feature) => ({ name: feature.properties.name, value: 1, kind: 'country' })),
  scale: { type: 'ordinal', palette: [isDark.value ? '#374151' : '#e8ecf2'] },
  stroke: { color: isDark.value ? '#64748b' : '#cbd5e1', width: 1 },
}))
const mapCanRender = computed(() => Boolean(worldCountriesGeometry.value && mapCoordinates.value))
const mapSeries = computed(() => {
  const point = mapPoint.value
  const coordinates = mapCoordinates.value
  if (!point || !coordinates) return [countryTooltipSeries.value]
  return [countryTooltipSeries.value, {
    type: 'marker',
    rawName: "资产位置", get name() { return tr("资产位置") },
    shape: 'pin',
    size: 18,
    color: isDark.value ? '#60a5fa' : '#2563eb',
    data: [{
      lon: coordinates[0],
      lat: coordinates[1],
      name: point.name,
      value: point.value,
      kind: 'asset',
      location: point.location,
      precision: point.precision,
    }],
  }]
})

const mapOptions = computed(() => ({
  theme: { mode: resolvedTheme.value },
  chart: {
    context: 'dashboard',
    animations: { enabled: true },
  },
  geo: {
    map: worldCountriesGeometry.value,
    projection: 'plateCarree',
    view: { fit: 'world', padding: 24 },
    fill: isDark.value ? '#374151' : '#e8ecf2',
  },
  legend: { show: false },
  tooltip: {
    enabled: true,
    followCursor: true,
    formatter({ name, datum }) {
      if (datum?.kind === 'country') {
        return `<div style="font-weight:600">${escapeHtml(name || datum.name)}</div>`
      }
      const point = datum || {}
      return `<div style="font-weight:600">${escapeHtml(point.name)}</div><div style="margin-top:2px">${escapeHtml(point.location)}</div><div style="margin-top:2px;opacity:.65;font-size:12px">${escapeHtml(point.precision)}</div>`
    },
  },
  interaction: {
    zoom: { enabled: true, min: 1, max: 30, controls: { show: true, reset: true } },
    pan: { enabled: true, inertia: false },
    selection: { enabled: false },
  },
  states: {
    hover: {
      enabled: true,
      brightness: 0.08,
      stroke: isDark.value ? '#60a5fa' : '#2563eb',
      strokeWidth: 1.5,
    },
  },
}))

function formatTime(timestamp) {
  if (!timestamp) return '-'
  return formatSystemDateTime(new Date(timestamp))
}

function validCoordinate(value, maximum) {
  if (value === null || value === undefined || value === '') return null
  const coordinate = Number(value)
  return Number.isFinite(coordinate) && Math.abs(coordinate) <= maximum ? coordinate : null
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[character])
}

function countryCenter(countryName) {
  const countries = worldCountriesGeometry.value?.features.filter((feature) => (
    feature.properties?.name === countryName || feature.properties?.ADMIN === countryName
  )) || []
  const bounds = countries.map((country) => geometryBounds(country.geometry)).filter(Boolean)
  if (!bounds.length) return null
  const west = Math.min(...bounds.map((item) => item.west))
  const east = Math.max(...bounds.map((item) => item.east))
  const south = Math.min(...bounds.map((item) => item.south))
  const north = Math.max(...bounds.map((item) => item.north))
  return [(west + east) / 2, (south + north) / 2]
}

function normalizeWorldMap(geoJson) {
  if (geoJson?.type !== 'FeatureCollection' || !Array.isArray(geoJson.features)) {
    throw new Error('invalid GeoJSON feature collection')
  }

  return markRaw({
    ...geoJson,
    features: geoJson.features.map((feature) => {
      const sourceName = String(feature.properties?.NAME || feature.properties?.NAME_EN || '').trim()
      const name = MAP_UNIT_DISPLAY_NAMES[sourceName] || sourceName
      return {
        ...feature,
        properties: { ...feature.properties, name },
      }
    }),
  })
}

async function loadWorldMap() {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}maps/ne_50m_admin_0_map_units.geojson`)
    if (!response.ok) throw new Error(`map data request failed with status ${response.status}`)
    worldCountriesGeometry.value = normalizeWorldMap(await response.json())
  } catch (error) {
    console.error('load detailed world map failed', error)
    mapError.value = tr("地图边界数据加载失败，请稍后重试。")
  }
}

function pointCoordinates(point) {
  if (Number.isFinite(point.lat) && Number.isFinite(point.lon)) return [point.lon, point.lat]
  const center = countryCenter(point.country)
  return center || null
}

function geometryBounds(geometry) {
  let west = Infinity
  let east = -Infinity
  let south = Infinity
  let north = -Infinity

  function visit(coordinates) {
    if (!Array.isArray(coordinates)) return
    if (Number.isFinite(coordinates[0]) && Number.isFinite(coordinates[1])) {
      west = Math.min(west, coordinates[0])
      east = Math.max(east, coordinates[0])
      south = Math.min(south, coordinates[1])
      north = Math.max(north, coordinates[1])
      return
    }
    coordinates.forEach(visit)
  }

  visit(geometry?.coordinates)
  return Number.isFinite(west) ? { west, east, south, north } : null
}

function clampCameraOffset(offset, start, end, viewportSize) {
  const visibleEdge = Math.min(64, viewportSize / 3)
  const minimum = visibleEdge - end
  const maximum = viewportSize - visibleEdge - start
  if (minimum > maximum) return (viewportSize - start - end) / 2
  return Math.min(maximum, Math.max(minimum, offset))
}

function constrainLocationMapPan() {
  const map = assetMapRef.value?.map
  const viewport = map?.viewport
  const camera = map?.camera
  const bounds = viewport?.worldBounds
  if (!camera || !bounds) return

  const { k, x, y } = viewport.camera
  const [[left, top], [right, bottom]] = bounds
  const constrainedX = clampCameraOffset(x, k * left, k * right, viewport.width)
  const constrainedY = clampCameraOffset(y, k * top, k * bottom, viewport.height)
  if (Math.abs(constrainedX - x) > 0.5 || Math.abs(constrainedY - y) > 0.5) {
    camera.jumpTo({ k, x: constrainedX, y: constrainedY })
  }
}

function submitIp() {
  const ip = ipInput.value.trim()
  if (!ip) return
  window.location.assign(`/asset.html?ip=${encodeURIComponent(ip)}`)
}

async function loadAsset() {
  mapRenderKey.value += 1
  summary.value = null
  ports.value = []
  portsTotal.value = 0
  portsOffset.value = 0
  errorMessage.value = ''
  if (!assetIp.value) {
    errorMessage.value = tr("请输入需要查看的资产 IP。")
    return
  }
  loading.value = true
  try {
    const [summaryResponse, portsResponse] = await Promise.all([
      http.get('/api/assets/summary', { params: { ip: assetIp.value } }),
      http.get('/api/assets/ports', {
        params: { ip: assetIp.value, limit: PORT_PAGE_SIZE, offset: 0 },
      }),
    ])
    summary.value = summaryResponse.data?.data?.summary || null
    if (summary.value) summary.value.tags = Array.isArray(summary.value.tags) ? summary.value.tags : []
    const portsData = portsResponse.data?.data || {}
    ports.value = portsData.items || []
    portsTotal.value = Number(portsData.total) || 0
  } catch (error) {
    errorMessage.value = error.response?.data?.message || tr("资产聚合数据加载失败。")
  } finally {
    loading.value = false
  }
}

async function loadPorts(offset) {
  portsLoading.value = true
  errorMessage.value = ''
  try {
    const response = await http.get('/api/assets/ports', {
      params: { ip: assetIp.value, limit: PORT_PAGE_SIZE, offset },
    })
    const data = response.data?.data || {}
    ports.value = data.items || []
    portsTotal.value = Number(data.total) || 0
    portsOffset.value = offset
  } catch (error) {
    errorMessage.value = error.response?.data?.message || tr("端口数据加载失败。")
  } finally {
    portsLoading.value = false
  }
}

async function loadHistory(offset = 0) {
  if (!selectedPort.value) return
  expandedHistoryItemId.value = null
  historyLoading.value = true
  historyError.value = ''
  try {
    const response = await http.get('/api/assets/port-history', {
      params: {
        ip: assetIp.value,
        port: selectedPort.value.port,
        protocol: selectedPort.value.protocol || 'unknown',
        limit: HISTORY_PAGE_SIZE,
        offset,
      },
    })
    const data = response.data?.data || {}
    historyItems.value = data.items || []
    historyTotal.value = Number(data.total) || 0
    historyOffset.value = offset
  } catch (error) {
    historyItems.value = []
    historyTotal.value = 0
    historyError.value = error.response?.data?.message || tr("端口历史加载失败。")
  } finally {
    historyLoading.value = false
  }
}

function openHistory(port) {
  selectedPort.value = port
  historyItems.value = []
  historyOffset.value = 0
  expandedHistoryItemId.value = null
  historyDialogRef.value?.showModal()
  loadHistory(0)
}

function hasHistoryDetails(item) {
  return Boolean(item.banner || item.data || item.c2_fingerprint || item.product_identification)
}

function toggleHistoryData(item) {
  if (!hasHistoryDetails(item)) return
  expandedHistoryItemId.value = expandedHistoryItemId.value === item.id ? null : item.id
}

function closeHistory() {
  expandedHistoryItemId.value = null
  historyDialogRef.value?.close()
}

async function loadTagCatalog() {
  tagCatalogLoading.value = true
  tagError.value = ''
  try {
    const response = await http.get('/api/tags')
    tagCatalog.value = response.data?.data?.items || []
  } catch (error) {
    tagError.value = error.response?.data?.message || tr("标签列表加载失败。")
  } finally {
    tagCatalogLoading.value = false
  }
}

function openTagDialog() {
  selectedTagId.value = ''
  tagError.value = ''
  tagDialogRef.value?.showModal()
  loadTagCatalog()
}

function closeTagDialog() {
  tagDialogRef.value?.close()
}

async function assignTag(tagId = selectedTagId.value) {
  if (!tagId) return
  tagActionLoading.value = true
  tagError.value = ''
  try {
    const response = await http.post('/api/assets/tags', { ip: assetIp.value, tag_id: Number(tagId) })
    const tag = response.data?.data?.tag
    if (tag && !assignedTagIds.value.has(tag.id)) summary.value.tags.push(tag)
    selectedTagId.value = ''
  } catch (error) {
    tagError.value = error.response?.data?.message || tr("标签绑定失败。")
  } finally {
    tagActionLoading.value = false
  }
}

async function removeTag(tag) {
  tagActionLoading.value = true
  tagError.value = ''
  try {
    await http.delete(`/api/assets/tags/${tag.id}`, { params: { ip: assetIp.value } })
    summary.value.tags = assignedTags.value.filter((item) => item.id !== tag.id)
  } catch (error) {
    tagError.value = error.response?.data?.message || tr("标签移除失败。")
  } finally {
    tagActionLoading.value = false
  }
}

onMounted(() => {
  ipInput.value = assetIp.value
  loadWorldMap()
  loadAsset()
})

</script>

<template>
  <main class="page-shell min-h-screen bg-base-200">
    <div class="space-y-5">
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 class="page-title">{{ tr("资产详情") }}</h1>
          <p class="mt-1 text-sm opacity-65">{{ tr("展示单个 IP 的网络属性、发现概况和端口服务。") }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <LanguageSelect />
          <ThemeToggle />
          <a href="/search.html" class="btn btn-ghost btn-sm">{{ tr("返回搜索") }}</a>
          <a href="/" class="btn btn-ghost btn-sm">{{ tr("仪表盘") }}</a>
        </div>
      </div>

      <section class="rounded-xl border border-base-300 bg-base-100 p-4 shadow-sm">
        <form class="flex flex-col gap-3 sm:flex-row" @submit.prevent="submitIp">
          <label class="input w-full">
            <span class="label">IP</span>
            <input v-model="ipInput" class="font-mono" :placeholder="tr(&quot;192.0.2.1 或 2001:db8::1&quot;)" />
          </label>
          <button class="btn btn-neutral" :disabled="loading">{{ loading ? tr("加载中") : tr("搜索") }}</button>
        </form>
      </section>

      <div v-if="errorMessage" role="alert" class="alert alert-error"><span>{{ errorMessage }}</span></div>

      <div v-if="loading" class="flex justify-center py-20"><span class="loading loading-spinner loading-lg"></span></div>

      <template v-else-if="summary">
        <section class="rounded-xl border border-base-300 bg-base-100 p-5 shadow-sm">
          <div class="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p class="text-xs font-medium uppercase tracking-wide opacity-55">{{ tr("IP 地址") }}</p>
              <div class="mt-1 flex flex-wrap items-center gap-2">
                <h2 class="break-all font-mono text-2xl font-semibold">{{ summary.ip }}</h2>
                <AssetTags :tags="assignedTags" />
                <IntelEvidence :intel="summary.intel" :label="tr(&quot;IP 情报&quot;)" />
              </div>
            </div>
            <div class="flex flex-wrap gap-2">
              <button v-if="summary.can_manage_tags" type="button" class="btn btn-outline btn-sm" @click="openTagDialog">{{ tr("管理标签") }}</button>
              <span class="badge badge-info badge-lg">{{ summary.port_count }} {{ tr("个端口") }}</span>
            </div>
          </div>

          <div class="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div class="rounded-lg bg-base-200 p-4"><p class="text-xs opacity-60">{{ tr("端口总数") }}</p><p class="mt-1 text-2xl font-semibold">{{ summary.port_count }}</p></div>
            <div class="rounded-lg bg-base-200 p-4"><p class="text-xs opacity-60">{{ tr("识别服务") }}</p><p class="mt-1 text-2xl font-semibold">{{ summary.service_count }}</p></div>
            <div class="rounded-lg bg-base-200 p-4"><p class="text-xs opacity-60">{{ tr("数据来源") }}</p><p class="mt-1 text-2xl font-semibold">{{ summary.scanner_count }}</p></div>
            <div class="rounded-lg bg-base-200 p-4"><p class="text-xs opacity-60">{{ tr("观察记录") }}</p><p class="mt-1 text-2xl font-semibold">{{ summary.observation_count }}</p></div>
          </div>
        </section>

        <section class="rounded-xl border border-base-300 bg-base-100 p-5 shadow-sm">
          <h2 class="mb-3 font-semibold">{{ tr('域名') }}</h2>
          <AssetDomains :domains="summary.domains" />
        </section>

        <section class="overflow-hidden rounded-xl border border-base-300 bg-base-100 shadow-sm">
          <div class="grid lg:grid-cols-[minmax(0,1.7fr)_minmax(19rem,1fr)]">
            <div class="p-5">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 class="font-semibold">{{ tr("IP 地理位置") }}</h2>
                  <p class="mt-1 text-sm opacity-60">{{ mapPoint?.precision || tr("未提供可用的地理位置") }}</p>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                  <span v-if="mapPoint" class="badge badge-outline">{{ location }}</span>
                  <ChartCsvExport
                    :filename="`asset-${summary.ip}-location`"
                    :data="mapCsvData"
                    :disabled="loading"
                  />
                </div>
              </div>
              <ApexMaps
                v-if="mapCanRender && !mapError"
                :key="mapRenderKey"
                ref="assetMapRef"
                class="mt-4 h-[360px] touch-none overflow-hidden rounded-lg border border-base-300 bg-base-200/40"
                :options="mapOptions"
                :series="mapSeries"
                :height="360"
                @pan-end="constrainLocationMapPan"
                @zoom="constrainLocationMapPan"
                @resized="constrainLocationMapPan"
              />
              <div v-else-if="mapError" class="mt-4 flex h-[180px] items-center justify-center rounded-lg bg-base-200/60 text-sm opacity-60">{{ mapError }}</div>
              <div v-else-if="mapPoint" class="mt-4 flex h-[180px] items-center justify-center rounded-lg bg-base-200/60 text-sm opacity-60">{{ tr("地图暂时无法加载：未找到该国家的边界数据。") }}</div>
              <div v-else class="mt-4 flex h-[180px] items-center justify-center rounded-lg bg-base-200/60 text-sm opacity-60"> {{ tr("暂无该 IP 的地理位置数据。") }} </div>
            </div>
            <div class="border-t border-base-300 p-5 lg:border-l lg:border-t-0">
              <h2 class="font-semibold">{{ tr("网络与位置") }}</h2>
              <dl class="mt-4 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-3 text-sm">
                <dt class="opacity-60">{{ tr("ASN / AS 组织") }}</dt><dd class="break-words">{{ networkOwner }}</dd>
                <dt class="opacity-60">ISP</dt><dd class="break-words">{{ summary.isp || '-' }}</dd>
                <dt class="opacity-60">{{ tr("地理位置") }}</dt><dd>{{ location }}</dd>
              </dl>
              <div class="my-5 border-t border-base-300"></div>
              <h3 class="font-semibold">{{ tr("发现时间") }}</h3>
              <dl class="mt-4 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-3 text-sm">
                <dt class="opacity-60">{{ tr("首次发现") }}</dt><dd>{{ formatTime(summary.first_seen_at) }}</dd>
                <dt class="opacity-60">{{ tr("最近发现") }}</dt><dd>{{ formatTime(summary.last_seen_at) }}</dd>
                <dt class="opacity-60">{{ tr("推测操作系统") }}</dt><dd><OsFingerprint compact :value="summary.os" /></dd>
              </dl>
            </div>
          </div>
        </section>

        <div role="alert" class="alert alert-info alert-dash text-sm">
          <span>{{ tr("端点按 IP、端口和传输协议区分；被动识别只证明观察到协议流量，不代表源端口开放。") }}</span>
        </div>

        <section class="rounded-xl border border-base-300 bg-base-100 shadow-sm">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-base-300 px-4 py-3">
            <h2 class="font-semibold"><span class="font-mono">{{ assetIp || '-' }}</span> {{ tr("的端口") }}</h2>
            <div class="flex items-center gap-1.5">
              <span class="text-sm opacity-60">{{ tr("共") }} {{ portsTotal }} {{ tr("条") }}</span>
              <button
                type="button"
                class="btn btn-ghost btn-xs btn-square"
                :aria-label="tr(&quot;管理显示列&quot;)"
                :title="tr(&quot;管理显示列&quot;)"
                :aria-expanded="portSettingsOpen"
                @click="openPortSettings"
              >
                <Bolt class="size-4 transition-transform duration-300 ease-out" :class="portSettingsOpen ? 'rotate-180' : ''" aria-hidden="true" />
              </button>
            </div>
          </div>
          <div v-if="portsLoading" class="flex justify-center py-16"><span class="loading loading-spinner loading-lg"></span></div>
          <div v-else-if="ports.length === 0" class="py-16 text-center opacity-60">{{ tr("暂无端口观察记录。") }}</div>
          <div v-else class="overflow-x-auto">
            <table class="table table-fixed w-full min-w-[1080px]">
              <colgroup>
                <col v-for="column in visiblePortColumns" :key="column.key" :style="{ width: `${PORT_COLUMN_WIDTHS[column.key]}px` }">
                <col style="width: 120px">
              </colgroup>
              <thead>
                <tr>
                  <th v-for="column in visiblePortColumns" :key="column.key" :aria-sort="portAriaSort(column.key)">
                    <button type="button" class="flex w-full items-center gap-1 overflow-hidden" @click="togglePortSort(column.key)">
                      <span class="truncate">{{ column.label }}</span>
                      <Transition name="sort-chevron" mode="out-in">
                        <component :is="portSortIcon(column.key)" :key="portSortState(column.key)" class="size-3.5 shrink-0" aria-hidden="true" />
                      </Transition>
                    </button>
                  </th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <template v-for="(port, index) in displayPorts" :key="portRowKey(port)">
                  <tr :class="index % 2 === 1 ? 'bg-base-200/40' : ''">
                    <template v-for="column in visiblePortColumns" :key="column.key">
                      <td v-if="column.key === 'port'"><span class="font-mono font-semibold">{{ port.port }}</span><IntelEvidence :intel="port.intel" :label="tr(&quot;端点情报&quot;)" /></td>
                      <td v-else-if="column.key === 'service'">
                        <div class="flex items-center gap-1.5">
                          <AssetFavicon v-if="port.favicon" :ip="summary.ip" :port="port.port" :protocol="port.protocol" :icon-md5="port.icon_md5" :size="16" />
                          <div>{{ port.protocol || '-' }}<span v-if="port.service || port.data?.service_detection_status === 'incomplete'"> · <ServiceLabel :service="port.service" :data="port.data" :products="port.products || []" :identification="port.product_identification" /></span><ServiceProducts v-else :products="port.products || []" :identification="port.product_identification" compact /></div>
                        </div>
                        <div v-if="port.service_stale" class="mt-1 text-xs text-warning">{{ tr("服务信息早于最近端口观察") }}</div>
                      </td>
                      <td v-else-if="column.key === 'banner'" class="max-w-xs"><CellText :text="port.banner || '-'" /></td>
                      <td v-else-if="column.key === 'os'"><OsFingerprint compact :value="port.os" /></td>
                      <td v-else-if="column.key === 'tech'"><WebTechnologies compact :value="port.web" /></td>
                      <td v-else-if="column.key === 'first_seen_at'" class="whitespace-nowrap">{{ formatTime(port.first_seen_at) }}</td>
                      <td v-else-if="column.key === 'last_seen_at'" class="whitespace-nowrap">{{ formatTime(port.last_seen_at) }}</td>
                      <td v-else-if="column.key === 'source'">
                        <div>{{ port.source }}</div>
                        <div v-if="port.service_source" class="text-xs opacity-60">{{ tr("服务：") }}{{ port.service_source }}</div>
                      </td>
                    </template>
                    <td class="whitespace-nowrap">
                      <div class="flex items-center justify-end gap-1">
                        <button class="btn btn-ghost btn-sm" @click="openHistory(port)">{{ tr("历史") }}</button>
                        <button
                          type="button"
                          class="btn btn-ghost btn-sm btn-square"
                          :aria-label="expandedPortKey === portRowKey(port) ? tr(&quot;收起详情&quot;) : tr(&quot;展开详情&quot;)"
                          :aria-expanded="expandedPortKey === portRowKey(port)"
                          @click="togglePortExpand(port)"
                        >
                          <Transition name="sort-chevron" mode="out-in">
                            <ChevronUp v-if="expandedPortKey === portRowKey(port)" key="up" class="size-4" aria-hidden="true" />
                            <ChevronDown v-else key="down" class="size-4" aria-hidden="true" />
                          </Transition>
                        </button>
                      </div>
                    </td>
                  </tr>
                  <tr>
                    <td :colspan="visiblePortColumns.length + 1" class="p-0">
                      <Transition name="port-detail">
                        <div v-show="expandedPortKey === portRowKey(port)" class="port-detail-transition">
                          <div class="max-h-[36rem] overflow-y-auto bg-base-200/60 p-4">
                            <PortDetailPanel :port="port" :ip="summary.ip" />
                          </div>
                        </div>
                      </Transition>
                    </td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
          <div v-if="portsTotal > PORT_PAGE_SIZE" class="flex items-center justify-end gap-3 border-t border-base-300 px-4 py-3">
            <span class="text-sm opacity-60">{{ tr("第") }} {{ portsPage }} / {{ portsPages }} {{ tr("页") }}</span>
            <button class="btn btn-sm" :disabled="portsLoading || portsOffset === 0" @click="loadPorts(Math.max(0, portsOffset - PORT_PAGE_SIZE))">{{ tr("上一页") }}</button>
            <button class="btn btn-sm" :disabled="portsLoading || portsOffset + PORT_PAGE_SIZE >= portsTotal" @click="loadPorts(portsOffset + PORT_PAGE_SIZE)">{{ tr("下一页") }}</button>
          </div>
          <ColumnSettingsModal
            ref="portSettingsRef"
            :columns="portColumns"
            :hidden-keys="portHiddenKeys"
            :is-default="portColumnsDefault"
            @toggle="togglePortColumn"
            @reset="resetPortColumns"
            @close="portSettingsOpen = false"
          />
        </section>
      </template>
    </div>
    <WebTechnologyTrademarkNotice class="mx-auto max-w-screen-2xl px-4" :endpoints="ports" />
  </main>

  <dialog ref="historyDialogRef" class="modal">
    <div class="modal-box w-[calc(100vw-2rem)] max-w-6xl">
      <div class="flex items-center justify-between gap-3">
        <div>
          <h3 class="text-lg font-bold">{{ tr("端口观察历史") }}</h3>
          <p class="font-mono text-sm opacity-65">{{ assetIp }}:{{ selectedPort?.port }} / {{ selectedPort?.protocol || 'unknown' }}</p>
        </div>
        <button class="btn btn-ghost btn-sm" @click="closeHistory">{{ tr("关闭") }}</button>
      </div>

      <div v-if="historyError" role="alert" class="alert alert-error mt-4"><span>{{ historyError }}</span></div>
      <div v-if="historyLoading" class="flex justify-center py-16"><span class="loading loading-spinner loading-lg"></span></div>
      <div v-else-if="historyItems.length === 0 && !historyError" class="py-16 text-center opacity-60">{{ tr("暂无历史记录。") }}</div>
      <div v-else class="mt-5 overflow-x-auto">
        <table class="table table-sm table-zebra">
          <thead><tr><th>{{ tr("时间") }}</th><th>{{ tr("类型") }}</th><th>{{ tr("状态") }}</th><th>{{ tr("协议 / 服务") }}</th><th>{{ tr("来源") }}</th><th>{{ tr("扫描器") }}</th><th>{{ tr("任务") }}</th><th>{{ tr("数据") }}</th></tr></thead>
          <tbody>
            <template v-for="item in historyItems" :key="item.id">
              <tr>
                <td class="whitespace-nowrap">{{ formatTime(item.observed_at) }}</td>
                <td><span class="badge badge-outline">{{ item.kind === 'service' ? tr("服务") : tr("端口") }}</span></td>
                <td>{{ item.state }}</td>
                <td>{{ item.protocol || '-' }}<span v-if="item.service || item.data?.service_detection_status === 'incomplete'"> · <ServiceLabel :service="item.service" :data="item.data" :products="item.products || []" :identification="item.product_identification" /></span><ServiceProducts v-else :products="item.products || []" :identification="item.product_identification" compact /></td>
                <td>{{ item.source }}</td>
                <td>{{ item.scanner_name || '-' }}</td>
                <td><a class="link font-mono text-xs" :href="`/task/${item.task_id}`">{{ item.task_id.slice(0, 8) }}</a></td>
                <td>
                  <button
                    v-if="hasHistoryDetails(item)"
                    type="button"
                    class="btn btn-ghost btn-xs"
                    :aria-expanded="expandedHistoryItemId === item.id"
                    :aria-controls="`history-data-${item.id}`"
                    @click="toggleHistoryData(item)"
                  >
                    {{ expandedHistoryItemId === item.id ? tr("收起") : tr("查看") }}
                  </button>
                  <span v-else>-</span>
                </td>
              </tr>
              <tr>
                <td :id="`history-data-${item.id}`" colspan="8" class="bg-base-200/60 p-0">
                  <Transition name="history-detail">
                    <div v-show="expandedHistoryItemId === item.id" class="history-detail-transition">
                      <div class="max-h-72 overflow-auto p-4 text-xs">
                        <ServiceProducts v-if="item.product_identification" class="mb-3" :products="item.products || []" :identification="item.product_identification" />
                        <C2ServiceFingerprint v-else-if="item.c2_fingerprint" class="mb-3" :value="item.c2_fingerprint" />
                        <section v-if="item.banner">
                          <h4 class="font-semibold">Banner</h4>
                          <pre class="mt-2 whitespace-pre-wrap break-all font-mono">{{ item.banner }}</pre>
                        </section>
                        <section v-if="item.data" :class="item.banner ? 'mt-4 border-t border-base-300 pt-4' : ''">
                          <h4 class="font-semibold">{{ tr("原始数据") }}</h4>
                          <pre class="mt-2 whitespace-pre-wrap break-all font-mono">{{ JSON.stringify(item.data, null, 2) }}</pre>
                        </section>
                      </div>
                    </div>
                  </Transition>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>

      <div v-if="historyTotal > HISTORY_PAGE_SIZE" class="mt-5 flex items-center justify-end gap-3">
        <span class="text-sm opacity-60">{{ tr("第") }} {{ historyPage }} / {{ historyPages }} {{ tr("页") }}</span>
        <button class="btn btn-sm" :disabled="historyLoading || historyOffset === 0" @click="loadHistory(Math.max(0, historyOffset - HISTORY_PAGE_SIZE))">{{ tr("上一页") }}</button>
        <button class="btn btn-sm" :disabled="historyLoading || historyOffset + HISTORY_PAGE_SIZE >= historyTotal" @click="loadHistory(historyOffset + HISTORY_PAGE_SIZE)">{{ tr("下一页") }}</button>
      </div>
    </div>
    <form method="dialog" class="modal-backdrop"><button @click="closeHistory">{{ tr("关闭") }}</button></form>
  </dialog>

  <dialog ref="tagDialogRef" class="modal">
    <div class="modal-box w-[calc(100vw-2rem)] max-w-3xl">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h3 class="text-lg font-bold">{{ tr("绑定资产标签") }}</h3>
          <p class="mt-1 font-mono text-sm opacity-65">{{ assetIp }}</p>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" @click="closeTagDialog">{{ tr("关闭") }}</button>
      </div>

      <div v-if="tagError" role="alert" class="alert alert-error mt-4 text-sm"><span>{{ tagError }}</span></div>
      <div v-if="tagCatalogLoading" class="flex justify-center py-12"><span class="loading loading-spinner loading-md"></span></div>

      <div v-else class="mt-5 space-y-5">
        <section>
          <h4 class="text-sm font-semibold">{{ tr("已绑定标签") }}</h4>
          <div v-if="assignedTags.length" class="mt-2 flex flex-wrap gap-2">
            <button
              v-for="tag in assignedTags"
              :key="tag.id"
              type="button"
              class="btn btn-sm"
              :class="tag.kind === 'malicious' ? 'btn-error' : tag.kind === 'benign' ? 'btn-success' : 'btn-info'"
              :disabled="tagActionLoading"
              :title="tr(&quot;{0} · {1}（点击移除）&quot;, [tag.category_name || &#39;未分类&#39;, tag.description || tag.name])"
              @click="removeTag(tag)"
            >
              {{ tag.name }} ×
            </button>
          </div>
          <p v-else class="mt-2 text-sm opacity-60">{{ tr("该 IP 暂无标签。") }}</p>
        </section>

        <section class="rounded-lg bg-base-200/60 p-4">
          <h4 class="text-sm font-semibold">{{ tr("添加已有标签") }}</h4>
          <div class="mt-3 flex flex-col gap-2 sm:flex-row">
            <select v-model="selectedTagId" class="select select-bordered w-full" :disabled="tagActionLoading || availableTags.length === 0">
              <option value="">{{ availableTags.length ? tr("选择标签") : tr("没有可添加的标签") }}</option>
              <option v-for="tag in availableTags" :key="tag.id" :value="tag.id">{{ tag.category_name || tr("未分类") }} · {{ tag.name }}</option>
            </select>
            <button type="button" class="btn btn-neutral" :disabled="tagActionLoading || !selectedTagId" @click="assignTag()">{{ tr("添加") }}</button>
          </div>
        </section>

        <div class="flex items-center justify-between gap-3 rounded-lg border border-base-300 p-4 text-sm">
          <span class="opacity-65">{{ tr("标签分类、名称和风险属性由标签中心统一维护。") }}</span>
          <a class="btn btn-ghost btn-sm" href="/admin/tags">{{ tr("打开标签管理") }}</a>
        </div>
      </div>
    </div>
    <form method="dialog" class="modal-backdrop"><button>{{ tr("关闭") }}</button></form>
  </dialog>
</template>

<style>
.history-detail-enter-active,
.history-detail-leave-active {
  overflow: hidden;
  transition: max-height 180ms ease, opacity 180ms ease;
}

.history-detail-enter-from,
.history-detail-leave-to {
  max-height: 0;
  opacity: 0;
}

.history-detail-enter-to,
.history-detail-leave-from {
  max-height: 18rem;
  opacity: 1;
}

@media (prefers-reduced-motion: reduce) {
  .history-detail-enter-active,
  .history-detail-leave-active {
    transition: none;
  }
}

.port-detail-enter-active,
.port-detail-leave-active {
  overflow: hidden;
  transition: max-height 240ms ease, opacity 240ms ease;
}
.port-detail-enter-from,
.port-detail-leave-to {
  max-height: 0;
  opacity: 0;
}
.port-detail-enter-to,
.port-detail-leave-from {
  max-height: 40rem;
  opacity: 1;
}
@media (prefers-reduced-motion: reduce) {
  .port-detail-enter-active,
  .port-detail-leave-active {
    transition: none;
  }
}

.sort-chevron-enter-active,
.sort-chevron-leave-active {
  transition: opacity 150ms ease, transform 150ms ease;
}
.sort-chevron-enter-from {
  opacity: 0;
  transform: translateY(2px);
}
.sort-chevron-leave-to {
  opacity: 0;
  transform: translateY(-2px);
}
@media (prefers-reduced-motion: reduce) {
  .sort-chevron-enter-active,
  .sort-chevron-leave-active {
    transition: none;
  }
}
</style>
