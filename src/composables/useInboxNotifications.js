import { ref } from 'vue'
import http from '../utils/http.js'
import { observeResource } from '../utils/resourceEvents.js'

const ZERO_CATEGORIES = { task: 0, monitor: 0, alert: 0, security: 0, report: 0 }

// 铃铛与收件箱共享当前用户资源流和未读状态。工厂允许注入查询和事件观察器。
export function createInboxNotifications({
  httpClient = http,
  observe = observeResource,
} = {}) {
  const unreadCount = ref(0)
  const byCategory = ref({ ...ZERO_CATEGORIES })
  const recent = ref([])
  const recentLoading = ref(false)
  const prefs = ref({ task: true, monitor: true, alert: true, security: true, report: true })
  let stopObservation = null
  let running = false
  let countController = null
  let recentController = null

  async function refreshCounts() {
    countController?.abort()
    const controller = new AbortController()
    countController = controller
    try {
      const response = await httpClient.get('/api/inbox/unread-count', { signal: controller.signal })
      if (controller.signal.aborted) return
      const data = response.data?.data
      if (response.data?.success !== true || !data) throw new Error('invalid inbox count response')
      unreadCount.value = Number(data.count) || 0
      byCategory.value = { ...ZERO_CATEGORIES, ...data.by_category }
    } catch {
      if (controller.signal.aborted) return
    }
  }

  async function start() {
    if (running) return
    running = true
    stopObservation = observe('/api/inbox/events', refreshCounts)
    await refreshCounts()
  }

  function stop() {
    running = false
    stopObservation?.()
    stopObservation = null
    countController?.abort()
    recentController?.abort()
    unreadCount.value = 0
    byCategory.value = { ...ZERO_CATEGORIES }
    recent.value = []
  }

  async function loadRecent() {
    recentController?.abort()
    const controller = new AbortController()
    recentController = controller
    recentLoading.value = true
    try {
      const response = await httpClient.get('/api/inbox/notifications', { signal: controller.signal })
      if (controller.signal.aborted) return
      const data = response.data?.data
      if (response.data?.success !== true || !Array.isArray(data?.items)) throw new Error('invalid inbox list response')
      recent.value = data.items.slice(0, 8)
    } catch {
      if (!controller.signal.aborted) recent.value = []
    } finally {
      if (!controller.signal.aborted) recentLoading.value = false
    }
  }

  async function markRead(payload) {
    const response = await httpClient.post('/api/inbox/read', payload)
    if (response.data?.success !== true) throw new Error('invalid inbox read response')
    const now = new Date().toISOString()
    if (payload.all) {
      recent.value = recent.value.map(item => (
        payload.category && item.category !== payload.category ? item : { ...item, read_at: item.read_at || now }
      ))
    } else {
      const ids = new Set(payload.ids || [])
      recent.value = recent.value.map(item => (ids.has(item.id) ? { ...item, read_at: item.read_at || now } : item))
    }
    await refreshCounts()
    return response.data.data
  }

  async function dismiss(id) {
    const response = await httpClient.delete(`/api/inbox/notifications/${id}`)
    if (response.data?.success !== true) throw new Error('invalid inbox dismiss response')
    recent.value = recent.value.filter(item => item.id !== id)
    await refreshCounts()
  }

  async function loadPrefs() {
    const response = await httpClient.get('/api/inbox/preferences')
    const data = response.data?.data
    if (response.data?.success !== true || !data) throw new Error('invalid inbox preferences response')
    prefs.value = { task: true, monitor: true, alert: true, security: true, report: true, ...data }
    return prefs.value
  }

  async function savePrefs(next) {
    const response = await httpClient.put('/api/inbox/preferences', next)
    const data = response.data?.data
    if (response.data?.success !== true || !data) throw new Error('invalid inbox preferences response')
    prefs.value = { task: true, monitor: true, alert: true, security: true, report: true, ...data }
    return prefs.value
  }

  function dispose() { stop() }

  return {
    unreadCount, byCategory, recent, recentLoading, prefs,
    start, stop, dispose, refreshCounts, loadRecent, markRead, dismiss, loadPrefs, savePrefs,
  }
}

export const inboxNotifications = createInboxNotifications()
