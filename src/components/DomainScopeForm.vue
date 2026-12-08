<script setup>
import { computed, useId } from 'vue'
import { tr } from '@/i18n'
import { MAX_AUTO_ROOTS_PER_DAY, formatInterval, parseLines, parseQueryLines, rootInclusionModes, scopeModes } from '@/utils/domainScope.js'

const form = defineModel({ required: true })
const props = defineProps({
  resolvers: { type: Array, default: () => [] },
  /** Selectable wordlists (the built-in one has a null id). */
  wordlists: { type: Array, default: () => [] },
  readonly: Boolean,
  /** Wizard step: 'seeds' | 'discovery' | 'boundary'; empty shows every section. */
  step: { type: String, default: '' },
})
const id = useId()
const show = section => !props.step || props.step === section
const domainCount = computed(() => parseLines(form.value.domains).length)
const networkCount = computed(() => parseLines(form.value.networks).length)
const queryCount = computed(() => parseQueryLines(form.value.inventory_queries).length)
const availableResolvers = computed(() => props.resolvers.filter(resolver => resolver.enabled !== false))
const activeModes = computed(() => form.value.mode === 'scan' || form.value.mode === 'resolve')

const moduleFields = [
  { key: 'ct_crtsh', get label() { return tr('证书透明度（crt.sh）') }, get description() { return tr('按根域查询公开证书记录中的子域名。') } },
  { key: 'local_inventory', get label() { return tr('本地资产库') }, get description() { return tr('从已有 DNS 记录中找出根域下的域名，以及解析到网段种子内的域名。') } },
  { key: 'dns_graph', get label() { return tr('DNS 关系图') }, get description() { return tr('跟踪已有资产的 CNAME、NS、MX、SRV、SOA、SPF 引用，发现新子域和关联根域。') } },
  { key: 'tls_san', get label() { return tr('证书 SAN') }, get description() { return tr('读取范围网段内端点证书中的名称，发现新子域和关联根域。') } },
  { key: 'inventory_query', get label() { return tr('资产查询') }, get description() { return tr('执行范围配置的资产查询，读取命中端点证书中的名称，发现新子域和关联根域。') } },
  { key: 'federation', get label() { return tr('联测平台') }, get description() { return tr('使用平台配置中已启用的数据源，按根域或网段查询域名及证书中的名称。') } },
  { key: 'web_harvest', get label() { return tr('网页链接') }, get description() { return tr('读取范围网段内端点已保存的页面内容，提取其链接的主机名；外部域名只作为弱关联记录，不会被自动纳入。') } },
]
const activeFields = [
  { key: 'bruteforce', get label() { return tr('字典爆破') }, get description() { return tr('用字典拼接标签向权威/解析器主动查询，自动识别并过滤泛解析。') } },
  { key: 'reverse_ptr', get label() { return tr('PTR 反查') }, get description() { return tr('对网段种子内的每个地址主动做反向解析（IPv4 按 /24 分块、IPv6 仅 /120 及更小），命中的主机名作为新名称，范围外的根域按纳入策略处理。') } },
  { key: 'permutation', get label() { return tr('变异组合') }, get description() { return tr('基于已发现名称生成环境前后缀、数字邻居等变体并主动查询。') } },
]
const activeOn = computed(() => activeFields.some(field => form.value.modules[field.key].enabled))

const budgetFields = [
  { key: 'max_depth', get label() { return tr('最大扩展深度') }, min: 0, max: 5 },
  { key: 'dns_refresh_seconds', get label() { return tr('DNS 复查周期（秒）') }, min: 300, max: 2592000 },
  { key: 'port_refresh_seconds', get label() { return tr('端口复扫周期（秒）') }, min: 300, max: 31536000 },
  { key: 'retry_seconds', get label() { return tr('失败重试间隔（秒）') }, min: 30, max: 86400 },
  { key: 'dns_batch_size', get label() { return tr('每批 DNS 域名数') }, min: 1, max: 1000 },
  { key: 'port_batch_size', get label() { return tr('每批端口扫描地址数') }, min: 1, max: 500 },
]
</script>

<template>
  <fieldset class="space-y-4" :disabled="readonly">
    <template v-if="show('seeds')">
      <div class="grid gap-4 md:grid-cols-2">
        <fieldset class="fieldset">
          <legend class="fieldset-legend"><label :for="`${id}-name`">{{ tr('范围名称') }}</label></legend>
          <input :id="`${id}-name`" v-model="form.name" class="input input-bordered w-full" maxlength="128" required :placeholder="tr('例如：主站资产')" />
        </fieldset>
        <fieldset class="fieldset">
          <legend class="fieldset-legend"><label :for="`${id}-mode`">{{ tr('运行模式') }}</label></legend>
          <select :id="`${id}-mode`" v-model="form.mode" class="select select-bordered w-full">
            <option v-for="(label, key) in scopeModes" :key="key" :value="key">{{ label }}</option>
          </select>
          <p class="label whitespace-normal">{{ tr('解析与扫描会以范围所有者身份生成扫描任务，需要扫描授权。') }}</p>
        </fieldset>
      </div>
      <label class="flex items-center gap-3">
        <input v-model="form.enabled" type="checkbox" class="toggle toggle-success toggle-sm" />
        <span class="text-sm">{{ tr('启用范围（关闭后停止全部自动运行）') }}</span>
      </label>
      <div class="grid gap-4 md:grid-cols-2">
        <fieldset class="fieldset">
          <legend class="fieldset-legend"><label :for="`${id}-domains`">{{ tr('根域') }}</label><span class="badge badge-ghost badge-sm">{{ domainCount }}</span></legend>
          <textarea :id="`${id}-domains`" v-model="form.domains" class="textarea textarea-bordered h-32 w-full font-mono text-sm" placeholder="example.com&#10;example.org"></textarea>
          <p class="label whitespace-normal">{{ tr('每行一个，也可用逗号分隔。根域及其所有子域都在范围内。') }}</p>
        </fieldset>
        <fieldset class="fieldset">
          <legend class="fieldset-legend"><label :for="`${id}-networks`">{{ tr('网段种子') }}</label><span class="badge badge-ghost badge-sm">{{ networkCount }}</span></legend>
          <textarea :id="`${id}-networks`" v-model="form.networks" class="textarea textarea-bordered h-32 w-full font-mono text-sm" placeholder="203.0.113.0/24"></textarea>
          <label class="label mt-1 cursor-pointer gap-2 whitespace-normal">
            <input v-model="form.network_domains" type="checkbox" class="checkbox checkbox-sm" />
            <span>{{ tr('解析到网段种子内的域名也纳入范围（即使不在根域下）') }}</span>
          </label>
        </fieldset>
        <fieldset class="fieldset md:col-span-2">
          <legend class="fieldset-legend"><label :for="`${id}-queries`">{{ tr('资产查询种子') }}</label><span class="badge badge-ghost badge-sm">{{ queryCount }}</span></legend>
          <textarea :id="`${id}-queries`" v-model="form.inventory_queries" class="textarea textarea-bordered h-24 w-full font-mono text-sm" placeholder="tls.subject ~ &quot;Example Inc&quot;&#10;tag = &quot;生产环境&quot; AND port = 443"></textarea>
          <p class="label whitespace-normal">{{ tr('每行一条搜索语句，在你自己的资产库中执行，命中端点证书里的名称作为种子；范围外的根域按纳入策略处理，请确认语句只命中属于你的资产。') }}</p>
        </fieldset>
      </div>
    </template>

    <template v-if="show('discovery')">
      <div class="space-y-3">
        <h3 class="font-medium">{{ tr('发现模块') }}</h3>
        <div v-for="module in moduleFields" :key="module.key" class="rounded-box border border-base-300 p-3">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <label class="flex items-center gap-3">
              <input v-model="form.modules[module.key].enabled" type="checkbox" class="toggle toggle-sm" />
              <span><span class="font-medium">{{ module.label }}</span><span class="block text-xs opacity-60">{{ module.description }}</span></span>
            </label>
            <label class="flex items-center gap-2 text-sm">
              <span class="opacity-70">{{ tr('运行周期（秒）') }}</span>
              <input v-model.number="form.modules[module.key].interval_seconds" type="number" min="300" max="2592000" class="input input-bordered input-sm w-32" :disabled="!form.modules[module.key].enabled" :aria-label="tr('{0}运行周期', [module.label])" />
              <span class="text-xs opacity-60">{{ formatInterval(form.modules[module.key].interval_seconds) }}</span>
            </label>
          </div>
          <div v-if="module.key === 'federation' && form.modules.federation.enabled" class="mt-3 grid gap-4 sm:grid-cols-2">
            <fieldset class="fieldset">
              <legend class="fieldset-legend"><label :for="`${id}-federation-reserve`">{{ tr('额度保留阈值') }}</label></legend>
              <input :id="`${id}-federation-reserve`" v-model.number="form.federation.quota_reserve" type="number" min="0" max="1000000" class="input input-bordered w-full" />
              <p class="label whitespace-normal">{{ tr('按平台额度单位计算，可用额度不足以保留该值时跳过查询。') }}</p>
            </fieldset>
            <fieldset class="fieldset">
              <legend class="fieldset-legend"><label :for="`${id}-federation-pages`">{{ tr('每数据源最大页数') }}</label></legend>
              <input :id="`${id}-federation-pages`" v-model.number="form.federation.max_pages_per_source" type="number" min="1" max="10" class="input input-bordered w-full" />
            </fieldset>
          </div>
        </div>
      </div>
      <div class="space-y-3">
        <h3 class="font-medium">{{ tr('主动枚举') }}</h3>
        <div class="alert alert-warning alert-soft text-sm" role="note">{{ tr('主动模块会通过扫描器向目标域名的 DNS 发起大量查询。请仅对已获得书面授权的资产启用，并留意解析器的限速。') }}</div>
        <div v-for="module in activeFields" :key="module.key" class="rounded-box border border-base-300 p-3">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <label class="flex items-center gap-3">
              <input v-model="form.modules[module.key].enabled" type="checkbox" class="toggle toggle-warning toggle-sm" />
              <span><span class="font-medium">{{ module.label }}</span><span class="block text-xs opacity-60">{{ module.description }}</span></span>
            </label>
            <label class="flex items-center gap-2 text-sm">
              <span class="opacity-70">{{ tr('运行周期（秒）') }}</span>
              <input v-model.number="form.modules[module.key].interval_seconds" type="number" min="300" max="2592000" class="input input-bordered input-sm w-32" :disabled="!form.modules[module.key].enabled" :aria-label="tr('{0}运行周期', [module.label])" />
              <span class="text-xs opacity-60">{{ formatInterval(form.modules[module.key].interval_seconds) }}</span>
            </label>
          </div>
        </div>
        <template v-if="activeOn">
          <label class="flex items-start gap-3">
            <input v-model="form.active.authorized" type="checkbox" class="checkbox checkbox-sm mt-0.5" />
            <span class="text-sm">{{ tr('我确认已获得对本范围根域的书面授权，同意对其执行主动 DNS 枚举') }}</span>
          </label>
          <div class="grid gap-4 md:grid-cols-3">
            <fieldset class="fieldset">
              <legend class="fieldset-legend"><label :for="`${id}-wordlist`">{{ tr('爆破字典') }}</label></legend>
              <select :id="`${id}-wordlist`" v-model="form.active.wordlist_id" class="select select-bordered w-full">
                <option value="">{{ tr('内置精简字典') }}</option>
                <option v-for="item in wordlists.filter(item => item.id)" :key="item.id" :value="item.id">{{ item.name }}（{{ item.line_count }}）</option>
              </select>
            </fieldset>
            <fieldset class="fieldset">
              <legend class="fieldset-legend"><label :for="`${id}-qps`">{{ tr('每任务 QPS') }}</label></legend>
              <input :id="`${id}-qps`" v-model.number="form.active.qps" type="number" min="1" max="1000" class="input input-bordered w-full" />
            </fieldset>
            <fieldset class="fieldset">
              <legend class="fieldset-legend"><label :for="`${id}-queries`">{{ tr('单次运行查询预算') }}</label></legend>
              <input :id="`${id}-queries`" v-model.number="form.active.max_queries_per_run" type="number" min="1" max="1000000" class="input input-bordered w-full" />
              <p class="label whitespace-normal">{{ tr('每个名称按 A 与 AAAA 各计一次查询，超出部分被截断。') }}</p>
            </fieldset>
          </div>
        </template>
      </div>
      <div class="grid gap-4 md:grid-cols-2">
        <fieldset class="fieldset">
          <legend class="fieldset-legend"><label :for="`${id}-inclusion`">{{ tr('关联根域纳入策略') }}</label></legend>
          <select :id="`${id}-inclusion`" v-model="form.root_inclusion" class="select select-bordered w-full">
            <option v-for="(label, key) in rootInclusionModes" :key="key" :value="key">{{ label }}</option>
          </select>
          <p class="label whitespace-normal">{{ tr('与范围强关联的范围外根域（同证书、解析到授权网段等）按此策略纳入；端口扫描始终只针对授权网段。') }}</p>
        </fieldset>
        <fieldset class="fieldset">
          <legend class="fieldset-legend"><label :for="`${id}-quota`">{{ tr('每日自动纳入上限') }}</label></legend>
          <input :id="`${id}-quota`" v-model.number="form.max_auto_roots_per_day" type="number" min="1" :max="MAX_AUTO_ROOTS_PER_DAY" class="input input-bordered w-full" :disabled="form.root_inclusion === 'manual'" />
          <p class="label whitespace-normal">{{ tr('每个范围每 24 小时最多自动纳入的根域数（1～{0}），超出部分转为待处理。', [MAX_AUTO_ROOTS_PER_DAY]) }}</p>
        </fieldset>
      </div>
      <div v-if="form.included_roots?.length" class="text-sm">
        <span class="opacity-70">{{ tr('已纳入的关联根域：') }}</span>
        <span class="font-mono">{{ form.included_roots.slice(0, 2).join(', ') }}{{ form.included_roots.length > 2 ? '…' : '' }}</span> <span class="opacity-70">{{ tr('共 {0} 个', [form.included_roots.length]) }}</span>
      </div>
    </template>

    <template v-if="show('boundary')">
      <div class="grid gap-4 md:grid-cols-3">
        <fieldset class="fieldset">
          <legend class="fieldset-legend"><label :for="`${id}-excluded`">{{ tr('排除域名') }}</label></legend>
          <textarea :id="`${id}-excluded`" v-model="form.excluded_domains" class="textarea textarea-bordered h-28 w-full font-mono text-sm" placeholder="legacy.example.com"></textarea>
          <p class="label whitespace-normal">{{ tr('命中的域名及其子域保留记录但不再解析和扫描。') }}</p>
        </fieldset>
        <fieldset class="fieldset">
          <legend class="fieldset-legend"><label :for="`${id}-authorized`">{{ tr('授权网段') }}</label></legend>
          <textarea :id="`${id}-authorized`" v-model="form.authorized_cidrs" class="textarea textarea-bordered h-28 w-full font-mono text-sm" placeholder="203.0.113.0/24"></textarea>
          <p class="label whitespace-normal">{{ tr('只有解析到这些网段（且平台 DNS 后续扫描策略允许）的地址才会被端口扫描。') }}</p>
        </fieldset>
        <fieldset class="fieldset">
          <legend class="fieldset-legend"><label :for="`${id}-excluded-cidrs`">{{ tr('排除网段') }}</label></legend>
          <textarea :id="`${id}-excluded-cidrs`" v-model="form.excluded_cidrs" class="textarea textarea-bordered h-28 w-full font-mono text-sm" placeholder="203.0.113.128/25"></textarea>
        </fieldset>
      </div>
      <div class="grid gap-4 md:grid-cols-2">
        <fieldset class="fieldset">
          <legend class="fieldset-legend"><label :for="`${id}-resolver`">{{ tr('DNS 解析器') }}</label></legend>
          <select :id="`${id}-resolver`" v-model="form.resolver_id" class="select select-bordered w-full">
            <option value="">{{ tr('扫描器系统解析器') }}</option>
            <option v-for="resolver in availableResolvers" :key="resolver.id" :value="resolver.id">{{ resolver.label || resolver.id }}（{{ resolver.ip }}）</option>
            <option v-if="form.resolver_id && !availableResolvers.some(r => r.id === form.resolver_id)" :value="form.resolver_id">{{ form.resolver_id }}</option>
          </select>
        </fieldset>
        <fieldset class="fieldset">
          <legend class="fieldset-legend"><label :for="`${id}-ports`">{{ tr('扫描端口') }}</label></legend>
          <input :id="`${id}-ports`" v-model="form.ports" class="input input-bordered w-full font-mono" :placeholder="tr('留空使用平台常用端口')" :disabled="form.mode !== 'scan'" />
        </fieldset>
      </div>
      <div class="collapse collapse-arrow border border-base-300">
        <input type="checkbox" :aria-label="tr('预算与周期')" />
        <div class="collapse-title text-sm font-medium">{{ tr('预算与周期') }}</div>
        <div class="collapse-content">
          <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <fieldset v-for="field in budgetFields" :key="field.key" class="fieldset">
              <legend class="fieldset-legend"><label :for="`${id}-${field.key}`">{{ field.label }}</label></legend>
              <input :id="`${id}-${field.key}`" v-model.number="form.budget[field.key]" type="number" :min="field.min" :max="field.max" class="input input-bordered input-sm w-full" :disabled="!activeModes && field.key !== 'max_depth'" />
            </fieldset>
          </div>
        </div>
      </div>
    </template>
  </fieldset>
</template>
