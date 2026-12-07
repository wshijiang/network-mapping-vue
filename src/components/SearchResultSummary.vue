<script setup>
import { computed } from 'vue'
import AutoTooltip from '@/components/AutoTooltip.vue'
import { locale, tr } from '@/i18n/index.js'

const props = defineProps({
  query: { type: String, required: true },
  total: { type: Number, default: null },
  result: { type: Object, default: null },
})

const count = computed(() => props.total == null ? null : props.total.toLocaleString(locale.value))
const rows = computed(() => {
  const { took_ms, es_took_ms, es_wall_ms, dns_took_ms, intel_took_ms } = props.result ?? {}
  return [
    [took_ms, '总耗时 {0} ms'],
    [es_took_ms, 'ES 服务端 {0} ms'],
    [es_wall_ms, 'ES 往返 {0} ms'],
    [dns_took_ms, 'DNS耗时 {0} ms'],
    [intel_took_ms, '情报标注 {0} ms'],
  ].filter(([value]) => value != null).map(([value, label]) => tr(label, [value]))
})
</script>

<template>
  <span
    class="min-w-0 break-words text-sm opacity-70"
    :title="result?.took_ms == null && result?.es_took_ms != null ? tr('Elasticsearch 查询耗时 {0} ms', [result.es_took_ms]) : null"
  >
    <template v-if="count != null">“{{ query }}{{ tr('” · 共') }} {{ count }} {{ tr('条') }}</template>
    <template v-else>“{{ query }}”</template>
    <AutoTooltip v-if="result?.took_ms != null" :copyable="false" prefer="bottom">
      <span class="whitespace-nowrap"> {{ tr('· 耗时') }} {{ result.took_ms }} ms</span>
      <template #content>
        <div class="space-y-0.5">
          <div v-for="row in rows" :key="row">{{ row }}</div>
        </div>
      </template>
    </AutoTooltip>
  </span>
</template>
