import { tr } from '../i18n/index.js'

export const MAX_AUTO_ROOTS_PER_DAY = 100000
export const DEFAULT_AUTO_ROOTS_PER_DAY = 1000

export const scopeModes = {
  get paused() { return tr('暂停') },
  get discover() { return tr('仅发现') },
  get resolve() { return tr('发现 + DNS 解析') },
  get scan() { return tr('发现 + 解析 + 端口扫描') },
}

export const rootInclusionModes = {
  get auto() { return tr('全自动纳入（含主动枚举）') },
  get auto_passive() { return tr('自动纳入，仅被动发现') },
  get manual() { return tr('人工确认') },
}

export const assetStatuses = {
  get candidate() { return tr('待解析') },
  get resolved() { return tr('已解析') },
  get unresolved() { return tr('无法解析') },
  get wildcard_only() { return tr('仅泛解析') },
  get stale() { return tr('已失联') },
  get excluded() { return tr('已排除') },
}

export const assetStatusBadges = {
  candidate: 'badge-ghost',
  resolved: 'badge-success',
  unresolved: 'badge-warning',
  wildcard_only: 'badge-warning',
  stale: 'badge-neutral',
  excluded: 'badge-error',
}

export const assetSources = {
  get seed() { return tr('种子') },
  get manual() { return tr('手动导入') },
  get ct_crtsh() { return tr('证书透明度') },
  get local_inventory() { return tr('本地资产库') },
  get dns_graph() { return tr('DNS 关系图') },
  get tls_san() { return tr('证书 SAN') },
  get web_harvest() { return tr('网页链接') },
  get inventory_query() { return tr('资产查询') },
  get federation() { return tr('联测平台') },
  get bruteforce() { return tr('字典爆破') },
  get permutation() { return tr('变异组合') },
  get reverse_ptr() { return tr('PTR 反查') },
  get related_root() { return tr('关联根域') },
}

export const passiveModules = ['ct_crtsh', 'local_inventory', 'dns_graph', 'tls_san', 'web_harvest', 'inventory_query', 'federation']
export const activeModules = ['bruteforce', 'permutation', 'reverse_ptr']
export const scopeModules = [...passiveModules, ...activeModules]

export const federationRunReasons = {
  get quota_reserved() { return tr('已达到保留额度，跳过查询') },
  get quota_unknown() { return tr('无法确认剩余额度，跳过查询') },
  get source_busy() { return tr('数据源正在执行其他发现作业，跳过查询') },
  get federation_disabled() { return tr('联测平台功能已停用') },
  get no_federation_source() { return tr('没有已启用且配置凭据的联测数据源') },
}

export const rootStatuses = {
  get pending() { return tr('待处理') },
  get auto_included() { return tr('自动纳入') },
  get included() { return tr('已纳入') },
  get ignored() { return tr('已忽略') },
  get revoked() { return tr('已撤销') },
}

export const rootStatusBadges = {
  pending: 'badge-warning', auto_included: 'badge-success', included: 'badge-success',
  ignored: 'badge-ghost', revoked: 'badge-error',
}

export const relationLabels = {
  get cname() { return tr('CNAME 指向') },
  get ns() { return tr('NS 委派') },
  get mx() { return tr('MX 邮件') },
  get srv() { return tr('SRV 服务') },
  get soa() { return tr('SOA 主服务器') },
  get https() { return tr('HTTPS/SVCB 目标') },
  get spf() { return tr('SPF 引用') },
  get san() { return tr('同证书 SAN') },
  get link() { return tr('网页链接') },
  get query() { return tr('资产查询命中') },
  get ptr() { return tr('PTR 反查命中') },
  get authorized_ip() { return tr('解析到范围网段') },
}

export const pendingReasons = {
  get manual() { return tr('策略为人工确认') },
  get weak_relation() { return tr('仅弱关系') },
  get daily_quota() { return tr('超出每日自动纳入上限') },
  get depth_limit() { return tr('超出扩展深度') },
  get awaiting_admission() { return tr('等待调度器处理') },
}

export const jobStatuses = {
  get pending() { return tr('排队中') },
  get running() { return tr('运行中') },
  get succeeded() { return tr('成功') },
  get partial() { return tr('部分完成') },
  get failed() { return tr('失败') },
  get cancelled() { return tr('已取消') },
}

export const jobStatusBadges = {
  pending: 'badge-ghost', running: 'badge-info', succeeded: 'badge-success',
  partial: 'badge-warning', failed: 'badge-error', cancelled: 'badge-neutral',
}

export const sortOptions = {
  get first_seen() { return tr('首次发现时间') },
  get last_seen() { return tr('最近发现时间') },
  get last_resolved() { return tr('最近解析时间') },
  get confidence() { return tr('置信度') },
  get domain() { return tr('域名') },
}

const scopeErrors = {
  get scope_not_found() { return tr('范围不存在或无权查看') },
  get scope_forbidden() { return tr('没有管理该范围的权限') },
  get scope_revision_conflict() { return tr('范围已被他人修改，请刷新后重试') },
  get scope_paused() { return tr('范围已暂停，无法立即运行') },
  get discovery_paused() { return tr('域名发现全局调度已暂停') },
  get scope_not_resolving() { return tr('该范围未开启 DNS 解析') },
  get authorization_required() { return tr('需要先完成扫描授权确认') },
  get discovery_unavailable() { return tr('域名资产存储暂不可用，请稍后重试') },
  get invalid_query() { return tr('查询语法有误') },
  get invalid_cursor() { return tr('分页游标已失效，请回到第一页') },
  get asset_not_found() { return tr('域名资产不存在') },
  get import_1_to_10000_domains() { return tr('每次可导入 1～10000 个域名') },
  get select_1_to_500_domains() { return tr('请选择 1～500 个域名') },
  get unknown_module() { return tr('未知的发现模块') },
  get invalid_scope_name() { return tr('名称长度须为 1～128 个字符') },
  get related_root_not_found() { return tr('关联根域不存在') },
  get already_included() { return tr('该根域已在范围内') },
  get root_excluded() { return tr('该根域被范围排除规则命中') },
  get not_pending() { return tr('只有待处理的根域可以忽略') },
  get not_included() { return tr('只有已纳入的根域可以撤销') },
  get wordlist_not_found() { return tr('字典不存在') },
  get wordlist_exists() { return tr('相同内容的字典已存在') },
  get wordlist_in_use() { return tr('字典正被范围使用，无法删除') },
  get invalid_wordlist_name() { return tr('字典名称长度须为 1～128 个字符') },
}

/** Server error payload → readable message (server messages are already localized text). */
export function scopeError(error) {
  const body = error?.response?.data
  if (body?.code === 'invalid_scope' || body?.code === 'invalid_query') return body.message || scopeErrors[body.code]
  if (body?.code === 'invalid_wordlist') return body.message || tr('字典内容无效')
  return scopeErrors[body?.code] || body?.message || tr('请求失败，请稍后重试')
}

export function parseLines(text) {
  return [...new Set(String(text || '').split(/[\s,;]+/).map(item => item.trim()).filter(Boolean))]
}

/** One search statement per line (statements contain spaces). */
export function parseQueryLines(text) {
  return [...new Set(String(text || '').split('\n').map(item => item.trim()).filter(Boolean))]
}

export function defaultScopeForm() {
  return {
    name: '', enabled: true, mode: 'discover',
    domains: '', networks: '', inventory_queries: '', network_domains: false,
    excluded_domains: '', authorized_cidrs: '', excluded_cidrs: '',
    resolver_id: '', ports: '',
    modules: {
      ct_crtsh: { enabled: true, interval_seconds: 86400 },
      local_inventory: { enabled: true, interval_seconds: 86400 },
      dns_graph: { enabled: true, interval_seconds: 86400 },
      tls_san: { enabled: true, interval_seconds: 86400 },
      web_harvest: { enabled: true, interval_seconds: 86400 },
      inventory_query: { enabled: true, interval_seconds: 86400 },
      federation: { enabled: false, interval_seconds: 86400 },
      bruteforce: { enabled: false, interval_seconds: 604800 },
      permutation: { enabled: false, interval_seconds: 604800 },
      reverse_ptr: { enabled: false, interval_seconds: 604800 },
    },
    active: { authorized: false, wordlist_id: '', qps: 100, max_queries_per_run: 200000 },
    federation: { quota_reserve: 100, max_pages_per_source: 3 },
    root_inclusion: 'auto', max_auto_roots_per_day: DEFAULT_AUTO_ROOTS_PER_DAY,
    included_roots: [],
    budget: {
      max_depth: 2, dns_refresh_seconds: 86400, port_refresh_seconds: 604800,
      retry_seconds: 900, dns_batch_size: 250, port_batch_size: 500,
    },
    revision: null,
  }
}

const lines = list => (list || []).join('\n')

export function scopeToForm(scope) {
  const base = defaultScopeForm()
  const config = scope?.config || {}
  return {
    ...base,
    name: scope?.name || '',
    enabled: scope?.enabled ?? true,
    mode: config.mode || base.mode,
    domains: lines(config.domains),
    networks: lines(config.networks),
    inventory_queries: lines(config.inventory_queries),
    network_domains: Boolean(config.network_domains),
    excluded_domains: lines(config.excluded_domains),
    authorized_cidrs: lines(config.authorized_cidrs),
    excluded_cidrs: lines(config.excluded_cidrs),
    resolver_id: config.resolver_id || '',
    ports: config.ports || '',
    modules: Object.fromEntries(scopeModules.map(module => [module, { ...base.modules[module], ...config.modules?.[module] }])),
    active: {
      ...base.active, ...config.active,
      wordlist_id: config.active?.wordlist_id || '',
    },
    federation: { ...base.federation, ...config.federation },
    root_inclusion: config.root_inclusion || base.root_inclusion,
    max_auto_roots_per_day: config.max_auto_roots_per_day ?? base.max_auto_roots_per_day,
    included_roots: config.included_roots || [],
    budget: { ...base.budget, ...config.budget },
    revision: scope?.revision ?? null,
  }
}

const integer = value => Number.parseInt(value, 10)

export function formToPayload(form) {
  const payload = {
    name: form.name.trim(),
    enabled: Boolean(form.enabled),
    config: {
      mode: form.mode,
      domains: parseLines(form.domains).map(name => name.toLowerCase().replace(/\.$/, '')),
      networks: parseLines(form.networks),
      inventory_queries: parseQueryLines(form.inventory_queries),
      network_domains: Boolean(form.network_domains),
      excluded_domains: parseLines(form.excluded_domains).map(name => name.toLowerCase().replace(/\.$/, '')),
      authorized_cidrs: parseLines(form.authorized_cidrs),
      excluded_cidrs: parseLines(form.excluded_cidrs),
      resolver_id: form.resolver_id || '',
      ports: String(form.ports || '').trim(),
      modules: Object.fromEntries(scopeModules.map(module => [module, {
        enabled: Boolean(form.modules[module].enabled),
        interval_seconds: integer(form.modules[module].interval_seconds),
      }])),
      active: {
        authorized: Boolean(form.active.authorized),
        wordlist_id: form.active.wordlist_id || null,
        qps: integer(form.active.qps),
        max_queries_per_run: integer(form.active.max_queries_per_run),
      },
      federation: {
        quota_reserve: form.federation.quota_reserve,
        max_pages_per_source: form.federation.max_pages_per_source,
      },
      root_inclusion: form.root_inclusion,
      max_auto_roots_per_day: integer(form.max_auto_roots_per_day),
      included_roots: form.included_roots || [],
      budget: Object.fromEntries(Object.entries(form.budget).map(([key, value]) => [key, integer(value)])),
    },
  }
  if (form.revision != null) payload.revision = form.revision
  return payload
}

const cidrPattern = /^(\d{1,3}(\.\d{1,3}){3}|[0-9a-f:]+)\/\d{1,3}$/i

/** Client-side checks mirroring the server bounds; the server stays authoritative. */
export function validateScopeForm(form) {
  const errors = []
  const payload = formToPayload(form)
  const config = payload.config
  const inRange = (value, min, max) => Number.isInteger(value) && value >= min && value <= max
  if (!payload.name || payload.name.length > 128) errors.push(tr('名称长度须为 1～128 个字符'))
  if (!config.domains.length && !config.networks.length && !config.inventory_queries.length) errors.push(tr('至少需要一个根域、网段或资产查询种子'))
  if (config.inventory_queries.length > 10 || config.inventory_queries.some(query => query.length > 512)) errors.push(tr('资产查询最多 10 条，每条不超过 512 个字符'))
  const badNetworks = [...config.networks, ...config.authorized_cidrs, ...config.excluded_cidrs].filter(value => !cidrPattern.test(value))
  if (badNetworks.length) errors.push(tr('网段格式无效：{0}', [badNetworks.slice(0, 3).join('、')]))
  if (config.network_domains && !config.networks.length) errors.push(tr('纳入网段内域名需要配置网段种子'))
  if (config.mode === 'scan' && !config.authorized_cidrs.length) errors.push(tr('端口扫描模式需要配置授权网段'))
  if (!inRange(config.max_auto_roots_per_day, 1, MAX_AUTO_ROOTS_PER_DAY)) errors.push(tr('每日自动纳入根域上限须为 1～{0}', [MAX_AUTO_ROOTS_PER_DAY]))
  if (!inRange(config.federation.quota_reserve, 0, 1000000)) errors.push(tr('联测平台额度保留阈值须为 0～1000000'))
  if (!inRange(config.federation.max_pages_per_source, 1, 10)) errors.push(tr('联测平台每数据源最大页数须为 1～10'))
  for (const module of scopeModules) {
    if (!inRange(config.modules[module].interval_seconds, 300, 2592000)) errors.push(tr('模块运行周期须为 300～2592000 秒'))
  }
  if (!inRange(config.active.qps, 1, 1000) || !inRange(config.active.max_queries_per_run, 1, 1000000)) {
    errors.push(tr('主动枚举限速须为 1～1000 QPS，单次查询预算须为 1～1000000'))
  }
  if (activeModules.some(module => config.modules[module].enabled)) {
    if ((config.modules.bruteforce.enabled || config.modules.permutation.enabled) && !config.domains.length) errors.push(tr('字典爆破与变异组合需要至少一个根域'))
    if (config.modules.reverse_ptr.enabled && !config.networks.length) errors.push(tr('PTR 反查需要至少一个网段种子'))
  }
  const budget = config.budget
  if (!inRange(budget.max_depth, 0, 5) || !inRange(budget.dns_refresh_seconds, 300, 2592000)
    || !inRange(budget.port_refresh_seconds, 300, 31536000) || !inRange(budget.retry_seconds, 30, 86400)
    || !inRange(budget.dns_batch_size, 1, 1000) || !inRange(budget.port_batch_size, 1, 500)) {
    errors.push(tr('预算参数超出范围'))
  }
  return [...new Set(errors)]
}

const quote = value => `"${String(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`

/** Quick filters + free query → asset query language. */
export function buildAssetQuery({ query = '', status = '', source = '', minConfidence = 0, authorizedOnly = false, scopeId } = {}) {
  const parts = []
  if (scopeId) parts.push(`scope = ${quote(scopeId)}`)
  const free = query.trim()
  if (free) parts.push(`(${free})`)
  if (status) parts.push(`status = ${quote(status)}`)
  if (source) parts.push(`source = ${quote(source)}`)
  if (Number(minConfidence) > 0) parts.push(`confidence >= ${Number(minConfidence)}`)
  if (authorizedOnly) parts.push('authorized = true')
  return parts.join(' AND ')
}

export function formatInterval(seconds) {
  const value = Number(seconds) || 0
  if (value % 86400 === 0) return tr('{0} 天', [value / 86400])
  if (value % 3600 === 0) return tr('{0} 小时', [value / 3600])
  if (value % 60 === 0) return tr('{0} 分钟', [value / 60])
  return tr('{0} 秒', [value])
}

// Global limits (runtime namespace `domain_discovery`).
export const domainRuntimeDefaults = {
  enabled: true, max_active_runs: 8, max_active_dns_tasks: 100, max_active_port_tasks: 100,
  max_active_enum_tasks: 100, tasks_per_tick: 8, shared_infrastructure: [],
}

export const domainRuntimeFields = [
  { key: 'max_active_runs', min: 1, max: 64, get label() { return tr('并发发现运行数') } },
  { key: 'tasks_per_tick', min: 1, max: 100, get label() { return tr('每轮创建任务数') } },
  { key: 'max_active_dns_tasks', min: 1, max: 1000, get label() { return tr('DNS 解析任务上限') } },
  { key: 'max_active_port_tasks', min: 1, max: 1000, get label() { return tr('端口扫描任务上限') } },
  { key: 'max_active_enum_tasks', min: 1, max: 1000, get label() { return tr('主动枚举任务上限') } },
]

const sharedDomain = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/

export function validateDomainRuntime(document) {
  for (const { key, label, min, max } of domainRuntimeFields) {
    if (!Number.isInteger(document[key]) || document[key] < min || document[key] > max) return tr('{0}必须是 {1}–{2} 的整数。', [label, min, max])
  }
  const list = document.shared_infrastructure || []
  if (list.length > 1000) return tr('共享基础设施域名最多 1000 个。')
  const seen = new Set()
  for (const domain of list) {
    if (!sharedDomain.test(domain)) return tr('共享基础设施域名“{0}”无效，须为小写域名且不含通配符。', [domain])
    if (seen.has(domain)) return tr('共享基础设施域名“{0}”重复。', [domain])
    seen.add(domain)
  }
  return ''
}
