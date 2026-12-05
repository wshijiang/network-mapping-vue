import http from './http'
import { observeResource } from './resourceEvents'
import { applyTimeSettings } from './systemTime'

let pending
export async function loadSystemPreferences() {
  if (pending) return pending
  pending = http.get('/api/system/preferences').then((response) => {
    if (!response.data?.success) throw new Error('系统设置加载失败')
    applyTimeSettings(response.data.data)
    return response.data.data
  }).finally(() => { pending = null })
  return pending
}

export function syncSystemPreferences() {
  let stop, disposed = false
  const refresh = () => {
    if (!disposed && document.visibilityState === 'visible') return loadSystemPreferences().catch(() => {})
  }
  const refreshAfterPending = async () => {
    // A manual/focus read may have started before this change committed.
    if (pending) await pending.catch(() => {})
    return refresh()
  }
  const start = () => { if (!disposed && !stop) stop = observeResource('/api/system/preferences/events', refreshAfterPending) }
  const suspend = () => { stop?.(); stop = null }
  window.addEventListener('focus', refresh)
  document.addEventListener('visibilitychange', refresh)
  window.addEventListener('pagehide', suspend)
  window.addEventListener('pageshow', start)
  start()
  return () => {
    disposed = true; suspend()
    window.removeEventListener('focus', refresh)
    document.removeEventListener('visibilitychange', refresh)
    window.removeEventListener('pagehide', suspend)
    window.removeEventListener('pageshow', start)
  }
}
