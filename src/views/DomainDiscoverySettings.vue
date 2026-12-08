<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { tr } from '@/i18n'
import AppAlert from '@/components/AppAlert.vue'
import http from '@/utils/http'
import DomainDiscoveryProxyCard from './DomainDiscoveryProxyCard.vue'

const emit = defineEmits(['dirty'])
const endpoint = '/api/config/runtime/discovery_evidence_limits'
const fields = [
  { key: 'ct_concurrency', min: 1, max: 16, initial: 8, get label() { return tr('每个作业的 crt.sh 请求并发数') } },
  { key: 'ct_response_mib', min: 1, max: 64, initial: 32, get label() { return tr('单次 crt.sh JSON 响应（MiB）') } },
  { key: 'ct_source_rows', min: 1, max: 100000, initial: 50000, get label() { return tr('单次 crt.sh 响应处理行数') } },
  { key: 'ct_certificates', min: 1, max: 2000, initial: 1000, get label() { return tr('每份快照的证书记录数') } },
]

const proxyCard = ref(null)
const proxyDirty = ref(false)
const draft = ref({})
const saved = ref(null)
const loading = ref(true)
const saving = ref(false)
const alert = ref(null)

const dirtyFields = computed(() => saved.value
  ? fields.filter(({ key }) => draft.value[key] !== saved.value.document[key])
  : [])
const validationError = computed(() => {
  if (!saved.value) return ''
  const invalid = fields.find(({ key, min, max }) => !Number.isInteger(draft.value[key]) || draft.value[key] < min || draft.value[key] > max)
  return invalid ? tr('{0}必须是 {1}–{2} 的整数。', [invalid.label, invalid.min, invalid.max]) : ''
})

function applySettings(data, edited = {}) {
  if (!data?.document || !Number.isInteger(data.revision)) throw new Error('invalid discovery limits response')
  const values = Object.fromEntries(fields.map(({ key, initial }) => [key, data.document[key] ?? initial]))
  saved.value = { revision: data.revision, document: { ...data.document, ...values } }
  draft.value = { ...values, ...edited }
}

async function loadLimits(edited = {}) {
  loading.value = true
  alert.value = null
  try {
    const { data } = await http.get(endpoint)
    applySettings(data?.data, edited)
    return true
  } catch {
    alert.value = { type: 'error', title: tr('配置加载失败') }
    return false
  } finally {
    loading.value = false
  }
}

async function saveLimits() {
  if (saving.value || loading.value || validationError.value) return false
  if (!dirtyFields.value.length) return true
  saving.value = true
  alert.value = null
  try {
    const { data } = await http.post(endpoint, {
      expectedRevision: saved.value.revision,
      document: { ...saved.value.document, ...draft.value },
      changeReason: '',
    })
    applySettings(data?.data)
    alert.value = { type: 'success', title: tr('运行策略已保存') }
    return true
  } catch (error) {
    if (error.response?.status === 409) {
      const edited = Object.fromEntries(dirtyFields.value.map(({ key }) => [key, draft.value[key]]))
      if (await loadLimits(edited)) {
        alert.value = { type: 'warning', title: tr('配置已被更新'), description: tr('本地草稿已保留。请对照最新配置重新检查差异。') }
      }
    } else {
      alert.value = { type: 'error', title: tr('运行策略保存失败'), description: error.response?.data?.message }
    }
    return false
  } finally {
    saving.value = false
  }
}

async function save() {
  if (proxyDirty.value && !await proxyCard.value?.save()) return false
  return saveLimits()
}

watch(() => proxyDirty.value || dirtyFields.value.length > 0, value => emit('dirty', value), { immediate: true })
onMounted(() => loadLimits())
defineExpose({ save })
</script>

<template>
  <div class="space-y-4">
    <DomainDiscoveryProxyCard ref="proxyCard" @dirty="proxyDirty = $event" />
    <form class="card border border-base-300 bg-base-100 p-4 space-y-3" novalidate @submit.prevent="saveLimits">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 class="font-semibold">{{ tr('证书透明度') }}</h2>
          <p class="mt-1 text-xs opacity-60">{{ tr('新领取的发现作业使用保存后的设置。') }}</p>
        </div>
        <button v-if="saved" type="submit" class="btn btn-neutral btn-sm" :disabled="!dirtyFields.length || Boolean(validationError) || saving || loading">
          <span v-if="saving" class="loading loading-spinner loading-xs"></span>
          {{ saving ? tr('保存中') : tr('保存更改') }}
        </button>
      </div>
      <AppAlert v-if="alert" v-bind="alert" @close="alert = null" />
      <div v-if="loading" class="skeleton h-20" role="status" :aria-label="tr('加载中')"></div>
      <button v-else-if="!saved" type="button" class="btn btn-sm" @click="loadLimits()">{{ tr('重试') }}</button>
      <fieldset v-else :disabled="saving" class="grid gap-3 sm:grid-cols-2">
        <div v-for="field in fields" :key="field.key" class="fieldset min-w-0">
          <label :for="`discovery-${field.key}`" class="label whitespace-normal">{{ field.label }}</label>
          <input :id="`discovery-${field.key}`" v-model.number="draft[field.key]" type="number" :min="field.min" :max="field.max" step="1" class="input input-bordered w-full" />
          <p class="label">{{ tr('范围 {0}–{1}，默认值 {2}', [field.min, field.max, field.initial]) }}</p>
        </div>
      </fieldset>
      <p v-if="validationError" class="text-sm text-error" role="alert">{{ validationError }}</p>
    </form>
  </div>
</template>
