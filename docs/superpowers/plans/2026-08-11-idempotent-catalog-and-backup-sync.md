# Idempotent Catalog and Backup Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make cloud catalog browsing and backup synchronization idempotent from Provider pagination through SQLite, renderer state, sync candidates, and final files, while retaining local backups after confirmed remote deletion.

**Architecture:** Treat `account_id + remote_id` as the canonical identity at every boundary. The catalog repository atomically records the first observation of an identity in a full-scan revision; the coordinator publishes and counts only first observations, list cursors explicitly reset when their revision expires, and renderer/sync/download layers retain defensive uniqueness. Full-scan completion and remote-deletion reconciliation are atomic, while sync-owned paths are stable and always repaired in place.

**Tech Stack:** TypeScript strict mode, Electron, Vue 3 Composition API, Pinia, better-sqlite3 migrations/repositories, Vitest, Playwright.

## Global Constraints

- Canonical identity is exactly `account_id + remote_id`; never deduplicate distinct remote IDs by filename, size, timestamp, hash, or visual similarity.
- Only a successfully finalized main-library full scan may mark remote media deleted.
- Backup mode never automatically deletes, moves, renames, or overwrites a valid local backup because the remote item disappeared.
- A repeated scan, page, sync preparation, retry, or recovery must not increase unique records, candidates, task items, or final files.
- All account-scoped reads and writes retain `account_id` boundaries.
- Preserve the existing typed preload/IPC boundary, `contextIsolation: true`, and `nodeIntegration: false`.
- Do not log Apple IDs, remote IDs, filenames, full paths, thumbnail URLs, credentials, or raw Provider output.
- Do not automatically clean historical `_1`/`_2` files; historical cleanup remains a separate user-approved operation.
- The working tree contains unrelated user changes, including sync/UI files. Inspect their diffs before editing, preserve them, and stage only task-specific hunks.
- Follow TDD for every task: failing focused test, smallest implementation, focused green test, then commit.

## File Structure

### New files

- `electron/database/migrations/009-idempotent-backup-sync.sql`: add remote-deletion timestamp and normalize/enforce unique download items.
- `electron/modules/sync/backup-summary-service.ts`: expose account-scoped backup counts from persisted catalog and local-file status.
- `tests/unit/modules/backup-summary-service.spec.ts`: verify backup/current/deleted-retained/pending/failed counts.
- `tests/e2e/photo-catalog-idempotency.spec.ts`: exercise revision reset and duplicate-free scrolling in Electron fake mode.

### Existing files with focused changes

- `shared/ipc-types.ts`: add cursor reset and backup-summary contracts.
- `electron/database/migrations/run-migrations.ts`: register migration 009.
- `electron/database/repositories/photo-index-repo.ts`: atomic first-seen ingestion, reappearance clearing, full-scan summary queries, local status by remote ID.
- `electron/database/repositories/catalog-repo.ts`: atomically complete a full scan and apply remote-deletion tombstones.
- `electron/database/repositories/download-history-repo.ts`: make duplicate task-item insertion idempotent.
- `electron/database/repositories/sync-item-repo.ts`: preserve the first stable relative path and expose backup-summary aggregation.
- `electron/database/repositories/sync-run-repo.ts`: find/reuse an account's nonterminal run.
- `electron/modules/photo/cloud-catalog-coordinator.ts`: publish/count only first-seen identities, reject no-progress pages, and distinguish cursor states.
- `electron/modules/photo/photo-service.ts`: return the new list-reset contract unchanged through the service.
- `electron/modules/sync/sync-types.ts`: add repository ports required for idempotent scan and transfer behavior.
- `electron/modules/sync/sync-scanner.ts`: unique candidate accounting, existing-run guard, stable path and local-status updates.
- `electron/modules/sync/sync-transfer-runner.ts`: repair the sync-owned stable path in place and persist successful local-file state.
- `electron/modules/sync/sync-manager.ts`: deduplicate the legacy confirmation path.
- `electron/modules/download/download-engine.ts`: deduplicate task inputs before totals and queue creation.
- `electron/modules/local-media/local-media-manager.ts` and its repository port: include retained remote-deleted backups in explicit local status scans without showing them in the default current-iCloud list.
- `electron/ipc/register-handlers.ts`, `electron/preload.ts`, and `electron/main.ts`: wire backup summary and replace raw full-scan reconciliation SQL.
- `src/stores/photo-store.ts`: replace on reset and append uniquely by `remoteId`.
- `src/stores/sync-store.ts`, `src/views/sync-view.vue`, `src/locales/zh-CN.json`, `src/locales/en-US.json`: load and display separated backup counts while preserving current dirty changes.
- Existing unit specs under `tests/unit/database`, `tests/unit/modules`, `tests/unit/stores`, and `tests/unit/views`: focused regression coverage.

---

### Task 1: Schema and Repository Idempotency Boundaries

**Files:**
- Create: `electron/database/migrations/009-idempotent-backup-sync.sql`
- Modify: `electron/database/migrations/run-migrations.ts:3-30`
- Modify: `electron/database/repositories/photo-index-repo.ts:22-195,250-396`
- Modify: `electron/database/repositories/download-history-repo.ts:214-238`
- Modify: `electron/database/repositories/sync-item-repo.ts:72-113`
- Test: `tests/unit/database/migrations.spec.ts`
- Test: `tests/unit/database/catalog-repositories.spec.ts`
- Test: `tests/unit/database/sync-repositories.spec.ts`
- Test: `tests/unit/modules/download-engine.spec.ts`

**Interfaces:**
- Produces: `PhotoIndexRepository.upsertAndMarkSeen(accountId, photo, scanId): { firstSeenInScan: boolean }`.
- Produces: `PhotoIndexRow.remoteDeletedAt: string | null`.
- Preserves: `SyncItemRepository.upsertScanned(accountId, item): void`, but an existing `relative_path` becomes immutable.
- Preserves: `DownloadHistoryRepository.addItem(...)`, but the same `task_id + photo_index_id` becomes an idempotent no-op.

- [ ] **Step 1: Write migration and repository failure tests**

Add these assertions to `tests/unit/database/migrations.spec.ts`:

```ts
test('idempotent backup migration timestamps tombstones and uniquely keys task media', () => {
  runMigrations(db)
  expect(getSchemaVersion(db)).toBe(9)

  const photoColumns = db.prepare('PRAGMA table_info(photo_index)').all() as Array<{ name: string }>
  const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as Array<{ name: string }>
  expect(photoColumns.map(column => column.name)).toContain('remote_deleted_at')
  expect(indexes.map(index => index.name)).toContain('idx_download_items_task_photo')
})
```

Add repository tests proving that a second `upsertAndMarkSeen` for the same scan returns `false`, a new scan returns `true`, reappearance clears `remote_deleted` and `remote_deleted_at`, an existing sync path cannot change, and duplicate download task items do not create a second row.

- [ ] **Step 2: Run the focused tests and verify red state**

Run:

```bash
pnpm vitest run tests/unit/database/migrations.spec.ts tests/unit/database/catalog-repositories.spec.ts tests/unit/database/sync-repositories.spec.ts tests/unit/modules/download-engine.spec.ts
```

Expected: FAIL because schema version 9, `remote_deleted_at`, `idx_download_items_task_photo`, and `upsertAndMarkSeen` do not exist and duplicate download items are still accepted.

- [ ] **Step 3: Add migration 009 and register it**

Create `009-idempotent-backup-sync.sql` with deterministic normalization before the unique index:

```sql
ALTER TABLE photo_index ADD COLUMN remote_deleted_at TEXT;

DELETE FROM download_items
WHERE id IN (
  SELECT id FROM (
    SELECT
      id,
      ROW_NUMBER() OVER (
        PARTITION BY task_id, photo_index_id
        ORDER BY
          CASE status
            WHEN 'completed' THEN 0
            WHEN 'downloading' THEN 1
            WHEN 'pending' THEN 2
            ELSE 3
          END,
          updated_at DESC,
          created_at DESC,
          id DESC
      ) AS duplicate_rank
    FROM download_items
  ) ranked
  WHERE duplicate_rank > 1
);

UPDATE download_tasks
SET total_files = (
      SELECT COUNT(*) FROM download_items WHERE task_id = download_tasks.id
    ),
    completed_files = (
      SELECT COUNT(*) FROM download_items
      WHERE task_id = download_tasks.id AND status = 'completed'
    ),
    failed_files = (
      SELECT COUNT(*) FROM download_items
      WHERE task_id = download_tasks.id AND status = 'failed'
    ),
    total_bytes = COALESCE((
      SELECT SUM(photo_index.file_size)
      FROM download_items
      JOIN photo_index ON photo_index.id = download_items.photo_index_id
      WHERE download_items.task_id = download_tasks.id
    ), 0),
    updated_at = datetime('now');

CREATE UNIQUE INDEX IF NOT EXISTS idx_download_items_task_photo
  ON download_items(task_id, photo_index_id);
```

Import and register it as version 9 with description `idempotent backup sync` in `run-migrations.ts`.

- [ ] **Step 4: Implement repository boundaries**

Extend `PhotoDBRow`/`PhotoIndexRow` with `remoteDeletedAt`, map the new column, and add:

```ts
upsertAndMarkSeen(accountId: string, photo: PhotoIndexInput, scanId: string): { firstSeenInScan: boolean } {
  return this.db.transaction(() => {
    this.upsert(accountId, photo)
    const result = this.db.prepare(`
      UPDATE photo_index
      SET last_seen_full_scan_id = ?, remote_deleted = 0,
          remote_deleted_at = NULL, updated_at = datetime('now')
      WHERE account_id = ? AND remote_id = ?
        AND COALESCE(last_seen_full_scan_id, '') != ?
        AND EXISTS (
          SELECT 1 FROM catalog_scans
          WHERE id = ? AND account_id = ? AND kind = 'full' AND status = 'running'
        )
    `).run(scanId, accountId, photo.remoteId, scanId, scanId, accountId)
    return { firstSeenInScan: result.changes === 1 }
  })()
}
```

Make ordinary `upsert` clear `remote_deleted` and `remote_deleted_at` when the media reappears. Change `SyncItemRepository.upsertScanned` to keep `sync_items.relative_path` on conflict.

For `DownloadHistoryRepository.addItem`, check account ownership before the insert so a duplicate no-op is not mistaken for a cross-account attempt, then use the database uniqueness boundary:

```ts
const ownedTask = this.db.prepare(
  'SELECT 1 FROM download_tasks WHERE id = ? AND account_id = ?',
).get(taskId, accountId)
if (!ownedTask) throw new Error(`Task ${taskId} does not belong to account ${accountId}`)

this.db.prepare(`
  INSERT INTO download_items (
    id, task_id, photo_index_id, status, retry_count, error_message, local_path
  ) VALUES (
    @id, @task_id, @photo_index_id, @status, @retry_count, @error_message, @local_path
  )
  ON CONFLICT(task_id, photo_index_id) DO NOTHING
`).run(params)
```

- [ ] **Step 5: Run focused database tests**

Run the Step 2 command. Expected: PASS.

- [ ] **Step 6: Commit the schema boundary**

```bash
git add electron/database/migrations/009-idempotent-backup-sync.sql electron/database/migrations/run-migrations.ts electron/database/repositories/photo-index-repo.ts electron/database/repositories/download-history-repo.ts electron/database/repositories/sync-item-repo.ts tests/unit/database/migrations.spec.ts tests/unit/database/catalog-repositories.spec.ts tests/unit/database/sync-repositories.spec.ts tests/unit/modules/download-engine.spec.ts
git commit -m "fix: enforce media identity idempotency"
```

---

### Task 2: Unique Full-Scan Consumption and Atomic Tombstones

**Files:**
- Modify: `electron/database/repositories/catalog-repo.ts:60-138`
- Modify: `electron/modules/photo/cloud-catalog-coordinator.ts:28-52,282-380,478-539`
- Modify: `electron/main.ts:1210-1229`
- Test: `tests/unit/database/catalog-repositories.spec.ts`
- Test: `tests/unit/modules/cloud-catalog-coordinator.spec.ts`

**Interfaces:**
- Consumes: `PhotoIndexRepository.upsertAndMarkSeen(...)` from Task 1.
- Produces: `CatalogRepository.completeFullScan(accountId, scanId, deletedAt): { remoteDeleted: number }`.
- Changes: a `CatalogPageConsumer` receives only identities first seen in the current full scan.
- Produces errors: `catalog_cursor_loop` and `catalog_no_progress` for unsafe Provider pagination.

- [ ] **Step 1: Write failing coordinator tests**

Add cases to `cloud-catalog-coordinator.spec.ts` where pages contain `[r-1, r-1]`, the next page repeats `r-1`, a next cursor equals the request cursor, and a page has no new identity while still returning a continuation. Assert:

```ts
expect(consumer).toHaveBeenCalledWith([expect.objectContaining({ remoteId: 'r-1' })], expect.anything())
expect(snapshot.scannedCount).toBe(1)
expect(snapshot.indexedCount).toBe(1)
expect(mocks.failScan).toHaveBeenCalledWith('account-a', 'scan-1', 'catalog_no_progress')
expect(mocks.completeFullScan).not.toHaveBeenCalled()
```

Add repository tests showing `completeFullScan` marks only unseen current-account rows deleted, sets `remote_deleted_at`, leaves the other account untouched, and performs no changes when the scan is not a running full scan.

- [ ] **Step 2: Run tests and verify failure**

```bash
pnpm vitest run tests/unit/database/catalog-repositories.spec.ts tests/unit/modules/cloud-catalog-coordinator.spec.ts
```

Expected: FAIL because every Provider item is still counted/published and full-scan finalization is split across raw SQL and `completeScan`.

- [ ] **Step 3: Implement atomic full-scan finalization**

Add this repository operation using one better-sqlite3 transaction:

```ts
completeFullScan(accountId: string, scanId: string, deletedAt: string): { remoteDeleted: number } {
  return this.db.transaction(() => {
    const scan = this.db.prepare(`
      SELECT 1 FROM catalog_scans
      WHERE id = ? AND account_id = ? AND scope_type = 'library'
        AND scope_id = '' AND kind = 'full' AND status = 'running'
    `).get(scanId, accountId)
    if (!scan) throw new Error('catalog full scan is not running')

    const deleted = this.db.prepare(`
      UPDATE photo_index
      SET remote_deleted = 1, remote_deleted_at = ?, updated_at = datetime('now')
      WHERE account_id = ? AND remote_deleted = 0
        AND (last_seen_full_scan_id IS NULL OR last_seen_full_scan_id != ?)
    `).run(deletedAt, accountId, scanId)

    this.db.prepare(`
      UPDATE catalog_scans
      SET status = 'completed', completed_at = datetime('now'), error_code = NULL
      WHERE id = ? AND account_id = ?
    `).run(scanId, accountId)
    return { remoteDeleted: deleted.changes }
  })()
}
```

Remove the raw `reconcileFullScan` SQL from `electron/main.ts`; inject the repository finalizer into the coordinator instead.

- [ ] **Step 4: Publish and count first-seen identities only**

Change full-scan ingestion to collect `uniqueItems` from `upsertAndMarkSeen`:

```ts
const uniqueItems: PhotoMetadata[] = []
for (const item of page.items) {
  const result = this.options.photoRepo.upsertAndMarkSeen(accountId, toPhotoIndexInput(item), id)
  if (!result.firstSeenInScan) continue
  uniqueItems.push(item)
  run.scannedCount++
  run.indexedCount++
}
if (page.nextCursor && uniqueItems.length === 0) {
  throw catalogError('catalog_no_progress')
}
if (consumer && uniqueItems.length > 0) await consumer(uniqueItems, progress)
```

Track Provider cursors for the active run and throw `catalog_cursor_loop` when the next cursor is unchanged or previously visited. Finalize with `completeFullScan` only after the loop ends normally.

- [ ] **Step 5: Run focused tests**

Run the Step 2 command. Expected: PASS.

- [ ] **Step 6: Commit catalog finalization**

```bash
git add electron/database/repositories/catalog-repo.ts electron/modules/photo/cloud-catalog-coordinator.ts electron/main.ts tests/unit/database/catalog-repositories.spec.ts tests/unit/modules/cloud-catalog-coordinator.spec.ts
git commit -m "fix: make full catalog scans idempotent"
```

---

### Task 3: Explicit Cursor Reset and Renderer Deduplication

**Files:**
- Modify: `shared/ipc-types.ts:223-250,326-337`
- Modify: `electron/modules/photo/cloud-catalog-coordinator.ts:90-130,571-608`
- Modify: `src/stores/photo-store.ts:49-164`
- Test: `tests/unit/modules/cloud-catalog-coordinator.spec.ts`
- Test: `tests/unit/stores/photo-store.spec.ts`
- Test: `tests/unit/views/photo-library-view.spec.ts`

**Interfaces:**
- Produces: `PaginatedResult<T>.resetRequired?: boolean`.
- Produces: `PaginatedResult<T>.resetReason?: 'catalog-revision-changed' | 'filter-mismatch' | 'invalid-cursor'`.
- Produces internal `CursorResolution` discriminated union; account mismatch throws `catalog_cursor_account_mismatch`.
- Renderer canonical merge key: `PhotoMetadata.remoteId`.

- [ ] **Step 1: Write failing cursor and Store tests**

Add coordinator tests for an old scan cursor used after a new scan starts, a filter mismatch, a malformed cursor, an account mismatch, and page 2 without a cursor. For the safe reset cases assert:

```ts
expect(result).toMatchObject({
  page: 1,
  resetRequired: true,
  resetReason: 'catalog-revision-changed',
})
```

Add Store tests where page 2 repeats a page-1 `remoteId`, contains the same `remoteId` twice, and returns `resetRequired`. Assert unique order and replacement:

```ts
expect(store.photos.map(photo => photo.remoteId)).toEqual(['remote-1', 'remote-2', 'remote-3'])
expect(new Set(store.photos.map(photo => photo.remoteId)).size).toBe(store.photos.length)
```

- [ ] **Step 2: Run focused tests and verify failure**

```bash
pnpm vitest run tests/unit/modules/cloud-catalog-coordinator.spec.ts tests/unit/stores/photo-store.spec.ts tests/unit/views/photo-library-view.spec.ts
```

Expected: FAIL because cursor parse collapses all failures to `undefined` and Store append uses array concatenation.

- [ ] **Step 3: Add the typed reset contract**

Extend `PaginatedResult<T>` with the two reset fields. Replace `parseCursor` with:

```ts
type CursorResolution =
  | { kind: 'missing' }
  | { kind: 'valid'; position: PhotoKeysetCursor }
  | { kind: 'stale'; reason: 'catalog-revision-changed' }
  | { kind: 'invalid'; reason: 'account-mismatch' | 'filter-mismatch' | 'malformed' }
```

Do not silently pass an invalid result to `listKeyset`. For stale, malformed, filter mismatch, or page 2 without a cursor, query current page 1 and attach the reset fields. Throw on account mismatch before any list query.

- [ ] **Step 4: Implement unique list application**

Add a focused helper in `photo-store.ts`:

```ts
function uniqueByRemoteId(items: PhotoMetadata[]): PhotoMetadata[] {
  const unique = new Map<string, PhotoMetadata>()
  for (const item of items) {
    if (!unique.has(item.remoteId)) unique.set(item.remoteId, item)
  }
  return [...unique.values()]
}

function applyResult(result: PaginatedResult<PhotoMetadata>, append: boolean): void {
  const shouldAppend = append && result.resetRequired !== true
  photos.value = uniqueByRemoteId(shouldAppend ? [...photos.value, ...result.items] : result.items)
  if (!shouldAppend) {
    const visibleIds = new Set(photos.value.map(photo => photo.id))
    selectedIds.value = new Set([...selectedIds.value].filter(id => visibleIds.has(id)))
  }
  // Apply total/page/cursor/completeness/source/catalog from result.
}
```

Ensure a reset response with `page = 1` also resets `currentPage` to 1 and adopts the new cursor.

- [ ] **Step 5: Run focused tests**

Run the Step 2 command. Expected: PASS.

- [ ] **Step 6: Commit cursor and renderer behavior**

```bash
git add shared/ipc-types.ts electron/modules/photo/cloud-catalog-coordinator.ts src/stores/photo-store.ts tests/unit/modules/cloud-catalog-coordinator.spec.ts tests/unit/stores/photo-store.spec.ts tests/unit/views/photo-library-view.spec.ts
git commit -m "fix: reset stale photo pages without duplicates"
```

---

### Task 4: Idempotent Sync Preparation and Active-Run Reuse

**Files:**
- Modify: `electron/database/repositories/sync-run-repo.ts`
- Modify: `electron/database/repositories/sync-item-repo.ts`
- Modify: `electron/modules/sync/sync-types.ts:60-162`
- Modify: `electron/modules/sync/sync-scanner.ts:17-170`
- Modify: `electron/modules/sync/sync-manager.ts:248-278`
- Test: `tests/unit/database/sync-repositories.spec.ts`
- Test: `tests/unit/modules/sync-scanner.spec.ts`
- Test: `tests/unit/modules/sync-manager.spec.ts`

**Interfaces:**
- Produces: `SyncRunRepository.findNonTerminal(accountId): SyncRunRow | undefined`.
- Produces: `SyncRunRepository.createIfNoActive(input): { run: SyncRunRow; created: boolean }`.
- Consumes: coordinator pages already unique from Task 2; fallback Provider enumeration retains a local `Set<string>`.
- Preserves: a media identity's first `relativePath` across runs.

- [ ] **Step 1: Write failing sync-idempotency tests**

Add scanner tests with duplicated media in one page, overlapping pages, two simultaneous `prepare` calls, a completed valid file, a missing file, and a remote-deleted item absent from the current full scan. Assert the first overlapping call owns the scan, the second receives `sync:run_active`, and only one run row exists. After the first call reaches `awaiting_confirmation`, call `prepare` again and assert it returns the same `runId` and counters. For unique counting, assert:

```ts
expect(result.scannedFiles).toBe(2)
expect(result.candidateFiles).toBe(2)
expect(mocks.itemRepo.upsertScanned).toHaveBeenCalledTimes(2)
expect(result.estimatedBytes).toBe(uniqueA.fileSize + uniqueB.fileSize)
```

Add a second-run test where the two completed files exist with expected size and assert zero candidates. Add a legacy `SyncManager.confirm` test with duplicate `newPhotos` and assert `createTask` receives unique file IDs.

- [ ] **Step 2: Run focused tests and verify failure**

```bash
pnpm vitest run tests/unit/database/sync-repositories.spec.ts tests/unit/modules/sync-scanner.spec.ts tests/unit/modules/sync-manager.spec.ts
```

Expected: FAIL because counters increment for every observation, concurrent preparation creates another run, and legacy confirmation forwards duplicate IDs.

- [ ] **Step 3: Implement active-run reuse in the repository**

Add an account-scoped nonterminal query for `scanning`, `awaiting_confirmation`, `syncing`, and `paused`. Implement `createIfNoActive` in one better-sqlite3 transaction:

```ts
createIfNoActive(input: SyncRunInput): { run: SyncRunRow; created: boolean } {
  return this.db.transaction(() => {
    const existing = this.findNonTerminal(input.accountId)
    if (existing) return { run: existing, created: false }
    this.create(input)
    const created = this.get(input.accountId, input.id)
    if (!created) throw new Error('sync run creation failed')
    return { run: created, created: true }
  })()
}
```

Change `SyncScannerDeps.runRepo` to consume `createIfNoActive` and `get`. Extend its item port with `listForRun` for preview reconstruction. `SyncScanner.prepare` handles the repository result before scanning:

- `created: true`: continue the new scan.
- Existing `awaiting_confirmation`: rebuild and return `SyncPreparation` from the persisted counters, fresh disk-space data, and `itemRepo.listForRun`. For overwrite mode, recompute `overwriteExtraBytes` as the maximum current size of the stable candidate paths; otherwise use zero.
- Existing `scanning`, `syncing`, or `paused`: throw `SyncDomainError('sync:run_active', ...)` containing no filename, path, or remote ID.

This means repeated preparation after a completed scan reuses its preview, while an overlapping in-progress request cannot create a second run or mutate the active run.

- [ ] **Step 4: Make candidate calculation unique**

For the legacy Provider fallback, maintain `seenRemoteIds` and skip repeated identities before repository access and counters. For the production coordinator path, keep the same guard as defense-in-depth even though Task 2 publishes unique items. Add to the set before any path allocation or size accounting.

Keep the existing `relativePath` whenever `itemRepo.get` returns a row. Update counters from the unique candidate set only. Deduplicate `scan.newPhotos` by `remoteId` before legacy confirmation upsert and `createTask`.

- [ ] **Step 5: Run focused tests**

Run the Step 2 command. Expected: PASS.

- [ ] **Step 6: Commit sync preparation**

```bash
git add electron/database/repositories/sync-run-repo.ts electron/database/repositories/sync-item-repo.ts electron/modules/sync/sync-types.ts electron/modules/sync/sync-scanner.ts electron/modules/sync/sync-manager.ts tests/unit/database/sync-repositories.spec.ts tests/unit/modules/sync-scanner.spec.ts tests/unit/modules/sync-manager.spec.ts
git commit -m "fix: prepare unique backup sync candidates"
```

---

### Task 5: Stable Sync Repair and Unique Download Tasks

**Files:**
- Modify: `electron/database/repositories/photo-index-repo.ts:339-383`
- Modify: `electron/modules/sync/sync-types.ts:188-202`
- Modify: `electron/modules/sync/sync-transfer-runner.ts:211-249`
- Modify: `electron/modules/download/download-engine.ts:108-166,227-256`
- Modify: `electron/main.ts` production dependency wiring for `SyncTransferRunner`
- Test: `tests/unit/database/catalog-repositories.spec.ts`
- Test: `tests/unit/modules/sync-transfer-runner.spec.ts`
- Test: `tests/unit/modules/download-engine.spec.ts`
- Test: `tests/unit/modules/sync-file-layout.spec.ts`

**Interfaces:**
- Produces: `PhotoIndexRepository.markDownloadedByRemoteId(accountId, remoteId, localPath): void`.
- Produces: `PhotoIndexRepository.setLocalFileStatusByRemoteId(accountId, remoteId, status, checkedAt): void` as a scanner/repair port.
- Changes: sync transfers always replace the same sync-owned mapped path after staging; selected-download tasks still retain their existing non-overwrite semantics.

- [ ] **Step 1: Write failing stable-file tests**

Add a transfer test where an incremental candidate's stable target path already contains different bytes. Assert the writer is called with `overwrite: true`, completion marks the same `remoteId`, and no suffixed path is persisted. Add download-engine tests where `fileIds` is `['p-1', 'p-1', 'p-2']` and assert task totals and queue items equal 2.

```ts
expect(fileWriter.write).toHaveBeenCalledWith(
  expect.anything(),
  expectedStablePath,
  expect.objectContaining({ overwrite: true }),
)
expect(store.createTask).toHaveBeenCalledWith('account-a', expect.objectContaining({ totalFiles: 2 }))
```

- [ ] **Step 2: Run focused tests and verify failure**

```bash
pnpm vitest run tests/unit/database/catalog-repositories.spec.ts tests/unit/modules/sync-transfer-runner.spec.ts tests/unit/modules/download-engine.spec.ts tests/unit/modules/sync-file-layout.spec.ts
```

Expected: FAIL because incremental repair currently passes `overwrite: false` and download input retains duplicate IDs.

- [ ] **Step 3: Repair sync-owned paths in place**

`SyncTransferRunner` owns paths already stored in `sync_items`; therefore pass `overwrite: true` for all sync transfers, not only overwrite-mode runs:

```ts
const result = await this.deps.fileWriter.write(stream, targetPath, {
  stagingDirectory: stagingDirectoryFor(state.run.targetDir, state.run.id),
  overwrite: true,
  onProgress: bytesWritten => this.updateInFlight(state, item.remoteId, bytesWritten),
})
this.deps.itemRepo.markCompleted(state.run.accountId, item.remoteId, this.now().toISOString())
this.deps.photoRepo.markDownloadedByRemoteId(state.run.accountId, item.remoteId, result.path)
```

Add the account-scoped repository method used by that port:

```ts
markDownloadedByRemoteId(accountId: string, remoteId: string, localPath: string): void {
  this.db.prepare(`
    UPDATE photo_index
    SET downloaded = 1, local_path = ?, local_file_status = 'available',
        local_checked_at = datetime('now'), updated_at = datetime('now')
    WHERE account_id = ? AND remote_id = ?
  `).run(localPath, accountId, remoteId)
}
```

Add the corresponding remote-ID status method from Task 1 with the same `account_id + remote_id` predicate. Cover both methods with an other-account row that must remain unchanged.

This change is limited to sync-owned mapped paths. Do not change `FileWriter`'s generic selected-download collision behavior.

- [ ] **Step 4: Deduplicate generic task inputs**

In `DownloadEngine.resolvePhotos`, keep the first resolvable photo per `remoteId`:

```ts
const unique = new Map<string, PhotoIndexRow>()
for (const fileId of fileIds) {
  const photo = this.options.photoSource.findById(accountId, fileId)
  if (photo && !unique.has(photo.remoteId)) unique.set(photo.remoteId, photo)
}
return [...unique.values()]
```

All task totals, bytes, database items, and queue entries must use this unique array. The Task 1 unique index remains the final boundary.

- [ ] **Step 5: Run focused tests**

Run the Step 2 command. Expected: PASS.

- [ ] **Step 6: Commit stable transfer behavior**

```bash
git add electron/database/repositories/photo-index-repo.ts electron/modules/sync/sync-types.ts electron/modules/sync/sync-transfer-runner.ts electron/modules/download/download-engine.ts electron/main.ts tests/unit/database/catalog-repositories.spec.ts tests/unit/modules/sync-transfer-runner.spec.ts tests/unit/modules/download-engine.spec.ts tests/unit/modules/sync-file-layout.spec.ts
git commit -m "fix: reuse stable backup file paths"
```

---

### Task 6: Backup-Mode Remote Deletion Summary and Local Verification

**Files:**
- Create: `electron/modules/sync/backup-summary-service.ts`
- Create: `tests/unit/modules/backup-summary-service.spec.ts`
- Modify: `shared/ipc-types.ts:15-64,105-120`
- Modify: `electron/database/repositories/photo-index-repo.ts`
- Modify: `electron/database/repositories/sync-item-repo.ts`
- Modify: `electron/modules/local-media/local-media-manager.ts`
- Modify: `electron/modules/local-media/local-media-types.ts`
- Modify: `electron/ipc/register-handlers.ts`
- Modify: `electron/preload.ts`
- Modify: `electron/main.ts`
- Modify: `src/stores/sync-store.ts`
- Modify: `src/views/sync-view.vue`
- Modify: `src/locales/zh-CN.json`
- Modify: `src/locales/en-US.json`
- Test: `tests/unit/modules/local-media-manager.spec.ts`
- Test: `tests/unit/ipc/register-handlers.spec.ts`
- Test: `tests/unit/ipc/preload.spec.ts`
- Test: `tests/unit/stores/sync-store.spec.ts`
- Test: `tests/unit/views/sync-view.spec.ts`

**Interfaces:**
- Produces shared `BackupSummary`:

```ts
export interface BackupSummary {
  icloudCurrentItems: number
  backedUpCurrentItems: number
  retainedRemoteDeletedItems: number
  pendingItems: number
  failedItems: number
  lastCheckedAt: string | null
}
```

- Produces: `ElectronAPI.sync.summary(): Promise<BackupSummary>`.
- Produces: `BackupSummaryService.summary(accountId): BackupSummary`.
- Changes: explicit local-media scan without selected IDs verifies all downloaded records, including retained remote-deleted backups; default local-media listing still hides remote-deleted items.

- [ ] **Step 1: Write failing summary and backup-retention tests**

Create service fixtures covering:

```text
r-current-ok       remote_deleted=0, completed, available
r-current-pending  remote_deleted=0, pending
r-current-failed   remote_deleted=0, failed
r-deleted-kept     remote_deleted=1, completed, available
r-deleted-missing  remote_deleted=1, completed, missing
```

Assert:

```ts
expect(summary).toEqual({
  icloudCurrentItems: 3,
  backedUpCurrentItems: 1,
  retainedRemoteDeletedItems: 1,
  pendingItems: 1,
  failedItems: 1,
  lastCheckedAt: expect.any(String),
})
```

Add a local-media manager test proving a full local scan calls `setLocalFileStatus` for `r-deleted-kept` but its item remains excluded from the normal local-media list.

- [ ] **Step 2: Run focused tests and verify failure**

```bash
pnpm vitest run tests/unit/modules/backup-summary-service.spec.ts tests/unit/modules/local-media-manager.spec.ts tests/unit/ipc/register-handlers.spec.ts tests/unit/ipc/preload.spec.ts tests/unit/stores/sync-store.spec.ts tests/unit/views/sync-view.spec.ts
```

Expected: FAIL because no backup summary API exists and local scans currently enumerate only `remote_deleted = 0` rows.

- [ ] **Step 3: Add repository summary and all-backup scan ports**

Add an internal repository list for downloaded media that does not filter `remote_deleted`; keep `listLocalMedia` unchanged for the default UI. `LocalMediaManager.scan(accountId)` uses this internal list only when no explicit IDs are supplied.

Add one account-scoped aggregate query joining `photo_index` and `sync_items`. Count current iCloud identities from `photo_index`, valid backups from `downloaded = 1 AND local_file_status = 'available'`, and pending/failed states from `sync_items`. Never use raw catalog `scanned_count` as the iCloud total.

- [ ] **Step 4: Wire typed IPC and renderer state**

Add `sync.summary()` to `ElectronAPI`, preload, handler dependencies, production bootstrap, and fake E2E API. `sync-store.loadProfile()` loads profile and summary together without making either result overwrite a newer account request.

In `sync-view.vue`, add a compact summary section with five labeled counts. Use these exact Chinese meanings and equivalent English translations:

```text
iCloud 当前项目
已备份的当前项目
远端已删除、本地保留
待同步
同步失败
```

Do not state that physical files equal iCloud count when `retainedRemoteDeletedItems > 0`.

- [ ] **Step 5: Run focused tests**

Run the Step 2 command. Expected: PASS.

- [ ] **Step 6: Commit backup-mode visibility**

Before staging, inspect user diffs in `sync-store.ts`, `sync-view.vue`, and locale files. Stage only the backup-summary hunks plus the files listed below.

```bash
git add shared/ipc-types.ts electron/modules/sync/backup-summary-service.ts electron/database/repositories/photo-index-repo.ts electron/database/repositories/sync-item-repo.ts electron/modules/local-media/local-media-manager.ts electron/modules/local-media/local-media-types.ts electron/ipc/register-handlers.ts electron/preload.ts electron/main.ts tests/unit/modules/backup-summary-service.spec.ts tests/unit/modules/local-media-manager.spec.ts tests/unit/ipc/register-handlers.spec.ts tests/unit/ipc/preload.spec.ts tests/unit/stores/sync-store.spec.ts tests/unit/views/sync-view.spec.ts
git add -p src/stores/sync-store.ts src/views/sync-view.vue src/locales/zh-CN.json src/locales/en-US.json
git commit -m "feat: report retained backup media separately"
```

---

### Task 7: End-to-End Regression and Delivery Verification

**Files:**
- Create: `tests/e2e/photo-catalog-idempotency.spec.ts`
- Modify: `tests/fixtures/fake-provider-data.ts`
- Modify: `electron/main.ts` fake-provider fixture construction
- Modify: `src/components/photo/photo-card.vue`
- Test: `tests/unit/components/photo-card.spec.ts`
- Modify: `design-qa.md` only if the visible sync summary changes require a new recorded visual check

**Interfaces:**
- Consumes: all contracts and behavior from Tasks 1-6.
- Produces: a reproducible E2E scenario matching the reported “catalog scanning while duplicate cards appear” failure.

- [ ] **Step 1: Write the failing Electron E2E scenario**

Add `ICLOUD_SYNC_FAKE_CATALOG_DUPLICATES` to `FAKE_ENV` and `FakeEnvOptions`, and make `electron/main.ts` construct a deterministic 26-observation fixture containing 25 unique remote IDs with the last item of page 1 repeated at the start of page 2. Launch the E2E app with this flag, wait for page 1, trigger the existing refresh action so a new full-scan revision is created, then invoke load-more using the previously rendered page state. Assert:

```ts
const identities = await page.locator('[data-photo-remote-id]').evaluateAll(elements =>
  elements.map(element => element.getAttribute('data-photo-remote-id')),
)
expect(new Set(identities).size).toBe(identities.length)
await expect(page.getByTestId('catalog-progress')).toBeVisible()
```

Expose `data-photo-remote-id` on `PhotoCard` only for stable testing; it contains the already-rendered identity in the DOM and must not be logged.

- [ ] **Step 2: Run the E2E test against the pre-fix baseline if available**

```bash
pnpm build:vite
pnpm exec playwright test tests/e2e/photo-catalog-idempotency.spec.ts
```

Expected before Tasks 1-6: FAIL with duplicate remote identities. Expected after Tasks 1-6: PASS.

- [ ] **Step 3: Add integration-scale unique-count coverage**

In `cloud-catalog-coordinator.spec.ts`, generate 100,000 identities plus deterministic repeated page boundaries and assert final unique count is 100,000. The production full-scan path must rely on persisted `last_seen_full_scan_id`, not a coordinator-owned full-library `Set`.

Add an integration test that performs two identical sync preparations with valid files and asserts the second has `candidateFiles = 0`, then tombstones one remote ID and asserts local files are unchanged and retained count increases by one.

- [ ] **Step 4: Run the focused regression set**

```bash
pnpm vitest run tests/unit/database/migrations.spec.ts tests/unit/database/catalog-repositories.spec.ts tests/unit/database/sync-repositories.spec.ts tests/unit/modules/cloud-catalog-coordinator.spec.ts tests/unit/modules/sync-scanner.spec.ts tests/unit/modules/sync-transfer-runner.spec.ts tests/unit/modules/download-engine.spec.ts tests/unit/modules/backup-summary-service.spec.ts tests/unit/modules/local-media-manager.spec.ts tests/unit/stores/photo-store.spec.ts tests/unit/stores/sync-store.spec.ts tests/unit/components/photo-card.spec.ts tests/unit/views/photo-library-view.spec.ts tests/unit/views/sync-view.spec.ts
pnpm build:vite
pnpm exec playwright test tests/e2e/photo-catalog-idempotency.spec.ts
```

Expected: all focused tests PASS.

- [ ] **Step 5: Run full quality gates**

```bash
pnpm test
pnpm typecheck
pnpm lint
pnpm build
git diff --check
```

Expected: all commands exit 0. `pnpm build` produces the ARM64 DMG and ZIP on macOS; unsigned output may still show the known Developer ID warning, which is not an idempotency failure.

- [ ] **Step 6: Perform read-only real-account acceptance**

With a backup copy of the database and no file deletion actions:

1. Record unique active `remote_id` count and target-file count.
2. Scroll during an active full scan and verify Store/DOM identities remain unique.
3. Complete a sync, run it again, and verify the second run creates zero candidates and no new files.
4. Delete one disposable test asset remotely only after the user explicitly authorizes that external action; complete a full scan and verify the local file remains while retained-deleted count increases.
5. Restore the same remote test asset if the provider preserves its identity; verify the existing valid file is not downloaded again. If restoration creates a new remote ID, treat it as a new iCloud media identity as specified.

Do not delete or rename any local backup as part of acceptance.

- [ ] **Step 7: Commit regression coverage**

```bash
git add tests/e2e/photo-catalog-idempotency.spec.ts tests/fixtures/fake-provider-data.ts electron/main.ts src/components/photo/photo-card.vue tests/unit/components/photo-card.spec.ts tests/unit/modules/cloud-catalog-coordinator.spec.ts
git commit -m "test: cover idempotent backup synchronization"
```

If `design-qa.md` changed, stage it with a separate `git add design-qa.md` command before the commit. Otherwise omit it. Before committing, confirm no unrelated dirty files are staged.

---

## Final Review Checklist

- [ ] Every list and sync count is based on unique `account_id + remote_id`, not Provider observations.
- [ ] Full-scan first-seen detection survives duplicate pages and does not retain an unbounded in-memory full-library set.
- [ ] A stale cursor causes a typed reset, not silent page-1 append.
- [ ] Renderer list, month counts, virtual scroll, selection, and download inputs contain unique remote identities.
- [ ] A second identical sync produces zero candidates and no new final files.
- [ ] A repair writes atomically to the identity's existing stable path and never creates `_1`/`_2` files.
- [ ] Remote deletion is applied only by atomic successful full-scan finalization.
- [ ] Remote deletion leaves local backup files and sync records untouched.
- [ ] Reappearance clears the tombstone and reuses the old path.
- [ ] Account isolation and log redaction tests remain green.
- [ ] Only intended files/patch hunks are staged from the dirty workspace.
- [ ] Unit tests, E2E, typecheck, lint, production build, and diff check are recorded separately.
