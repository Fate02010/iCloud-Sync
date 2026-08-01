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

export interface EmbeddedEngineClient {
  authorize(): Promise<{ authorizationUrl: string }>
  authorizationStatus(): Promise<{ authenticated: boolean; appleId?: string; displayName?: string }>
  listMedia(input: { cursor?: string; limit: number; filters: CloudFilters }): Promise<CloudMediaPage>
  listAlbums(): Promise<CloudAlbum[]>
  thumbnail(mediaId: string, size: 256 | 512): Promise<Buffer>
  original(mediaId: string): Promise<Buffer>
}

export interface EmbeddedEngineReady {
  port: number
}
