import { ref } from 'vue'
import { createRouter, createWebHashHistory } from 'vue-router'
import type { RouteRecordRaw, RouterHistory } from 'vue-router'

// Authentication flag for the route guard.
// Defaults to unauthenticated; the login flow will set this to true after a successful sign-in.
export const isAuthenticated = ref(false)

const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/login-view.vue'),
  },
  {
    path: '/',
    name: 'photos',
    component: () => import('@/views/photo-library-view.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/albums',
    name: 'albums',
    component: () => import('@/views/album-view.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/downloads',
    name: 'downloads',
    component: () => import('@/views/download-view.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/local-media',
    name: 'local-media',
    component: () => import('@/views/local-media-library-view.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/sync',
    name: 'sync',
    component: () => import('@/views/sync-view.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/icloud',
    name: 'icloud',
    component: () => import('@/views/icloud-manage-view.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/history',
    name: 'history',
    component: () => import('@/views/history-view.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('@/views/settings-view.vue'),
  },
]

// Factory so tests can inject a memory history; production uses hash history.
export function createAppRouter(history: RouterHistory = createWebHashHistory()) {
  const router = createRouter({ history, routes })
  router.beforeEach((to) => {
    if (to.meta.requiresAuth === true && !isAuthenticated.value) {
      return { name: 'login' }
    }
    return true
  })
  return router
}

const router = createAppRouter()

export default router
