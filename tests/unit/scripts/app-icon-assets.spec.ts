import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

const root = process.cwd()
const read = (path: string) => readFileSync(join(root, path))

describe('application icon assets', () => {
  test('keeps the selected prototype SVG as the source asset', () => {
    const source = read('build/icon-source.svg').toString('utf8')
    expect(source).toContain('viewBox="0 0 256 256"')
    expect(source).toContain('id="iBg"')
    expect(source).toContain('id="cCloud"')
    expect(source).toContain('x="82" y="182" width="92" height="22"')
  })

  test('exports the required platform formats and sidebar mark', () => {
    const png = read('build/icon-source.png')
    const mark = read('src/assets/app-mark.png')
    const icns = read('build/icon.icns')
    const ico = read('build/icon.ico')

    expect(png.readUInt32BE(16)).toBe(1024)
    expect(png.readUInt32BE(20)).toBe(1024)
    expect(mark.readUInt32BE(16)).toBe(64)
    expect(mark.readUInt32BE(20)).toBe(64)
    expect(icns.subarray(0, 4).toString('ascii')).toBe('icns')
    expect(ico.readUInt16LE(0)).toBe(0)
    expect(ico.readUInt16LE(2)).toBe(1)
  })
})
