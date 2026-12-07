<script setup>
import { computed, ref } from 'vue'
import { tr } from '../i18n/index.js'
import { assetDomainEntries, assetDomainSearchUrl } from '@/utils/assetDomains.js'

const props = defineProps({
  asset: { type: Object, required: true },
  compact: { type: Boolean, default: false },
})

const expanded = ref(false)
const entries = computed(() => assetDomainEntries(props.asset))
const visible = computed(() => props.compact && !expanded.value ? entries.value.slice(0, 3) : entries.value)
const sourceLabels = {
  get dns() { return 'DNS' },
  get certificate() { return tr('证书名称') },
  get federation() { return tr('联测') },
}
</script>

<template>
  <div v-if="entries.length">
    <ul :class="compact ? 'space-y-1' : 'grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3'">
      <li v-for="entry in visible" :key="entry.name" class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <a v-if="entry.field" :href="assetDomainSearchUrl(entry)" class="link min-w-0 break-all font-mono" :class="compact ? 'text-xs' : 'text-sm'" target="_blank" rel="noopener noreferrer">{{ entry.name }}</a>
        <span v-else class="min-w-0 break-all font-mono" :class="compact ? 'text-xs' : 'text-sm'">{{ entry.name }}</span>
        <span v-for="source in entry.sources" :key="source" class="badge badge-ghost badge-xs">{{ sourceLabels[source] }}</span>
      </li>
    </ul>
    <button v-if="compact && entries.length > 3" type="button" class="link mt-1 text-xs" :aria-expanded="expanded" @click="expanded = !expanded">
      {{ expanded ? tr('收起') : tr('另有 {0} 个', [entries.length - 3]) }}
    </button>
  </div>
  <span v-else-if="compact">-</span>
  <p v-else class="text-sm opacity-60">{{ tr('暂无关联域名') }}</p>
</template>
