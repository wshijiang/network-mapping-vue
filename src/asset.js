import StartupFailure from './components/StartupFailure.vue'
import { i18n, locale, tr } from './i18n/index.js'
import { watch } from 'vue'
import LanguageSelect from './components/LanguageSelect.vue'
import { createApp } from 'vue'
import AssetDetail from './views/AssetDetail.vue'
import './style.css'
import { loadBrowserSession } from './utils/http'
import { loginUrl } from './utils/loginRedirect.js'
import { loadSystemPreferences, syncSystemPreferences } from './utils/systemPreferences'

async function start() {
  const root = document.querySelector('#asset')
  try {
    if (!await loadBrowserSession()) {
      window.location.replace(loginUrl())
      return
    }
    await loadSystemPreferences()
    createApp(AssetDetail).use(i18n).component('LanguageSelect', LanguageSelect).mount('#asset')
    syncSystemPreferences()
  } catch (error) {
    if (error.response?.status === 401) {
      window.location.replace(loginUrl())
      return
    }
    const fallback = createApp(StartupFailure, { retry: () => { fallback.unmount(); start() } }).use(i18n)
    fallback.mount(root)
  }
}
window.addEventListener('session-expired', () => window.location.replace(loginUrl()), { once: true })
start()

watch(locale, () => { document.title = tr('资产详情') + ' · Network Mapping' }, { immediate: true })
