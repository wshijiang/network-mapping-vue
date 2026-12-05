import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { computed, ref } from 'vue'
import { compileScript, parse } from 'vue/compiler-sfc'
import * as rules from '../utils/productRules.js'

const { descriptor } = parse(readFileSync(new URL('./ProductRules.vue', import.meta.url), 'utf8'))
const compiled = compileScript(descriptor, { id: 'product-rules-reload-test' })
const source = compiled.scriptSetupAst.filter(node => node.type === 'ImportDeclaration')
  .reverse().reduce((code, node) => code.slice(0, node.start) + code.slice(node.end), descriptor.scriptSetup.content)
const fixture = () => ({ generation: 1, draft_reason: '', document: { schema_version: 2, rules: [{ id: 'sample', enabled: true }] }, draft: { schema_version: 2, rules: [{ id: 'sample', enabled: true }] } })
const response = value => ({ data: { success: true, data: value } })
function createPage(get) {
  const observations = []
  const page = vm.runInNewContext(`${source}\n;({ load, apply, toggle, document, reason, dirty, loading, status, confirmDialog })`, {
    useResourceEvents: (url, refresh, options) => observations.push({ url, refresh, options }), window: { document: { visibilityState: 'visible' } },
    ...rules, computed, ref, http: { get }, AbortController,
    tr: value => value, useUnsavedChanges: () => {}, onMounted: () => {}, onBeforeUnmount: () => {},
  })
  page.confirmDialog.value = { ask: async () => true }
  page.apply(fixture())
  return { ...page, observations }
}

for (const edit of ['rule', 'reason']) {
  test(`reload preserves ${edit} edits made while the request is pending`, async () => {
    let complete
    const page = createPage(() => new Promise(resolve => { complete = resolve }))
    const pending = page.load()
    assert.equal(page.loading.value, true)
    if (edit === 'rule') page.toggle({ group: 'rules', rule: page.document.value.rules[0] })
    else page.reason.value = 'edited during reload'
    complete(response({ ...fixture(), generation: 2 }))
    await pending
    assert.equal(page.dirty.value, true)
    assert.equal(page.status.value.generation, 1)
    assert.equal(page.loading.value, false)
    if (edit === 'rule') assert.equal(page.document.value.rules[0].enabled, false)
    else assert.equal(page.reason.value, 'edited during reload')
  })
}

test('reload applies the server draft after confirmed discard when no new edits occur', async () => {
  const next = { ...fixture(), generation: 2, draft_reason: 'server draft' }
  const page = createPage(async () => response(next))
  page.reason.value = 'previous local edit'
  await page.load()
  assert.equal(page.reason.value, 'server draft')
  assert.equal(page.status.value.generation, 2)
  assert.equal(page.dirty.value, false)
})

test('failed reload retains existing local edits', async () => {
  const page = createPage(async () => { throw new Error('offline') })
  page.reason.value = 'keep this reason'
  await page.load()
  assert.equal(page.reason.value, 'keep this reason')
  assert.equal(page.dirty.value, true)
  assert.equal(page.loading.value, false)
})


test('a progress event updates status without replacing draft edits', async () => {
  const page = createPage(async () => response({ generation: 2, revision: 7, backfills: [] }))
  page.reason.value = 'keep edited reason'
  page.document.value.rules[0].enabled = false
  await page.observations[0].refresh()
  assert.equal(page.reason.value, 'keep edited reason')
  assert.equal(page.document.value.rules[0].enabled, false)
  assert.equal(page.dirty.value, true)
})
