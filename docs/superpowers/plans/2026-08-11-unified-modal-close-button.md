# Unified Modal Close Button Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give all six modal dialogs one consistent, keyboard-operable, localized close button without changing modal sizing or cancelling submitted background work.

**Architecture:** Add a focused `AppModalCloseButton` UI component that owns the Tabler `IconX`, localization, and interaction states. Compose it into the shared `AppModal` and the one independent local-media delete modal, then lock the six caller mappings and background-operation behavior with unit and Electron E2E tests.

**Tech Stack:** Vue 3 `<script setup lang="ts">`, TypeScript strict mode, Vue I18n, `@tabler/icons-vue` 3.45.0, Vitest 4, Vue Test Utils 2, Playwright Electron.

## Global Constraints

- Scope is exactly five `AppModal` callers plus `local-media-delete-modal.vue`; filters, dropdowns, tooltips, and inline history details are excluded.
- The close control remains enabled while a download, delete, sync, or account operation is busy.
- Closing only changes modal UI state; it must not add or invoke cancel, confirm, delete, download, sync, or account IPC calls.
- An already submitted Promise continues through its existing completion path after the modal closes.
- Preserve existing backdrop-close behavior; do not add Escape, focus entry/restoration, Tab containment, or a global modal manager.
- Preserve the local-media delete modal's 460px width, 22px padding, dialog role, confirmation rules, and parent close-before-await sequence.
- Use `IconX`; do not add text glyphs, emoji, custom SVG, raster assets, or dependencies.
- All code remains TypeScript strict and Vue Composition API; no `any`.

---

### Task 1: Reusable Modal Close Button

**Files:**
- Create: `src/components/ui/app-modal-close-button.vue`
- Create: `tests/unit/components/app-modal-close-button.spec.ts`

**Interfaces:**
- Consumes: Vue I18n key `common.close`; `IconX` from `@tabler/icons-vue`.
- Produces: `<AppModalCloseButton @close="handler" />` with `close: []`; stable `data-testid="modal-close"`.

- [ ] **Step 1: Write the failing close-button tests**

```ts
import { describe, expect, test } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import AppModalCloseButton from '@/components/ui/app-modal-close-button.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

function mountButton() {
  return mount(AppModalCloseButton, {
    attachTo: document.body,
    global: {
      plugins: [createI18n({
        legacy: false,
        locale: 'zh-CN',
        fallbackLocale: 'en-US',
        messages: { 'zh-CN': zhCN, 'en-US': enUS },
      })],
    },
  })
}

describe('AppModalCloseButton', () => {
  test('renders a localized native button with a decorative icon', () => {
    const wrapper = mountButton()
    const button = wrapper.get('[data-testid="modal-close"]')

    expect(button.element.tagName).toBe('BUTTON')
    expect(button.attributes('type')).toBe('button')
    expect(button.attributes('aria-label')).toBe('关闭')
    expect(button.get('svg').attributes('aria-hidden')).toBe('true')
    wrapper.unmount()
  })

  test('is keyboard focusable and emits close once', async () => {
    const wrapper = mountButton()
    const button = wrapper.get<HTMLButtonElement>('[data-testid="modal-close"]')

    button.element.focus()
    expect(document.activeElement).toBe(button.element)
    await button.trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })
})
```

- [ ] **Step 2: Run the test and verify the missing component failure**

Run: `pnpm test -- tests/unit/components/app-modal-close-button.spec.ts --run`

Expected: FAIL because `@/components/ui/app-modal-close-button.vue` does not exist.

- [ ] **Step 3: Implement the minimal shared button**

```vue
<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { IconX } from '@tabler/icons-vue'

const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
</script>

<template>
  <button
    type="button"
    class="app-modal-close-button"
    :aria-label="t('common.close')"
    data-testid="modal-close"
    @click.stop="emit('close')"
  >
    <IconX :size="18" :stroke-width="2" aria-hidden="true" />
  </button>
</template>

<style scoped>
.app-modal-close-button {
  display: grid;
  flex: 0 0 auto;
  width: 32px;
  height: 32px;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
}
.app-modal-close-button:hover { background: var(--color-surface-hover); color: var(--color-text-primary); }
.app-modal-close-button:active { background: var(--color-overlay); }
.app-modal-close-button:focus-visible { outline: 2px solid var(--color-blue); outline-offset: 2px; }
</style>
```

- [ ] **Step 4: Run the focused tests**

Run: `pnpm test -- tests/unit/components/app-modal-close-button.spec.ts --run`

Expected: 1 file passes, 2 tests pass.

- [ ] **Step 5: Commit Task 1**

```bash
git add src/components/ui/app-modal-close-button.vue tests/unit/components/app-modal-close-button.spec.ts
git commit -m "feat: add modal close button component"
```

---

### Task 2: Shared AppModal Header Integration

**Files:**
- Modify: `src/components/ui/app-modal.vue:1-55`
- Create: `tests/unit/components/app-modal.spec.ts`

**Interfaces:**
- Consumes: `AppModalCloseButton` from Task 1.
- Produces: `AppModal` props `{ open: boolean; title: string }`; existing `close: []` event; all current five callers inherit the close button.

- [ ] **Step 1: Write failing AppModal behavior tests**

```ts
import { afterEach, describe, expect, test } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import AppModal from '@/components/ui/app-modal.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

let wrapper: VueWrapper | null = null

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.replaceChildren()
})

function mountModal() {
  wrapper = mount(AppModal, {
    attachTo: document.body,
    props: { open: true, title: '照片详情' },
    slots: { default: '<button data-testid="inside">内容</button>' },
    global: {
      plugins: [createI18n({
        legacy: false,
        locale: 'zh-CN',
        fallbackLocale: 'en-US',
        messages: { 'zh-CN': zhCN, 'en-US': enUS },
      })],
    },
  })
  return wrapper
}

describe('AppModal', () => {
  test('renders the required title and close button', () => {
    mountModal()
    expect(document.body.querySelector('.app-modal-header')?.textContent).toContain('照片详情')
    expect(document.body.querySelector('[data-testid="modal-close"]')).not.toBeNull()
  })

  test('emits close once from the close button and not from panel bubbling', async () => {
    const modal = mountModal()
    ;(document.body.querySelector('[data-testid="modal-close"]') as HTMLButtonElement).click()
    await nextTick()
    expect(modal.emitted('close')).toHaveLength(1)

    ;(document.body.querySelector('.app-modal-panel') as HTMLElement).click()
    await nextTick()
    expect(modal.emitted('close')).toHaveLength(1)
  })

  test('keeps backdrop click closing behavior', async () => {
    const modal = mountModal()
    ;(document.body.querySelector('.app-modal-backdrop') as HTMLElement).click()
    await nextTick()
    expect(modal.emitted('close')).toHaveLength(1)
  })
})
```

- [ ] **Step 2: Run the focused test and verify the missing close-button failure**

Run: `pnpm test -- tests/unit/components/app-modal.spec.ts --run`

Expected: FAIL because `[data-testid="modal-close"]` is absent.

- [ ] **Step 3: Integrate the shared button and make title required**

Update the script and header to:

```vue
<script setup lang="ts">
import AppModalCloseButton from '@/components/ui/app-modal-close-button.vue'

defineProps<{ open: boolean; title: string }>()
defineEmits<{ close: [] }>()
</script>

<header class="app-modal-header">
  <span>{{ title }}</span>
  <AppModalCloseButton @close="$emit('close')" />
</header>
```

Replace the header CSS with:

```css
.app-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 32px;
  padding: 12px 14px 12px 20px;
  border-bottom: 1px solid var(--color-divider);
  font-size: 15px;
  font-weight: 700;
}
```

Do not alter backdrop, panel, body, Teleport, Transition, or click-self behavior.

- [ ] **Step 4: Run component tests and typecheck all five callers**

Run: `pnpm test -- tests/unit/components/app-modal-close-button.spec.ts tests/unit/components/app-modal.spec.ts --run`

Expected: 2 files pass, 5 tests pass.

Run: `pnpm typecheck`

Expected: PASS; every existing `AppModal` call supplies the now-required `title` prop.

- [ ] **Step 5: Commit Task 2**

```bash
git add src/components/ui/app-modal.vue tests/unit/components/app-modal.spec.ts
git commit -m "feat: add close control to shared modals"
```

---

### Task 3: Local-Media Delete Modal Adaptation

**Files:**
- Modify: `src/components/local-media/local-media-delete-modal.vue:1-54`
- Modify: `tests/unit/components/local-media-delete-modal.spec.ts`

**Interfaces:**
- Consumes: `AppModalCloseButton` from Task 1.
- Preserves: existing props `{ open; items; capability; busy? }`, emits `cancel` and `confirm`, dialog markup, width, padding, and deletion payload.

- [ ] **Step 1: Extend tests for the shared control and busy state**

Add the real locale imports and helper:

```ts
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    fallbackLocale: 'en-US',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}
```

Change both existing mounts to `global: { plugins: [makeI18n()] }`, then add:

```ts
test('uses the shared close button and maps it to cancel once', async () => {
  const wrapper = mountModal()
  const close = wrapper.get('[data-testid="modal-close"]')

  expect(close.attributes('aria-label')).toBe('关闭')
  await close.trigger('click')
  expect(wrapper.emitted('cancel')).toHaveLength(1)
  expect(wrapper.emitted('confirm')).toBeUndefined()
})

test('keeps close enabled while deletion controls are busy', async () => {
  const wrapper = mount(LocalMediaDeleteModal, {
    props: { open: true, items: [item], capability: { canDeleteCloud: true }, busy: true },
    global: { plugins: [makeI18n()] },
  })

  expect(wrapper.get('[data-testid="confirm-delete"]').attributes('disabled')).toBeDefined()
  expect(wrapper.get('[data-testid="modal-close"]').attributes('disabled')).toBeUndefined()
  await wrapper.get('[data-testid="modal-close"]').trigger('click')
  expect(wrapper.emitted('cancel')).toHaveLength(1)
})
```

- [ ] **Step 2: Run the local-modal test and verify failure**

Run: `pnpm test -- tests/unit/components/local-media-delete-modal.spec.ts --run`

Expected: FAIL because the current text `×` button has no `data-testid="modal-close"` and no localized label.

- [ ] **Step 3: Replace only the local close control**

Import `AppModalCloseButton`, then replace the inline button:

```vue
<header>
  <h2>{{ t('localMedia.deleteTitle') }}</h2>
  <AppModalCloseButton @close="emit('cancel')" />
</header>
```

Delete only the `.close` CSS rule. Keep `.modal-backdrop`, `.delete-modal`, `header`, `footer`, `h2`, all content controls, width, padding, roles, and events unchanged.

- [ ] **Step 4: Run focused regression tests**

Run: `pnpm test -- tests/unit/components/app-modal-close-button.spec.ts tests/unit/components/app-modal.spec.ts tests/unit/components/local-media-delete-modal.spec.ts --run`

Expected: all focused tests pass; the existing three deletion-rule tests remain green.

- [ ] **Step 5: Commit Task 3**

```bash
git add src/components/local-media/local-media-delete-modal.vue tests/unit/components/local-media-delete-modal.spec.ts
git commit -m "feat: unify local media modal close control"
```

---

### Task 4: Caller and Background-Operation Contracts

**Files:**
- Create: `tests/unit/components/modal-close-callers.spec.ts`
- Create: `tests/unit/components/account-switcher.spec.ts`
- Modify: `tests/unit/components/delete-confirm-modal.spec.ts`

**Interfaces:**
- Consumes: required `AppModal.title`, existing close/cancel mappings, `photoStore.deleteFromICloud()` Promise.
- Produces: behavior-level evidence that all five shared-modal callers preserve UI-only close wiring and a submitted delete continues after close.

- [ ] **Step 1: Add real close-behavior tests for the three stateless callers**

```ts
import { afterEach, describe, expect, test } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import PhotoDetail from '@/components/photo/photo-detail.vue'
import DownloadConfirmModal from '@/components/download/download-confirm-modal.vue'
import SyncOverwriteConfirmModal from '@/components/sync/sync-overwrite-confirm-modal.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

let wrapper: VueWrapper | null = null

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    fallbackLocale: 'en-US',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}

async function clickClose(): Promise<void> {
  ;(document.body.querySelector('[data-testid="modal-close"]') as HTMLButtonElement).click()
  await nextTick()
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.replaceChildren()
})

describe('shared modal caller close behavior', () => {
  test('photo detail closes without starting a download', async () => {
    wrapper = mount(PhotoDetail, {
      attachTo: document.body,
      props: { open: true, photo: null },
      global: { plugins: [makeI18n()] },
    })
    await clickClose()
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('download')).toBeUndefined()
  })

  test('download confirmation closes without confirming or selecting a directory', async () => {
    wrapper = mount(DownloadConfirmModal, {
      attachTo: document.body,
      props: { open: true, fileCount: 2, estimatedSize: 2048, targetDir: '/backup' },
      global: { plugins: [makeI18n()] },
    })
    await clickClose()
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(wrapper.emitted('confirm')).toBeUndefined()
    expect(wrapper.emitted('selectDirectory')).toBeUndefined()
  })

  test('overwrite confirmation closes without confirming sync', async () => {
    wrapper = mount(SyncOverwriteConfirmModal, {
      attachTo: document.body,
      props: { open: true, estimatedBytes: 2048, targetDir: '/backup' },
      global: { plugins: [makeI18n()] },
    })
    await clickClose()
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(wrapper.emitted('confirm')).toBeUndefined()
  })
})
```

- [ ] **Step 2: Add a real account-removal close test**

```ts
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import AccountSwitcher from '@/components/account/account-switcher.vue'
import { useAccountStore } from '@/stores/account-store'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { ElectronAPI } from '@shared/ipc-types'

describe('AccountSwitcher modal close', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.electronAPI = {
      account: { list: vi.fn(), switch: vi.fn(), remove: vi.fn() },
    } as unknown as ElectronAPI
  })

  afterEach(() => { document.body.replaceChildren() })

  test('closes removal confirmation without removing the account', async () => {
    const store = useAccountStore()
    store.accounts = [{
      id: 'account-1',
      appleId: 'tester@example.invalid',
      displayName: 'Tester',
      status: 'online',
      isActive: true,
    }]
    const wrapper = mount(AccountSwitcher, {
      attachTo: document.body,
      global: {
        plugins: [createI18n({
          legacy: false,
          locale: 'zh-CN',
          fallbackLocale: 'en-US',
          messages: { 'zh-CN': zhCN, 'en-US': enUS },
        })],
      },
    })

    await wrapper.get('.remove-btn').trigger('click')
    ;(document.body.querySelector('[data-testid="modal-close"]') as HTMLButtonElement).click()
    await nextTick()

    expect(window.electronAPI.account.remove).not.toHaveBeenCalled()
    expect(document.body.querySelector('[data-testid="modal-close"]')).toBeNull()
    wrapper.unmount()
  })
})
```

- [ ] **Step 3: Add a pending-delete close regression test**

Update the existing `AppModal` test stub in `mountModal()` so it can emit close:

```ts
AppModal: {
  template: '<div v-if="open"><button data-testid="stub-modal-close" @click="$emit(\'close\')">close</button><slot /></div>',
  props: ['open', 'title'],
  emits: ['close'],
},
```

Add:

```ts
test('closing while delete is pending does not cancel or duplicate the submitted operation', async () => {
  let resolveDelete!: (result: DeleteResult) => void
  const executeSpy = window.electronAPI.delete.execute as ReturnType<typeof vi.fn>
  executeSpy.mockReturnValueOnce(new Promise(resolve => { resolveDelete = resolve }))
  const wrapper = mountModal({ fileIds: ['p1', 'p2'] })

  await wrapper.get('[data-testid=confirm-delete]').trigger('click')
  await Promise.resolve()
  await wrapper.get('[data-testid="stub-modal-close"]').trigger('click')

  expect(wrapper.emitted('cancel')).toHaveLength(1)
  expect(executeSpy).toHaveBeenCalledTimes(1)
  expect(wrapper.emitted('confirmed')).toBeUndefined()

  resolveDelete(makeDeleteResult())
  await flushPromises()
  expect(executeSpy).toHaveBeenCalledTimes(1)
  expect(wrapper.emitted('confirmed')).toHaveLength(1)
})
```

- [ ] **Step 4: Run the caller behavior tests**

Run: `pnpm test -- tests/unit/components/modal-close-callers.spec.ts tests/unit/components/account-switcher.spec.ts tests/unit/components/delete-confirm-modal.spec.ts --run`

Expected: 3 files pass; the five real callers close without invoking their confirm/download/delete/remove paths.

- [ ] **Step 5: Run all affected component tests**

Run: `pnpm test -- tests/unit/components/app-modal-close-button.spec.ts tests/unit/components/app-modal.spec.ts tests/unit/components/local-media-delete-modal.spec.ts tests/unit/components/delete-confirm-modal.spec.ts tests/unit/components/sync-overwrite-confirm-modal.spec.ts tests/unit/components/modal-close-callers.spec.ts tests/unit/components/account-switcher.spec.ts --run`

Expected: all seven files pass.

- [ ] **Step 6: Commit Task 4**

```bash
git add tests/unit/components/modal-close-callers.spec.ts tests/unit/components/account-switcher.spec.ts tests/unit/components/delete-confirm-modal.spec.ts
git commit -m "test: lock modal close behavior"
```

---

### Task 5: Electron E2E, Visual QA, and Final Verification

**Files:**
- Create: `tests/e2e/modal-close-buttons.spec.ts`
- Modify: `design-qa.md`

**Interfaces:**
- Consumes: fake Electron app fixture, photo-card `data-photo-remote-id`, close-button `data-testid="modal-close"`.
- Produces: end-to-end proof that the screenshot's photo-detail modal opens and closes through the new control; visual QA record.

- [ ] **Step 1: Write the Electron E2E test**

```ts
import { expect, test } from '@playwright/test'
import { launchFakeApp, loginViaUI, TEST_APPLE_ID, TEST_PASSWORD } from '../fixtures/fake-provider-data'

test('opens and closes photo detail with the unified modal close button', async () => {
  const handle = await launchFakeApp({ authMode: 'immediate' })
  try {
    const { page } = handle
    await loginViaUI(page, TEST_APPLE_ID, TEST_PASSWORD)
    await expect(page.locator('[data-photo-remote-id]').first()).toBeVisible()

    await page.locator('[data-photo-remote-id]').first().click()
    const close = page.getByTestId('modal-close')
    await expect(close).toBeVisible()
    await expect(close).toHaveAttribute('aria-label', '关闭')
    await page.screenshot({ path: 'test-results/modal-close-photo-detail.png', fullPage: true })

    await close.click()
    await expect(close).toBeHidden()
    await expect(page.locator('[data-photo-remote-id]').first()).toBeVisible()
  } finally {
    await handle.cleanup()
  }
})
```

- [ ] **Step 2: Run the E2E test**

Run: `pnpm exec playwright test tests/e2e/modal-close-buttons.spec.ts --workers=1`

Expected: 1 test passes and `test-results/modal-close-photo-detail.png` shows the same modal state as the supplied reference with a visible top-right close button.

- [ ] **Step 3: Perform theme visual QA**

Inspect the reference image and the E2E screenshot at the same desktop viewport. Exercise light, dark, and warm themes in the fake Electron app and verify:

- close button stays at the top-right without covering the title;
- 32px hit area remains inside the header;
- icon, hover, and focus-visible states have sufficient contrast;
- photo-detail content and bottom download action do not move except for the header's right-side control;
- local-media delete modal remains approximately 460px wide with unchanged body wrapping.

Write `design-qa.md` with the exact screenshot paths, theme observations, issue severity, fixes made, and the final line `final result: passed`. If any required capture cannot be made, write `final result: blocked` and do not claim completion.

- [ ] **Step 4: Run complete verification**

Run: `pnpm test`

Expected: all Vitest files pass.

Run: `pnpm typecheck`

Expected: PASS.

Run: `pnpm lint`

Expected: PASS.

Run: `pnpm build`

Expected: exit code 0 and refreshed ARM64 DMG/ZIP files under `out/`; an absent Developer ID may leave the package unsigned and must be reported separately.

Run: `git diff --check`

Expected: no output.

- [ ] **Step 5: Commit Task 5**

```bash
git add tests/e2e/modal-close-buttons.spec.ts design-qa.md
git commit -m "test: verify modal close controls end to end"
```
