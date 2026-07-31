# macOS Direct Backup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Enable macOS to send originals directly to a selected internal disk or external SSD through an independently authenticated download agent, without PhotoKit original downloads or a second internal original copy.

**Architecture:** Add a small `DirectBackupAgent` port and an `icloudpd` command adapter; move volume and reserve-space decisions into a focused system policy. Existing PhotoKit provider remains read-only for library browsing. The adapter starts only credential-free copy-mode commands and persists enough target-volume data to prevent fallback writes.

**Tech Stack:** Electron main process, TypeScript strict mode, Node child processes and filesystem APIs, SQLite, Vitest.

## Global Constraints

- The Electron app must never receive, persist, log, or put Apple passwords, 2FA codes, cookies, or tokens on a command line.
- Original and temporary download files must be written only under the user-selected target directory.
- macOS PhotoKit must not be the source of an original download.
- The integration is an advanced-mode adapter to a user-installed `icloudpd`; it must not claim Apple-official API status.
- Use copy-only behavior: never pass delete or move options.

---

### Task 1: Model safe direct-backup commands

**Files:**
- Create: `electron/modules/download/direct-backup-agent.ts`
- Test: `tests/unit/modules/direct-backup-agent.spec.ts`

**Interfaces:**
- Produces `IcloudPdBackupAgent.start(input): Promise<DirectBackupRun>` and `buildIcloudPdArguments(input): string[]`.
- Input contains `executablePath`, `appleId`, `targetDir`, and optional `configDir`; it never contains a password or verification code.

- [x] **Step 1: Write failing tests** for a copy-only argument list, path preservation, and rejection of unsafe options.
- [x] **Step 2: Run** `pnpm vitest run tests/unit/modules/direct-backup-agent.spec.ts` and verify the missing module failure.
- [x] **Step 3: Implement** the minimal command builder and child-process adapter. Use `--directory`, `--username`, `--no-progress-bar`, and optional `--config-directory`; reject arguments beginning with `--password`, `--mfa`, `--auto-delete`, `--delete-after-download`, or `--keep-icloud-recent-days`.
- [x] **Step 4: Run** the unit file and verify it passes.

### Task 2: Enforce volume identity and reserve-space policy

**Files:**
- Create: `electron/modules/system/download-target-policy.ts`
- Test: `tests/unit/modules/download-target-policy.spec.ts`

**Interfaces:**
- Produces `calculateReserveBytes(totalBytes): number`, `assertEnoughSpace(freeBytes, estimateBytes, totalBytes): void`, and `assertMatchingVolume(expectedDevice, actualDevice): void`.

- [x] **Step 1: Write failing tests** for the 2 GiB minimum, 20 GiB maximum, 5% proportional reserve, insufficient free space, and changed external volume.
- [x] **Step 2: Run** `pnpm vitest run tests/unit/modules/download-target-policy.spec.ts` and verify expected failures.
- [x] **Step 3: Implement** the three pure functions with structured error classes.
- [x] **Step 4: Run** the unit file and verify it passes.

### Task 3: Persist target volume and expose safe preflight data

**Files:**
- Modify: `electron/modules/system/system-service.ts`
- Modify: `shared/ipc-types.ts`
- Modify: `electron/ipc/handlers/download-handlers.ts`
- Modify: `tests/unit/ipc/register-handlers.spec.ts`

**Interfaces:**
- `SystemService.getVolumeIdentity(path): Promise<string>` returns the filesystem device identity.
- `download.start` validates target writability, total/free bytes, and volume identity before any task is created.

- [x] **Step 1: Write failing handler/system-service tests** for recording a device identity and rejecting a target that has insufficient reserve.
- [x] **Step 2: Run** targeted Vitest files and verify failures reference the missing policy or method.
- [x] **Step 3: Implement** the smallest SystemService extension and handler preflight, retaining existing error-code mapping.
- [x] **Step 4: Run** targeted tests and verify they pass.

### Task 4: Make macOS download routing explicit

**Files:**
- Modify: `electron/platform/provider-factory.ts`
- Modify: `electron/modules/download/download-types.ts`
- Modify: `electron/modules/download/download-engine.ts`
- Modify: `tests/unit/platform/provider-factory.spec.ts`
- Modify: `tests/unit/modules/download-engine.spec.ts`

**Interfaces:**
- The macOS factory returns a PhotoKit browsing provider plus a separate direct-backup agent; it must not silently send `downloadOriginal` to `NativeProvider`.
- `DownloadEngine` rejects a native-origin download port on macOS and delegates only through the direct agent when direct-backup mode is selected.

- [x] **Step 1: Write failing tests** proving macOS original download does not call the native addon and that agent mode is selected.
- [x] **Step 2: Run** the affected test files and verify failures.
- [x] **Step 3: Implement** minimal composition changes without changing PhotoKit browsing behavior.
- [x] **Step 4: Run** targeted tests and verify they pass.

### Task 5: Update user-visible configuration and documentation

**Files:**
- Modify: `src/views/settings-view.vue`
- Modify: `src/locales/zh-CN.ts`
- Modify: `src/locales/en-US.ts`
- Modify: `docs/详细功能设计文档.md`
- Test: `tests/e2e/settings-theme.spec.ts`

**Interfaces:**
- UI labels direct backup as advanced, shows target-volume and reserve-space behavior, and says authentication is performed by the external agent.

- [x] **Step 1: Write a failing E2E assertion** for the advanced direct-backup explanation.
- [x] **Step 2: Run** the E2E test and verify it fails.
- [x] **Step 3: Add** the minimal settings copy and documentation warning; do not add password inputs.
- [x] **Step 4: Run** E2E and unit tests and verify they pass.

### Task 6: Full verification

**Files:**
- Modify: `docs/superpowers/plans/2026-07-31-macos-direct-backup.md`

- [x] **Step 1: Run** `pnpm test`, `pnpm typecheck`, `pnpm lint`, and `pnpm build`.
- [x] **Step 2: Record** exact results in this plan and replace task checkboxes with completed markers only after evidence is available.

## Execution record — 2026-07-31

- TDD red/green evidence: command construction, unsafe-option rejection, reserve-space policy, changed-volume protection, low-space pause, original-volume recovery, IPC registration, SystemService device identity, NativeProvider direct-download rejection, and the settings E2E content assertion were all observed failing before their corresponding implementation and passing afterwards.
- Implementation adjustment: `icloudpd` performs whole-library incremental synchronization, so it is exposed as a separate direct-backup workflow rather than being incorrectly mapped to the existing selected-photo download queue.
- `NativeProvider.downloadOriginal` now returns `download:use_direct_backup`; PhotoKit remains available for browsing but cannot create an uncontrolled original-file cache through this application.
- Independent review fixes: missing agent executables now reject with a typed error; monitoring runs in the main process even when Settings is closed; waiting tasks can be explicitly stopped; stale child-process exit events cannot fail a resumed backup; application exit stops every agent.
- Fresh verification: `pnpm test` — 46 files / 388 tests passed; `pnpm typecheck` passed; `pnpm lint` passed; `pnpm build:vite` passed; `pnpm test:e2e --workers=1` completed successfully with 26 Electron fake-provider scenarios.
