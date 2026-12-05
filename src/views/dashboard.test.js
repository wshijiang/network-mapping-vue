import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { computed, ref, watch } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'

const { descriptor } = parse(readFileSync(new URL('./dashboard.vue', import.meta.url), 'utf8'))
const compiled = compileScript(descriptor, { id: 'dashboard-events-test' })
const source = compiled.scriptSetupAst.filter(n => n.type === 'ImportDeclaration').reverse().reduce((s, n) => s.slice(0, n.start) + s.slice(n.end), descriptor.scriptSetup.content)
function page(admin = true, get) {
  const observations = [], requests = [], disposers = [], isAdmin = ref(admin)
  const state = vm.runInNewContext(`${source}\n;({systemData, dashboardData, isFirstLoad, fetchSystemData})`, {
    computed, ref, watch, inject: () => isAdmin, defineAsyncComponent: () => ({}),
    useChartTheme: value => value, timeSettings: {}, tr: value => value, crypto: globalThis.crypto,
    useResourceEvents: (url, refresh, options) => observations.push({ url, refresh, options }),
    http: { get: async url => { requests.push(url); if (get) return get(url); return { data: { total_c: 0, status_item: [], system_info: {} } } } },
    onBeforeUnmount: fn => disposers.push(fn), onMounted: () => {},
  })
  return { ...state, isAdmin, observations, requests, dispose: () => disposers.forEach(fn => fn()) }
}

test('dashboard uses sampler snapshots directly without starting HTTP resource polling', async () => {
  const p = page()
  const stream = p.observations[0]
  assert.equal(stream.url(), '/api/data/system-data/events')
  stream.options.snapshot({ total_c: 1, status_item: [{ cpu: { cpu_usage: 12 } }] })
  assert.equal(p.systemData.value.status_item[0].cpu.cpu_usage, 12)
  assert.equal(p.isFirstLoad.value, false)
  assert.equal(p.requests.length, 0)
  stream.options.snapshot({ total_c: 1, status_item: [{ cpu: { cpu_usage: 27 } }] })
  assert.equal(p.systemData.value.status_item[0].cpu.cpu_usage, 27)
  await stream.refresh()
  assert.deepEqual(p.requests, ['/api/data/system-data'])
  p.dispose()
  stream.options.snapshot({ total_c: 99 })
  assert.equal(p.systemData.value.total_c, 0)
})

test('ordinary dashboard users never subscribe to system resource details', () => {
  const p = page(false)
  assert.equal(p.observations[0].url(), null)
  assert.equal(p.observations[1].url, '/api/dashboard/overview/events')
  p.dispose()
})


test('a late fallback HTTP response cannot replace a newer resource snapshot', async () => {
  let complete
  const p = page(true, () => new Promise(resolve => { complete = resolve }))
  const pending = p.observations[0].refresh()
  p.observations[0].options.snapshot({ total_c: 1, status_item: [{ create_at: 20 }] })
  complete({ data: { total_c: 1, status_item: [{ create_at: 10 }] } })
  await pending
  assert.equal(p.systemData.value.status_item[0].create_at, 20)
  p.dispose()
})
