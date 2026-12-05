import { tr, i18n } from '../i18n/index.js'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { computed, ref } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import { isProjectionPending, projectionMessage } from '../utils/projectionStatus.js'

const { descriptor } = parse(readFileSync(new URL('./taskdetail.vue', import.meta.url), 'utf8'))
const compiled = compileScript(descriptor, { id: 'task-detail-refresh-test' })
const source = compiled.scriptSetupAst.filter(node => node.type === 'ImportDeclaration')
  .reverse().reduce((code, node) => code.slice(0, node.start) + code.slice(node.end), descriptor.scriptSetup.content)

function taskResponse(webStatus, osStatus = 'identified', status = 'succeeded', projection = 'ready') {
  return { data: { success: true, data: {
    selected_execution_id: 'selected-execution',
    executions: [{ execution_id: 'selected-execution', status, projection_status: projection }],
    results: [{ ip: '192.0.2.1', ports: [{ port: 443, web: webStatus ? { status: webStatus } : null, os: { status: osStatus } }] }],
  } } }
}

function createPage(responses) {
  const requests = []
  let dispose, observation
  const page = localizedVm(`${source}\n;({ loadTask, task, selectedExecutionId })`, {
    computed, ref, inject: () => ref(null), isProjectionPending, projectionMessage,
    useRoute: () => ({ params: { taskid: 'task-id' } }), useRouter: () => ({}),
    watch: () => {}, onBeforeUnmount: callback => { dispose = callback },
    useResourceEvents: (url, refresh, options) => { observation = { url, refresh, options } },
    http: { get: async (url, options) => { requests.push({ url, options }); const response = responses.shift(); return typeof response === 'function' ? response() : response } },
    console,
  })
  return { ...page, observation, requests, dispose: () => dispose() }
}

test('task observation keeps its resource and selected execution semantics', async () => {
  const page = createPage([taskResponse('pending')])
  assert.equal(page.observation.url(), '/api/task/task-id/events')
  await page.loadTask()
  assert.equal(page.observation.url(), '/api/task/task-id/events?execution_id=selected-execution')
  assert.deepEqual(Array.from(page.observation.options.settleDelays), [2000, 10000, 30000])
  page.dispose()
})

test('completed tasks still refresh Web and OS identification on resource events', async () => {
  const page = createPage([taskResponse('pending', 'pending'), taskResponse('identified', 'identified')])
  await page.loadTask()
  await page.observation.refresh()
  assert.equal(page.requests.length, 2)
  assert.equal(page.requests[1].options.params.execution_id, 'selected-execution')
  assert.equal(page.task.value.results[0].ports[0].web.status, 'identified')
  assert.equal(page.task.value.results[0].ports[0].os.status, 'identified')
  page.dispose()
})

test('late responses cannot replace a newer selected execution', async () => {
  let release
  const older = taskResponse('pending')
  const newer = taskResponse('identified')
  newer.data.data.selected_execution_id = 'new-execution'
  const page = createPage([() => new Promise(resolve => { release = resolve }), newer])
  const first = page.loadTask()
  await page.loadTask()
  release(older); await first
  assert.equal(page.selectedExecutionId.value, 'new-execution')
  assert.equal(page.task.value.results[0].ports[0].web.status, 'identified')
  page.dispose()
})

test('unmount ignores in-flight responses and future refresh callbacks', async () => {
  let release
  const page = createPage([() => new Promise(resolve => { release = resolve })])
  const request = page.loadTask()
  page.dispose()
  release(taskResponse('pending')); await request
  assert.equal(page.task.value, null)
  await page.observation.refresh()
  assert.equal(page.requests.length, 1)
})

// Existing business fixtures select Chinese explicitly; locale behavior has its own tests.
function localizedVm(code, context, options) {
  i18n.global.locale.value = 'zh-CN'
  return vm.runInNewContext(code, { tr, ...context }, options)
}
