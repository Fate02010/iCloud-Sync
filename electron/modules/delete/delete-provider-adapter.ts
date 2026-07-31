import type { DeleteItemResult } from './delete-types'

export interface AggregateDeleteProvider {
  deletePhotos(photoIds: string[]): Promise<{ deleted: number; failed: number }>
}

/**
 * Aggregate provider responses cannot identify which item succeeded. Deleting one
 * item at a time keeps local remote_deleted markers strictly evidence-based.
 */
export async function deletePhotosIndividually(
  provider: AggregateDeleteProvider,
  photoIds: string[],
): Promise<DeleteItemResult[]> {
  const results: DeleteItemResult[] = []
  for (const fileId of photoIds) {
    try {
      const result = await provider.deletePhotos([fileId])
      results.push(
        result.deleted === 1 && result.failed === 0
          ? { fileId, success: true }
          : { fileId, success: false, error: 'delete:provider_failed' },
      )
    } catch {
      results.push({ fileId, success: false, error: 'delete:provider_failed' })
    }
  }
  return results
}
