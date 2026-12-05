import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { createResourceObserver, observeResource, readResourceEvents } from './resourceEvents.js'

const flush = async () => { await nextTurn(); await nextTurn() }
function clock() {
  let now = 0, id = 0
  const tasks = new Map()
  return {
    tasks,
    setTimeout(fn, ms) { tasks.set(++id, { fn, at: now + ms }); return id },
    clearTimeout(id) { tasks.delete(id) },
    async advance(ms) {
      const end = now + ms
      while (true) {
        const entry = [...tasks].filter(([, task]) => task.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!entry) break
        now = entry[1].at; tasks.delete(entry[0]); entry[1].fn(); await flush()
      }
      now = end; await flush()
    },
  }
}
function transport() {
  const requests = []
  let writer
  return {
    requests,
    fetcher: async (url, options) => {
      requests.push({ url, options })
      const body = new ReadableStream({ start(controller) {
        writer = controller
        options.signal.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')), { once: true })
      } })
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
    },
    send(name, data = {}) { writer.enqueue(new TextEncoder().encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`)) },
    close() { writer.close() },
  }
}
function setup(extra = {}) {
  const timers = clock(), network = transport()
  const listeners = new Map()
  const visibility = { hidden: false, addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) }
  const options = { ...network, prepare: async () => {}, resolveUrl: path => `https://api.test${path}`, timers, visibility, random: () => 0.5, ...extra }
  return { timers, network, listeners, visibility, options }
}

test('SSE parser handles UTF-8 byte boundaries, CRLF, comments and multiline data', async () => {
  const input = new TextEncoder().encode(': ping\r\nevent: changed\r\ndata: 中文\r\ndata: next\r\n\r\nevent: ready\ndata: {}\n\n')
  const events = []
  const stream = new ReadableStream({ start(controller) { for (const byte of input) controller.enqueue(Uint8Array.of(byte)); controller.close() } })
  await readResourceEvents(stream, (...event) => events.push(event))
  assert.deepEqual(events, [['changed', '中文\nnext'], ['ready', '{}']])
})

test('oversized events are rejected and the reader is cancelled', async () => {
  let cancelled = false
  const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(`data: ${'x'.repeat(65537)}\n\n`)) }, cancel() { cancelled = true } })
  await assert.rejects(readResourceEvents(stream, () => {}), /too_large/)
  assert.equal(cancelled, true)
})

test('ready resynchronizes, bursts coalesce, in-flight updates are retained and stop releases timers', async () => {
  const { options, network, timers, listeners } = setup()
  const observer = createResourceObserver('/api/reports/events', options)
  let calls = 0, release
  observer.subscribe(async () => { calls++; if (calls === 2) await new Promise(resolve => { release = resolve }) })
  await flush(); network.send('ready'); await flush(); await timers.advance(300)
  assert.equal(calls, 1)
  assert.equal(network.requests[0].url, 'https://api.test/api/reports/events')
  assert.equal(network.requests[0].options.credentials, 'include')
  for (let n = 0; n < 20; n++) network.send('changed')
  await flush(); await timers.advance(300)
  assert.equal(calls, 2)
  network.send('changed'); await flush(); await timers.advance(300)
  assert.equal(calls, 2)
  release(); await flush()
  assert.equal(calls, 3)
  network.send('heartbeat'); await flush(); await timers.advance(20000)
  assert.equal(calls, 3, 'healthy streams do not poll')
  observer.stop()
  assert.equal(timers.tasks.size, 0)
  assert.equal(listeners.size, 0)
})

test('fallback runs during outage and stops after a successful reconnect', async () => {
  const { options, network, timers } = setup({ fallbackMs: 5000 })
  let attempts = 0, calls = 0
  const observer = createResourceObserver('/api/data-export/tasks/events', {
    ...options, fetcher: async (...args) => ++attempts < 4 ? new Response('', { status: 503 }) : network.fetcher(...args),
  })
  observer.subscribe(() => { calls++ })
  await flush(); await timers.advance(5000)
  assert.ok(calls >= 1)
  await timers.advance(2000); network.send('ready'); await flush(); await timers.advance(300)
  const current = calls
  await timers.advance(15000)
  assert.equal(calls, current)
  observer.stop(); assert.equal(timers.tasks.size, 0)
})

test('401 and stream-level unauthorized stop reconnects and invoke session expiry', async () => {
  for (const throughStream of [false, true]) {
    let expired = 0
    const { options, network, timers } = setup({ unauthorized: () => { expired++ } })
    const observer = createResourceObserver('/api/reports/events', throughStream ? options : { ...options, fetcher: async () => new Response('', { status: 401 }) })
    await flush()
    if (throughStream) { network.send('unauthorized'); await flush() }
    await timers.advance(120000)
    assert.equal(expired, 1)
    assert.equal(timers.tasks.size, 0)
    observer.stop()
  }
})

test('403 refreshes resource permission state once and never falls back', async () => {
  const { options, timers } = setup({ fetcher: async () => new Response('', { status: 403 }) })
  const observer = createResourceObserver('/api/reports/events', options)
  let calls = 0
  observer.subscribe(() => { calls++ })
  await flush(); await timers.advance(120000)
  assert.equal(calls, 1); assert.equal(timers.tasks.size, 0)
  observer.stop()
})

test('hidden pages disconnect; visibility restores a fresh stream and snapshot', async () => {
  const { options, visibility, network, timers, listeners } = setup()
  const observer = createResourceObserver('/api/reports/events', options)
  let calls = 0
  observer.subscribe(() => { calls++ })
  await flush(); network.send('ready'); await flush(); await timers.advance(300)
  visibility.hidden = true; listeners.get('visibilitychange')(); await flush()
  await timers.advance(120000)
  assert.equal(network.requests.length, 1)
  visibility.hidden = false; listeners.get('visibilitychange')(); await timers.advance(0)
  assert.equal(network.requests.length, 2)
  network.send('ready'); await flush(); await timers.advance(300)
  assert.equal(calls, 2)
  observer.stop(); assert.equal(timers.tasks.size, 0)
})

test('same resource URL shares a connection until its last subscriber exits', async () => {
  const { options, network, timers } = setup()
  let a = 0, b = 0
  const stopA = observeResource('/api/reports/shared/events', () => { a++ }, options)
  const stopB = observeResource('/api/reports/shared/events', () => { b++ }, options)
  await flush(); assert.equal(network.requests.length, 1)
  network.send('ready'); await flush(); await timers.advance(300)
  assert.equal(a, 1); assert.equal(b, 1)
  stopA(); stopA()
  assert.equal(network.requests[0].options.signal.aborted, false)
  network.send('changed'); await flush(); await timers.advance(300)
  assert.equal(a, 1); assert.equal(b, 2)
  stopB(); assert.equal(network.requests[0].options.signal.aborted, true)
  assert.equal(timers.tasks.size, 0)
})

test('index visibility repair is bounded and reset by a new event', async () => {
  const { options, network, timers } = setup({ settleDelays: [2000, 10000, 30000] })
  const observer = createResourceObserver('/api/task/id/events', options)
  let calls = 0
  observer.subscribe(() => { calls++ })
  await flush(); network.send('ready'); await flush(); await timers.advance(30000)
  assert.equal(calls, 4)
  network.send('heartbeat'); await flush(); await timers.advance(10000)
  assert.equal(calls, 4)
  observer.stop(); assert.equal(timers.tasks.size, 0)
})


test('snapshot subscribers consume data directly and use GET only on transport fallback', async () => {
  const { options, network, timers } = setup()
  const observer = createResourceObserver('/api/data/system-data/events', options)
  let queries = 0
  const values = []
  observer.subscribe(() => { queries++ }, value => values.push(value))
  await flush(); network.send('ready'); network.send('snapshot', { total_c: 1, status_item: [{ create_at: 10 }], cpu_details: 'x'.repeat(100000) })
  await flush(); await timers.advance(300)
  assert.equal(queries, 0)
  assert.equal(values[0].status_item[0].create_at, 10)
  assert.equal(values[0].cpu_details.length, 100000)
  let replay
  observer.subscribe(() => {}, value => { replay = value })
  assert.equal(replay.status_item[0].create_at, 10)
  network.send('snapshot', { total_c: 1, status_item: [{ create_at: 11 }] })
  await flush()
  assert.equal(values.at(-1).status_item[0].create_at, 11)
  network.close(); await flush(); await timers.advance(30000)
  assert.ok(queries > 0)
  observer.stop()
  assert.equal(timers.tasks.size, 0)
})

test('multipart snapshots stop fallback only after the complete window arrives', async () => {
  const { options, network, timers } = setup({ fallbackMs: 5000 })
  const observer = createResourceObserver('/api/data/system-resource-history/events?range=30m', {
    ...options, snapshotReady: frame => frame.complete, refreshOnDisconnect: true,
  })
  let queries = 0
  observer.subscribe(() => { queries++ }, () => {})
  await flush()
  network.send('ready')
  network.send('snapshot', { complete: false })
  await flush()
  assert.equal(queries, 0)
  network.close()
  await flush()
  assert.equal(queries, 1)
  await timers.advance(1000)
  network.send('ready')
  network.send('snapshot', { complete: false })
  await flush()
  await timers.advance(4000)
  assert.equal(queries, 2)
  network.send('snapshot', { complete: true })
  await flush()
  await timers.advance(15000)
  assert.equal(queries, 2)
  observer.stop()
})
