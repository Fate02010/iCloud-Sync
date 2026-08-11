import { watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAccountStore } from '@/stores/account-store'
import { useSettingsStore } from '@/stores/settings-store'

/** 让当前账号的主题与语言在整个应用生命周期内保持同步。 */
export function useGlobalPreferences(): void {
  const accountStore = useAccountStore()
  const settingsStore = useSettingsStore()
  const { locale } = useI18n({ useScope: 'global' })

  watch(
    () => accountStore.currentAccount?.id,
    async (accountId, _previousAccountId, onCleanup) => {
      let active = true
      onCleanup(() => {
        active = false
      })

      if (!accountId) {
        settingsStore.applyTheme('system')
        return
      }

      const applied = await settingsStore.load()
      if (!active || !applied || !settingsStore.settings) return
      settingsStore.applyTheme(settingsStore.settings.theme)
      locale.value = settingsStore.settings.language
    },
    { immediate: true },
  )
}
