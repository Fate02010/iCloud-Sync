import { beforeEach, describe, expect, test } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { createAppRouter, isAuthenticated } from '@/router'

describe('settings route access', () => {
  beforeEach(() => {
    isAuthenticated.value = false
  })

  test('allows an unauthenticated user to open settings', async () => {
    const router = createAppRouter(createMemoryHistory())

    await router.push('/settings')
    await router.isReady()

    expect(router.currentRoute.value.name).toBe('settings')
  })

  test('continues to redirect an unauthenticated user away from the photo library', async () => {
    const router = createAppRouter(createMemoryHistory())

    await router.push('/')
    await router.isReady()

    expect(router.currentRoute.value.name).toBe('login')
  })

  test('redirects an unauthenticated user away from the sync center', async () => {
    const router = createAppRouter(createMemoryHistory())

    await router.push('/sync')
    await router.isReady()

    expect(router.currentRoute.value.name).toBe('login')
  })

  test('redirects an unauthenticated user away from the local media library', async () => {
    const router = createAppRouter(createMemoryHistory())

    await router.push('/local-media')
    await router.isReady()

    expect(router.currentRoute.value.name).toBe('login')
  })
})
