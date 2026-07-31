import { describe, expect, test } from 'vitest'
import {
  DownloadTargetPolicyError,
  assertEnoughSpace,
  assertMatchingVolume,
  calculateReserveBytes,
} from '@electron/modules/system/download-target-policy'

const GIB = 1024 ** 3

describe('calculateReserveBytes', () => {
  test('uses a 2 GiB minimum on small volumes', () => {
    expect(calculateReserveBytes(10 * GIB)).toBe(2 * GIB)
  })

  test('uses five percent on normal volumes', () => {
    expect(calculateReserveBytes(200 * GIB)).toBe(10 * GIB)
  })

  test('caps the reserve at 20 GiB on large volumes', () => {
    expect(calculateReserveBytes(1000 * GIB)).toBe(20 * GIB)
  })
})

describe('target safety assertions', () => {
  test('rejects a planned download that consumes the reserved free space', () => {
    expect(() => assertEnoughSpace(11 * GIB, 10 * GIB, 100 * GIB)).toThrow(
      DownloadTargetPolicyError,
    )
  })

  test('allows a planned download that preserves the reserve', () => {
    expect(() => assertEnoughSpace(16 * GIB, 10 * GIB, 100 * GIB)).not.toThrow()
  })

  test('rejects a different external volume', () => {
    expect(() => assertMatchingVolume('16777232', '16777233')).toThrow(
      'download target volume changed',
    )
  })
})
