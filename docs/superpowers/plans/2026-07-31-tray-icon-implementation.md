# iCloud Sync Tray Icon Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Provide visible, platform-appropriate tray icons and preserve the existing hide-to-tray and explicit-quit behavior in packaged applications.

**Architecture:** Store two source PNG assets in `build/`, copy them into the packaged app with electron-builder `extraResources`, and resolve the correct resource path through a pure utility. The main process creates its `Tray` with the selected image; macOS marks only the monochrome image as a template image.

**Tech Stack:** TypeScript, Electron `nativeImage` and `Tray`, SVG source artwork, PNG, electron-builder, Vitest.

## Global Constraints

- macOS uses a monochrome transparent template image; Windows and other platforms use the colored image.
- Tray images must be present in both development and packaged paths.
- Existing close-to-hide, tray-click restore and explicit quit behavior must remain unchanged.
- No text, Apple logo, watermark, credentials or remote resources.

---

### Task 1: Add source tray assets and packaged-resource mapping

**Files:**
- Create: `build/tray-template.png`
- Create: `build/tray.png`
- Modify: `electron-builder.yml`

**Interfaces:**
- Produces: `tray-template.png` and `tray.png` available under `process.resourcesPath` in packaged builds.

- [x] **Step 1: Create the macOS template source artwork**

Create a transparent SVG containing only a black cloud outline and down arrow; rasterize it to `build/tray-template.png` at 36×36 using `sips`. The artwork must have no background and no color other than black.

- [x] **Step 2: Create the colored cross-platform source artwork**

Create a transparent SVG with the same cloud and arrow silhouette using ice-blue fill and white arrow; rasterize it to `build/tray.png` at 32×32 using `sips`.

- [x] **Step 3: Add both files to packaged resources**

Add this exact configuration to `electron-builder.yml`:

```yaml
extraResources:
  - from: build/tray-template.png
    to: tray-template.png
  - from: build/tray.png
    to: tray.png
```

- [x] **Step 4: Verify the assets are valid PNG files**

```bash
file build/tray-template.png build/tray.png
sips -g pixelWidth -g pixelHeight -g hasAlpha build/tray-template.png build/tray.png
```

Expected: template image is 36×36 with alpha; colored image is 32×32 with alpha.

- [x] **Step 5: Commit the assets and builder configuration**

```bash
git add build/tray-template.png build/tray.png electron-builder.yml
git commit -m "feat: add packaged tray icon assets"
```

### Task 2: Resolve and apply the platform-specific tray image

**Files:**
- Create: `electron/utils/tray-icon.ts`
- Create: `tests/unit/utils/tray-icon.spec.ts`
- Modify: `electron/main.ts`

**Interfaces:**
- Produces: `trayIconFileFor(platform: NodeJS.Platform): 'tray-template.png' | 'tray.png'`.
- Produces: `resolveTrayIconPath(options: TrayIconPathOptions): string`.

- [x] **Step 1: Write failing pure-utility tests**

```ts
expect(trayIconFileFor('darwin')).toBe('tray-template.png')
expect(trayIconFileFor('win32')).toBe('tray.png')
expect(resolveTrayIconPath({
  platform: 'darwin', isPackaged: true, resourcesPath: '/app/Resources', devRoot: '/project',
})).toBe('/app/Resources/tray-template.png')
```

- [x] **Step 2: Run the test and verify it fails**

```bash
pnpm test -- tests/unit/utils/tray-icon.spec.ts
```

Expected: FAIL because `@electron/utils/tray-icon` does not exist.

- [x] **Step 3: Implement the pure path resolver**

```ts
export interface TrayIconPathOptions {
  platform: NodeJS.Platform
  isPackaged: boolean
  resourcesPath: string
  devRoot: string
}

export function trayIconFileFor(platform: NodeJS.Platform): 'tray-template.png' | 'tray.png' {
  return platform === 'darwin' ? 'tray-template.png' : 'tray.png'
}
```

Resolve packaged paths from `resourcesPath`; resolve development paths from `join(devRoot, 'build', trayIconFileFor(platform))`.

- [x] **Step 4: Apply the resolved image in the main process**

Replace `new Tray(nativeImage.createEmpty())` with an image from `nativeImage.createFromPath`. Call `image.setTemplateImage(true)` only when `process.platform === 'darwin'`, then pass it to `new Tray(image)`. Use `join(__dirname, '..')` as `devRoot` and `process.resourcesPath` as the packaged resources path.

- [x] **Step 5: Run focused tests and type checking**

```bash
pnpm test -- tests/unit/utils/tray-icon.spec.ts tests/unit/modules/tray-manager.spec.ts
pnpm typecheck
```

Expected: all pass; existing tray interaction tests remain green.

- [x] **Step 6: Commit the integration**

```bash
git add electron/utils/tray-icon.ts tests/unit/utils/tray-icon.spec.ts electron/main.ts
git commit -m "fix: show platform tray icon"
```

### Task 3: Verify packaged consumption

**Files:**
- Read: `out/mac-arm64/iCloud Sync.app/Contents/Resources/tray-template.png`
- Read: `out/mac-arm64/iCloud Sync.app/Contents/Resources/tray.png`

**Interfaces:**
- Consumes: the resources copied by electron-builder and main-process resolver.
- Produces: a macOS package containing both tray images.

- [x] **Step 1: Build the macOS package**

```bash
pnpm build
```

- [x] **Step 2: Verify both packaged files**

```bash
file "out/mac-arm64/iCloud Sync.app/Contents/Resources/tray-template.png"
file "out/mac-arm64/iCloud Sync.app/Contents/Resources/tray.png"
```

Expected: both files are PNG images in the package resources directory.

- [x] **Step 3: Run the complete unit suite**

```bash
pnpm test
```

Expected: zero failures.

## Execution Notes

- `sips` cannot rasterize SVG files in this environment. The final transparent PNGs were rendered from the committed SVG sources with macOS AppKit/Core Graphics, then checked for dimensions and alpha channels.
