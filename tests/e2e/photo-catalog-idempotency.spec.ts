import { expect, test } from '@playwright/test'
import { launchFakeApp, loginViaUI, TEST_APPLE_ID, TEST_PASSWORD } from '../fixtures/fake-provider-data'

test('keeps one photo card per remote identity across duplicate page boundaries and refresh', async () => {
  const handle = await launchFakeApp({ authMode: 'immediate', catalogDuplicates: true })
  try {
    const { page } = handle
    await page.evaluate(() => {
      const target = window as unknown as {
        catalogEvents?: CatalogEvent[]
        electronEvents: { on: (channel: string, callback: (payload: { catalog: CatalogEvent }) => void) => void }
      }
      target.catalogEvents = []
      target.electronEvents.on('photo:catalog-progress', payload => target.catalogEvents?.push({
        status: payload.catalog.status,
        indexedCount: payload.catalog.indexedCount,
        scanId: payload.catalog.scanId,
      }))
    })
    await loginViaUI(page, TEST_APPLE_ID, TEST_PASSWORD)

    await expect(page.locator('[data-photo-remote-id]')).toHaveCount(20)
    await expect.poll(() => catalogEvents(page)).toContainEqual(expect.objectContaining({ status: 'complete', indexedCount: 25 }))
    const initialScanId = (await catalogEvents(page)).find(event => event.status === 'complete')?.scanId
    expect(initialScanId).toEqual(expect.any(String))
    await expect(page.getByTestId('load-more')).toBeVisible()
    await page.evaluate(() => { (window as unknown as { catalogEvents: unknown[] }).catalogEvents = [] })

    await page.getByTestId('refresh-photos').click()
    await expect.poll(() => catalogEvents(page)).toContainEqual(expect.objectContaining({ status: 'scanning', indexedCount: 20 }))
    await expect(page.getByTestId('catalog-progress')).toBeVisible()
    await expect(page.getByTestId('load-more')).toBeVisible()
    await page.getByTestId('load-more').click()
    await expect(page.locator('[data-photo-remote-id]')).toHaveCount(20)
    const staleCursorIdentities = await remoteIdentities(page)
    expect(new Set(staleCursorIdentities).size).toBe(staleCursorIdentities.length)

    await expect.poll(() => catalogEvents(page)).toContainEqual(expect.objectContaining({ status: 'complete', indexedCount: 25 }))
    const refreshedScanId = (await catalogEvents(page)).find(event => event.status === 'complete')?.scanId
    expect(refreshedScanId).toEqual(expect.any(String))
    expect(refreshedScanId).not.toBe(initialScanId)
    await expect(page.getByTestId('catalog-progress')).toBeHidden()
    await expect(page.getByTestId('load-more')).toBeVisible()
    await page.getByTestId('load-more').click()
    await expect(page.locator('[data-photo-remote-id]')).toHaveCount(25)

    const identities = await remoteIdentities(page)
    expect(new Set(identities).size).toBe(identities.length)
  } finally {
    await handle.cleanup()
  }
})

interface CatalogEvent {
  status: string
  indexedCount: number
  scanId?: string
}

async function catalogEvents(page: import('@playwright/test').Page): Promise<CatalogEvent[]> {
  return await page.evaluate(() => (window as unknown as {
    catalogEvents?: CatalogEvent[]
  }).catalogEvents ?? [])
}

async function remoteIdentities(page: import('@playwright/test').Page): Promise<Array<string | null>> {
  return await page.locator('[data-photo-remote-id]').evaluateAll(elements =>
    elements.map(element => element.getAttribute('data-photo-remote-id')),
  )
}
