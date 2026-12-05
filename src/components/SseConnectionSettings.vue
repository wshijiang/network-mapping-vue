<script setup>
import { computed, onMounted, ref, useId, watch } from 'vue'
import { tr, uiText } from '../i18n/index.js'
import AppAlert from '@/components/AppAlert.vue'
import http from '@/utils/http'

const endpoint = '/api/config/runtime/sse'
const maximumConnections = 4096
const formFieldId = useId()
const emit = defineEmits(['dirty'])
const limits = ref({ per_session: '', per_instance: '' })
const saved = ref(null)
const revision = ref(0)
const loading = ref(true)
const saving = ref(false)
const loadFailed = ref(false)
const conflict = ref(false)
const alert = ref(null)

const dirty = computed(() => saved.value !== null && (
  limits.value.per_session !== saved.value.per_session || limits.value.per_instance !== saved.value.per_instance
))
const validationError = computed(() => {
  const { per_session, per_instance } = limits.value
  if (![per_session, per_instance].every(value => Number.isInteger(value) && value >= 1 && value <= maximumConnections)) {
    return tr("SSE 连接上限必须是 1 到 4096 之间的整数")
  }
  if (per_session > per_instance) return tr("每会话连接上限不能超过每实例连接总上限")
  return ''
})
const canSave = computed(() => dirty.value && !loading.value && !saving.value && !loadFailed.value
  && !conflict.value && !validationError.value)

watch(dirty, value => emit('dirty', value), { immediate: true })

function applyResponse(response) {
  const { data, success } = response.data || {}
  const value = data?.document
  if (!success || !Number.isInteger(data?.revision) || data.revision < 1
      || !Number.isInteger(value?.per_session) || !Number.isInteger(value?.per_instance)) {
    throw new Error('invalid SSE settings response')
  }
  const document = { per_session: value.per_session, per_instance: value.per_instance }
  revision.value = data.revision
  saved.value = document
  limits.value = { ...document }
  conflict.value = false
}

async function load() {
  loading.value = true
  loadFailed.value = false
  alert.value = null
  try {
    applyResponse(await http.get(endpoint))
  } catch {
    loadFailed.value = true
    alert.value = { type: 'error', title: tr("SSE 连接配置读取失败") }
  } finally {
    loading.value = false
  }
}

async function save() {
  if (!canSave.value) return !dirty.value
  saving.value = true
  alert.value = null
  try {
    applyResponse(await http.post(endpoint, {
      expectedRevision: revision.value,
      document: limits.value
    }))
    alert.value = { type: 'success', title: tr("SSE 连接上限已保存") }
    return true
  } catch (error) {
    conflict.value = error.response?.status === 409
    alert.value = {
      type: 'error',
      title: tr("SSE 连接配置保存失败"),
      description: uiText(error.response?.data?.message || '')
    }
    return false
  } finally {
    saving.value = false
  }
}

defineExpose({ save })
onMounted(load)
</script>

<template>
  <section :aria-labelledby="`${formFieldId}-heading`">
    <div class="mb-3 flex items-start justify-between gap-3">
      <div>
        <h4 :id="`${formFieldId}-heading`" class="text-sm font-semibold">{{ tr("SSE 连接限制") }}</h4>
        <p class="mt-1 text-xs opacity-60">{{ tr("同一次登录打开的标签页共用会话额度。上限适用于新连接。") }}</p>
      </div>
      <button
        v-if="loadFailed || conflict"
        class="btn btn-sm btn-outline"
        type="button"
        :disabled="loading"
        @click="load"
      >{{ tr("重新加载") }}</button>
      <button
        v-else-if="dirty"
        class="btn rounded-lg btn-neutral btn-sm"
        type="button"
        :disabled="!canSave"
        @click="save"
      >
        <span v-if="saving" class="loading loading-spinner loading-xs"></span>
        {{ saving ? tr("保存中") : tr("保存") }}
      </button>
    </div>

    <AppAlert v-if="alert" :type="alert.type" :title="alert.title" :description="alert.description"
      :timeout="0" @close="alert = null" />
    <div v-if="loading" class="flex items-center gap-2 text-sm opacity-60">
      <span class="loading loading-spinner loading-xs"></span>{{ tr("加载中…") }}
    </div>
    <fieldset v-else-if="saved" :disabled="saving || loadFailed || conflict" class="grid grid-cols-1 gap-4 md:grid-cols-2">
      <div class="fieldset min-w-0 w-full">
        <label :for="`${formFieldId}-per-session`" class="fieldset-legend">{{ tr("每会话连接上限") }}</label>
        <input
          :id="`${formFieldId}-per-session`"
          v-model.number="limits.per_session"
          type="number"
          min="1"
          :max="maximumConnections"
          step="1"
          class="input input-bordered w-full"
        />
      </div>
      <div class="fieldset min-w-0 w-full">
        <label :for="`${formFieldId}-per-instance`" class="fieldset-legend">{{ tr("每实例连接总上限") }}</label>
        <input
          :id="`${formFieldId}-per-instance`"
          v-model.number="limits.per_instance"
          type="number"
          min="1"
          :max="maximumConnections"
          step="1"
          class="input input-bordered w-full"
        />
      </div>
    </fieldset>
    <p v-if="dirty && validationError" class="mt-2 text-sm text-error" role="status">{{ validationError }}</p>
  </section>
</template>
