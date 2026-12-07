<script setup>
import { computed, ref } from 'vue'
import { tr } from '../i18n/index.js'

const props = defineProps({
  domains: { type: Array, default: () => [] },
  compact: { type: Boolean, default: false },
})

const expanded = ref(false)
const visible = computed(() => props.compact && !expanded.value ? props.domains.slice(0, 3) : props.domains)

function searchUrl(domain) {
  return `/search.html?${new URLSearchParams({ q: `domain = ${JSON.stringify(domain)}`, generate: '0' })}`
}
</script>

<template>
  <div v-if="domains.length">
    <ul :class="compact ? 'space-y-1' : 'grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3'">
      <li v-for="domain in visible" :key="domain" class="min-w-0">
        <a :href="searchUrl(domain)" class="link break-all font-mono" :class="compact ? 'text-xs' : 'text-sm'" target="_blank" rel="noopener noreferrer">{{ domain }}</a>
      </li>
    </ul>
    <button v-if="compact && domains.length > 3" type="button" class="link mt-1 text-xs" :aria-expanded="expanded" @click="expanded = !expanded">
      {{ expanded ? tr('收起') : tr('另有 {0} 个', [domains.length - 3]) }}
    </button>
  </div>
  <span v-else-if="compact">-</span>
  <p v-else class="text-sm opacity-60">{{ tr('暂无域名') }}</p>
</template>
