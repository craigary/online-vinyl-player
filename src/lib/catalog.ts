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
  title: string
  artist?: Array<string>
  duration: number
  audioKey: string | null
  audioVersion?: number
  lyricsKey: string | null
  unavailable?: boolean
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

export const DEFAULT_ARTIST_NAME = '李志'

export function isTrackUnavailable(
  track: Pick<Track, 'unavailable' | 'audioKey'> | null | undefined
): boolean {
  return Boolean(!track || track.unavailable || !track.audioKey)
}

export function getFirstPlayableTrack(album: Album | null | undefined): Track | null {
  if (!album) {
    return null
  }
  return album.tracks.find((track) => !isTrackUnavailable(track)) ?? null
}

export function getFirstPlayableEntry(
  albumList: ReadonlyArray<Album>
): { album: Album; track: Track } | null {
  for (const album of albumList) {
    const track = getFirstPlayableTrack(album)
    if (track) {
      return { album, track }
    }
  }
  return null
}

export function getPlayablePlaylistItems(
  albumList: ReadonlyArray<Album>
): Array<{ album: Album; track: Track }> {
  const items: Array<{ album: Album; track: Track }> = []
  for (const album of albumList) {
    for (const track of album.tracks) {
      if (!isTrackUnavailable(track)) {
        items.push({ album, track })
      }
    }
  }
  return items
}

let clientCatalog: Catalog | null = null
let clientAlbums: Array<Album> = []
let clientAlbumMap = new Map<string, Album>()

/**
 * Sync the region-filtered catalog into a browser-only store for imperative
 * client modules (audio player, shelf state, cover preloader).
 * Never mutates module state on the server so concurrent SSR requests stay isolated.
 */
export function syncClientCatalog(nextCatalog: Catalog): void {
  if (typeof window === 'undefined' || clientCatalog === nextCatalog) {
    return
  }
  clientCatalog = nextCatalog
  clientAlbums = nextCatalog.albums
  clientAlbumMap = new Map(nextCatalog.albums.map((album) => [album.slug, album]))
}

export function getClientCatalog(): Catalog | null {
  return typeof window !== 'undefined' ? clientCatalog : null
}

export function getClientAlbums(): Array<Album> {
  return typeof window !== 'undefined' ? clientAlbums : []
}

export function getClientAlbum(slug: string): Album | null {
  return typeof window !== 'undefined' ? (clientAlbumMap.get(slug) ?? null) : null
}

const MEDIA_BASE_URL = (import.meta.env.VITE_MEDIA_BASE_URL ?? '').replace(/\/+$/, '')
const SITE_URL = (import.meta.env.VITE_SITE_URL ?? '').replace(/\/+$/, '')

export function getSiteUrl(path = '/'): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  return SITE_URL ? `${SITE_URL}${normalizedPath}` : normalizedPath
}

export function getAbsoluteSiteUrl(path = '/'): string | null {
  if (!SITE_URL) {
    return null
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  return `${SITE_URL}${normalizedPath}`
}

export function hasMediaBaseUrl(): boolean {
  return MEDIA_BASE_URL.length > 0
}

export function getMediaOrigin(): string | null {
  if (!MEDIA_BASE_URL) {
    return null
  }
  try {
    return new URL(MEDIA_BASE_URL).origin
  } catch {
    return null
  }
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

export function getMediaUrl(key: string | null | undefined): string | null {
  if (!MEDIA_BASE_URL || !key) {
    return null
  }
  return `${MEDIA_BASE_URL}/${encodeR2Key(key)}`
}

export function getTrackAudioVersion(
  track: Pick<Track, 'audioVersion'> | null | undefined
): number {
  const version = track?.audioVersion
  return typeof version === 'number' && Number.isFinite(version) && version > 0 ? version : 1
}

export function getTrackAudioUrl(
  track: Pick<Track, 'audioKey' | 'audioVersion' | 'unavailable'> | null | undefined
): string | null {
  if (!track || isTrackUnavailable(track)) {
    return null
  }
  const baseUrl = getMediaUrl(track.audioKey)
  if (!baseUrl) {
    return null
  }
  const version = getTrackAudioVersion(track)
  return version > 1 ? `${baseUrl}?v=${version}` : baseUrl
}

export function getAlbumOgKey(albumSlug: string): string {
  return `og/album/${albumSlug}.png`
}

export function getTrackOgKey(trackId: string): string {
  return `og/track/${trackId}.png`
}

export function getAlbumOgUrl(albumSlug: string): string | null {
  return getMediaUrl(getAlbumOgKey(albumSlug))
}

export function getTrackOgUrl(trackId: string): string | null {
  return getMediaUrl(getTrackOgKey(trackId))
}

export const OG_COVER_SIZE = 600

/**
 * Build a square, bandwidth-friendly JPEG cover URL via Cloudflare Image
 * Transformations for Open Graph, Twitter Cards, and iOS/macOS share sheets.
 * Uses explicit `format=jpeg` for broad social crawler compatibility.
 */
export function getOgCoverUrl(key: string): string | null {
  const path = getOptimizedCoverUrl(key, {
    maxSize: OG_COVER_SIZE,
    quality: 80,
    format: 'jpeg',
  })
  return path ? getSiteUrl(path) : getMediaUrl(key)
}

export interface CoverImageOptions {
  /** Max width/height in physical pixels (default: 960). */
  maxSize?: number
  /** Compression quality 1–100 (default: 80). */
  quality?: number
  /** Output format (default: 'auto' for AVIF/WebP negotiation). */
  format?: 'auto' | 'jpeg' | 'webp' | 'avif'
}

/**
 * Build a same-origin Cloudflare Image Transformations URL (`/cdn-cgi/image/...`)
 * pointing at the R2 media source to cap dimensions and compress album covers on
 * the fly without cross-origin CORS overhead (needed by canvas/WebGL liquid glass).
 * Returns `null` in local dev where `/cdn-cgi/image/` is unavailable so callers
 * fall back directly to the R2 URL without 404 noise.
 */
export function getOptimizedCoverUrl(key: string, options: CoverImageOptions = {}): string | null {
  if (!MEDIA_BASE_URL || import.meta.env.DEV) {
    return null
  }
  const { maxSize = 960, quality = 80, format = 'auto' } = options
  const params = `width=${maxSize},height=${maxSize},fit=scale-down,quality=${quality},format=${format}`
  return `/cdn-cgi/image/${params}/${MEDIA_BASE_URL}/${encodeR2Key(key)}`
}

let optimizedCoverUnavailable = false
const loadedCoverUrls = new Set<string>()

export function isOptimizedCoverUnavailable(): boolean {
  return optimizedCoverUnavailable
}

export function markOptimizedCoverUnavailable(): void {
  optimizedCoverUnavailable = true
}

export function isCoverUrlLoaded(url: string | null): boolean {
  return url !== null && loadedCoverUrls.has(url)
}

export function markCoverUrlLoaded(url: string | null): void {
  if (url) {
    loadedCoverUrls.add(url)
  }
}

let coverPreloadStarted = false

function loadImageUrl(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image()
    img.decoding = 'async'
    img.fetchPriority = 'low'
    img.onload = () => {
      markCoverUrlLoaded(url)
      resolve(true)
    }
    img.onerror = () => resolve(false)
    img.src = url
  })
}

/**
 * Warm the browser cache with all album covers in the background after initial
 * paint, ordered outward from `centerIndex` with bounded concurrency so it
 * never competes with above-the-fold priority covers.
 */
export function preloadAllAlbumCovers(centerIndex = 0): () => void {
  if (typeof window === 'undefined' || coverPreloadStarted || !MEDIA_BASE_URL) {
    return () => {}
  }

  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (connection?.saveData) {
    return () => {}
  }

  let cancelled = false

  const start = () => {
    if (cancelled || coverPreloadStarted) {
      return
    }
    coverPreloadStarted = true

    const queue = clientAlbums
      .map((album, index) => ({ album, dist: Math.abs(index - centerIndex), index }))
      .sort((a, b) => a.dist - b.dist || a.index - b.index)
      .map((item) => item.album)

    let cursor = 0
    const CONCURRENCY = 3

    const worker = async () => {
      while (cursor < queue.length) {
        const album = queue[cursor++]
        if (!album) {
          continue
        }

        const optUrl = isOptimizedCoverUnavailable() ? null : getOptimizedCoverUrl(album.cover.key)
        const rawUrl = getMediaUrl(album.cover.key)

        if (optUrl) {
          if (isCoverUrlLoaded(optUrl)) {
            continue
          }
          const ok = await loadImageUrl(optUrl)
          if (ok) {
            continue
          }
          if (rawUrl && rawUrl !== optUrl) {
            markOptimizedCoverUnavailable()
          }
        }

        if (rawUrl && !isCoverUrlLoaded(rawUrl)) {
          await loadImageUrl(rawUrl)
        }
      }
    }

    for (let i = 0; i < Math.min(CONCURRENCY, queue.length); i++) {
      void worker()
    }
  }

  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(start, { timeout: 1500 })
    return () => {
      cancelled = true
      window.cancelIdleCallback(id)
    }
  }

  const timer = globalThis.setTimeout(start, 400)
  return () => {
    cancelled = true
    globalThis.clearTimeout(timer)
  }
}

export type ViewportOrientation = 'landscape' | 'portrait'

interface ShelfReturnState {
  offset: number
  albumSlug: string | null
  returning: boolean
}

const shelfReturnState: ShelfReturnState = {
  offset: 4,
  albumSlug: null,
  returning: false,
}

export function getSavedShelfOffset(): number {
  return shelfReturnState.offset
}

export function saveShelfBeforeAlbumOpen(offset: number, albumSlug: string): void {
  if (clientAlbums.length === 0) {
    return
  }
  shelfReturnState.offset = Math.min(clientAlbums.length - 1, Math.max(0, offset))
  shelfReturnState.albumSlug = albumSlug
  shelfReturnState.returning = false
}

export function ensureShelfStateForDirectAlbumVisit(albumSlug: string): void {
  if (shelfReturnState.albumSlug === albumSlug) {
    return
  }
  const index = clientAlbums.findIndex((item) => item.slug === albumSlug)
  if (index !== -1) {
    shelfReturnState.offset = index
    shelfReturnState.albumSlug = albumSlug
  }
}

export function markReturningToShelf(albumSlug: string): void {
  shelfReturnState.albumSlug = albumSlug
  shelfReturnState.returning = true
}

export interface ShelfReturnSnapshot {
  offset: number
  returningSlug: string | null
}

export function peekShelfReturnState(): ShelfReturnSnapshot {
  return {
    offset: shelfReturnState.offset,
    returningSlug: shelfReturnState.returning ? shelfReturnState.albumSlug : null,
  }
}

export function clearShelfReturnFlag(): void {
  shelfReturnState.returning = false
}

export function getViewportOrientation(): ViewportOrientation {
  if (typeof window === 'undefined') {
    return 'landscape'
  }
  return window.innerHeight > window.innerWidth && window.innerWidth < 1024
    ? 'portrait'
    : 'landscape'
}

export interface StageMetrics {
  orientation: ViewportOrientation
  sleeveSize: number
  sleeveDepth: number
  slotSpacing: number
  perspective: number
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function computeStageMetrics(width: number, height: number): StageMetrics {
  const orientation = getViewportOrientationFromSize(width, height)
  const sleeveSize =
    orientation === 'landscape'
      ? clamp(Math.round(height * 0.64), 240, 440)
      : clamp(Math.round(width * 0.78), 248, 360)
  const sleeveDepth = Math.round(clamp(sleeveSize * 0.036, 12, 16) / 2) * 2
  const slotSpacing =
    orientation === 'landscape' ? Math.round(sleeveSize * 0.39) : Math.round(sleeveSize * 0.4)
  const perspective =
    orientation === 'landscape' ? Math.round(sleeveSize * 2.75) : Math.round(sleeveSize * 3.1)

  return {
    orientation,
    sleeveSize,
    sleeveDepth,
    slotSpacing,
    perspective,
  }
}

export function getViewportOrientationFromSize(width: number, height: number): ViewportOrientation {
  return height > width && width < 1024 ? 'portrait' : 'landscape'
}

export function formatTrackDuration(seconds: number): string {
  const rounded = Math.max(0, Math.round(seconds))
  const mins = Math.floor(rounded / 60)
  const secs = rounded % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

export function formatReleaseDate(releaseDate: string): string {
  const trimmed = releaseDate.trim()
  const match = /^(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?$/.exec(trimmed)
  if (!match) {
    return trimmed
  }
  const [, year, month, day] = match
  if (!month) {
    return `${year}年`
  }
  if (!day) {
    return `${year}年${Number(month)}月`
  }
  return `${year}年${Number(month)}月${Number(day)}日`
}

export function formatAlbumDuration(totalSeconds: number): string {
  const totalMinutes = Math.max(1, Math.round(totalSeconds / 60))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) {
    return `${minutes} 分钟`
  }
  if (minutes === 0) {
    return `${hours} 小时`
  }
  return `${hours} 小时 ${minutes} 分钟`
}
