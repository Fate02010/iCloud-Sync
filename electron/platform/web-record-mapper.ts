import type {
  PhotoMetadata,
  Album,
  StorageInfo,
} from '@shared/ipc-types'

/**
 * 假设的 CloudKit / iCloud Web API 原始记录结构。
 *
 * 重要：Apple CPLAsset / CPLAlbum / storageUsageInfo 的真实响应字段名未公开，
 * 以下类型是基于 CloudKit Web Services 通用约定构造的假设契约。
 * 真实响应需要一个适配层（未实现、未验证）。
 * 详见 docs/provider-validation/web-provider-evidence.md。
 */

export interface RawAssetFields {
  filename?: string
  fileType?: 'photo' | 'video'
  mimeType?: string
  fileSize?: number
  width?: number
  height?: number
  takenAt?: string
  albumId?: string
}

export interface RawAssetRecord {
  recordName: string
  fields: RawAssetFields
}

export interface RawAlbumFields {
  name?: string
  photoCount?: number
  source?: 'user' | 'smart'
}

export interface RawAlbumRecord {
  recordName: string
  fields: RawAlbumFields
}

export interface RawAssetListResponse {
  records: RawAssetRecord[]
  continuationToken?: string
  total?: number
}

export interface RawAlbumListResponse {
  records: RawAlbumRecord[]
  continuationToken?: string
}

export interface RawStorageResponse {
  totalStorageBytes: number
  usedStorageBytes: number
  photosBytes: number
  videosBytes: number
  otherBytes: number
}

export interface RawAccountLoginResponse {
  dsInfo?: {
    dsId?: string | number
    icloudAppleId?: string
  }
  webservices?: {
    ckdatabasews?: { url: string }
  }
}

export interface RawErrorBody {
  httpStatus: number
  serverErrorCode?: string
  message?: string
  isTimeout?: boolean
}

export interface MappedAssetList {
  items: PhotoMetadata[]
  continuationToken?: string
  total?: number
}

export interface MappedAccountLogin {
  accountId: string
  appleId: string
  displayName: string
  ckdatabasewsUrl?: string
}

/** 将单个 CPLAsset 记录映射为 PhotoMetadata。缺失字段使用安全默认值。 */
export function mapAssetRecord(raw: RawAssetRecord): PhotoMetadata {
  if (!raw.recordName) {
    throw new Error('mapAssetRecord: recordName is required')
  }
  const f = raw.fields
  return {
    id: raw.recordName,
    remoteId: raw.recordName,
    filename: f.filename ?? raw.recordName,
    fileType: f.fileType ?? 'photo',
    mimeType: f.mimeType ?? 'application/octet-stream',
    fileSize: f.fileSize ?? 0,
    width: f.width ?? 0,
    height: f.height ?? 0,
    takenAt: f.takenAt ?? '',
    albumId: f.albumId,
    downloaded: false,
  }
}

/** 将单个 CPLAlbum 记录映射为 Album。缺失字段使用安全默认值。 */
export function mapAlbumRecord(raw: RawAlbumRecord): Album {
  if (!raw.recordName) {
    throw new Error('mapAlbumRecord: recordName is required')
  }
  const f = raw.fields
  return {
    id: raw.recordName,
    remoteId: raw.recordName,
    name: f.name ?? 'Untitled',
    photoCount: f.photoCount ?? 0,
    source: f.source ?? 'user',
  }
}

/** 将 asset 列表响应映射为 items + 分页信息。空响应返回空数组。 */
export function mapAssetListResponse(raw: RawAssetListResponse): MappedAssetList {
  const items = (raw.records ?? []).map(mapAssetRecord)
  return {
    items,
    continuationToken: raw.continuationToken,
    total: raw.total,
  }
}

/** 将 album 列表响应映射为 Album[]。空响应返回空数组。 */
export function mapAlbumListResponse(raw: RawAlbumListResponse): Album[] {
  return (raw.records ?? []).map(mapAlbumRecord)
}

/** 将 storageUsageInfo 响应映射为 StorageInfo。free 不会为负。 */
export function mapStorageResponse(raw: RawStorageResponse): StorageInfo {
  const total = raw.totalStorageBytes ?? 0
  const used = raw.usedStorageBytes ?? 0
  return {
    total,
    used,
    photos: raw.photosBytes ?? 0,
    videos: raw.videosBytes ?? 0,
    other: raw.otherBytes ?? 0,
    free: Math.max(0, total - used),
  }
}

/** 从 accountLogin 响应提取用户信息与 CloudKit 数据库 URL。 */
export function mapAccountLoginResponse(raw: RawAccountLoginResponse): MappedAccountLogin {
  const ds = raw.dsInfo
  return {
    accountId: ds?.dsId != null ? String(ds.dsId) : '',
    appleId: ds?.icloudAppleId ?? '',
    displayName: ds?.icloudAppleId ?? '',
    ckdatabasewsUrl: raw.webservices?.ckdatabasews?.url,
  }
}

/**
 * 将 HTTP / Apple 错误映射到 §14 错误码体系。
 *
 * 优先级：timeout > network > 401(凭据/2FA/token) > 403/423(锁定) > 429(限流) > 5xx > 兜底。
 */
export function mapErrorResponse(raw: RawErrorBody): { code: string; message: string } {
  const message = raw.message ?? ''
  if (raw.isTimeout) {
    return { code: 'network:timeout', message }
  }
  if (raw.httpStatus === 0) {
    return { code: 'network:disconnected', message }
  }
  const serverCode = (raw.serverErrorCode ?? '').toUpperCase()
  if (raw.httpStatus === 401) {
    if (/INVALID_CREDENTIALS|BAD_PASSWORD|WRONG_PASSWORD/.test(serverCode)) {
      return { code: 'auth:invalid_credentials', message }
    }
    if (/SECURITY_CODE|2FA|VERIFICATION_CODE|SECOND_FACTOR/.test(serverCode)) {
      return { code: 'auth:2fa_invalid', message }
    }
    return { code: 'auth:token_expired', message }
  }
  if (raw.httpStatus === 403) {
    if (/LOCKED|ACCOUNT_LOCKED/.test(serverCode)) {
      return { code: 'auth:account_locked', message }
    }
    return { code: 'auth:token_expired', message }
  }
  if (raw.httpStatus === 423) {
    return { code: 'auth:account_locked', message }
  }
  if (raw.httpStatus === 429) {
    return { code: 'auth:2fa_locked', message }
  }
  return { code: 'auth:server_unavailable', message }
}
