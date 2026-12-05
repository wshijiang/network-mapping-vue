import { apiUrl, loadFrontendDeployment } from './frontendDeployment.js'
import { handleUnauthorized } from './http.js'

// Resource observation is shared only for exactly the same resource URL.
const observers = new Map()

export async function readResourceEvents(body, onEvent, onActivity = () => {}, maxEventBytes = 65536) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = '', event = '', data = [], pendingCR = false, eventSize = 0
  function line(value) {
    if (!value) {
      if (data.length) onEvent(event || 'message', data.join('\n'))
      event = ''; data = []; eventSize = 0
      return
    }
    eventSize += value.length
    if (eventSize > maxEventBytes) throw new Error('resource_event_too_large')
    if (value.startsWith(':')) return
    const colon = value.indexOf(':')
    const field = colon < 0 ? value : value.slice(0, colon)
    const content = colon < 0 ? '' : value.slice(colon + 1).replace(/^ /, '')
    if (field === 'event') event = content
    if (field === 'data') data.push(content)
  }
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) return
      onActivity()
      let chunk = decoder.decode(value, { stream: true })
      if (!chunk) continue
      if (pendingCR && chunk.startsWith('\n')) chunk = chunk.slice(1)
      pendingCR = chunk.endsWith('\r')
      buffer += chunk.replace(/\r\n|\r/g, '\n')
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        line(buffer.slice(0, index)); buffer = buffer.slice(index + 1)
      }
      if (buffer.length + data.reduce((size, item) => size + item.length, 0) > maxEventBytes) throw new Error('resource_event_too_large')
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

// Injectable transport/timers make disconnect, backpressure and cleanup testable.
export function createResourceObserver(path, {
  fetcher = globalThis.fetch, resolveUrl = apiUrl, prepare = loadFrontendDeployment,
  unauthorized = handleUnauthorized, timers = globalThis,
  visibility = globalThis.document, random = Math.random, fallbackMs = 30000, settleDelays = [], maxEventBytes = 1048576,
  snapshotReady, refreshOnDisconnect = false,
} = {}) {
  const subscribers = new Set()
  let controller, reconnectTimer, fallbackTimer, watchdog, batchTimer
  let stopped = false, failures = 0, connected = false, terminal = false
  let generation = 0, settleTimers = [], lastSnapshot, skipSnapshotRefresh = false

  function dispatch(skipSnapshots = false) {
    if (stopped || terminal || visibility?.hidden) return
    for (const subscriber of subscribers) if (!skipSnapshots || !subscriber.snapshot) subscriber.invalidate()
  }
  function settle() {
    for (const timer of settleTimers) timers.clearTimeout(timer)
    settleTimers = settleDelays.map(delay => timers.setTimeout(dispatch, delay))
  }
  function invalidate(skipSnapshots = false) {
    skipSnapshotRefresh = batchTimer == null ? skipSnapshots : skipSnapshotRefresh && skipSnapshots
    if (batchTimer != null) return
    batchTimer = timers.setTimeout(() => { batchTimer = null; dispatch(skipSnapshotRefresh) }, 300)
  }
  function stopFallback() { timers.clearTimeout(fallbackTimer); fallbackTimer = null }
  function fallback() {
    if (stopped || terminal || connected || fallbackTimer != null) return
    fallbackTimer = timers.setTimeout(() => {
      fallbackTimer = null
      dispatch()
      fallback()
    }, Math.max(5000, fallbackMs) * Math.min(4, Math.max(1, failures)))
  }
  function terminate() {
    terminal = true
    stopFallback()
    timers.clearTimeout(reconnectTimer)
    for (const timer of settleTimers) timers.clearTimeout(timer)
    controller?.abort()
  }
  function onEvent(name, data) {
    if (name === 'unauthorized') { terminate(); unauthorized(); return }
    if (name === 'forbidden') { terminate(); dispatchForbidden(); return }
    if (name === 'unavailable') throw new Error('resource_events_unavailable')
    if (name === 'snapshot') {
      lastSnapshot = JSON.parse(data)
      for (const subscriber of subscribers) subscriber.snapshot?.(lastSnapshot)
      if (snapshotReady?.(lastSnapshot)) {
        connected = true
        failures = 0
        stopFallback()
      }
      return
    }
    if (name === 'ready' && !snapshotReady) {
      connected = true; failures = 0; stopFallback(); invalidate(true); settle()
    } else if (name === 'changed' || name === 'resync_required') { invalidate(); settle() }
  }
  function dispatchForbidden() {
    // Let the existing query display its normal resource permission state once.
    for (const subscriber of subscribers) subscriber.invalidate()
  }
  async function connect() {
    if (stopped || terminal || visibility?.hidden) return
    const current = ++generation
    let retryAfter = 0
    const request = new AbortController()
    controller = request
    const activity = () => {
      if (current !== generation) return
      timers.clearTimeout(watchdog)
      watchdog = timers.setTimeout(() => request.abort(), 45000)
    }
    watchdog = timers.setTimeout(() => request.abort(), 10000)
    try {
      await prepare()
      if (stopped || terminal || request.signal.aborted || current !== generation) return
      const response = await fetcher(resolveUrl(path), {
        credentials: 'include', redirect: 'error', cache: 'no-store',
        headers: { Accept: 'text/event-stream' }, signal: request.signal,
      })
      if (stopped || current !== generation) { await response.body?.cancel(); return }
      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after'))
        if (Number.isFinite(seconds) && seconds > 0) retryAfter = Math.min(seconds * 1000, 3600000)
      }
      if (response.status === 401) { terminate(); unauthorized(); return }
      if (response.status === 403) { terminate(); dispatchForbidden(); return }
      if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
        await response.body?.cancel()
        throw new Error('resource_events_unavailable')
      }
      activity()
      await readResourceEvents(response.body, (name, data) => {
        if (!stopped && current === generation) onEvent(name, data)
      }, activity, maxEventBytes)
      if (!stopped && !terminal) throw new Error('resource_events_disconnected')
    } catch {
      if (stopped || terminal || visibility?.hidden || current !== generation) return
      connected = false; failures += 1
      if (refreshOnDisconnect && failures === 1) dispatch()
      fallback()
      reconnectTimer = timers.setTimeout(connect, Math.max(retryAfter, Math.min(30000, 1000 * 2 ** Math.min(failures - 1, 5)) * (0.75 + random() * 0.5)))
    } finally { if (current === generation) timers.clearTimeout(watchdog) }
  }
  function onVisibility() {
    if (terminal || stopped) return
    timers.clearTimeout(reconnectTimer)
    stopFallback()
    connected = false
    ++generation
    timers.clearTimeout(watchdog)
    controller?.abort()
    // Let the previous read settle before replacing its controller.
    if (!visibility?.hidden) reconnectTimer = timers.setTimeout(connect, 0)
  }
  visibility?.addEventListener('visibilitychange', onVisibility)
  void connect()
  return {
    subscribe(refresh, snapshot) {
      let active = true, running = false, dirty = false
      const subscriber = { snapshot, async invalidate() {
        dirty = true
        if (running) return
        running = true
        try {
          while (active && dirty) {
            dirty = false
            try { await refresh() } catch { /* Existing query renders errors. */ }
          }
        } finally { running = false }
      } }
      subscribers.add(subscriber)
      if (connected) {
        if (snapshot && lastSnapshot !== undefined) snapshot(lastSnapshot)
        else if (!snapshot) subscriber.invalidate()
      }
      return () => { active = false; subscribers.delete(subscriber) }
    },
    stop() {
      stopped = true
      controller?.abort()
      for (const timer of [reconnectTimer, fallbackTimer, watchdog, batchTimer, ...settleTimers]) timers.clearTimeout(timer)
      visibility?.removeEventListener('visibilitychange', onVisibility)
      subscribers.clear()
    },
  }
}

export function observeResource(path, refresh, options) {
  let entry = observers.get(path)
  if (!entry) {
    entry = { observer: createResourceObserver(path, options), count: 0 }
    observers.set(path, entry)
  }
  entry.count += 1
  const unsubscribe = entry.observer.subscribe(refresh, options?.snapshot)
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    unsubscribe()
    if (--entry.count === 0) { entry.observer.stop(); observers.delete(path) }
  }
}
