import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { ref, watch, toValue, nextTick } from 'vue'

const source = readFileSync(new URL('./useResourceEvents.js', import.meta.url), 'utf8').replace(/^import .*\n/gm, '').replace('export function', 'function')
function setup() {
  let dispose
  const subscriptions = []
  const useResourceEvents = vm.runInNewContext(`${source}\nuseResourceEvents`, {
    watch, toValue, onBeforeUnmount: fn => { dispose = fn },
    observeResource: (url, refresh) => { const subscription = { url, refresh, stopped: false }; subscriptions.push(subscription); return () => { subscription.stopped = true } },
  })
  return { useResourceEvents, subscriptions, dispose: () => dispose() }
}

test('an event waits for a foreground action and refreshes once it finishes', async () => {
  const page = setup(), busy = ref(true)
  let calls = 0
  page.useResourceEvents('/api/product-rules/status/events', () => { calls++ }, { busy: () => busy.value })
  const pending = page.subscriptions[0].refresh()
  assert.equal(calls, 0)
  busy.value = false
  await pending
  assert.equal(calls, 1)
  page.dispose()
})

test('changing resources cancels the old pending refresh and closes its observer', async () => {
  const page = setup(), busy = ref(true), url = ref('/api/scanner/a/events')
  let calls = 0
  page.useResourceEvents(url, () => { calls++ }, { busy: () => busy.value })
  const pending = page.subscriptions[0].refresh()
  url.value = '/api/scanner/b/events'
  await nextTick(); await pending
  assert.equal(page.subscriptions[0].stopped, true)
  assert.equal(page.subscriptions[1].url, '/api/scanner/b/events')
  busy.value = false
  await nextTick()
  assert.equal(calls, 0)
  await page.subscriptions[1].refresh()
  assert.equal(calls, 1)
  page.dispose()
})

test('unmount releases a deferred refresh without issuing a query', async () => {
  const page = setup(), busy = ref(true)
  let calls = 0
  page.useResourceEvents('/api/admin/backups/jobs/events', () => { calls++ }, { busy: () => busy.value })
  const pending = page.subscriptions[0].refresh()
  page.dispose()
  await pending
  busy.value = false
  assert.equal(calls, 0)
  assert.equal(page.subscriptions[0].stopped, true)
})
