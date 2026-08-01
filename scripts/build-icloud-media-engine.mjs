import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { arch, platform } from 'node:process'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const supportedPlatforms = new Set(['darwin', 'win32'])
const targetPlatform = process.argv[2] ?? platform

if (!supportedPlatforms.has(targetPlatform)) throw new Error('Embedded media engine supports darwin and win32 builds only.')
if (targetPlatform !== platform) throw new Error('Build each standalone engine on its native release platform.')

const projectRoot = resolve(import.meta.dirname, '..')
const engineRoot = resolve(projectRoot, 'vendor/icloud-media-engine')
let venvRoot = resolve(projectRoot, '.embedded-media-engine-venv')
const platformName = `${targetPlatform}-${arch === 'x64' ? 'x64' : 'arm64'}`
const outputDirectory = resolve(projectRoot, 'build/embedded-media-engine')
const platformDirectory = resolve(outputDirectory, platformName)
let python = process.env.PYTHON ?? ''

function run(command, arguments_) {
  const result = spawnSync(command, arguments_, { cwd: projectRoot, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} ${arguments_.join(' ')} failed.`)
}

function supportsBuildPython(candidate) {
  const result = spawnSync(candidate, ['-c', 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")'], { encoding: 'utf8' })
  if (result.status !== 0) return false
  const [major, minor] = result.stdout.trim().split('.').map(Number)
  return major === 3 && minor >= 10 && minor < 14
}

function venvPython() {
  return targetPlatform === 'win32' ? resolve(venvRoot, 'Scripts/python.exe') : resolve(venvRoot, 'bin/python')
}

if (!python) python = ['python3.13', 'python3.12', 'python3.11', 'python3.10', 'python3'].find(supportsBuildPython) ?? ''
if (!python || !supportsBuildPython(python)) throw new Error('Python 3.10 through 3.13 is required to build the embedded media engine.')
venvRoot = resolve(projectRoot, `.embedded-media-engine-venv-${python.replace(/[^a-zA-Z0-9]/g, '-')}`)
run(python, ['-m', 'venv', venvRoot])
run(venvPython(), ['-m', 'pip', 'install', '--upgrade', 'pip>=25.1'])
run(venvPython(), ['-m', 'pip', 'install', '-e', engineRoot, 'PyInstaller==6.14.0'])

await rm(platformDirectory, { recursive: true, force: true })
await mkdir(platformDirectory, { recursive: true })
const separator = targetPlatform === 'win32' ? ';' : ':'
const staticDirectory = resolve(engineRoot, 'upstream/icloudpd/server/static')
const templateDirectory = resolve(engineRoot, 'upstream/icloudpd/server/templates')
if (!existsSync(staticDirectory) || !existsSync(templateDirectory)) throw new Error('Vendored icloudpd web assets are missing.')

const executableName = targetPlatform === 'win32' ? 'embedded-media-engine.exe' : 'embedded-media-engine'
run(venvPython(), [
  '-m', 'PyInstaller', '--noconfirm', '--clean', '--onedir', '--name', 'embedded-media-engine',
  '--distpath', platformDirectory, '--workpath', resolve(projectRoot, '.embedded-media-engine-work'),
  '--specpath', resolve(projectRoot, '.embedded-media-engine-spec'), '--paths', resolve(engineRoot), '--paths', resolve(engineRoot, 'upstream'),
  '--collect-all', 'keyrings.alt', '--copy-metadata', 'keyrings.alt', '--hidden-import', 'pkgutil',
  '--add-data', `${staticDirectory}${separator}static`, '--add-data', `${templateDirectory}${separator}templates`,
  resolve(engineRoot, 'engine/main.py'),
])

const executableDirectory = resolve(platformDirectory, 'embedded-media-engine')
const executablePath = resolve(executableDirectory, executableName)
const engineSha256 = createHash('sha256').update(await readFile(executablePath)).digest('hex')
const noticeDirectory = resolve(platformDirectory, 'third-party-notices')
await mkdir(noticeDirectory, { recursive: true })
await copyFile(resolve(projectRoot, 'docs/third-party-notices/icloudpd-MIT.txt'), resolve(noticeDirectory, 'icloudpd-MIT.txt'))
await writeFile(resolve(platformDirectory, 'manifest.json'), JSON.stringify({
  platform: platformName,
  engineVersion: '0.1.0',
  engineSha256,
  pythonBundled: true,
  entrypoint: `embedded-media-engine/${executableName}`,
}, null, 2))
