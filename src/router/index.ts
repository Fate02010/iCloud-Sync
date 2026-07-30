import { createRouter, createWebHashHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'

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
  },
  {
    path: '/albums',
    name: 'albums',
    component: () => import('@/views/album-view.vue'),
  },
  {
    path: '/downloads',
    name: 'downloads',
    component: () => import('@/views/download-view.vue'),
  },
  {
    path: '/icloud',
    name: 'icloud',
    component: () => import('@/views/icloud-manage-view.vue'),
  },
  {
    path: '/history',
    name: 'history',
    component: () => import('@/views/history-view.vue'),
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('@/views/settings-view.vue'),
  },
]

const router = createRouter({
  history: createWebHashHistory(),
  routes,
})

export default router
