# Production Composition Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the formal-mode stubs in `electron/main.ts` with the existing photo, download, sync and delete modules, while preserving typed IPC, account isolation and fake-provider E2E behavior.

**Architecture:** Keep business rules in their existing modules. Add small production adapters only where repository and Provider contracts differ: the download persistence adapter fills the methods required by `DownloadEngine`; the delete adapter converts the Provider aggregate result into per-file outcomes without claiming a failed deletion succeeded. `main.ts` remains the composition root and wires module callbacks to the existing typed event sender.

**Tech Stack:** Electron, TypeScript strict mode, better-sqlite3, Vitest.

## Global Constraints

- Every account-bound repository call carries the current `accountId`.
- Real Provider calls remain unverified and are not invoked by automated tests.
- Passwords, cookies, tokens, Apple IDs, full paths and remote response bodies never enter logs.
- Test first; retain fake-mode behavior used by Playwright.

### Task 1: Complete production repository capabilities

**Files:**
- Modify: `electron/database/repositories/download-history-repo.ts`
- Test: `tests/unit/database/download-history-repo.spec.ts`

- [ ] Write a failing test proving `updateTaskProgress`, `updateItem` and `listUnfinishedTasks` update/query only the specified `accountId`.
- [ ] Implement those three repository methods using account-scoped SQL; `listUnfinishedTasks` returns only `running` and `paused` tasks.
- [ ] Run `pnpm test -- tests/unit/database/download-history-repo.spec.ts` and commit `fix: complete download persistence adapter`.

### Task 2: Wire photo and download APIs in production

**Files:**
- Modify: `electron/main.ts`
- Test: `tests/unit/modules/production-composition.spec.ts`

- [ ] Write failing composition tests that assert a production photo list delegates to `PhotoService`, and download start delegates to `DownloadEngine` with typed progress, completion and error events.
- [ ] Construct `PhotoIndexRepository`, `ThumbnailCache`, `PhotoService` and `DownloadEngine` in `bootstrap`; replace the equivalent non-fake stubs with thin `PhotoApi`/`DownloadApi` adapters.
- [ ] Run the new test and existing photo/download/IPC suites, then commit `fix: wire production photo and download services`.

### Task 3: Connect sync and delete safely

**Files:**
- Modify: `electron/main.ts`, `electron/modules/download/download-engine.ts`
- Test: `tests/unit/modules/production-composition.spec.ts`

- [ ] Write failing tests proving sync delegates new files through the real download engine and delete refuses unbacked files without provider invocation.
- [ ] Add `createTask` and `hasActiveTask` to `DownloadEngine` as public aliases/query backed by its task state and account-scoped repository rows.
- [ ] Construct `SyncManager` and `DeleteManager`; adapt aggregate `ICloudProvider.deletePhotos` results conservatively: only a reported `deleted` count is marked successful and the remaining IDs are failed, never the reverse.
- [ ] Run sync/delete/download tests and commit `fix: wire production sync and delete services`.

### Task 4: Recover tasks, verify fake mode and update review evidence

**Files:**
- Modify: `electron/main.ts`, `docs/handoffs/codex-review-log.md`, `docs/handoffs/codex-defect-register.md`
- Test: `tests/unit/modules/production-composition.spec.ts`

- [ ] Write a failing test proving bootstrap recovery asks the engine to recover only the active account after account selection.
- [ ] Invoke recovery at the production lifecycle point that has an authenticated account; do not alter fake-mode adapters.
- [ ] Record the original stub defect, root cause, repair commit and remaining real-Provider limitations.
- [ ] Run `pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e && pnpm build` before handing control back to the main stage-two acceptance plan.

## Review

- Coverage: Tasks 1–4 replace every non-fake stub named in `main.ts` and preserve all stage-two security constraints.
- Scope: no Apple API endpoint, credential storage, renderer API or fake-provider contract changes are introduced.
- Remaining gate: Web/Native real Provider operation and Windows packaging stay `BLOCKED` until an authorized environment is available.
