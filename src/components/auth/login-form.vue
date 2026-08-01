<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth-store'
import TwoFactorInput from './two-factor-input.vue'

const { t } = useI18n()
const store = useAuthStore()

const appleId = ref('')
const password = ref('')
const isPasswordVisible = ref(false)
const appleIdError = ref(false)
const passwordError = ref(false)
const twoFactorCode = ref('')
const twoFactorRef = ref<InstanceType<typeof TwoFactorInput> | null>(null)

const isTwoFactorMode = computed(() => store.status === 'waiting_2fa')
const isAuthenticating = computed(() => store.status === 'authenticating')
const isLocked = computed(() => store.status === 'locked')
const lockedMinutes = computed(() => {
  if (!store.unlockAt) return 0
  return Math.max(1, Math.ceil((store.unlockAt - Date.now()) / 60000))
})
const canVerify = computed(() => twoFactorCode.value.length === 6)
const errorText = computed(() => {
  if (store.error?.message) return store.error.message
  if (isLocked.value) return t('auth.locked', { minutes: lockedMinutes.value })
  return ''
})
const remainingText = computed(() => {
  if (store.remainingAttempts === undefined) return ''
  return t('auth.remainingAttempts', { count: store.remainingAttempts })
})
const canUseBrowserAuthorization = computed(() => !!window.electronAPI?.engine)

function validateCredentials(): boolean {
  appleIdError.value = !appleId.value.trim()
  passwordError.value = !password.value
  return !appleIdError.value && !passwordError.value
}

async function handleCredentialsSubmit(): Promise<void> {
  if (isAuthenticating.value || isLocked.value) return
  if (!validateCredentials()) return
  await store.login(appleId.value.trim(), password.value)
}

async function startBrowserAuthorization(): Promise<void> {
  try { await store.beginBrowserAuthorization() } catch { store.reset() }
}

async function finishBrowserAuthorization(): Promise<void> {
  try { await store.completeBrowserAuthorization() } catch { store.reset() }
}

async function handleTwoFactorSubmit(): Promise<void> {
  if (!canVerify.value || isAuthenticating.value) return
  await store.verify2FA(twoFactorCode.value)
}

function onTwoFactorChange(code: string): void {
  twoFactorCode.value = code
}

function onTwoFactorComplete(code: string): void {
  twoFactorCode.value = code
}

function backToCredentials(): void {
  twoFactorCode.value = ''
  twoFactorRef.value?.clear()
  store.reset()
}
</script>

<template>
  <form class="login-form" data-testid="login-form" @submit.prevent="isTwoFactorMode ? handleTwoFactorSubmit() : handleCredentialsSubmit()">
    <div v-if="!isTwoFactorMode" class="step-credentials">
      <template v-if="canUseBrowserAuthorization">
        <p class="browser-auth-copy">登录将在本机安全授权页中完成，密码不会传入 iCloud Sync。</p>
        <button type="button" class="btn-primary" data-testid="authorize-icloud" @click="startBrowserAuthorization">在浏览器中授权</button>
        <button type="button" class="browser-complete" data-testid="complete-icloud-authorization" @click="finishBrowserAuthorization">我已完成授权</button>
      </template>
      <template v-else>
      <div class="form-group">
        <label class="form-label" for="apple-id">{{ t('auth.appleId') }}</label>
        <input
          id="apple-id"
          v-model="appleId"
          data-testid="apple-id"
          type="email"
          autocomplete="email"
          :class="['form-input', { error: appleIdError }]"
          :placeholder="t('auth.appleIdPlaceholder')"
          @input="appleIdError = false"
        />
        <div v-if="appleIdError" data-testid="apple-id-error" class="error-message">
          {{ t('auth.appleIdRequired') }}
        </div>
      </div>

      <div class="form-group">
        <label class="form-label" for="password">{{ t('auth.password') }}</label>
        <div class="password-field">
          <input
            id="password"
            v-model="password"
            data-testid="password"
            :type="isPasswordVisible ? 'text' : 'password'"
            autocomplete="current-password"
            :class="['form-input', 'password-input', { error: passwordError }]"
            :placeholder="t('auth.passwordPlaceholder')"
            @input="passwordError = false"
          />
          <button
            type="button"
            class="password-visibility-toggle"
            data-testid="password-visibility-toggle"
            :aria-label="t(isPasswordVisible ? 'auth.hidePassword' : 'auth.showPassword')"
            :aria-pressed="isPasswordVisible"
            @click="isPasswordVisible = !isPasswordVisible"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
              <circle cx="12" cy="12" r="2.5" />
            </svg>
          </button>
        </div>
        <div v-if="passwordError" data-testid="password-error" class="error-message">
          {{ t('auth.passwordRequired') }}
        </div>
      </div>

      <div v-if="errorText" data-testid="error" class="error-message server-error">
        {{ errorText }}
        <span v-if="remainingText" class="remaining-attempts">{{ remainingText }}</span>
      </div>

      <button
        type="submit"
        class="btn-primary"
        :disabled="isAuthenticating || isLocked"
      >
        {{ isAuthenticating ? t('auth.authenticating') : t('auth.login') }}
      </button>
      </template>
    </div>

    <div v-else class="step-two-factor">
      <button type="button" class="back-link" @click="backToCredentials">
        {{ t('auth.back') }}
      </button>

      <div class="tfa-header">
        <h2 class="tfa-title">{{ t('auth.twoFactor') }}</h2>
        <p class="tfa-subtitle">{{ t('auth.twoFactorDesc') }}</p>
      </div>

      <TwoFactorInput
        ref="twoFactorRef"
        :error="!!store.error"
        @change="onTwoFactorChange"
        @complete="onTwoFactorComplete"
      />

      <div v-if="errorText" data-testid="error" class="error-message server-error">
        {{ errorText }}
        <span v-if="remainingText" class="remaining-attempts">{{ remainingText }}</span>
      </div>

      <button
        type="submit"
        class="btn-primary"
        :disabled="!canVerify || isAuthenticating"
      >
        {{ isAuthenticating ? t('auth.authenticating') : t('auth.verify') }}
      </button>
    </div>
  </form>
</template>

<style scoped>
.login-form {
  width: 100%;
}

.form-group {
  margin-bottom: 16px;
}

.form-label {
  display: block;
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text-secondary);
  margin-bottom: 6px;
}

.form-input {
  width: 100%;
  height: 48px;
  padding: 0 16px;
  font-size: 16px;
  font-family: inherit;
  color: var(--color-text-primary);
  background: var(--color-overlay);
  border: 1.5px solid transparent;
  border-radius: var(--radius-md);
  outline: none;
  transition: border-color 0.2s, box-shadow 0.2s;
}

.form-input::placeholder {
  color: var(--color-text-tertiary);
}

.form-input:focus {
  border-color: var(--color-blue);
  box-shadow: 0 0 0 3px rgba(0, 122, 255, 0.12);
}

.form-input.error {
  border-color: var(--color-red);
  box-shadow: 0 0 0 3px rgba(255, 59, 48, 0.1);
}

.password-field {
  position: relative;
}

.password-input {
  padding-right: 48px;
}

.password-visibility-toggle {
  position: absolute;
  top: 50%;
  right: 8px;
  display: grid;
  width: 32px;
  height: 32px;
  padding: 0;
  color: var(--color-text-secondary);
  background: none;
  border: none;
  border-radius: var(--radius-sm);
  cursor: pointer;
  place-items: center;
  transform: translateY(-50%);
}

.password-visibility-toggle:hover {
  color: var(--color-text-primary);
  background: var(--color-overlay);
}

.password-visibility-toggle:focus-visible {
  outline: 2px solid var(--color-blue);
  outline-offset: 1px;
}

.password-visibility-toggle svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.8;
}

.error-message {
  font-size: 13px;
  color: var(--color-red);
  margin-top: 6px;
}

.server-error {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 16px;
}

.remaining-attempts {
  font-size: 12px;
  opacity: 0.8;
}

.btn-primary {
  width: 100%;
  height: 50px;
  border: none;
  border-radius: var(--radius-md);
  font-size: 16px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  background: var(--color-blue);
  color: #fff;
  transition: background 0.15s, opacity 0.15s;
  margin-top: 8px;
}

.btn-primary:hover:not(:disabled) {
  filter: brightness(1.1);
}

.btn-primary:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.back-link {
  background: none;
  border: none;
  cursor: pointer;
  color: var(--color-blue);
  font-family: inherit;
  font-size: 14px;
  padding: 4px 0;
  margin-bottom: 20px;
}

.back-link:hover {
  opacity: 0.7;
}

.tfa-header {
  text-align: center;
  margin-bottom: 24px;
}

.tfa-title {
  font-size: 20px;
  font-weight: 700;
  margin-bottom: 8px;
}

.tfa-subtitle {
  font-size: 13px;
  color: var(--color-text-secondary);
  line-height: 1.5;
}
</style>
