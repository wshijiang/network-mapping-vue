import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_AUTO_ROOTS_PER_DAY, MAX_AUTO_ROOTS_PER_DAY, activeModules, assetSources, buildAssetQuery, defaultScopeForm,
  domainRuntimeDefaults, formToPayload, parseLines, parseQueryLines, passiveModules, relationLabels, scopeError, scopeModules, scopeToForm, validateDomainRuntime,
  validateScopeForm,
} from './domainScope.js'

test('new scopes default to fully automatic related-root inclusion with a large quota', () => {
  const form = defaultScopeForm()
  assert.equal(form.root_inclusion, 'auto')
  assert.equal(form.max_auto_roots_per_day, DEFAULT_AUTO_ROOTS_PER_DAY)
  assert.ok(DEFAULT_AUTO_ROOTS_PER_DAY >= 1000)
})

test('form and server documents round-trip without losing settings', () => {
  const scope = {
    name: '主站', enabled: false, revision: 4,
    config: {
      mode: 'scan', domains: ['example.com', 'example.org'], networks: ['203.0.113.0/24'], network_domains: true,
      excluded_domains: ['old.example.com'], authorized_cidrs: ['203.0.113.0/24'], excluded_cidrs: [],
      resolver_id: 'site', ports: '80,443',
      modules: {
        ct_crtsh: { enabled: false, interval_seconds: 3600 }, local_inventory: { enabled: true, interval_seconds: 7200 },
        dns_graph: { enabled: true, interval_seconds: 43200 }, tls_san: { enabled: false, interval_seconds: 86400 }, web_harvest: { enabled: true, interval_seconds: 86400 },
        inventory_query: { enabled: true, interval_seconds: 86400 },
        federation: { enabled: true, interval_seconds: 3600 },
        bruteforce: { enabled: true, interval_seconds: 604800 }, permutation: { enabled: false, interval_seconds: 1209600 }, reverse_ptr: { enabled: false, interval_seconds: 604800 },
      },
      active: { authorized: true, wordlist_id: '0190f5c2-0000-7000-8000-000000000001', qps: 50, max_queries_per_run: 100000 },
      federation: { quota_reserve: 250, max_pages_per_source: 2 },
      root_inclusion: 'auto_passive', max_auto_roots_per_day: 5000, included_roots: ['corp.example.net'],
      budget: { max_depth: 3, dns_refresh_seconds: 3600, port_refresh_seconds: 86400, retry_seconds: 60, dns_batch_size: 100, port_batch_size: 50 },
    },
  }
  const payload = formToPayload(scopeToForm(scope))
  assert.equal(payload.revision, 4)
  assert.equal(payload.enabled, false)
  for (const key of Object.keys(scope.config)) assert.deepEqual(payload.config[key], scope.config[key], key)
})

test('active modules stay off by default and enforce query limits', () => {
  const form = { ...defaultScopeForm(), name: 'x', domains: 'example.com' }
  for (const module of activeModules) assert.equal(form.modules[module].enabled, false, module)
  for (const module of passiveModules) assert.equal(form.modules[module].enabled, module !== 'federation', module)
  assert.equal(form.active.authorized, false)
  assert.deepEqual(scopeModules, [...passiveModules, ...activeModules])
  const enabled = { ...form, modules: { ...form.modules, bruteforce: { enabled: true, interval_seconds: 604800 } } }
  assert.deepEqual(validateScopeForm(enabled), [])
  assert.deepEqual(validateScopeForm({ ...enabled, active: { ...enabled.active, authorized: true } }), [])
  assert.ok(validateScopeForm({ ...enabled, active: { ...enabled.active, authorized: true, qps: 1001 } }).length)
  assert.equal(formToPayload(form).config.active.wordlist_id, null, 'empty selection means the built-in list')
})

test('federated discovery defaults to opt-in and enforces configurable bounds', () => {
  const form = scopeToForm({ name: 'Existing', config: { networks: ['203.0.113.0/24'] } })
  assert.equal(form.modules.federation.enabled, false)
  assert.equal(form.federation.quota_reserve, 100)
  form.modules.federation.enabled = true
  form.federation.quota_reserve = 0
  form.federation.max_pages_per_source = 10
  assert.deepEqual(validateScopeForm(form), [])
  form.federation.quota_reserve = -1
  form.federation.max_pages_per_source = 11
  assert.equal(validateScopeForm(form).length, 2)
  form.federation.quota_reserve = 100.5
  form.federation.max_pages_per_source = ''
  assert.equal(validateScopeForm(form).length, 2)
})

test('every module and relation has a label', () => {
  for (const module of scopeModules) assert.ok(assetSources[module], module)
  for (const relation of ['cname', 'ns', 'mx', 'srv', 'soa', 'https', 'spf', 'san', 'authorized_ip']) assert.ok(relationLabels[relation], relation)
})

test('line parsing accepts newlines, commas and spaces and removes duplicates', () => {
  assert.deepEqual(parseLines('a.com, b.com\n a.com;c.com  '), ['a.com', 'b.com', 'c.com'])
  assert.deepEqual(formToPayload({ ...defaultScopeForm(), name: 'x', domains: 'Example.COM.' }).config.domains, ['example.com'])
})

test('validation mirrors server bounds including the configurable inclusion quota', () => {
  const form = { ...defaultScopeForm(), name: 'x', domains: 'example.com' }
  assert.deepEqual(validateScopeForm(form), [])
  assert.ok(validateScopeForm({ ...form, domains: '' }).length)
  assert.ok(validateScopeForm({ ...form, mode: 'scan' }).length)
  assert.deepEqual(validateScopeForm({ ...form, mode: 'scan', authorized_cidrs: '203.0.113.0/24' }), [])
  assert.deepEqual(validateScopeForm({ ...form, max_auto_roots_per_day: MAX_AUTO_ROOTS_PER_DAY }), [])
  assert.ok(validateScopeForm({ ...form, max_auto_roots_per_day: 0 }).length)
  assert.ok(validateScopeForm({ ...form, max_auto_roots_per_day: MAX_AUTO_ROOTS_PER_DAY + 1 }).length)
  assert.ok(validateScopeForm({ ...form, networks: 'not-a-cidr' }).length)
})

test('quick filters compose with the free query', () => {
  assert.equal(buildAssetQuery({}), '')
  assert.equal(
    buildAssetQuery({ query: 'admin OR api', status: 'resolved', source: 'ct_crtsh', minConfidence: 60, authorizedOnly: true }),
    '(admin OR api) AND status = "resolved" AND source = "ct_crtsh" AND confidence >= 60 AND authorized = true',
  )
  const scopeId = 'f6ccea8e-cc4a-4f10-a82c-95982ccf249a'
  assert.equal(buildAssetQuery({ scopeId }), `scope = "${scopeId}"`)
  assert.equal(buildAssetQuery({ scopeId, query: 'admin OR api' }), `scope = "${scopeId}" AND (admin OR api)`)
})

test('server errors map to readable messages and keep validation text', () => {
  assert.equal(scopeError({ response: { data: { code: 'invalid_scope', message: '端口扫描模式需要配置授权网段' } } }), '端口扫描模式需要配置授权网段')
  assert.notEqual(scopeError({ response: { data: { code: 'scope_revision_conflict' } } }), 'scope_revision_conflict')
  assert.ok(scopeError(new Error('network')))
})

test('global runtime limits mirror server bounds and shared infrastructure rules', () => {
  const doc = (patch = {}) => ({ ...structuredClone(domainRuntimeDefaults), ...patch })
  assert.equal(validateDomainRuntime(doc()), '')
  assert.equal(validateDomainRuntime(doc({ shared_infrastructure: ['cdn.example.net', 'x.org'] })), '')
  for (const patch of [{ max_active_runs: 0 }, { max_active_runs: 65 }, { max_active_dns_tasks: 1001 }, { tasks_per_tick: 1.5 }, { max_active_enum_tasks: '8' }]) {
    assert.notEqual(validateDomainRuntime(doc(patch)), '', JSON.stringify(patch))
  }
  for (const bad of ['Example.com', '*.example.com', '.example.com', 'example.com.', 'localhost', 'a_b.com', '-a.com']) {
    assert.notEqual(validateDomainRuntime(doc({ shared_infrastructure: [bad] })), '', bad)
  }
  assert.notEqual(validateDomainRuntime(doc({ shared_infrastructure: ['a.com', 'a.com'] })), '')
  assert.notEqual(validateDomainRuntime(doc({ shared_infrastructure: Array.from({ length: 1001 }, (_, i) => `h${i}.example.com`) })), '')
})

test('asset query seeds are one statement per line and count as a seed', () => {
  assert.deepEqual(parseQueryLines(' port = 443 \n\nport = 443\ntag = "a b"\n'), ['port = 443', 'tag = "a b"'])
  const form = { ...defaultScopeForm(), name: 'q', inventory_queries: 'port = 443' }
  assert.deepEqual(validateScopeForm(form), [])
  assert.notDeepEqual(validateScopeForm({ ...form, inventory_queries: '' }), [])
  assert.notDeepEqual(validateScopeForm({ ...form, inventory_queries: Array.from({ length: 11 }, (_, i) => `port = ${i + 1}`).join('\n') }), [])
})
