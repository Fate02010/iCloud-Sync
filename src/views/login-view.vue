<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import { getActivePinia } from 'pinia'
import { useAuthStore } from '@/stores/auth-store'
import { useAccountStore } from '@/stores/account-store'
import { isAuthenticated } from '@/router'
import LoginForm from '@/components/auth/login-form.vue'

const router = useRouter()
// 生产环境由 main.ts 安装 pinia；此处守卫避免在未安装 pinia 的组件测试中崩溃。
const hasPinia = computed(() => !!getActivePinia())

if (hasPinia.value) {
  const store = useAuthStore()
  const accountStore = useAccountStore()
  watch(
    () => store.status,
    async (status) => {
      if (status === 'authenticated') {
        await accountStore.load()
        isAuthenticated.value = true
        router.replace({ name: 'photos' })
      }
    },
  )
}
</script>

<template>
  <div class="login-view">
    <div class="login-card">
      <header class="login-header">
        <h1 class="login-title">iCloud Sync</h1>
      </header>
      <LoginForm v-if="hasPinia" />
    </div>
  </div>
</template>

<style scoped>
.login-view {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(145deg, var(--color-bg), var(--color-surface));
  padding: 20px;
}

.login-card {
  width: 400px;
  max-width: calc(100% - 32px);
  background: var(--color-surface);
  border: 1px solid var(--color-card-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-md);
  padding: 40px 32px 32px;
}

.login-header {
  text-align: center;
  margin-bottom: 32px;
}

.login-title {
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.02em;
}
</style>
