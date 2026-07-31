# Password Visibility Toggle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a user temporarily reveal or hide the password entered on the login form without changing credential handling.

**Architecture:** Keep a renderer-only `ref<boolean>` in `login-form.vue`; it selects the existing password input's `type` between `password` and `text`. An in-field button changes that state, exposes its state to assistive technology, and has no IPC, storage, or logging path.

**Tech Stack:** Vue 3 Composition API, TypeScript, vue-i18n, Vitest, Vue Test Utils.

## Global Constraints

- Default to hidden password text.
- The control must be `type="button"`, never submit the form, and use localized accessible text.
- Passwords and visibility state must not be logged, persisted, or sent over Electron IPC.
- Preserve the existing visual layout and the current Apple Design component styles.

---

### Task 1: Add a safe, accessible visibility toggle to the login form

**Files:**
- Modify: `src/components/auth/login-form.vue`
- Modify: `src/locales/zh-CN.json`
- Modify: `src/locales/en-US.json`
- Test: `tests/unit/components/login-form.spec.ts`

**Interfaces:**
- Consumes: the existing `password` ref and `auth.password` locale namespace.
- Produces: `data-testid="password-visibility-toggle"`, whose click toggles the existing `#password` input between `type="password"` and `type="text"`.

- [ ] **Step 1: Write the failing interaction test**

```ts
it('toggles password visibility without changing the entered value', async () => {
  const wrapper = mount(LoginForm, { global: createGlobal() })
  const password = wrapper.get('[data-testid="password"]')

  await password.setValue('correct horse battery staple')
  expect(password.attributes('type')).toBe('password')

  await wrapper.get('[data-testid="password-visibility-toggle"]').trigger('click')
  expect(password.attributes('type')).toBe('text')
  expect((password.element as HTMLInputElement).value).toBe('correct horse battery staple')

  await wrapper.get('[data-testid="password-visibility-toggle"]').trigger('click')
  expect(password.attributes('type')).toBe('password')
})
```

- [ ] **Step 2: Run the focused test to confirm it fails before implementation**

Run: `pnpm vitest run tests/unit/components/login-form.spec.ts`

Expected: FAIL because `[data-testid="password-visibility-toggle"]` does not exist.

- [ ] **Step 3: Implement the minimal renderer-only state and control**

```ts
const isPasswordVisible = ref(false)
```

```vue
<input :type="isPasswordVisible ? 'text' : 'password'" />
<button
  type="button"
  data-testid="password-visibility-toggle"
  :aria-label="t(isPasswordVisible ? 'auth.hidePassword' : 'auth.showPassword')"
  :aria-pressed="isPasswordVisible"
  @click="isPasswordVisible = !isPasswordVisible"
>
  <!-- inline eye icon -->
</button>
```

Add `auth.showPassword` and `auth.hidePassword` in Chinese and English. Position the button inside a relative password-field wrapper and reserve right padding in the input so the value never renders beneath it.

- [ ] **Step 4: Run the focused test to confirm the interaction passes**

Run: `pnpm vitest run tests/unit/components/login-form.spec.ts`

Expected: PASS with no failures.

- [ ] **Step 5: Run regression verification**

Run: `pnpm test && pnpm typecheck && pnpm lint && pnpm build:vite`

Expected: every command exits with code 0.

- [ ] **Step 6: Commit the implementation**

```bash
git add src/components/auth/login-form.vue src/locales/zh-CN.json src/locales/en-US.json tests/unit/components/login-form.spec.ts
git commit -m "feat: add password visibility toggle"
```
