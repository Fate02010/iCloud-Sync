import type {
  CatalogCapabilities,
  CatalogPageRequest,
  CatalogScope,
  ICloudProvider,
  RemoteCursorPage,
} from '@electron/platform/icloud-provider'
import type { CatalogRepository, CatalogState } from '@electron/database/repositories/catalog-repo'
import type {
  KeysetPaginatedResult,
  ListOptions,
  PhotoIndexInput,
  PhotoIndexRepository,
  PhotoIndexRow,
  PhotoKeysetCursor,
} from '@electron/database/repositories/photo-index-repo'
import type { PhotoListOptions, PhotoMetadata, PaginatedResult } from '@shared/ipc-types'
import { hashLogIdentifier } from '@electron/utils/logger'
import { toPhotoIndexInput, toPhotoMetadata } from './photo-types'
import type { CatalogSnapshot, PhotoListResult } from './photo-types'

const COLD_START_SIZE = 20
const FULL_SCAN_PAGE_SIZE = 100
const MAX_RETRIES = 3
const TARGETED_LIST_WAIT_MS = 2500

export interface CatalogPageConsumer {
  (items: PhotoMetadata[], scan: CatalogScanSnapshot): void | Promise<void>
}

export interface CatalogScanSnapshot extends CatalogSnapshot {
  scanId: string
  accountId: string
  scannedCount: number
  indexedCount: number
}

export interface CloudCatalogCoordinatorOptions {
  provider: Pick<ICloudProvider, 'getCatalogCapabilities' | 'getCatalogPage' | 'getCatalogCount' | 'getCursorPage' | 'getPhotoList'>
  photoRepo: Pick<PhotoIndexRepository, 'list' | 'listKeyset' | 'upsert' | 'upsertAndMarkSeen'>
  catalogRepo: Pick<CatalogRepository, 'getState' | 'startScan' | 'updateProgress' | 'completeScan' | 'completeFullScan' | 'failScan'>
    & Partial<Pick<CatalogRepository, 'upsertMembership'>>
  sleep?: (milliseconds: number) => Promise<void>
  targetedListWaitMs?: number
  onProgress?: (accountId: string, catalog: CatalogSnapshot) => void
  now?: () => number
  logger?: {
    debug?: (message: string, fields?: Record<string, unknown>) => void
    info?: (message: string, fields?: Record<string, unknown>) => void
    warn?: (message: string, fields?: Record<string, unknown>) => void
  }
}

interface TargetedRequest {
  accountId: string
  options: PhotoListOptions
  scope: CatalogScope
}

interface ScanRun {
  id: string
  strategy: CatalogSnapshot['strategy']
  scannedCount: number
  indexedCount: number
  totalCount?: number
}

interface ActiveFullScan {
  task: Promise<CatalogScanSnapshot>
  consumers: Set<CatalogPageConsumer>
  pagePublished: boolean
}

type TargetedLoadResult = { source: 'cold-start' | 'targeted'; state?: CatalogState; catalog: CatalogSnapshot }

type CursorResetReason = NonNullable<PaginatedResult<unknown>['resetReason']>

interface LocalCursorRequest {
  page: number
  cursor?: PhotoKeysetCursor
  resetReason?: CursorResetReason
}

export class CloudCatalogCoordinator {
  private readonly targetedActive = new Map<string, { key: string; promise: Promise<TargetedLoadResult> }>()
  private readonly fullActive = new Map<string, ActiveFullScan>()
  private readonly targetedCancelled = new Set<string>()
  private readonly fullCancelled = new Set<string>()
  private readonly sleep: (milliseconds: number) => Promise<void>
  private readonly now: () => number

  constructor(private readonly options: CloudCatalogCoordinatorOptions) {
    this.sleep = options.sleep ?? ((milliseconds) => new Promise(resolve => setTimeout(resolve, milliseconds)))
    this.now = options.now ?? Date.now
  }

  async list(accountId: string, options: PhotoListOptions): Promise<PhotoListResult> {
    const listOptions = toListOptions(options)
    const state = this.options.catalogRepo.getState(accountId, scopeFor(options))
    let cursorRequest = resolveCursorRequest(options, accountId, state?.id)
    let local = this.listLocal(accountId, listOptions, cursorRequest.page, cursorRequest.cursor)
    if (state?.status === 'completed' && state.kind === 'full') return this.localResult(local, 'complete', 'local', state, accountId, options, cursorRequest)

    const fullScan = this.fullActive.get(accountId)
    if (fullScan) {
      if (hasTargetFilter(options) && local.items.length === 0) {
        this.cancelFullScan(accountId)
        await fullScan.task.catch(() => undefined)
        const refreshedState = this.options.catalogRepo.getState(accountId, scopeFor(options))
        cursorRequest = resolveCursorRequest(options, accountId, refreshedState?.id)
        local = this.listLocal(accountId, listOptions, cursorRequest.page, cursorRequest.cursor)
      } else {
        const refreshed = this.listLocal(accountId, listOptions, cursorRequest.page, cursorRequest.cursor)
        const refreshedState = this.options.catalogRepo.getState(accountId, scopeFor(options))
        return this.localResult(refreshed, 'partial', 'local', refreshedState, accountId, options, cursorRequest)
      }
    }

    if (local.items.length > 0) {
      return this.localResult(local, 'partial', 'local', state, accountId, options, cursorRequest)
    }

    const request: TargetedRequest = { accountId, options, scope: scopeFor(options) }
    const continuation = state?.kind === 'incremental' && state.status === 'completed' ? state.cursor ?? undefined : undefined
    const targetedPromise = this.runTargetedSingleFlight(accountId, () => this.loadTargeted(request, continuation), targetedKey(request))
    const targeted = await this.waitForTargeted(targetedPromise)
    if (!targeted) {
      targetedPromise.catch(() => undefined)
      const refreshedState = this.options.catalogRepo.getState(accountId, request.scope)
      cursorRequest = resolveCursorRequest(options, accountId, refreshedState?.id)
      const refreshed = this.listLocal(accountId, listOptions, cursorRequest.page, cursorRequest.cursor)
      return this.localResult(refreshed, 'partial', sourceFor(options), refreshedState, accountId, options, cursorRequest)
    }
    cursorRequest = resolveCursorRequest(options, accountId, targeted.state?.id)
    const refreshed = this.listLocal(accountId, listOptions, cursorRequest.page, cursorRequest.cursor)
    return {
      ...this.localResult(refreshed, 'partial', targeted.source, targeted.state, accountId, options, cursorRequest),
      catalog: targeted.catalog,
    }
  }

  async startFullScan(accountId: string, consumer?: CatalogPageConsumer): Promise<CatalogScanSnapshot> {
    const existing = this.fullActive.get(accountId)
    if (existing) {
      if (!consumer || !existing.pagePublished) {
        if (consumer) existing.consumers.add(consumer)
        return await existing.task
      }
      const result = await existing.task
      if (result.status === 'complete') await this.replayFullScan(accountId, consumer, result)
      return result
    }
    // Install the promise before waiting for a targeted request. A second caller
    // must observe this entry instead of racing past the targeted wait.
    const consumers = new Set<CatalogPageConsumer>()
    if (consumer) consumers.add(consumer)
    const active = { task: undefined as unknown as Promise<CatalogScanSnapshot>, consumers, pagePublished: false }
    const task = this.runFullScanAfterTargeted(accountId, (items, scan) => this.consumeSubscribers(active, items, scan))
    active.task = task
    this.fullActive.set(accountId, active)
    try {
      return await task
    } finally {
      if (this.fullActive.get(accountId)?.task === task) this.fullActive.delete(accountId)
    }
  }

  /** Start indexing the account catalog without blocking the caller. */
  startBackgroundScan(accountId: string): void {
    if (this.fullActive.has(accountId)) return
    const state = this.options.catalogRepo.getState(accountId, { type: 'library' })
    if (state?.status === 'completed' && state.kind === 'full') return
    void this.startFullScan(accountId).catch(() => undefined)
  }

  async refresh(accountId: string): Promise<void> {
    await this.startFullScan(accountId)
  }

  cancelTargeted(accountId: string): void {
    if (this.targetedActive.has(accountId)) this.targetedCancelled.add(accountId)
  }

  cancelFullScan(accountId: string): void {
    if (this.fullActive.has(accountId)) this.fullCancelled.add(accountId)
  }

  private async consumeSubscribers(active: ActiveFullScan, items: PhotoMetadata[], scan: CatalogScanSnapshot): Promise<void> {
    active.pagePublished = true
    for (const consumer of [...active.consumers]) await consumer(items, scan)
  }

  private async replayFullScan(accountId: string, consumer: CatalogPageConsumer, scan: CatalogScanSnapshot): Promise<void> {
    let page = 1
    while (true) {
      const local = this.options.photoRepo.list(accountId, { page, pageSize: FULL_SCAN_PAGE_SIZE })
      if (local.items.length === 0) return
      await consumer(local.items.map(toPhotoMetadata), scan)
      if (page >= local.totalPages || local.items.length < FULL_SCAN_PAGE_SIZE) return
      page++
    }
  }

  private async loadTargeted(request: TargetedRequest, initialCursor?: string): Promise<{ source: 'cold-start' | 'targeted'; state?: CatalogState; catalog: CatalogSnapshot }> {
    const startedAt = this.now()
    const run: ScanRun = {
      id: this.options.catalogRepo.startScan({ accountId: request.accountId, scope: request.scope, kind: 'incremental', cursor: initialCursor }),
      strategy: 'sequential', scannedCount: 0, indexedCount: 0,
    }
    this.publishProgress(request.accountId, makeSnapshot(request.accountId, run, 'locating', request.scope))
    try {
      const capabilities = await this.capabilities(request.accountId, request.scope)
      const hasDateFilter = request.options.dateFrom !== undefined || request.options.dateTo !== undefined || request.options.year !== undefined
      if (capabilities.nativeDateRange && this.options.provider.getCatalogPage && hasDateFilter) {
        run.strategy = 'native-date-range'
        await this.consumeTargeted(request, run, request.options, initialCursor, request.options)
      } else if (capabilities.rankedDateSeek && hasDateFilter && !initialCursor
        && this.options.provider.getCatalogPage && this.options.provider.getCatalogCount) {
        run.strategy = 'ranked-date-seek'
        await this.consumeRanked(request, run, capabilities)
      } else {
        await this.consumeTargeted(request, run, request.options, initialCursor, request.options)
      }
      if (this.isTargetedCancelled(request.accountId)) throw new Error('catalog_cancelled')
      this.options.catalogRepo.completeScan(request.accountId, run.id)
      this.publishProgress(request.accountId, makeSnapshot(request.accountId, run, 'partial', request.scope))
      this.logInfo('cloud catalog targeted completed', request.accountId, {
        operation: 'catalog-targeted', strategy: run.strategy, scopeType: request.scope.type,
        outcome: 'success', durationMs: this.now() - startedAt,
        scannedCount: run.scannedCount, indexedCount: run.indexedCount,
      })
    } catch (error) {
      const errorCode = safeErrorCode(error)
      this.options.catalogRepo.failScan(request.accountId, run.id, errorCode)
      this.publishProgress(request.accountId, makeSnapshot(request.accountId, run, 'failed', request.scope, errorCode))
      this.logWarn('cloud catalog targeted failed', request.accountId, {
        operation: 'catalog-targeted', strategy: run.strategy, scopeType: request.scope.type,
        outcome: 'failed', durationMs: this.now() - startedAt, errorCode,
        scannedCount: run.scannedCount, indexedCount: run.indexedCount,
      })
      throw error
    } finally {
      this.targetedCancelled.delete(request.accountId)
    }
    const snapshot = makeSnapshot(request.accountId, run, 'partial', request.scope)
    return { source: hasTargetFilter(request.options) ? 'targeted' : 'cold-start', catalog: snapshot, state: this.options.catalogRepo.getState(request.accountId, request.scope) }
  }

  private async consumeRanked(request: TargetedRequest, run: ScanRun, capabilities: CatalogCapabilities): Promise<void> {
    const count = await this.withRetry(() => this.options.provider.getCatalogCount!(request.accountId, request.scope))
    run.totalCount = count
    const boundary = rankBoundary(request.options, capabilities.direction)
    if (!boundary || count <= 0) {
      run.strategy = 'sequential'
      await this.consumeTargeted(request, run, request.options, undefined, request.options)
      return
    }

    let low = 0
    let high = count
    while (low < high && !this.isTargetedCancelled(request.accountId)) {
      const rank = Math.floor((low + high) / 2)
      const page = await this.fetchCatalogPage(request, String(rank), 1, run.strategy, null)
      const timestamp = page.items[0]?.takenAt
      if (!timestamp || Number.isNaN(Date.parse(timestamp))) {
        run.strategy = 'sequential'
        await this.consumeTargeted(request, run, request.options, undefined, request.options)
        return
      }
      const timestampMs = Date.parse(timestamp)
      if (capabilities.direction === 'ascending') {
        if (timestampMs < boundary) low = rank + 1
        else high = rank
      } else {
        if (timestampMs > boundary) low = rank + 1
        else high = rank
      }
    }

    await this.consumeTargeted(
      request,
      run,
      request.options,
      String(Math.max(0, low - 2)),
      null,
      capabilities.direction === 'ascending'
        ? { direction: 'ascending', boundary: rankUpperBoundary(request.options) }
        : { direction: 'descending', boundary: rankLowerBoundary(request.options) },
    )
  }

  private async consumeTargeted(
    request: TargetedRequest,
    run: ScanRun,
    options: PhotoListOptions,
    initialCursor?: string,
    remoteOptions?: PhotoListOptions | null,
    stopAt?: { direction: CatalogCapabilities['direction']; boundary?: number },
  ): Promise<void> {
    let cursor = initialCursor
    const limit = COLD_START_SIZE
    let matchedCount = 0
    while (!this.isTargetedCancelled(request.accountId)) {
      const page = await this.fetchCatalogPage(request, cursor, limit, run.strategy, remoteOptions)
      const items = page.items.filter(item => matchesOptions(item, options))
      const writeStartedAt = this.now()
      for (const item of page.items) {
        this.upsert(request.accountId, item, run.id, request.scope)
        run.scannedCount++
        run.indexedCount++
      }
      this.logDebug('cloud catalog database page indexed', request.accountId, {
        operation: 'catalog-db-write', strategy: run.strategy, scopeType: request.scope.type,
        outcome: 'success', durationMs: this.now() - writeStartedAt,
        itemCount: page.items.length, indexedCount: run.indexedCount,
      })
      this.options.catalogRepo.updateProgress(request.accountId, run.id, { cursor: page.nextCursor ?? cursor, scanned: run.scannedCount, indexed: run.indexedCount })
      matchedCount += items.length
      const crossedBoundary = stopAt?.boundary !== undefined && page.items.some(item => {
        const timestamp = Date.parse(item.takenAt)
        if (Number.isNaN(timestamp)) return false
        return stopAt.direction === 'ascending' ? timestamp > stopAt.boundary! : timestamp < stopAt.boundary!
      })
      if (matchedCount >= COLD_START_SIZE || crossedBoundary || !page.nextCursor) break
      cursor = page.nextCursor
    }
  }

  private async runFullScan(accountId: string, consumer?: CatalogPageConsumer): Promise<CatalogScanSnapshot> {
    const startedAt = this.now()
    const scope: CatalogScope = { type: 'library' }
    const previous = this.options.catalogRepo.getState(accountId, scope)
    if (previous?.status === 'running') {
      // A cursor persisted by a crashed process is not trusted across a new
      // scan id. Restart from the safe boundary so reconciliation cannot mark
      // the skipped prefix as remotely deleted.
      this.options.catalogRepo.failScan(accountId, previous.id, 'catalog_resume_restart')
    }
    const id = this.options.catalogRepo.startScan({ accountId, scope, kind: 'full' })
    const run: ScanRun = { id, strategy: 'sequential', scannedCount: 0, indexedCount: 0 }
    let cursor: string | undefined
    const visitedCursors = new Set<string>()
    try {
      while (!this.isFullCancelled(accountId)) {
        const page = await this.fetchPage(accountId, scope, cursor, FULL_SCAN_PAGE_SIZE)
        if (page.nextCursor && (page.nextCursor === cursor || visitedCursors.has(page.nextCursor))) {
          throw catalogError('catalog_cursor_loop')
        }
        const writeStartedAt = this.now()
        const uniqueItems: PhotoMetadata[] = []
        for (const item of page.items) {
          const firstSeen = this.options.photoRepo.upsertAndMarkSeen(
            accountId,
            toPhotoIndexInput(item),
            id,
          )
          if (item.albumId) {
            this.options.catalogRepo.upsertMembership?.(accountId, item.remoteId, item.albumId, id)
          }
          if (!firstSeen.firstSeenInScan) continue
          uniqueItems.push(item)
          run.scannedCount++
          run.indexedCount++
        }
        this.logDebug('cloud catalog database page indexed', accountId, {
          operation: 'catalog-db-write', strategy: run.strategy, scopeType: scope.type,
          outcome: 'success', durationMs: this.now() - writeStartedAt,
          itemCount: uniqueItems.length, indexedCount: run.indexedCount,
        })
        this.options.catalogRepo.updateProgress(accountId, id, { cursor: page.nextCursor ?? cursor, scanned: run.scannedCount, indexed: run.indexedCount })
        const progress = makeSnapshot(accountId, run, 'scanning', scope)
        this.publishProgress(accountId, progress)
        if (consumer && uniqueItems.length > 0) await consumer(uniqueItems, progress)
        if (!page.nextCursor) break
        if (uniqueItems.length === 0) throw catalogError('catalog_no_progress')
        visitedCursors.add(page.nextCursor)
        cursor = page.nextCursor
      }
      if (this.isFullCancelled(accountId)) {
        this.options.catalogRepo.failScan(accountId, id, 'catalog_cancelled')
        const paused = makeSnapshot(accountId, run, 'paused', scope, 'catalog_cancelled')
        this.publishProgress(accountId, paused)
        return paused
      }
      this.options.catalogRepo.completeFullScan(accountId, id, new Date(this.now()).toISOString())
      const complete = makeSnapshot(accountId, run, 'complete', scope)
      this.publishProgress(accountId, complete)
      this.logInfo('cloud catalog full scan completed', accountId, {
        operation: 'catalog-full-scan', strategy: run.strategy, scopeType: scope.type,
        outcome: 'success', durationMs: this.now() - startedAt,
        scannedCount: run.scannedCount, indexedCount: run.indexedCount,
      })
      return complete
    } catch (error) {
      const errorCode = safeErrorCode(error)
      this.options.catalogRepo.failScan(accountId, id, errorCode)
      this.publishProgress(accountId, makeSnapshot(accountId, run, 'failed', scope, errorCode))
      this.logWarn('cloud catalog full scan failed', accountId, {
        operation: 'catalog-full-scan', strategy: run.strategy, scopeType: scope.type,
        outcome: 'failed', durationMs: this.now() - startedAt, errorCode,
        scannedCount: run.scannedCount, indexedCount: run.indexedCount,
      })
      throw error
    } finally {
      this.fullCancelled.delete(accountId)
    }
  }

  private async fetchCatalogPage(request: TargetedRequest, cursor: string | undefined, limit: number, strategy: CatalogSnapshot['strategy'], options: PhotoListOptions | null = request.options): Promise<RemoteCursorPage> {
    return await this.fetchPage(request.accountId, request.scope, cursor, limit, options ?? undefined, strategy)
  }

  private async fetchPage(accountId: string, scope: CatalogScope, cursor: string | undefined, limit: number, options?: PhotoListOptions, strategy: CatalogSnapshot['strategy'] = 'sequential'): Promise<RemoteCursorPage> {
    const startedAt = this.now()
    try {
      let page: RemoteCursorPage
      if (this.options.provider.getCatalogPage) {
        page = await this.withRetry(() => this.options.provider.getCatalogPage!(accountId, {
          scope, cursor, limit, filters: options ? filtersFor(options) : undefined,
        } as CatalogPageRequest))
      } else if (this.options.provider.getCursorPage) {
        page = await this.withRetry(() => this.options.provider.getCursorPage!(accountId, cursor, limit))
      } else {
        const numericCursor = cursor ? Number(cursor) : 0
        const pageNumber = Number.isSafeInteger(numericCursor) && numericCursor >= 0 ? Math.floor(numericCursor / limit) + 1 : 1
        const items = await this.withRetry(() => this.options.provider.getPhotoList(accountId, { ...(options ?? { page: pageNumber, pageSize: limit }), page: pageNumber, pageSize: limit, accountId }))
        page = { items, ...(items.length === limit ? { nextCursor: String(pageNumber * limit) } : {}) }
      }
      this.logDebug('cloud catalog page completed', accountId, {
        operation: 'catalog-page', strategy, scopeType: scope.type, outcome: 'success',
        durationMs: this.now() - startedAt, itemCount: page.items.length,
        hasNextPage: Boolean(page.nextCursor),
      })
      return page
    } catch (error) {
      this.logWarn('cloud catalog page failed', accountId, {
        operation: 'catalog-page', strategy, scopeType: scope.type, outcome: 'failed',
        durationMs: this.now() - startedAt, errorCode: safeErrorCode(error),
      })
      throw error
    }
  }

  private async capabilities(accountId: string, scope: CatalogScope): Promise<CatalogCapabilities> {
    const startedAt = this.now()
    if (!this.options.provider.getCatalogCapabilities) {
      return { nativeDateRange: false, rankedDateSeek: false, direction: 'unknown' }
    }
    try {
      const capabilities = await this.withRetry(() => this.options.provider.getCatalogCapabilities!(accountId, scope))
      this.logDebug('cloud catalog capability probe completed', accountId, {
        operation: 'catalog-capability-probe', scopeType: scope.type, outcome: 'success',
        durationMs: this.now() - startedAt, nativeDateRange: capabilities.nativeDateRange,
        rankedDateSeek: capabilities.rankedDateSeek, direction: capabilities.direction,
      })
      return capabilities
    } catch (error) {
      this.logWarn('cloud catalog capability probe failed', accountId, {
        operation: 'catalog-capability-probe', scopeType: scope.type, outcome: 'failed',
        durationMs: this.now() - startedAt, errorCode: safeErrorCode(error),
      })
      throw error
    }
  }

  private async withRetry<T>(operation: () => Promise<T>): Promise<T> {
    let lastError: unknown
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try { return await operation() } catch (error) {
        lastError = error
        if (attempt === MAX_RETRIES) break
        await this.sleep(2 ** attempt * 1000)
      }
    }
    throw lastError instanceof Error ? lastError : new Error('catalog request failed')
  }

  private async waitForTargeted(promise: Promise<TargetedLoadResult>): Promise<TargetedLoadResult | undefined> {
    const timeoutMs = this.options.targetedListWaitMs ?? TARGETED_LIST_WAIT_MS
    if (timeoutMs < 0) return await promise
    if (timeoutMs === 0) return undefined
    const timeout = Symbol('targeted-timeout')
    const result = await Promise.race<TargetedLoadResult | typeof timeout>([
      promise,
      new Promise<typeof timeout>(resolve => setTimeout(() => resolve(timeout), timeoutMs)),
    ])
    return result === timeout ? undefined : result
  }

  private async runTargetedSingleFlight(accountId: string, operation: () => Promise<TargetedLoadResult>, key: string): Promise<TargetedLoadResult> {
    const existing = this.targetedActive.get(accountId)
    if (existing) {
      if (existing.key === key) return await existing.promise
      await existing.promise.catch(() => undefined)
      return await this.runTargetedSingleFlight(accountId, operation, key)
    }
    const task = operation().finally(() => this.targetedActive.delete(accountId))
    this.targetedActive.set(accountId, { key, promise: task })
    return await task
  }

  private async runFullScanAfterTargeted(accountId: string, consumer?: CatalogPageConsumer): Promise<CatalogScanSnapshot> {
    const targeted = this.targetedActive.get(accountId)
    if (targeted) await targeted.promise.catch(() => undefined)
    return await this.runFullScan(accountId, consumer)
  }

  private listLocal(accountId: string, options: ListOptions, page: number, cursor?: PhotoKeysetCursor): KeysetPaginatedResult<PhotoIndexRow> | PaginatedResult<PhotoIndexRow> {
    if (this.options.photoRepo.listKeyset) return this.options.photoRepo.listKeyset(accountId, { ...options, page }, cursor)
    return this.options.photoRepo.list(accountId, { ...options, page })
  }

  private localResult(local: KeysetPaginatedResult<PhotoIndexRow> | PaginatedResult<PhotoIndexRow>, completeness: 'complete' | 'partial', source: PhotoListResult['source'], state: CatalogState | undefined, accountId: string, options: PhotoListOptions, cursorRequest: LocalCursorRequest): PhotoListResult {
    const snapshot = state ? snapshotFromState(state) : {
      status: completeness === 'complete' ? 'complete' : 'partial', strategy: 'local', scope: 'library', indexedCount: local.total, scannedCount: local.total,
    } satisfies CatalogSnapshot
    const { cursor, ...page } = local as KeysetPaginatedResult<PhotoIndexRow>
    const consumed = (local.page - 1) * local.pageSize + local.items.length
    const hasMore = Boolean(cursor) && (completeness === 'partial'
      ? local.items.length === local.pageSize
      : local.total > consumed)
    return {
      ...page,
      page: cursorRequest.page,
      items: local.items.map(toPhotoMetadata),
      ...(hasMore && cursor ? { nextCursor: makeCursor(cursor, accountId, options, state?.id) } : {}),
      ...(cursorRequest.resetReason ? { resetRequired: true, resetReason: cursorRequest.resetReason } : {}),
      indexedTotal: local.total,
      completeness,
      source,
      catalog: snapshot,
    }
  }

  private upsert(accountId: string, item: PhotoMetadata, scanId: string, scope: CatalogScope): void {
    const input: PhotoIndexInput = toPhotoIndexInput(item)
    this.options.photoRepo.upsert(accountId, input)
    const albumId = scope.type === 'album' ? scope.id : item.albumId
    if (albumId) this.options.catalogRepo.upsertMembership?.(accountId, item.remoteId, albumId, scanId)
  }

  private isTargetedCancelled(accountId: string): boolean { return this.targetedCancelled.has(accountId) }

  private isFullCancelled(accountId: string): boolean { return this.fullCancelled.has(accountId) }

  private logDebug(message: string, accountId: string, fields: Record<string, unknown>): void {
    this.observe(() => {
      this.options.logger?.debug?.(message, { ...this.accountFields(accountId), module: 'cloud-catalog', ...fields })
    })
  }

  private logInfo(message: string, accountId: string, fields: Record<string, unknown>): void {
    this.observe(() => {
      this.options.logger?.info?.(message, { ...this.accountFields(accountId), module: 'cloud-catalog', ...fields })
    })
  }

  private logWarn(message: string, accountId: string, fields: Record<string, unknown>): void {
    this.observe(() => {
      this.options.logger?.warn?.(message, { ...this.accountFields(accountId), module: 'cloud-catalog', ...fields })
    })
  }

  private publishProgress(accountId: string, catalog: CatalogSnapshot): void {
    this.observe(() => this.options.onProgress?.(accountId, catalog))
  }

  private accountFields(accountId: string): Record<string, string> {
    return { accountHash: hashLogIdentifier(accountId) }
  }

  private observe(operation: () => void): void {
    try {
      operation()
    } catch {
      // Progress and logging observers must never change catalog state.
    }
  }
}

function scopeFor(options: PhotoListOptions): CatalogScope {
  return options.albumId ? { type: 'album', id: options.albumId } : { type: 'library' }
}

function targetedKey(request: TargetedRequest): string {
  return JSON.stringify({
    scope: request.scope,
    type: request.options.type ?? 'all',
    year: request.options.year ?? null,
    month: request.options.month ?? null,
    dateFrom: request.options.dateFrom ?? null,
    dateTo: request.options.dateTo ?? null,
  })
}

function sourceFor(options: PhotoListOptions): PhotoListResult['source'] {
  return options.type || options.albumId || options.year !== undefined || options.month !== undefined || options.dateFrom || options.dateTo
    ? 'targeted'
    : 'cold-start'
}

function hasTargetFilter(options: PhotoListOptions): boolean {
  return options.type !== undefined
    || options.albumId !== undefined
    || options.year !== undefined
    || options.month !== undefined
    || options.dateFrom !== undefined
    || options.dateTo !== undefined
}

interface OpaqueCursor {
  version: 1
  accountId: string
  filter: string
  scanId?: string
  position: PhotoKeysetCursor
}

function makeCursor(position: PhotoKeysetCursor, accountId: string, options: PhotoListOptions, scanId?: string): string {
  return Buffer.from(JSON.stringify({ version: 1, accountId, filter: filterKey(options), ...(scanId ? { scanId } : {}), position } satisfies OpaqueCursor)).toString('base64url')
}

function resolveCursorRequest(options: PhotoListOptions, accountId: string, scanId?: string): LocalCursorRequest {
  if (!options.cursor) {
    return options.page > 1 ? { page: 1, resetReason: 'invalid-cursor' } : { page: options.page }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(options.cursor, 'base64url').toString('utf8'))
  } catch {
    return { page: 1, resetReason: 'invalid-cursor' }
  }
  if (!isOpaqueCursor(parsed)) return { page: 1, resetReason: 'invalid-cursor' }
  if (parsed.accountId !== accountId) throw catalogError('catalog_cursor_account_mismatch')
  if (parsed.filter !== filterKey(options)) return { page: 1, resetReason: 'filter-mismatch' }
  if (parsed.scanId !== scanId) return { page: 1, resetReason: 'catalog-revision-changed' }
  return { page: options.page, cursor: parsed.position }
}

function isOpaqueCursor(value: unknown): value is OpaqueCursor {
  if (!value || typeof value !== 'object') return false
  const cursor = value as Partial<OpaqueCursor>
  return cursor.version === 1
    && typeof cursor.accountId === 'string'
    && typeof cursor.filter === 'string'
    && (cursor.scanId === undefined || typeof cursor.scanId === 'string')
    && Boolean(cursor.position)
    && typeof cursor.position?.remoteId === 'string'
    && (typeof cursor.position?.takenAt === 'string' || cursor.position?.takenAt === null)
}

function filterKey(options: PhotoListOptions): string {
  return JSON.stringify({ type: options.type ?? 'all', albumId: options.albumId ?? null, year: options.year ?? null, month: options.month ?? null, dateFrom: options.dateFrom ?? null, dateTo: options.dateTo ?? null })
}

function toListOptions(options: PhotoListOptions): ListOptions {
  return { page: options.page, pageSize: options.pageSize, type: options.type, albumId: options.albumId, year: options.year, month: options.month, dateFrom: options.dateFrom, dateTo: options.dateTo }
}

function filtersFor(options: PhotoListOptions): CatalogPageRequest['filters'] {
  const range = dateRangeFor(options)
  return { mediaType: options.type && options.type !== 'all' ? options.type : undefined, ...range }
}

function dateRangeFor(options: PhotoListOptions): Pick<NonNullable<CatalogPageRequest['filters']>, 'createdAfter' | 'createdBefore'> {
  if (options.dateFrom || options.dateTo) return { createdAfter: options.dateFrom, createdBefore: options.dateTo }
  if (options.year === undefined) return {}
  const month = options.month === undefined ? 0 : options.month - 1
  const endMonth = options.month === undefined ? 11 : month
  return {
    createdAfter: new Date(Date.UTC(options.year, month, 1)).toISOString(),
    createdBefore: new Date(Date.UTC(options.year, endMonth + 1, 0, 23, 59, 59, 999)).toISOString(),
  }
}

function matchesOptions(item: PhotoMetadata, options: PhotoListOptions): boolean {
  if (options.type && options.type !== 'all' && item.fileType !== options.type) return false
  const time = Date.parse(item.takenAt)
  if (Number.isNaN(time)) return false
  if (options.dateFrom && time < Date.parse(options.dateFrom)) return false
  if (options.dateTo && time > Date.parse(options.dateTo)) return false
  if (options.year !== undefined && new Date(time).getUTCFullYear() !== options.year) return false
  if (options.month !== undefined && new Date(time).getUTCMonth() + 1 !== options.month) return false
  return true
}

function rankBoundary(options: PhotoListOptions, direction: CatalogCapabilities['direction']): number | undefined {
  const from = options.dateFrom
    ? Date.parse(options.dateFrom)
    : options.year === undefined
      ? undefined
      : Date.UTC(options.year, options.month === undefined ? 0 : options.month - 1, 1)
  const to = options.dateTo
    ? Date.parse(options.dateTo)
    : options.year === undefined
      ? undefined
      : Date.UTC(options.year, options.month === undefined ? 11 : options.month, 0, 23, 59, 59, 999)
  const boundary = direction === 'ascending' ? (from ?? to) : (to ?? from)
  return boundary !== undefined && !Number.isNaN(boundary) ? boundary : undefined
}

function rankLowerBoundary(options: PhotoListOptions): number | undefined {
  const value = options.dateFrom
    ? Date.parse(options.dateFrom)
    : options.year === undefined
      ? undefined
      : Date.UTC(options.year, options.month === undefined ? 0 : options.month - 1, 1)
  return value !== undefined && !Number.isNaN(value) ? value : undefined
}

function rankUpperBoundary(options: PhotoListOptions): number | undefined {
  const value = options.dateTo
    ? Date.parse(options.dateTo)
    : options.year === undefined
      ? undefined
      : Date.UTC(options.year, options.month === undefined ? 11 : options.month, 0, 23, 59, 59, 999)
  return value !== undefined && !Number.isNaN(value) ? value : undefined
}

function makeSnapshot(accountId: string, run: ScanRun, status: CatalogSnapshot['status'], scope: CatalogScope, errorCode?: string): CatalogScanSnapshot {
  return {
    scanId: run.id, accountId, status, strategy: run.strategy, scope: scope.type === 'album' ? `album:${scope.id}` : 'library', scannedCount: run.scannedCount, indexedCount: run.indexedCount,
    ...(run.totalCount === undefined ? {} : { totalCount: run.totalCount }), ...(errorCode ? { errorCode } : {}),
  }
}

function snapshotFromState(state: CatalogState): CatalogSnapshot {
  return {
    status: state.status === 'completed'
      ? 'complete'
      : state.status === 'failed'
        ? 'failed'
        : state.kind === 'incremental' ? 'locating' : 'scanning',
    strategy: 'sequential',
    scope: state.scope.type === 'album' ? `album:${state.scope.id}` : 'library', indexedCount: state.indexed, scannedCount: state.scanned,
    ...(state.errorCode ? { errorCode: state.errorCode } : {}),
  }
}

function safeErrorCode(error: unknown): string {
  const value = error instanceof Error && error.name ? error.name : 'catalog_request_failed'
  return /^[a-z0-9:_-]{1,64}$/i.test(value) ? value : 'catalog_request_failed'
}

function catalogError(code: 'catalog_cursor_loop' | 'catalog_no_progress' | 'catalog_cursor_account_mismatch'): Error {
  const error = new Error(code)
  error.name = code
  return error
}
