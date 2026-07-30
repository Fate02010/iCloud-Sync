import { describe, test, expect } from 'vitest'
import {
  mapAssetRecord,
  mapAlbumRecord,
  mapAssetListResponse,
  mapAlbumListResponse,
  mapStorageResponse,
  mapAccountLoginResponse,
  mapErrorResponse,
} from '@electron/platform/web-record-mapper'
import type {
  RawAssetRecord,
  RawAlbumRecord,
  RawAssetListResponse,
  RawAlbumListResponse,
  RawStorageResponse,
  RawAccountLoginResponse,
  RawErrorBody,
} from '@electron/platform/web-record-mapper'

// 以下 fixture 使用假设的 CloudKit 响应结构。
// Apple CPLAsset / CPLAlbum 的真实字段名未公开，这里验证的是映射逻辑本身的正确性，
// 而非 Apple API 的准确性。详见 docs/provider-validation/web-provider-evidence.md。

const photoFixture: RawAssetRecord = {
  recordName: 'asset-1',
  fields: {
    filename: 'IMG_001.HEIC',
    fileType: 'photo',
    mimeType: 'image/heic',
    fileSize: 1024,
    width: 4032,
    height: 3024,
    takenAt: '2025-06-15T10:30:00Z',
    albumId: 'album-1',
  },
}

const videoFixture: RawAssetRecord = {
  recordName: 'asset-2',
  fields: {
    filename: 'MOV_001.MOV',
    fileType: 'video',
    mimeType: 'video/quicktime',
    fileSize: 2048,
    width: 1920,
    height: 1080,
    takenAt: '2025-06-16T12:00:00Z',
  },
}

describe('mapAssetRecord', () => {
  test('maps a CloudKit asset record to PhotoMetadata', () => {
    const result = mapAssetRecord(photoFixture)
    expect(result).toMatchObject({
      remoteId: 'asset-1',
      filename: 'IMG_001.HEIC',
      fileType: 'photo',
      mimeType: 'image/heic',
      fileSize: 1024,
      width: 4032,
      height: 3024,
      takenAt: '2025-06-15T10:30:00Z',
      albumId: 'album-1',
    })
    expect(result.id).toBe('asset-1')
    expect(result.downloaded).toBe(false)
    expect(result.localPath).toBeUndefined()
  })

  test('maps a video asset record', () => {
    const result = mapAssetRecord(videoFixture)
    expect(result.fileType).toBe('video')
    expect(result.mimeType).toBe('video/quicktime')
    expect(result.albumId).toBeUndefined()
  })

  test('throws on missing recordName', () => {
    expect(() => mapAssetRecord({ recordName: '', fields: {} })).toThrow(/recordName/)
  })

  test('provides safe defaults for missing optional fields', () => {
    const result = mapAssetRecord({ recordName: 'asset-3', fields: {} })
    expect(result.filename).toBe('asset-3')
    expect(result.fileType).toBe('photo')
    expect(result.mimeType).toBe('application/octet-stream')
    expect(result.fileSize).toBe(0)
    expect(result.width).toBe(0)
    expect(result.height).toBe(0)
    expect(result.takenAt).toBe('')
  })
})

describe('mapAlbumRecord', () => {
  test('maps an album record to Album', () => {
    const fixture: RawAlbumRecord = {
      recordName: 'album-1',
      fields: { name: 'Vacation', photoCount: 42, source: 'user' },
    }
    const result = mapAlbumRecord(fixture)
    expect(result).toMatchObject({
      remoteId: 'album-1',
      name: 'Vacation',
      photoCount: 42,
      source: 'user',
    })
    expect(result.id).toBe('album-1')
  })

  test('defaults photoCount to 0 when missing', () => {
    const result = mapAlbumRecord({ recordName: 'album-2', fields: { name: 'Empty' } })
    expect(result.photoCount).toBe(0)
  })

  test('defaults source to user when missing', () => {
    const result = mapAlbumRecord({ recordName: 'album-3', fields: { name: 'X' } })
    expect(result.source).toBe('user')
  })

  test('throws on missing recordName', () => {
    expect(() => mapAlbumRecord({ recordName: '', fields: {} })).toThrow(/recordName/)
  })
})

describe('mapAssetListResponse', () => {
  test('maps empty response to empty items', () => {
    const result = mapAssetListResponse({ records: [] })
    expect(result.items).toHaveLength(0)
    expect(result.continuationToken).toBeUndefined()
    expect(result.total).toBeUndefined()
  })

  test('maps paginated response with continuation token', () => {
    const raw: RawAssetListResponse = {
      records: [photoFixture],
      continuationToken: 'next-page-token',
      total: 100,
    }
    const result = mapAssetListResponse(raw)
    expect(result.items).toHaveLength(1)
    expect(result.continuationToken).toBe('next-page-token')
    expect(result.total).toBe(100)
  })

  test('maps multiple records preserving order', () => {
    const raw: RawAssetListResponse = {
      records: [photoFixture, videoFixture],
    }
    const result = mapAssetListResponse(raw)
    expect(result.items).toHaveLength(2)
    expect(result.items[0].remoteId).toBe('asset-1')
    expect(result.items[1].remoteId).toBe('asset-2')
  })
})

describe('mapAlbumListResponse', () => {
  test('maps empty album response', () => {
    const result = mapAlbumListResponse({ records: [] })
    expect(result).toHaveLength(0)
  })

  test('maps album list preserving order', () => {
    const raw: RawAlbumListResponse = {
      records: [
        { recordName: 'a1', fields: { name: 'A', photoCount: 5, source: 'user' } },
        { recordName: 'a2', fields: { name: 'B', photoCount: 0, source: 'smart' } },
      ],
    }
    const result = mapAlbumListResponse(raw)
    expect(result).toHaveLength(2)
    expect(result[0].name).toBe('A')
    expect(result[1].source).toBe('smart')
  })
})

describe('mapStorageResponse', () => {
  test('maps raw storage response to StorageInfo', () => {
    const raw: RawStorageResponse = {
      totalStorageBytes: 200_000_000_000,
      usedStorageBytes: 50_000_000_000,
      photosBytes: 30_000_000_000,
      videosBytes: 15_000_000_000,
      otherBytes: 5_000_000_000,
    }
    const result = mapStorageResponse(raw)
    expect(result.total).toBe(200_000_000_000)
    expect(result.used).toBe(50_000_000_000)
    expect(result.photos).toBe(30_000_000_000)
    expect(result.videos).toBe(15_000_000_000)
    expect(result.other).toBe(5_000_000_000)
    expect(result.free).toBe(150_000_000_000)
  })

  test('clamps free to 0 when used exceeds total', () => {
    const raw: RawStorageResponse = {
      totalStorageBytes: 100,
      usedStorageBytes: 150,
      photosBytes: 100,
      videosBytes: 50,
      otherBytes: 0,
    }
    const result = mapStorageResponse(raw)
    expect(result.free).toBe(0)
  })
})

describe('mapAccountLoginResponse', () => {
  test('extracts user info from accountLogin response', () => {
    const raw: RawAccountLoginResponse = {
      dsInfo: { dsId: '123456', icloudAppleId: 'user@icloud.example' },
      webservices: {
        ckdatabasews: { url: 'https://ckdatabasews.icloud.com' },
      },
    }
    const result = mapAccountLoginResponse(raw)
    expect(result.accountId).toBe('123456')
    expect(result.appleId).toBe('user@icloud.example')
    expect(result.displayName).toBe('user@icloud.example')
  })

  test('returns empty strings when dsInfo missing', () => {
    const result = mapAccountLoginResponse({})
    expect(result.accountId).toBe('')
    expect(result.appleId).toBe('')
    expect(result.displayName).toBe('')
  })
})

describe('mapErrorResponse', () => {
  test('maps 401 with invalid credentials to auth:invalid_credentials', () => {
    const raw: RawErrorBody = {
      httpStatus: 401,
      serverErrorCode: 'INVALID_CREDENTIALS',
      message: 'bad password',
    }
    const result = mapErrorResponse(raw)
    expect(result.code).toBe('auth:invalid_credentials')
  })

  test('maps 401 with security code error to auth:2fa_invalid', () => {
    const raw: RawErrorBody = {
      httpStatus: 401,
      serverErrorCode: 'SECURITY_CODE_INVALID',
      message: 'wrong code',
    }
    const result = mapErrorResponse(raw)
    expect(result.code).toBe('auth:2fa_invalid')
  })

  test('maps 401 generic to auth:token_expired', () => {
    const raw: RawErrorBody = { httpStatus: 401, message: 'expired' }
    const result = mapErrorResponse(raw)
    expect(result.code).toBe('auth:token_expired')
  })

  test('maps 423 to auth:account_locked', () => {
    const raw: RawErrorBody = { httpStatus: 423, message: 'locked' }
    const result = mapErrorResponse(raw)
    expect(result.code).toBe('auth:account_locked')
  })

  test('maps 429 to auth:2fa_locked', () => {
    const raw: RawErrorBody = { httpStatus: 429, message: 'rate limited' }
    const result = mapErrorResponse(raw)
    expect(result.code).toBe('auth:2fa_locked')
  })

  test('maps 5xx to auth:server_unavailable', () => {
    const raw: RawErrorBody = { httpStatus: 503, message: 'unavailable' }
    const result = mapErrorResponse(raw)
    expect(result.code).toBe('auth:server_unavailable')
  })

  test('maps 0 / network error to network:disconnected', () => {
    const raw: RawErrorBody = { httpStatus: 0, message: 'fetch failed' }
    const result = mapErrorResponse(raw)
    expect(result.code).toBe('network:disconnected')
  })

  test('maps timeout flag to network:timeout regardless of status', () => {
    const raw: RawErrorBody = { httpStatus: 0, isTimeout: true, message: 'timed out' }
    const result = mapErrorResponse(raw)
    expect(result.code).toBe('network:timeout')
  })

  test('returns message in result', () => {
    const raw: RawErrorBody = { httpStatus: 503, message: 'service down' }
    const result = mapErrorResponse(raw)
    expect(result.message).toContain('service down')
  })

  test('falls back to auth:server_unavailable for unknown server errors', () => {
    const raw: RawErrorBody = {
      httpStatus: 500,
      serverErrorCode: 'UNKNOWN_ERROR',
      message: 'unknown',
    }
    const result = mapErrorResponse(raw)
    expect(result.code).toBe('auth:server_unavailable')
  })

  test('maps 403 with locked server code to auth:account_locked', () => {
    const raw: RawErrorBody = {
      httpStatus: 403,
      serverErrorCode: 'ACCOUNT_LOCKED',
      message: 'account locked',
    }
    const result = mapErrorResponse(raw)
    expect(result.code).toBe('auth:account_locked')
  })
})
