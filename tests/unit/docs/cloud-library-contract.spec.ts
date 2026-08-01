import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'

const designPath = resolve(process.cwd(), 'docs/详细功能设计文档.md')

describe('cloud library product contract', () => {
  test('defines embedded cloud previews and all download modes', () => {
    const design = readFileSync(designPath, 'utf8')

    expect(design).toContain('云端图库')
    expect(design).toContain('下载所选')
    expect(design).toContain('全量同步')
    expect(design).toContain('持续增量同步')
    expect(design).toContain('用户无需安装 Python')
    expect(design).not.toContain('用户自行授权的 `icloudpd` 下载代理')
  })
})
