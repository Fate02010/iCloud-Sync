import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { arch, platform } from 'node:process'

const args = process.argv.slice(2)
const resourcesIndex = args.indexOf('--resources')
if (resourcesIndex < 0 || !args[resourcesIndex + 1]) {
  throw new Error('Usage: node scripts/verify-icloud-media-engine.mjs --resources <Electron Resources directory>')
}

const resourcesDirectory = resolve(args[resourcesIndex + 1])
const platformName = `${platform}-${arch === 'x64' ? 'x64' : 'arm64'}`
const engineDirectory = resolve(resourcesDirectory, 'embedded-media-engine', platformName)
const manifestPath = resolve(engineDirectory, 'manifest.json')
const noticePath = resolve(engineDirectory, 'third-party-notices/icloudpd-MIT.txt')

if (!existsSync(manifestPath)) throw new Error('Embedded engine manifest is missing.')
if (!existsSync(noticePath)) throw new Error('Embedded engine MIT notice is missing.')

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
if (!/^(darwin-arm64|darwin-x64|win32-x64)$/.test(manifest.platform)) {
  throw new Error('Embedded engine manifest platform is invalid.')
}
if (manifest.pythonBundled !== true || typeof manifest.entrypoint !== 'string' || /python/i.test(manifest.entrypoint)) {
  throw new Error('Embedded engine must use a bundled runtime executable.')
}
if (!/^[a-f0-9]{64}$/.test(manifest.engineSha256)) {
  throw new Error('Embedded engine manifest checksum is invalid.')
}

const executablePath = resolve(engineDirectory, manifest.entrypoint)
if (!existsSync(executablePath)) throw new Error('Embedded engine executable is missing.')
const checksum = createHash('sha256').update(readFileSync(executablePath)).digest('hex')
if (checksum !== manifest.engineSha256) throw new Error('Embedded engine executable checksum does not match.')

console.log(`Embedded media engine verified: ${manifest.platform}`)
