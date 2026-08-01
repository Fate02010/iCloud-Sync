import { ref, type Ref } from 'vue'

export type ThumbnailState = 'placeholder' | 'queued' | 'loading' | 'ready' | 'failed'

const MAX_THUMBNAIL_CONCURRENCY = 4

interface ThumbnailEntry {
  accountId: string
  mediaId: string
  state: Ref<ThumbnailState>
  source: Ref<string | undefined>
  generation: number
  priority: number
}

const entries = new Map<string, ThumbnailEntry>()
let pendingKeys: string[] = []
let activeCount = 0

export function useThumbnailQueue(): {
  stateFor(accountId: string, mediaId: string): Ref<ThumbnailState>
  sourceFor(accountId: string, mediaId: string): Ref<string | undefined>
  enqueue(accountId: string, mediaId: string, priority: number): void
  cancel(accountId: string, mediaId: string): void
  fail(accountId: string, mediaId: string): void
  retry(accountId: string, mediaId: string): void
  invalidateAccount(accountId: string): void
} {
  return {
    stateFor: (accountId, mediaId) => entryFor(accountId, mediaId).state,
    sourceFor: (accountId, mediaId) => entryFor(accountId, mediaId).source,
    enqueue,
    cancel,
    fail,
    retry,
    invalidateAccount,
  }
}

function enqueue(accountId: string, mediaId: string, priority: number): void {
  const entry = entryFor(accountId, mediaId)
  if (entry.state.value === 'ready' || entry.state.value === 'loading' || entry.state.value === 'queued') return

  entry.priority = priority
  entry.state.value = 'queued'
  pendingKeys.push(keyFor(accountId, mediaId))
  pendingKeys = sortPendingKeys()
  startNext()
}

function cancel(accountId: string, mediaId: string): void {
  const key = keyFor(accountId, mediaId)
  const entry = entries.get(key)
  if (!entry || entry.state.value === 'ready') return

  entry.generation++
  entry.state.value = 'placeholder'
  entry.source.value = undefined
  pendingKeys = pendingKeys.filter((candidate) => candidate !== key)
}

function retry(accountId: string, mediaId: string): void {
  const entry = entryFor(accountId, mediaId)
  if (entry.state.value !== 'failed') return
  enqueue(accountId, mediaId, entry.priority)
}

function fail(accountId: string, mediaId: string): void {
  const entry = entries.get(keyFor(accountId, mediaId))
  if (!entry || entry.state.value !== 'ready') return
  entry.generation++
  entry.source.value = undefined
  entry.state.value = 'failed'
}

function invalidateAccount(accountId: string): void {
  for (const [key, entry] of entries) {
    if (entry.accountId !== accountId) continue
    entry.generation++
    entry.state.value = 'placeholder'
    entry.source.value = undefined
    entries.delete(key)
  }
  pendingKeys = pendingKeys.filter((key) => !key.startsWith(`${accountId}:`))
}

function entryFor(accountId: string, mediaId: string): ThumbnailEntry {
  const key = keyFor(accountId, mediaId)
  const existing = entries.get(key)
  if (existing) return existing

  const entry: ThumbnailEntry = {
    accountId,
    mediaId,
    state: ref('placeholder'),
    source: ref(undefined),
    generation: 0,
    priority: Number.MAX_SAFE_INTEGER,
  }
  entries.set(key, entry)
  return entry
}

function startNext(): void {
  while (activeCount < MAX_THUMBNAIL_CONCURRENCY && pendingKeys.length > 0) {
    const key = pendingKeys.shift()
    if (!key) return
    const entry = entries.get(key)
    if (!entry || entry.state.value !== 'queued') continue
    void load(entry)
  }
}

async function load(entry: ThumbnailEntry): Promise<void> {
  activeCount++
  entry.state.value = 'loading'
  const generation = entry.generation

  try {
    const source = await window.electronAPI.photo.thumbnail(entry.mediaId)
    if (entry.generation === generation && isImageDataUrl(source)) {
      entry.source.value = source
      entry.state.value = 'ready'
    } else if (entry.generation === generation) {
      entry.state.value = 'failed'
    }
  } catch {
    if (entry.generation === generation) entry.state.value = 'failed'
  } finally {
    activeCount--
    startNext()
  }
}

function sortPendingKeys(): string[] {
  return [...pendingKeys].sort((left, right) => {
    const leftPriority = entries.get(left)?.priority ?? Number.MAX_SAFE_INTEGER
    const rightPriority = entries.get(right)?.priority ?? Number.MAX_SAFE_INTEGER
    return leftPriority - rightPriority
  })
}

function keyFor(accountId: string, mediaId: string): string {
  return `${accountId}:${mediaId}`
}

function isImageDataUrl(value: string): boolean {
  return value.startsWith('data:image/')
}
