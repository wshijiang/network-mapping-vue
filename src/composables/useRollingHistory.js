import { onBeforeUnmount, ref } from 'vue'
import { createHistoryUpdates } from '../utils/historyUpdates.js'
import http from '../utils/http.js'
import { createResourceObserver } from '../utils/resourceEvents.js'

export function useRollingHistory(path, { update, failedToLoad, updateAnnotations }) {
  const loading = ref(false)
  const failed = ref(false)
  const hasLoaded = ref(false)
  const lastUpdatedAt = ref(null)
  let observer, request, revision = 0, dataRevision = 0

  function stop() {
    revision++
    observer?.stop()
    observer = undefined
    request?.abort()
    request = undefined
  }

  function apply(params, rollingRange, durationMs) {
    stop()
    const activeRevision = revision
    const current = () => activeRevision === revision
    let hasAppliedResult = false
    let reportedError = false
    let lastFallbackAt = -Infinity
    loading.value = true

    function deliver(points, meta, queriedRange) {
      update(points, meta)
      hasAppliedResult = true
      hasLoaded.value = true
      failed.value = false
      lastUpdatedAt.value = new Date()
      loading.value = false
      const appliedData = ++dataRevision
      void updateAnnotations(queriedRange, () => current() && dataRevision === appliedData)
    }

    async function readHistory() {
      if (!current() || (rollingRange && Date.now() - lastFallbackAt < 60_000)) return
      lastFallbackAt = Date.now()
      const controller = new AbortController()
      request?.abort()
      request = controller
      loading.value = !hasAppliedResult
      let query = params
      if (rollingRange) {
        const end = new Date()
        query = {
          ...params,
          start_at: new Date(end.getTime() - durationMs).toISOString(),
          end_at: end.toISOString(),
        }
      }
      try {
        const response = await http.get(path, { params: query, signal: controller.signal })
        if (!current() || controller.signal.aborted) return
        if (response.data?.success !== true || !Array.isArray(response.data?.data?.points)) {
          throw new Error('invalid_history_response')
        }
        deliver(response.data.data.points, response.data.meta, query)
      } catch (error) {
        if (!current() || controller.signal.aborted) return
        failed.value = !hasLoaded.value
        if (!hasAppliedResult && !reportedError) {
          reportedError = true
          failedToLoad(error)
        }
      } finally {
        if (current() && request === controller) {
          loading.value = false
          request = undefined
        }
      }
    }

    if (!rollingRange) {
      void readHistory()
      return
    }

    const acceptFrame = createHistoryUpdates()
    const query = new URLSearchParams({ range: rollingRange, granularity: params.granularity })
    observer = createResourceObserver(`${path}/events?${query}`, {
      refreshOnDisconnect: true,
      snapshotReady: frame => frame.complete === true,
    })
    observer.subscribe(readHistory, (frame) => {
      if (!current()) return
      const result = acceptFrame(frame)
      if (!result) return
      request?.abort()
      request = undefined
      deliver(result.points, result.meta, result.meta)
    })
  }

  onBeforeUnmount(stop)
  return { apply, loading, failed, hasLoaded, lastUpdatedAt }
}
