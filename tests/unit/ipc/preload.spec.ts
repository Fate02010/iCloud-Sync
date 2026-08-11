import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const source = readFileSync(join(process.cwd(), 'electron/preload.ts'), 'utf8')

describe('local media preload contract', () => {
  test('exposes the backup summary through the typed sync channel', () => {
    expect(source).toContain('summary: () => ipcRenderer.invoke(IPC_CHANNELS.SYNC_SUMMARY)')
  })

  test('exposes an explicit full cloud catalog refresh', () => {
    expect(source).toContain('refresh: () => ipcRenderer.invoke(IPC_CHANNELS.PHOTO_REFRESH)')
  })

  test('exposes every typed local media operation through declared channels', () => {
    for (const method of ['list', 'summary', 'scan', 'redownload', 'clearRecords', 'trash', 'deleteBoth', 'showInFolder', 'capabilities']) {
      expect(source).toContain(`${method}:`)
    }
    for (const channel of [
      'LOCAL_MEDIA_LIST', 'LOCAL_MEDIA_SUMMARY', 'LOCAL_MEDIA_SCAN', 'LOCAL_MEDIA_REDOWNLOAD',
      'LOCAL_MEDIA_CLEAR_RECORDS', 'LOCAL_MEDIA_TRASH', 'LOCAL_MEDIA_DELETE_BOTH',
      'LOCAL_MEDIA_SHOW_IN_FOLDER', 'LOCAL_MEDIA_CAPABILITIES',
    ]) {
      expect(source).toContain(`IPC_CHANNELS.${channel}`)
    }
  })

  test('does not expose file paths, filesystem objects, providers, or delete managers', () => {
    const localMediaBlock = source.match(/localMedia:\s*\{([\s\S]*?)\n\s{2}\},\n\s{2}system:/)?.[1] ?? ''
    expect(localMediaBlock).not.toMatch(/localPath|path|shell|provider|deleteManager|accountId/)
  })
})
