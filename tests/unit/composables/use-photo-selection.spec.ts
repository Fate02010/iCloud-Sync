import { describe, test, expect, beforeEach } from 'vitest'
import { ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { usePhotoSelection } from '@/composables/use-photo-selection'
import type { PhotoMetadata } from '@shared/ipc-types'

function makePhoto(overrides: Partial<PhotoMetadata> = {}): PhotoMetadata {
  return {
    id: 'p1',
    remoteId: 'r1',
    filename: 'photo.jpg',
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 1024,
    width: 100,
    height: 100,
    takenAt: '2024-01-01T00:00:00.000Z',
    downloaded: false,
    ...overrides,
  }
}

describe('usePhotoSelection', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  test('selectAll replaces selection with given ids', () => {
    const selection = usePhotoSelection(ref([]))
    selection.selectAll(['a', 'b', 'c'])
    expect([...selection.selectedIds.value]).toEqual(['a', 'b', 'c'])
  })

  test('invertSelection selects only currently unselected filtered IDs', () => {
    const selection = usePhotoSelection(ref([]))
    selection.selectAll(['a'])
    selection.invertSelection(['a', 'b'])
    expect([...selection.selectedIds.value]).toEqual(['b'])
  })

  test('clear empties the selection', () => {
    const selection = usePhotoSelection(ref([]))
    selection.selectAll(['a', 'b'])
    selection.clear()
    expect(selection.selectedIds.value.size).toBe(0)
  })

  test('getEstimatedSize sums fileSize of selected photos from current metadata', () => {
    const photos = ref<PhotoMetadata[]>([
      makePhoto({ id: 'a', fileSize: 1024 }),
      makePhoto({ id: 'b', fileSize: 2048 }),
      makePhoto({ id: 'c', fileSize: 4096 }),
    ])
    const selection = usePhotoSelection(photos)
    selection.selectAll(['a', 'c'])
    expect(selection.getEstimatedSize()).toBe(1024 + 4096)
  })

  test('toggleSelect toggles individual selection', () => {
    const selection = usePhotoSelection(ref([]))
    selection.toggleSelect('a')
    expect(selection.isSelected('a')).toBe(true)
    selection.toggleSelect('a')
    expect(selection.isSelected('a')).toBe(false)
  })

  test('selectedCount reflects current selection size', () => {
    const selection = usePhotoSelection(ref([]))
    expect(selection.selectedCount.value).toBe(0)
    selection.selectAll(['a', 'b'])
    expect(selection.selectedCount.value).toBe(2)
  })

  test('getSelectedPhotos returns only selected photo metadata', () => {
    const photos = ref<PhotoMetadata[]>([
      makePhoto({ id: 'a' }),
      makePhoto({ id: 'b' }),
      makePhoto({ id: 'c' }),
    ])
    const selection = usePhotoSelection(photos)
    selection.selectAll(['a', 'c'])
    const selected = selection.getSelectedPhotos()
    expect(selected.map((p) => p.id)).toEqual(['a', 'c'])
  })
})
