import assert from 'node:assert/strict'
import test from 'node:test'
import { createInboxNotifications } from './useInboxNotifications.js'

function fakeTimers() {
  let next = 0
  const pending = new Map()
  return {
    setTimeout: (fn, ms) => { const id = ++next; pending.set(id, { fn, ms }); return id },
    clearTimeout: id => pending.delete(id),
    async tick() {
      const entries = [...pending.values()]
      pending.clear()
      for (const { fn } of entries) await fn()
    },
    delays: () => [...pending.values()].map(entry => entry.ms),
    size: () => pending.size,
  }
}

function fakeHttp(overrides = {}) {
  const calls = []
  const ok = data => ({ data: { success: true, data } })
  const client = {
    calls,
    get: async (url, options) => {
      calls.push({ method: 'GET', url, options })
      if (overrides.get) return overrides.get(url, options)
      if (url.endsWith('/unread-count')) return ok({ count: 3, by_category: { task: 2, alert: 1 } })
      if (url.endsWith('/notifications')) return ok({ items: Array.from({ length: 10 }, (_, i) => ({ id: `n${i}`, category: 'task', read_at: null })), next_before: null })
      if (url.endsWith('/preferences')) return ok({ task: false })
      return ok({})
    },
    post: async (url, body) => { calls.push({ method: 'POST', url, body }); return ok({ updated: 1 }) },
    put: async (url, body) => { calls.push({ method: 'PUT', url, body }); return ok(body) },
    delete: async url => { calls.push({ method: 'DELETE', url }); return ok({ dismissed: true }) },
  }
  return client
}

function createTestInbox(options) { return createInboxNotifications({ observe: () => () => {}, ...options }) }

const visibility = { hidden: false, addEventListener() {}, removeEventListener() {} }

test('start observes only the current user inbox and stop releases the subscription', async () => {
  const httpClient = fakeHttp()
  let refresh, path, stops = 0, opens = 0
  const inbox = createInboxNotifications({ httpClient, observe: (url, callback) => {
    opens++; path = url; refresh = callback; return () => { stops++ }
  } })
  await inbox.start(); await inbox.start()
  assert.equal(opens, 1)
  assert.equal(path, '/api/inbox/events')
  assert.equal(inbox.unreadCount.value, 3)
  const previous = httpClient.calls.length
  await refresh()
  assert.equal(httpClient.calls.length, previous + 1)
  inbox.stop()
  assert.equal(stops, 1)
  assert.equal(inbox.unreadCount.value, 0)
  assert.deepEqual(inbox.recent.value, [])
})

test('stopping during the initial query cannot restore stale unread counts', async () => {
  let resolve
  const httpClient = fakeHttp({ get: () => new Promise(done => { resolve = done }) })
  const inbox = createTestInbox({ httpClient })
  const request = inbox.start()
  inbox.stop()
  resolve({ data: { success: true, data: { count: 9 } } })
  await request
  assert.equal(inbox.unreadCount.value, 0)
})

test('recent list is capped at eight and markRead updates read state and counts', async () => {
  const timers = fakeTimers()
  const httpClient = fakeHttp()
  const inbox = createTestInbox({ httpClient, timers, visibility })
  await inbox.loadRecent()
  assert.equal(inbox.recent.value.length, 8)
  await inbox.markRead({ ids: ['n0'] })
  assert.ok(inbox.recent.value[0].read_at)
  assert.equal(inbox.recent.value[1].read_at, null)
  const readCall = httpClient.calls.find(call => call.method === 'POST')
  assert.equal(readCall.url, '/api/inbox/read')
  assert.deepEqual(readCall.body, { ids: ['n0'] })
  await inbox.markRead({ all: true })
  assert.ok(inbox.recent.value.every(item => item.read_at))
  await inbox.dismiss('n1')
  assert.equal(inbox.recent.value.length, 7)
  inbox.stop()
})

test('preferences load with defaults and save round-trips', async () => {
  const timers = fakeTimers()
  const httpClient = fakeHttp()
  const inbox = createTestInbox({ httpClient, timers, visibility })
  await inbox.loadPrefs()
  assert.equal(inbox.prefs.value.task, false)
  assert.equal(inbox.prefs.value.monitor, true)
  await inbox.savePrefs({ task: true, monitor: false, alert: true, security: true, report: true })
  assert.equal(inbox.prefs.value.monitor, false)
  const put = httpClient.calls.find(call => call.method === 'PUT')
  assert.equal(put.url, '/api/inbox/preferences')
  inbox.stop()
})
