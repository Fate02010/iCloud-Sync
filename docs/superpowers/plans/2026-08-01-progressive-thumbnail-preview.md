# 渐进式云端缩略图预览 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (- [ ]) syntax for tracking.

**Goal:** 在不下载或缓存原图的前提下，为云端图库提供每页 30 项、256px、可见区域优先的缩略图预览。

**Architecture:** 主进程以账号隔离的磁盘缓存包装现有引擎 thumbnail(256) 调用，缓存文件以媒体 ID 哈希命名并执行 2 GiB LRU 淘汰。渲染进程使用四并发队列和 IntersectionObserver 调度可见卡片；照片页只读取 30 条元数据。

**Tech Stack:** Electron 主进程 Node.js fs/promises、Vue 3 Composition API、Pinia、Vitest、Python unittest、内置 iCloud 媒体引擎。

## Global Constraints

- 元数据分页固定为 30 项，顺序为云端按拍摄时间倒序；不得全量枚举图库。
- 缩略图固定请求 256px；不得调用原图下载接口或写入任何原图临时文件。
- 缩略图任务最大并发为 4；仅可视区和一个屏幕缓冲区的项目可入队。
- 单张缩略图失败后按 1 秒、2 秒、4 秒自动重试三次；耗尽后才显示手动重试。
- 预览缓存按账号隔离，默认总上限 2 GiB，允许设置为 512 MiB、1 GiB、2 GiB 或 5 GiB；按 LRU 淘汰。
- 缓存和日志不得包含 Apple ID、密码、Cookie、缩略图 URL、授权材料或引擎原始响应。
- 渲染进程只能通过 preload.ts 的类型化 contextBridge API 访问缩略图和缓存设置。

---

## File Structure

- Create: electron/utils/preview-cache.ts — 磁盘缓存、账号哈希目录、LRU 清理和清空。
- Create: src/composables/use-thumbnail-queue.ts — 四并发可见优先缩略图队列。
- Modify: shared/constants.ts, shared/ipc-types.ts, electron/preload.ts — 页大小、容量和缓存 IPC 契约。
- Modify: electron/main.ts, electron/ipc/register-handlers.ts, electron/ipc/handlers/photo-handlers.ts — 缓存实例、日志和 IPC 注入。
- Modify: electron/modules/photo/photo-service.ts, electron/modules/photo/photo-types.ts — 异步预览缓存契约。
- Modify: src/stores/photo-store.ts, src/components/photo/*.vue, src/views/photo-library-view.vue — 分页、骨架、可见性和重试。
- Modify: src/views/settings-view.vue, src/stores/settings-store.ts, src/locales/*.json — 缓存容量与清理入口。
- Test: tests/unit/utils/preview-cache.spec.ts, tests/unit/composables/thumbnail-queue.spec.ts, tests/unit/components/photo-card.spec.ts, tests/unit/modules/photo-service.spec.ts, tests/unit/views/photo-library-view.spec.ts; create: tests/unit/ipc/photo-handlers.spec.ts。

### Task 1: 固定元数据分页为 30 项

**Files:**
- Modify: shared/constants.ts
- Modify: src/stores/photo-store.ts
- Test: tests/unit/stores/photo-store.spec.ts

**Interfaces:** Produces CLOUD_MEDIA_PAGE_SIZE = 30 for all renderer photo-list requests.

- [ ] **Step 1: Write the failing test**

~~~ts
test('loads cloud metadata in pages of 30', async () => {
  const store = usePhotoStore()
  await store.loadPhotos('account-1')
  expect(window.electronAPI.photo.list).toHaveBeenCalledWith(
    expect.objectContaining({ page: 1, pageSize: 30 }),
  )
})
~~~

- [ ] **Step 2: Run the test to verify it fails**

Run: pnpm exec vitest run tests/unit/stores/photo-store.spec.ts

Expected: FAIL because the request currently contains pageSize: 200.

- [ ] **Step 3: Write minimal implementation**

~~~ts
export const CLOUD_MEDIA_PAGE_SIZE = 30
// src/stores/photo-store.ts
const PAGE_SIZE = CLOUD_MEDIA_PAGE_SIZE
~~~

Keep the engine request validation maximum at 200; update comments that claim the renderer page is 200.

- [ ] **Step 4: Run the test to verify it passes**

Run: pnpm exec vitest run tests/unit/stores/photo-store.spec.ts

Expected: PASS.

- [ ] **Step 5: Commit**

~~~bash
git add shared/constants.ts src/stores/photo-store.ts tests/unit/stores/photo-store.spec.ts
git commit -m "feat: page cloud media in batches of fifty"
~~~

### Task 2: 实现账号隔离的持久缩略图缓存

**Files:**
- Create: electron/utils/preview-cache.ts
- Modify: shared/constants.ts
- Test: tests/unit/utils/preview-cache.spec.ts

**Interfaces:**

~~~ts
export interface PreviewCache {
  get(accountId: string, mediaId: string, size: 256): Promise<string | undefined>
  set(accountId: string, mediaId: string, size: 256, dataUrl: string): Promise<void>
  clear(accountId?: string): Promise<void>
  setMaxBytes(maxBytes: number): Promise<void>
}
~~~

- [ ] **Step 1: Write the failing tests**

~~~ts
test('keeps two accounts in separate hashed cache directories', async () => {
  await cache.set('account-a', 'media-1', 256, JPEG_DATA_URL)
  expect(await cache.get('account-b', 'media-1', 256)).toBeUndefined()
})

test('evicts the least recently used preview when the limit is exceeded', async () => {
  await cache.set('a', 'old', 256, largeDataUrl)
  await cache.set('a', 'new', 256, largeDataUrl)
  expect(await cache.get('a', 'old', 256)).toBeUndefined()
})
~~~

- [ ] **Step 2: Run tests to verify they fail**

Run: pnpm exec vitest run tests/unit/utils/preview-cache.spec.ts

Expected: FAIL because PreviewCache does not exist.

- [ ] **Step 3: Write minimal implementation**

Implement DiskPreviewCache with fs/promises, a userData/preview-cache/index.json manifest, directory mode 0700, file mode 0600, and SHA-256 filenames. The manifest stores only keyHash, accountHash, bytes and lastUsedAt; it must not contain URLs or account identifiers.

~~~ts
const keyHash = createHash('sha256').update(accountId + ':' + mediaId + ':256').digest('hex')
const accountHash = createHash('sha256').update(accountId).digest('hex')
~~~

Set DEFAULT_PREVIEW_CACHE_MAX_MB = 2048; remove oldest manifest entries/files until the selected limit is satisfied. Reject a non-data:image payload and a payload larger than the limit. Cache I/O errors return a miss or no-op and must not affect online preview.

- [ ] **Step 4: Run tests to verify they pass**

Run: pnpm exec vitest run tests/unit/utils/preview-cache.spec.ts

Expected: PASS.

- [ ] **Step 5: Commit**

~~~bash
git add electron/utils/preview-cache.ts shared/constants.ts tests/unit/utils/preview-cache.spec.ts
git commit -m "feat: persist isolated thumbnail previews"
~~~

### Task 3: 接入预览缓存与安全的主进程日志

**Files:**
- Modify: electron/modules/photo/photo-types.ts
- Modify: electron/modules/photo/photo-service.ts
- Modify: electron/main.ts
- Test: tests/unit/modules/photo-service.spec.ts

**Interfaces:** Consumes PreviewCache and ICloudProvider.getThumbnail(photoId); produces PhotoService.getThumbnail(accountId, photoId): Promise<string>.

- [ ] **Step 1: Write the failing tests**

~~~ts
test('returns a persisted preview before calling the cloud provider', async () => {
  previewCache.get.mockResolvedValue(JPEG_DATA_URL)
  await expect(service.getThumbnail(ACCOUNT_ID, PHOTO_ID)).resolves.toBe(JPEG_DATA_URL)
  expect(provider.getThumbnail).not.toHaveBeenCalled()
})

test('stores a preview without calling downloadOriginal', async () => {
  previewCache.get.mockResolvedValue(undefined)
  await service.getThumbnail(ACCOUNT_ID, PHOTO_ID)
  expect(previewCache.set).toHaveBeenCalled()
  expect(provider.downloadOriginal).not.toHaveBeenCalled()
})
~~~

- [ ] **Step 2: Run tests to verify they fail**

Run: pnpm exec vitest run tests/unit/modules/photo-service.spec.ts

Expected: FAIL because the service only has an in-memory synchronous cache.

- [ ] **Step 3: Write minimal implementation**

Replace the current cache dependency with PreviewCache. On cache miss, call only provider.getThumbnail(photoId), encode it as data:image/jpeg;base64,..., then attempt previewCache.set(accountId, photoId, 256, dataUrl). Main creates one DiskPreviewCache under app.getPath('userData')/preview-cache. Log only module, operation, outcome, errorCode, count and duration; never log account ID, media ID or URL.

- [ ] **Step 4: Run tests to verify they pass**

Run: pnpm exec vitest run tests/unit/modules/photo-service.spec.ts

Expected: PASS.

- [ ] **Step 5: Commit**

~~~bash
git add electron/modules/photo/photo-types.ts electron/modules/photo/photo-service.ts electron/main.ts tests/unit/modules/photo-service.spec.ts
git commit -m "feat: serve cloud thumbnails through preview cache"
~~~

### Task 4: 建立四并发可见优先缩略图队列和骨架卡片

**Files:**
- Create: src/composables/use-thumbnail-queue.ts
- Modify: src/components/photo/photo-card.vue
- Modify: src/components/photo/photo-grid.vue
- Modify: src/components/photo/virtual-scroller.vue
- Test: tests/unit/composables/thumbnail-queue.spec.ts
- Test: tests/unit/components/photo-card.spec.ts

**Interfaces:**

~~~ts
export type ThumbnailState = 'placeholder' | 'queued' | 'loading' | 'ready' | 'failed'
export function useThumbnailQueue(): {
  stateFor(accountId: string, mediaId: string): Ref<ThumbnailState>
  sourceFor(accountId: string, mediaId: string): Ref<string | undefined>
  enqueue(accountId: string, mediaId: string, priority: number): void
  cancel(accountId: string, mediaId: string): void
  retry(accountId: string, mediaId: string): void
  invalidateAccount(accountId: string): void
}
~~~

- [ ] **Step 1: Write failing queue and card tests**

~~~ts
test('never starts more than four thumbnail IPC requests', async () => {
  for (const id of ['1', '2', '3', '4', '5']) queue.enqueue('a', id, 0)
  await flushPromises()
  expect(window.electronAPI.photo.thumbnail).toHaveBeenCalledTimes(4)
})

test('replaces a skeleton with an image after a thumbnail resolves', async () => {
  thumbnail.mockResolvedValue(JPEG_DATA_URL)
  const wrapper = mount(PhotoCard, { props: { photo, accountId: 'a', selected: false } })
  await makeCardVisible(wrapper)
  expect(wrapper.get('img').attributes('src')).toBe(JPEG_DATA_URL)
})
~~~

- [ ] **Step 2: Run tests to verify they fail**

Run: pnpm exec vitest run tests/unit/composables/thumbnail-queue.spec.ts tests/unit/components/photo-card.spec.ts

Expected: FAIL because no queue exists and PhotoCard renders a gradient only.

- [ ] **Step 3: Write minimal implementation**

Use a module-scoped reactive queue, sort by priority, and guard starts with MAX_THUMBNAIL_CONCURRENCY = 4. PhotoCard receives accountId, observes its root with IntersectionObserver, calls enqueue on entry and cancel on exit/unmount, and renders a skeleton until state is ready.

~~~vue
<div v-if="state !== 'ready'" class="thumb skeleton" />
<img v-else class="thumb" :src="source" :alt="photo.filename" />
<button v-if="state === 'failed'" type="button" @click.stop="retry">重试</button>
~~~

Pass accountId from PhotoLibraryView through PhotoGrid and VirtualScroller. Use a generation number so a stale IPC completion cannot overwrite a card after account/filter change.

- [ ] **Step 4: Run tests to verify they pass**

Run: pnpm exec vitest run tests/unit/composables/thumbnail-queue.spec.ts tests/unit/components/photo-card.spec.ts

Expected: PASS.

- [ ] **Step 5: Commit**

~~~bash
git add src/composables/use-thumbnail-queue.ts src/components/photo/photo-card.vue src/components/photo/photo-grid.vue src/components/photo/virtual-scroller.vue tests/unit/composables/thumbnail-queue.spec.ts tests/unit/components/photo-card.spec.ts
git commit -m "feat: load visible thumbnails progressively"
~~~

### Task 5: 添加缓存设置、清理和页面级取消

**Files:**
- Modify: shared/constants.ts, shared/ipc-types.ts, electron/preload.ts
- Modify: electron/ipc/register-handlers.ts, electron/ipc/handlers/photo-handlers.ts, electron/main.ts
- Modify: src/views/photo-library-view.vue, src/views/settings-view.vue, src/stores/settings-store.ts, src/locales/zh-CN.json, src/locales/en-US.json
- Create: tests/unit/ipc/photo-handlers.spec.ts
- Test: tests/unit/views/photo-library-view.spec.ts, tests/unit/stores/settings-store.spec.ts

**Interfaces:**

~~~ts
previewCache: {
  setLimitMB(value: 512 | 1024 | 2048 | 5120): Promise<void>
  clear(): Promise<void>
}
~~~

- [ ] **Step 1: Write failing tests**

~~~ts
test('clears queued work when the active account changes', async () => {
  queue.enqueue('account-a', 'media-a', 0)
  queue.invalidateAccount('account-a')
  expect(queue.stateFor('account-a', 'media-a').value).toBe('placeholder')
})

test('accepts only documented cache limits through IPC', async () => {
  await invoke(IPC_CHANNELS.PREVIEW_CACHE_SET_LIMIT, 2048)
  await expect(invoke(IPC_CHANNELS.PREVIEW_CACHE_SET_LIMIT, 300))
    .rejects.toMatchObject({ code: 'preview-cache:invalid_limit' })
})
~~~

- [ ] **Step 2: Run tests to verify they fail**

Run: pnpm exec vitest run tests/unit/ipc/photo-handlers.spec.ts tests/unit/views/photo-library-view.spec.ts tests/unit/stores/settings-store.spec.ts

Expected: FAIL because cache IPC and account-change queue invalidation do not exist.

- [ ] **Step 3: Write minimal implementation**

Add PREVIEW_CACHE_SET_LIMIT and PREVIEW_CACHE_CLEAR shared channels; expose only typed previewCache methods in preload. Persist the selected global limit as preview_cache_max_mb in global_settings; validate [512, 1024, 2048, 5120] before setMaxBytes. Add a settings row with those four choices and a confirmation-protected 清除预览缓存 action. Watch account/filter changes in PhotoLibraryView and call invalidateAccount before replacing cards.

- [ ] **Step 4: Run tests to verify they pass**

Run: pnpm exec vitest run tests/unit/ipc/photo-handlers.spec.ts tests/unit/views/photo-library-view.spec.ts tests/unit/stores/settings-store.spec.ts

Expected: PASS.

- [ ] **Step 5: Commit**

~~~bash
git add shared/constants.ts shared/ipc-types.ts electron/preload.ts electron/ipc/register-handlers.ts electron/ipc/handlers/photo-handlers.ts electron/main.ts src/views/photo-library-view.vue src/views/settings-view.vue src/stores/settings-store.ts src/locales/zh-CN.json src/locales/en-US.json tests/unit/ipc/photo-handlers.spec.ts tests/unit/views/photo-library-view.spec.ts tests/unit/stores/settings-store.spec.ts
git commit -m "feat: manage thumbnail preview cache"
~~~

### Task 6: 完成回归、文档和可安装包

**Files:**
- Modify: docs/详细功能设计文档.md
- Test: all affected Vitest suites and Python engine tests.

- [ ] **Step 1: Add the final regression test**

~~~ts
test('does not request an original while loading a thumbnail', async () => {
  await mountPhotoPageAndMakeCardVisible()
  expect(window.electronAPI.photo.thumbnail).toHaveBeenCalled()
  expect(window.electronAPI.download.start).not.toHaveBeenCalled()
})
~~~

- [ ] **Step 2: Run the final focused regression suite**

Run: pnpm exec vitest run tests/unit/modules/photo-service.spec.ts tests/unit/composables/thumbnail-queue.spec.ts tests/unit/components/photo-card.spec.ts tests/unit/views/photo-library-view.spec.ts

Expected: PASS.

- [ ] **Step 3: Update the detailed design implementation note**

State that 256px cache files are previews, never originals, and cache cleanup cannot touch download targets.

- [ ] **Step 4: Run all verification**

~~~bash
pnpm test
pnpm typecheck
pnpm lint
PYTHONPATH=vendor/icloud-media-engine:vendor/icloud-media-engine/upstream .embedded-media-engine-venv-python3-11/bin/python -m unittest vendor.icloud-media-engine.tests.test_authorization_page vendor.icloud-media-engine.tests.test_authorization_server_contract
pnpm build
node scripts/verify-icloud-media-engine.mjs --resources 'out/mac-arm64/iCloud Sync.app/Contents/Resources'
~~~

Expected: all checks pass and the packaged arm64 engine exists.

- [ ] **Step 5: Commit**

~~~bash
git add docs/详细功能设计文档.md tests/unit/modules/photo-service.spec.ts tests/unit/composables/thumbnail-queue.spec.ts tests/unit/components/photo-card.spec.ts tests/unit/views/photo-library-view.spec.ts
git commit -m "docs: verify progressive thumbnail previews"
~~~

## Plan Self-Review

- Spec coverage: Tasks 1 and 4 cover 50-item paging, skeletons, 256px previews, visible-area priority and four-concurrency limits. Tasks 2, 3 and 5 cover persistent LRU caching, account isolation, cache controls, security and safe logs. Tasks 4–6 cover cancellation, retries, no-original guarantees, tests and packaging.
- Placeholder scan: no deferred implementation markers remain; each task has concrete paths, test code, commands and interfaces.
- Type consistency: PreviewCache, ThumbnailState, useThumbnailQueue and previewCache IPC API are defined before their consumers; thumbnails remain behind typed ElectronAPI.photo.thumbnail.
