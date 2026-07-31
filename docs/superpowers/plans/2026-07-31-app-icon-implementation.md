# iCloud Sync App Icon Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create and package a macOS-style iCloud Sync application icon for macOS and Windows builds.

**Architecture:** Generate one 1024×1024 raster master, retain it as the editable project source, then derive each platform container from standard square PNG representations. `electron-builder.yml` already resolves `build/icon.icns` and `build/icon.ico`, so no build configuration change is required.

**Tech Stack:** Built-in image generation, PNG, macOS `sips` and `iconutil`, Python Pillow, electron-builder.

## Global Constraints

- No text, watermark, Apple logo, or copied third-party brand mark in the artwork.
- Preserve the approved cloud, photo-frame, downward-sync-arrow and ice-blue glass visual language.
- Do not overwrite an existing icon; the current repository has no `build/icon.*` asset.
- Generate both `build/icon.icns` and `build/icon.ico` because the build configuration references them directly.

---

### Task 1: Generate and preserve the master artwork

**Files:**
- Create: `build/icon-source.png`

**Interfaces:**
- Produces: 1024×1024 opaque PNG master used as the only source for all platform icon representations.

- [x] **Step 1: Generate the approved artwork**

Use the built-in image generator with this prompt:

```text
Use case: logo-brand
Asset type: desktop application icon master, 1024 by 1024 pixels
Primary request: Create an original premium macOS application icon for "iCloud Sync", expressing photo and video synchronization from cloud to local storage.
Subject: a white rounded cloud containing a minimal photo frame and a short downward sync arrow.
Style/medium: Apple-system-inspired glassmorphism, polished 3D icon rendering, not a copied Apple icon.
Composition/framing: centered symbol with generous breathing room, no text.
Lighting/mood: soft top-left highlight, subtle inner glow, soft ambient shadow.
Color palette: ice blue, pale cyan, cool white, restrained deep navy accents.
Constraints: rounded-square app icon, crisp at small sizes, opaque background, no Apple logo, no watermark, no lettering, no orbital/atom motif.
```

- [x] **Step 2: Inspect the generated master**

Verify visually that the cloud, photo frame and downward arrow are recognizable at 64×64; reject any output with words, a logo, low contrast, or unnecessary detailed scenery.

- [x] **Step 3: Save the selected image**

Copy the selected generation result to `build/icon-source.png` without overwriting a pre-existing asset.

- [x] **Step 4: Commit the source artwork**

```bash
git add build/icon-source.png
git commit -m "feat: add iCloud Sync icon artwork"
```

### Task 2: Derive the platform icon containers

**Files:**
- Create: `build/icon.icns`
- Create: `build/icon.ico`
- Uses: `build/icon-source.png`

**Interfaces:**
- Consumes: 1024×1024 PNG master.
- Produces: valid macOS ICNS and Windows ICO files referenced by electron-builder.

- [x] **Step 1: Create standard macOS PNG representations**

```bash
mkdir -p /tmp/icloud-sync-icon.iconset
sips -z 16 16 build/icon-source.png --out /tmp/icloud-sync-icon.iconset/icon_16x16.png
sips -z 32 32 build/icon-source.png --out /tmp/icloud-sync-icon.iconset/icon_16x16@2x.png
sips -z 32 32 build/icon-source.png --out /tmp/icloud-sync-icon.iconset/icon_32x32.png
sips -z 64 64 build/icon-source.png --out /tmp/icloud-sync-icon.iconset/icon_32x32@2x.png
sips -z 128 128 build/icon-source.png --out /tmp/icloud-sync-icon.iconset/icon_128x128.png
sips -z 256 256 build/icon-source.png --out /tmp/icloud-sync-icon.iconset/icon_128x128@2x.png
sips -z 256 256 build/icon-source.png --out /tmp/icloud-sync-icon.iconset/icon_256x256.png
sips -z 512 512 build/icon-source.png --out /tmp/icloud-sync-icon.iconset/icon_256x256@2x.png
sips -z 512 512 build/icon-source.png --out /tmp/icloud-sync-icon.iconset/icon_512x512.png
sips -z 1024 1024 build/icon-source.png --out /tmp/icloud-sync-icon.iconset/icon_512x512@2x.png
iconutil -c icns /tmp/icloud-sync-icon.iconset -o build/icon.icns
```

- [x] **Step 2: Generate the Windows ICO from the same master**

```bash
python3 - <<'PY'
from PIL import Image

source = Image.open('build/icon-source.png').convert('RGBA')
source.save('build/icon.ico', format='ICO', sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
PY
```

- [x] **Step 3: Validate file formats and intended sizes**

```bash
file build/icon-source.png build/icon.icns build/icon.ico
iconutil -c iconset build/icon.icns -o /tmp/icloud-sync-icon-verify.iconset
python3 - <<'PY'
from PIL import Image

icon = Image.open('build/icon.ico')
assert (256, 256) in icon.ico.sizes()
PY
```

- [x] **Step 4: Commit platform assets**

```bash
git add build/icon.icns build/icon.ico
git commit -m "feat: add application icon assets"
```

### Task 3: Validate packaging consumption

**Files:**
- Read: `electron-builder.yml`
- Uses: `build/icon.icns`, `build/icon.ico`

**Interfaces:**
- Consumes: the generated files at the existing `mac.icon` and `win.icon` paths.
- Produces: a successful macOS package build that resolves the ICNS asset.

- [x] **Step 1: Confirm configured paths match the generated assets**

```bash
rg -n "icon: build/icon\.(icns|ico)" electron-builder.yml
test -s build/icon.icns
test -s build/icon.ico
```

- [x] **Step 2: Build the current platform package**

```bash
pnpm build
```

Expected: macOS arm64 package completes without a missing-icon warning. The separate Developer ID signing warning remains out of scope.

- [x] **Step 3: Commit the final verified state if build-related files changed**

```bash
git status --short
```

Expected: no generated build output is staged; only the three source icon assets belong in Git.

## Execution Note

On this macOS environment, `iconutil` rejected both the generated iconset and a control iconset extracted from a system ICNS file. The final `build/icon.icns` and `build/icon.ico` were therefore written with Pillow from the same 1024×1024 RGBA master, then validated by `file`, Pillow readback and a successful `pnpm build`. The packaged application contains `Contents/Resources/icon.icns`.
