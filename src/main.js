import StartupFailure from './components/StartupFailure.vue'
import { i18n } from './i18n/index.js'
import LanguageSelect from './components/LanguageSelect.vue'
import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import './style.css'
import { loadBrowserSession } from './utils/http'
import { loginUrl } from './utils/loginRedirect.js'
import SystemDateTimeInput from './components/SystemDateTimeInput.vue'
import { loadSystemPreferences, syncSystemPreferences } from './utils/systemPreferences'

async function start() {
  const root = document.querySelector('#app')
  try {
    if (!await loadBrowserSession()) {
      window.location.replace(loginUrl())
      return
    }
    await loadSystemPreferences()
    const app = createApp(App).use(i18n).component('LanguageSelect', LanguageSelect)
    app.component('SystemDateTimeInput', SystemDateTimeInput)
    app.use(router)
    app.mount('#app')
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
start()
