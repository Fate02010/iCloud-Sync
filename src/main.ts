import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import router from './router'
import App from './App.vue'
import { useAccountStore } from './stores/account-store'
import { useAuthStore } from './stores/auth-store'
import { restoreApplicationSession } from './bootstrap-auth'
import zhCN from './locales/zh-CN.json'
import enUS from './locales/en-US.json'
import 'element-plus/dist/index.css'
import './assets/styles/reset.css'
import './assets/styles/variables.css'
import './assets/styles/transitions.css'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'en-US',
  messages: {
    'zh-CN': zhCN,
    'en-US': enUS,
  },
})

async function bootstrap(): Promise<void> {
  const app = createApp(App)
  const pinia = createPinia()
  app.use(pinia)

  const authStore = useAuthStore(pinia)
  await restoreApplicationSession(authStore, useAccountStore(pinia))

  app.use(router)
  app.use(i18n)
  app.mount('#app')
}

void bootstrap()
