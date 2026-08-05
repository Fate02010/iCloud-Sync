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
} from '@electron/database/repositories/photo-index-repo'
import type { PhotoListOptions, PhotoMetadata, PaginatedResult } from '@shared/ipc-types'
import { toPhotoIndexInput, toPhotoMetadata } from './photo-types'
import type { CatalogSnapshot, PhotoListResult } from './photo-types'

const COLD_START_SIZE = 20
const FULL_SCAN_PAGE_SIZE = 100
const MAX_RETRIES = 3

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
  photoRepo: Pick<PhotoIndexRepository, 'list' | 'listKeyset' | 'upsert' | 'markSeenInFullScan'>
  catalogRepo: Pick<CatalogRepository, 'getState' | 'startScan' | 'updateProgress' | 'completeScan' | 'failScan'>
  reconcileFullScan?: (accountId: string, scanId: string) => void | Promise<void>
  sleep?: (milliseconds: number) => Promise<void>
  logger?: { debug?: (message: string, fields?: Record<string, unknown>) => void; warn?: (message: string, fields?: Record<string, unknown>) => void }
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

export class CloudCatalogCoordinator {
  private readonly targetedActive = new Map<string, Promise<{ source: 'cold-start' | 'targeted'; state?: CatalogState; catalog: CatalogSnapshot }>>()
  private readonly fullActive = new Map<string, Promise<CatalogScanSnapshot>>()
  private readonly cancelled = new Set<string>()
  private readonly sleep: (milliseconds: number) => Promise<void>

  constructor(private readonly options: CloudCatalogCoordinatorOptions) {
    this.sleep = options.sleep ?? ((milliseconds) => new Promise(resolve => setTimeout(resolve, milliseconds)))
  }

  async list(accountId: string, options: PhotoListOptions): Promise<PhotoListResult> {
    const listOptions = toListOptions(options)
    const local = this.listLocal(accountId, listOptions, options.page)
    const state = this.options.catalogRepo.getState(accountId, scopeFor(options))
    if (state?.status === 'completed' && state.kind === 'full') return this.localResult(local, 'complete', 'local', state)

    const fullScan = this.fullActive.get(accountId)
    if (fullScan) {
      await fullScan
      const refreshed = this.listLocal(accountId, listOptions, options.page)
      return this.localResult(refreshed, 'complete', 'local', this.options.catalogRepo.getState(accountId, scopeFor(options)))
    }

    if (local.items.length > 0 || options.page > 1) {
      return this.localResult(local, 'partial', 'local', state)
    }

    const request: TargetedRequest = { accountId, options, scope: scopeFor(options) }
    const targeted = await this.runTargetedSingleFlight(accountId, () => this.loadTargeted(request))
    const refreshed = this.listLocal(accountId, listOptions, options.page)
    return {
      ...this.localResult(refreshed, 'partial', targeted.source, targeted.state),
      catalog: targeted.catalog,
    }
  }

  async startFullScan(accountId: string, consumer?: CatalogPageConsumer): Promise<CatalogScanSnapshot> {
    const existing = this.fullActive.get(accountId)
    if (existing) return await existing
    const targeted = this.targetedActive.get(accountId)
    if (targeted) await targeted
    const task = this.runFullScan(accountId, consumer).finally(() => this.fullActive.delete(accountId))
    this.fullActive.set(accountId, task)
    return await task
  }

  async refresh(accountId: string): Promise<void> {
    await this.startFullScan(accountId)
  }

  cancelTargeted(accountId: string): void {
    this.cancelled.add(accountId)
  }

  private async loadTargeted(request: TargetedRequest): Promise<{ source: 'cold-start' | 'targeted'; state?: CatalogState; catalog: CatalogSnapshot }> {
    const capabilities = await this.capabilities(request.accountId, request.scope)
    const hasDateFilter = request.options.dateFrom !== undefined || request.options.dateTo !== undefined || request.options.year !== undefined
    const run: ScanRun = {
      id: this.options.catalogRepo.startScan({ accountId: request.accountId, scope: request.scope, kind: 'incremental' }),
      strategy: 'sequential', scannedCount: 0, indexedCount: 0,
    }
    try {
      if (capabilities.nativeDateRange && this.options.provider.getCatalogPage && hasDateFilter) {
        run.strategy = 'native-date-range'
        await this.consumeTargeted(request, run, request.options, undefined)
      } else if (capabilities.rankedDateSeek && hasDateFilter && this.options.provider.getCatalogPage && this.options.provider.getCatalogCount) {
        run.strategy = 'ranked-date-seek'
        await this.consumeRanked(request, run, capabilities)
      } else {
        await this.consumeTargeted(request, run, request.options, undefined)
      }
      if (this.isCancelled(request.accountId)) throw new Error('catalog_cancelled')
      this.options.catalogRepo.completeScan(request.accountId, run.id)
    } catch (error) {
      this.options.catalogRepo.failScan(request.accountId, run.id, safeErrorCode(error))
      throw error
    } finally {
      this.cancelled.delete(request.accountId)
    }
    const snapshot = makeSnapshot(request.accountId, run, 'partial', request.scope)
    return { source: run.strategy === 'sequential' ? 'cold-start' : 'targeted', catalog: snapshot, state: this.options.catalogRepo.getState(request.accountId, request.scope) }
  }

  private async consumeRanked(request: TargetedRequest, run: ScanRun, capabilities: CatalogCapabilities): Promise<void> {
    const count = await this.withRetry(() => this.options.provider.getCatalogCount!(request.accountId, request.scope))
    run.totalCount = count
    let low = 0
    let high = count
    const target = dateBoundary(request.options, capabilities.direction === 'descending' ? 'latest' : 'earliest')
    while (low < high && !this.isCancelled(request.accountId)) {
      const rank = Math.floor((low + high) / 2)
      const page = await this.fetchCatalogPage(request, String(rank), 1)
      const takenAt = page.items[0]?.takenAt
      if (!takenAt || !target) break
      const before = Date.parse(takenAt) < Date.parse(target)
      if (capabilities.direction === 'ascending') {
        if (before) low = rank + 1
        else high = rank
      } else if (before) high = rank
      else low = rank + 1
    }
    await this.consumeTargeted(request, run, request.options, String(Math.max(0, low - 2)))
  }

  private async consumeTargeted(request: TargetedRequest, run: ScanRun, options: PhotoListOptions, initialCursor?: string): Promise<void> {
    let cursor = initialCursor
    const limit = COLD_START_SIZE
    let matchedCount = 0
    while (!this.isCancelled(request.accountId)) {
      const page = await this.fetchCatalogPage(request, cursor, limit)
      const items = page.items.filter(item => matchesDate(item, options))
      for (const item of page.items) {
        this.upsert(request.accountId, item)
        run.scannedCount++
        run.indexedCount++
      }
      this.options.catalogRepo.updateProgress(request.accountId, run.id, { cursor: page.nextCursor ?? cursor, scanned: run.scannedCount, indexed: run.indexedCount })
      matchedCount += items.length
      if (matchedCount >= COLD_START_SIZE || !page.nextCursor) break
      cursor = page.nextCursor
    }
  }

  private async runFullScan(accountId: string, consumer?: CatalogPageConsumer): Promise<CatalogScanSnapshot> {
    const scope: CatalogScope = { type: 'library' }
    const previous = this.options.catalogRepo.getState(accountId, scope)
    const id = this.options.catalogRepo.startScan({ accountId, scope, kind: 'full' })
    const run: ScanRun = { id, strategy: 'sequential', scannedCount: 0, indexedCount: 0 }
    let cursor: string | undefined = previous?.status === 'running' ? previous.cursor ?? undefined : undefined
    try {
      while (!this.isCancelled(accountId)) {
      const page = await this.fetchPage(accountId, scope, cursor, FULL_SCAN_PAGE_SIZE)
        for (const item of page.items) {
          this.upsert(accountId, item)
          this.options.photoRepo.markSeenInFullScan(accountId, item.remoteId, id)
          run.scannedCount++
          run.indexedCount++
        }
        this.options.catalogRepo.updateProgress(accountId, id, { cursor: page.nextCursor ?? cursor, scanned: run.scannedCount, indexed: run.indexedCount })
        if (consumer) await consumer(page.items, makeSnapshot(accountId, run, 'scanning', scope))
        if (!page.nextCursor) break
        cursor = page.nextCursor
      }
      if (this.isCancelled(accountId)) {
        this.options.catalogRepo.failScan(accountId, id, 'catalog_cancelled')
        return makeSnapshot(accountId, run, 'paused', scope, 'catalog_cancelled')
      }
      if (this.options.reconcileFullScan) await this.options.reconcileFullScan(accountId, id)
      this.options.catalogRepo.completeScan(accountId, id)
      return makeSnapshot(accountId, run, 'complete', scope)
    } catch (error) {
      this.options.catalogRepo.failScan(accountId, id, safeErrorCode(error))
      throw error
    } finally {
      this.cancelled.delete(accountId)
    }
  }

  private async fetchCatalogPage(request: TargetedRequest, cursor: string | undefined, limit: number): Promise<RemoteCursorPage> {
    return await this.fetchPage(request.accountId, request.scope, cursor, limit, request.options)
  }

  private async fetchPage(accountId: string, scope: CatalogScope, cursor: string | undefined, limit: number, options?: PhotoListOptions): Promise<RemoteCursorPage> {
    if (this.options.provider.getCatalogPage) {
      return await this.withRetry(() => this.options.provider.getCatalogPage!(accountId, {
        scope, cursor, limit, filters: options ? filtersFor(options) : undefined,
      } as CatalogPageRequest))
    }
    if (this.options.provider.getCursorPage) return await this.withRetry(() => this.options.provider.getCursorPage!(accountId, cursor, limit))
    const numericCursor = cursor ? Number(cursor) : 0
    const pageNumber = Number.isSafeInteger(numericCursor) && numericCursor >= 0 ? Math.floor(numericCursor / limit) + 1 : 1
    const page = await this.withRetry(() => this.options.provider.getPhotoList(accountId, { ...(options ?? { page: pageNumber, pageSize: limit }), page: pageNumber, pageSize: limit, accountId }))
    return { items: page, ...(page.length === limit ? { nextCursor: String(pageNumber * limit) } : {}) }
  }

  private async capabilities(accountId: string, scope: CatalogScope): Promise<CatalogCapabilities> {
    if (this.options.provider.getCatalogCapabilities) return await this.withRetry(() => this.options.provider.getCatalogCapabilities!(accountId, scope))
    return { nativeDateRange: false, rankedDateSeek: false, direction: 'unknown' }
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

  private async runTargetedSingleFlight(accountId: string, operation: () => Promise<{ source: 'cold-start' | 'targeted'; state?: CatalogState; catalog: CatalogSnapshot }>): Promise<{ source: 'cold-start' | 'targeted'; state?: CatalogState; catalog: CatalogSnapshot }> {
    const existing = this.targetedActive.get(accountId)
    if (existing) return await existing
    const task = operation().finally(() => this.targetedActive.delete(accountId))
    this.targetedActive.set(accountId, task)
    return await task
  }

  private listLocal(accountId: string, options: ListOptions, page: number): KeysetPaginatedResult<PhotoIndexRow> | PaginatedResult<PhotoIndexRow> {
    if (this.options.photoRepo.listKeyset) return this.options.photoRepo.listKeyset(accountId, options)
    return this.options.photoRepo.list(accountId, { ...options, page })
  }

  private localResult(local: KeysetPaginatedResult<PhotoIndexRow> | PaginatedResult<PhotoIndexRow>, completeness: 'complete' | 'partial', source: PhotoListResult['source'], state?: CatalogState): PhotoListResult {
    const snapshot = state ? snapshotFromState(state) : {
      status: completeness === 'complete' ? 'complete' : 'partial', strategy: 'local', scope: 'library', indexedCount: local.total, scannedCount: local.total,
    } satisfies CatalogSnapshot
    return { ...local, items: local.items.map(toPhotoMetadata), indexedTotal: local.total, completeness, source, catalog: snapshot }
  }

  private upsert(accountId: string, item: PhotoMetadata): void {
    const input: PhotoIndexInput = toPhotoIndexInput(item)
    this.options.photoRepo.upsert(accountId, input)
  }

  private isCancelled(accountId: string): boolean { return this.cancelled.has(accountId) }
}

function scopeFor(options: PhotoListOptions): CatalogScope {
  return options.albumId ? { type: 'album', id: options.albumId } : { type: 'library' }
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

function matchesDate(item: PhotoMetadata, options: PhotoListOptions): boolean {
  const time = Date.parse(item.takenAt)
  if (Number.isNaN(time)) return false
  if (options.dateFrom && time < Date.parse(options.dateFrom)) return false
  if (options.dateTo && time > Date.parse(options.dateTo)) return false
  if (options.year !== undefined && new Date(time).getUTCFullYear() !== options.year) return false
  if (options.month !== undefined && new Date(time).getUTCMonth() + 1 !== options.month) return false
  return true
}

function dateBoundary(options: PhotoListOptions, side: 'earliest' | 'latest'): string | undefined {
  if (options.dateFrom) return options.dateFrom
  if (options.year !== undefined) return new Date(Date.UTC(options.year, options.month ? options.month - 1 : 0, 1)).toISOString()
  return side === 'latest' ? options.dateTo : options.dateFrom
}

function makeSnapshot(accountId: string, run: ScanRun, status: CatalogSnapshot['status'], scope: CatalogScope, errorCode?: string): CatalogScanSnapshot {
  return {
    scanId: run.id, accountId, status, strategy: run.strategy, scope: scope.type === 'album' ? `album:${scope.id}` : 'library', scannedCount: run.scannedCount, indexedCount: run.indexedCount,
    ...(run.totalCount === undefined ? {} : { totalCount: run.totalCount }), ...(errorCode ? { errorCode } : {}),
  }
}

function snapshotFromState(state: CatalogState): CatalogSnapshot {
  return {
    status: state.status === 'completed' ? 'complete' : state.status === 'failed' ? 'failed' : 'scanning', strategy: 'sequential',
    scope: state.scope.type === 'album' ? `album:${state.scope.id}` : 'library', indexedCount: state.indexed, scannedCount: state.scanned,
    ...(state.errorCode ? { errorCode: state.errorCode } : {}),
  }
}

function safeErrorCode(error: unknown): string { return error instanceof Error && error.name ? error.name : 'catalog_request_failed' }
