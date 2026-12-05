import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
const source = readFileSync(new URL('./systemPreferences.js', import.meta.url), 'utf8').replace(/^import .*\n/gm, '').replaceAll('export ', '')
function setup() {
  const requests = [], subscriptions = [], applied = [], listeners = new Map()
  const target = { addEventListener: (name, callback) => listeners.set(name, callback), removeEventListener: name => listeners.delete(name) }
  const api = vm.runInNewContext(`${source}\n;({loadSystemPreferences,syncSystemPreferences})`, {
    http: { get: () => new Promise(resolve => requests.push(resolve)) }, applyTimeSettings: value => applied.push(value),
    observeResource: (url, refresh) => { const sub = { url, refresh, stopped: false }; subscriptions.push(sub); return () => { sub.stopped = true } },
    window: target, document: { ...target, visibilityState: 'visible' },
  })
  return { ...api, requests, subscriptions, applied, listeners }
}
const response = revision => ({ data: { success: true, data: { revision } } })
test('a preferences event follows up a focus read that started before the change', async () => {
  const p = setup(), dispose = p.syncSystemPreferences()
  const initial = p.loadSystemPreferences()
  const event = p.subscriptions[0].refresh()
  p.requests[0](response(1)); await initial; await new Promise(resolve => setImmediate(resolve))
  assert.equal(p.requests.length, 2)
  p.requests[1](response(2)); await event
  assert.equal(p.applied.at(-1).revision, 2)
  dispose()
  assert.equal(p.listeners.size, 0)
})
test('page cache restore recreates the observer and disposal cancels pending follow-up', async () => {
  const p = setup(), dispose = p.syncSystemPreferences()
  p.listeners.get('pagehide')()
  assert.equal(p.subscriptions[0].stopped, true)
  p.listeners.get('pageshow')()
  assert.equal(p.subscriptions.length, 2)
  const initial = p.loadSystemPreferences(), event = p.subscriptions[1].refresh()
  dispose(); p.requests[0](response(1)); await initial; await event
  assert.equal(p.requests.length, 1)
})
