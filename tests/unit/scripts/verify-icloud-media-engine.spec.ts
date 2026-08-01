import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, test } from 'vitest'

const projectRoot = resolve(__dirname, '../../..')

describe('embedded media engine release contract', () => {
  test('defines a standalone resource manifest without a host Python entrypoint', async () => {
    const manifestSource = await readFile(resolve(projectRoot, 'scripts/build-icloud-media-engine.mjs'), 'utf8')

    expect(manifestSource).toContain('pythonBundled: true')
    expect(manifestSource).toContain('engineSha256')
    expect(manifestSource).toContain('createHash')
    expect(manifestSource).not.toMatch(/entrypoint:\s*['"].*python3/i)
  })

  test('rejects an engine resource without its executable, notice, or valid checksum', async () => {
    const resources = await mkdtemp(join(tmpdir(), 'icloud-sync-engine-'))
    const engineDirectory = join(resources, 'embedded-media-engine')
    await mkdir(engineDirectory)
    await writeFile(join(engineDirectory, 'manifest.json'), JSON.stringify({
      platform: 'darwin-arm64',
      engineVersion: '0.1.0',
      engineSha256: '0'.repeat(64),
      pythonBundled: true,
      entrypoint: 'embedded-media-engine',
    }))

    const verifier = spawnSync('node', ['scripts/verify-icloud-media-engine.mjs', '--resources', resources], {
      cwd: projectRoot,
      encoding: 'utf8',
    })

    expect(verifier.status).not.toBe(0)
  })
})
