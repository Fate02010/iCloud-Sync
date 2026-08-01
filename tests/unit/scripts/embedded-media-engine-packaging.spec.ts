import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'

const projectRoot = resolve(__dirname, '../../..')

describe('embedded media engine packaging', () => {
  test('vendors a pinned MIT upstream source snapshot', () => {
    const upstreamNotice = readFileSync(
      resolve(projectRoot, 'vendor/icloud-media-engine/UPSTREAM.md'),
      'utf8',
    )

    expect(upstreamNotice).toContain('icloud-photos-downloader/icloud_photos_downloader')
    expect(upstreamNotice).toMatch(/commit: [0-9a-f]{40}/)
    expect(upstreamNotice).toContain('MIT License')
    expect(existsSync(resolve(projectRoot, 'vendor/icloud-media-engine/upstream/icloudpd/cli.py'))).toBe(true)
  })

  test('defines reproducible standalone runtime build commands for both desktop platforms', () => {
    const buildScript = readFileSync(
      resolve(projectRoot, 'scripts/build-icloud-media-engine.mjs'),
      'utf8',
    )

    expect(buildScript).toContain("'darwin'")
    expect(buildScript).toContain("'win32'")
    expect(buildScript).toContain('PyInstaller')
    expect(buildScript).toContain("'--onedir'")
    expect(buildScript).toContain('Python 3.10 through 3.13')
  })

  test('ships the packaged engine as an Electron extra resource', () => {
    const builderConfig = readFileSync(resolve(projectRoot, 'electron-builder.yml'), 'utf8')

    expect(builderConfig).toContain('build/embedded-media-engine')
    expect(builderConfig).toContain('embedded-media-engine')
  })
})
