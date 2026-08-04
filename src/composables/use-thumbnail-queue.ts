import { ref, type Ref } from 'vue'
import { MAX_RETRY_ATTEMPTS, RETRY_BACKOFF_BASE_MS, THUMBNAIL_RECOVERY_PROBE_DELAY_MS } from '@shared/constants'

export type ThumbnailState = 'placeholder' | 'queued' | 'loading' | 'ready' | 'failed'

const MAX_THUMBNAIL_CONCURRENCY = 2

interface ThumbnailEntry {
  accountId: string
  mediaId: string
  state: Ref<ThumbnailState>
  source: Ref<string | undefined>
  generation: number
  priority: number
  retryCount: number
}

const entries = new Map<string, ThumbnailEntry>()
let pendingKeys: string[] = []
let activeCount = 0
const recoveryTimers = new Map<string, ReturnType<typeof setTimeout>>()
const recoveryProbeKeys = new Set<string>()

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
  if (entry.state.value === 'ready' || entry.state.value === 'loading' || entry.state.value === 'queued' || entry.state.value === 'failed') return

  entry.priority = priority
  entry.retryCount = 0
  queue(entry)
}

function cancel(accountId: string, mediaId: string): void {
  const key = keyFor(accountId, mediaId)
  const entry = entries.get(key)
  if (!entry || entry.state.value === 'ready' || entry.state.value === 'failed') return

  entry.generation++
  entry.state.value = 'placeholder'
  entry.source.value = undefined
  pendingKeys = pendingKeys.filter((candidate) => candidate !== key)
}

function retry(accountId: string, mediaId: string): void {
  const entry = entryFor(accountId, mediaId)
  if (entry.state.value !== 'failed') return
  entry.state.value = 'placeholder'
  enqueue(accountId, mediaId, entry.priority)
}

function fail(accountId: string, mediaId: string): void {
  const entry = entries.get(keyFor(accountId, mediaId))
  if (!entry || entry.state.value !== 'ready') return
  entry.generation++
  entry.source.value = undefined
  retryOrFail(entry, entry.generation)
}

function invalidateAccount(accountId: string): void {
  const recoveryTimer = recoveryTimers.get(accountId)
  if (recoveryTimer) clearTimeout(recoveryTimer)
  recoveryTimers.delete(accountId)
  for (const [key, entry] of entries) {
    if (entry.accountId !== accountId) continue
    entry.generation++
    entry.state.value = 'placeholder'
    entry.source.value = undefined
    recoveryProbeKeys.delete(key)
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
    retryCount: 0,
  }
  entries.set(key, entry)
  return entry
}

function queue(entry: ThumbnailEntry): void {
  entry.state.value = 'queued'
  pendingKeys.push(keyFor(entry.accountId, entry.mediaId))
  pendingKeys = sortPendingKeys()
  startNext()
}

function startNext(): void {
  while (activeCount < MAX_THUMBNAIL_CONCURRENCY && pendingKeys.length > 0) {
    const [key] = pendingKeys.splice(0, 1)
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
  const recoveryProbe = recoveryProbeKeys.delete(keyFor(entry.accountId, entry.mediaId))

  try {
    const source = await window.electronAPI.photo.thumbnail(entry.mediaId)
    if (entry.generation === generation && isImageDataUrl(source)) {
      entry.source.value = source
      entry.state.value = 'ready'
      if (recoveryProbe) restoreFailedEntries(entry.accountId)
    } else if (entry.generation === generation) {
      if (recoveryProbe) failRecoveryProbe(entry)
      else retryOrFail(entry, generation)
    }
  } catch {
    if (entry.generation === generation) {
      if (recoveryProbe) failRecoveryProbe(entry)
      else retryOrFail(entry, generation)
    }
  } finally {
    activeCount--
    startNext()
  }
}

function retryOrFail(entry: ThumbnailEntry, generation: number): void {
  if (entry.retryCount >= MAX_RETRY_ATTEMPTS) {
    entry.state.value = 'failed'
    scheduleRecoveryProbe(entry.accountId)
    return
  }

  const delay = RETRY_BACKOFF_BASE_MS * Math.pow(2, entry.retryCount)
  entry.retryCount++
  entry.state.value = 'queued'
  setTimeout(() => {
    if (entry.generation !== generation || entry.state.value !== 'queued') return
    queue(entry)
  }, delay)
}

function scheduleRecoveryProbe(accountId: string): void {
  if (recoveryTimers.has(accountId)) return
  const timer = setTimeout(() => {
    recoveryTimers.delete(accountId)
    startRecoveryProbe(accountId)
  }, THUMBNAIL_RECOVERY_PROBE_DELAY_MS)
  recoveryTimers.set(accountId, timer)
}

function startRecoveryProbe(accountId: string): void {
  const entry = [...entries.values()].find(candidate => candidate.accountId === accountId && candidate.state.value === 'failed')
  if (!entry) return
  entry.retryCount = 0
  const key = keyFor(entry.accountId, entry.mediaId)
  recoveryProbeKeys.add(key)
  queue(entry)
}

function failRecoveryProbe(entry: ThumbnailEntry): void {
  entry.state.value = 'failed'
  scheduleRecoveryProbe(entry.accountId)
}

function restoreFailedEntries(accountId: string): void {
  for (const entry of entries.values()) {
    if (entry.accountId !== accountId || entry.state.value !== 'failed') continue
    entry.retryCount = 0
    queue(entry)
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
