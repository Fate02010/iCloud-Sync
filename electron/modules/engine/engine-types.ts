export interface CloudFilters {
  albumId?: string
  mediaType?: 'photo' | 'video'
  createdAfter?: string
  createdBefore?: string
}

export interface CloudMedia {
  id: string
  filename: string
  mediaType: 'photo' | 'video'
  createdAt: string
  fileSize: number
}

export interface CloudMediaPage {
  items: CloudMedia[]
  nextCursor?: string
}

export interface CloudAlbum {
  id: string
  name: string
  mediaCount: number
}

export type EmbeddedAuthorizationFailure =
  | 'authorization_failed'
  | 'credentials_rejected'
  | 'icloud_not_activated'
  | 'legacy_two_step'
  | 'network_unavailable'
  | 'region_mismatch'
  | 'service_unavailable'

export interface EmbeddedAuthorizationStatus {
  authenticated: boolean
  appleId?: string
  displayName?: string
  lastFailure?: EmbeddedAuthorizationFailure
}

export interface EmbeddedEngineClient {
  authorize(): Promise<{ authorizationUrl: string }>
  authorizationStatus(): Promise<EmbeddedAuthorizationStatus>
  logout(): Promise<void>
  listMedia(input: { cursor?: string; limit: number; filters: CloudFilters }): Promise<CloudMediaPage>
  countMedia(filters: CloudFilters): Promise<number>
  listAlbums(): Promise<CloudAlbum[]>
  thumbnail(mediaId: string, size: 256 | 512): Promise<Buffer>
  original(mediaId: string): Promise<NodeJS.ReadableStream>
}

export interface EmbeddedEngineReady {
  port: number
}
