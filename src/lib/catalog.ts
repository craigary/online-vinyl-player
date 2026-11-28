import rawCatalog from '#/data/catalog.json'

export interface CatalogArtist {
  name: string
  slug: string
  bio?: string
}

export interface AlbumCover {
  key: string
  ogKey: string
}

export interface AlbumTheme {
  dominant: string
  accent: string
  isDark: boolean
}

export interface AlbumVinyl {
  variant: string
  discColor: string
}

export interface Track {
  id: string
  trackNumber: number
  discNumber: number
  side: string
  title: string
  duration: number
  audioKey: string
  lyricsKey: string | null
}

export interface Album {
  slug: string
  title: string
  releaseDate: string
  description: string
  cover: AlbumCover
  theme: AlbumTheme
  vinyl: AlbumVinyl
  tracks: Array<Track>
}

export interface Catalog {
  version: number
  generatedAt: string
  artist: CatalogArtist
  albums: Array<Album>
}

export const catalog: Catalog = rawCatalog
export const albums: Array<Album> = catalog.albums

export const albumMap = new Map<string, Album>(albums.map((album) => [album.slug, album]))

export const trackMap = new Map<string, { album: Album; track: Track }>(
  albums.flatMap((album) => album.tracks.map((track) => [track.id, { album, track }] as const))
)

const MEDIA_BASE_URL = (import.meta.env.VITE_MEDIA_BASE_URL ?? '').replace(/\/+$/, '')

export function hasMediaBaseUrl(): boolean {
  return MEDIA_BASE_URL.length > 0
}

/**
 * Encode each path segment separately so spaces, CJK characters, `+`, `&`, and `:`
 * in R2 keys remain valid URL paths while keeping `/` separators intact.
 */
export function encodeR2Key(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

export function getMediaUrl(key: string): string | null {
  if (!MEDIA_BASE_URL) {
    return null
  }
  return `${MEDIA_BASE_URL}/${encodeR2Key(key)}`
}
