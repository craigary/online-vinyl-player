import {
  deleteCookie,
  getCookie,
  getRequest,
  getRequestHeader,
  getRequestProtocol,
  getRequestUrl,
  setCookie,
  setResponseHeader,
} from '@tanstack/react-start/server'

import rawCatalogData from '#/data/catalog.json'
import type { Album, Catalog, CatalogArtist, Track } from '#/lib/catalog'

interface RawTrack {
  id: string
  trackNumber: number
  discNumber: number
  title: string
  artist?: Array<string>
  duration: number
  audioKey: string
  audioVersion?: number
  lyricsKey: string | null
  blockedRegions?: Array<string>
}

interface RawAlbum extends Omit<Album, 'tracks'> {
  tracks: Array<RawTrack>
}

interface RawCatalog extends Omit<Catalog, 'albums'> {
  artist: CatalogArtist
  albums: Array<RawAlbum>
}

const rawCatalog = rawCatalogData as RawCatalog

const rawTrackMap = new Map<string, { album: RawAlbum; track: RawTrack }>(
  rawCatalog.albums.flatMap((album) =>
    album.tracks.map((track) => [track.id, { album, track }] as const)
  )
)

const restrictedRegions = new Set<string>(['CN'])
for (const album of rawCatalog.albums) {
  for (const track of album.tracks) {
    if (!track.blockedRegions) {
      continue
    }
    for (const code of track.blockedRegions) {
      const normalized = code.trim().toUpperCase()
      if (normalized) {
        restrictedRegions.add(normalized)
      }
    }
  }
}

const GEO_COOKIE_NAME = 'geo_override'
const GEO_ALLOW_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 // 24 hours for unrestricted overrides (e.g. ?geo=US)
const COUNTRY_CODE_REGEX = /^[A-Z]{2}$/
const CLOUDFLARE_UNKNOWN_COUNTRIES = new Set(['XX', 'T1'])
const GEO_RESET_VALUES = new Set(['RESET', 'CLEAR', 'AUTO', 'DEFAULT', 'NONE'])

const regionalCatalogCache = new Map<string, Catalog>()

function normalizeCountryCode(
  raw: string | null | undefined,
  allowCloudflareSentinel = false
): string | null {
  if (!raw) {
    return null
  }
  const normalized = raw.trim().toUpperCase()
  if (!COUNTRY_CODE_REGEX.test(normalized)) {
    return null
  }
  if (!allowCloudflareSentinel && CLOUDFLARE_UNKNOWN_COUNTRIES.has(normalized)) {
    return null
  }
  return normalized
}

function isGeoResetParam(raw: string | null | undefined): boolean {
  if (!raw) {
    return false
  }
  return GEO_RESET_VALUES.has(raw.trim().toUpperCase())
}

function getCloudflareCountry(): string | null {
  const headerCountry = normalizeCountryCode(getRequestHeader('cf-ipcountry'))
  if (headerCountry) {
    return headerCountry
  }

  const request = getRequest() as Request & { cf?: { country?: string } }
  return normalizeCountryCode(request.cf?.country)
}

export function resolveEffectiveRegion(options: { applyCookie?: boolean } = {}): string | null {
  const { applyCookie = false } = options
  const url = getRequestUrl()
  const rawGeoParam = url.searchParams.get('geo')

  if (isGeoResetParam(rawGeoParam)) {
    if (applyCookie) {
      deleteCookie(GEO_COOKIE_NAME, { path: '/' })
    }
    return getCloudflareCountry()
  }

  const geoParamCountry = normalizeCountryCode(rawGeoParam)
  if (geoParamCountry) {
    if (applyCookie) {
      const isRestrictedSimulation = restrictedRegions.has(geoParamCountry)
      const cookieOptions: Parameters<typeof setCookie>[2] = {
        httpOnly: true,
        path: '/',
        sameSite: 'lax',
        secure: getRequestProtocol() === 'https',
      }
      if (!isRestrictedSimulation) {
        cookieOptions.maxAge = GEO_ALLOW_COOKIE_MAX_AGE_SECONDS
      }
      setCookie(GEO_COOKIE_NAME, geoParamCountry, cookieOptions)
    }
    return geoParamCountry
  }

  const cookieCountry = normalizeCountryCode(getCookie(GEO_COOKIE_NAME))
  if (cookieCountry) {
    return cookieCountry
  }

  return getCloudflareCountry()
}

export function isRawTrackBlockedInRegion(track: RawTrack, region: string | null): boolean {
  if (!region || !track.blockedRegions || track.blockedRegions.length === 0) {
    return false
  }
  const target = region.toUpperCase()
  return track.blockedRegions.some((code) => code.trim().toUpperCase() === target)
}

export interface RegionalAlbumResult {
  album: Album | null
  artistName: string
}

export interface LyricsAccessResult {
  isRegionRestrictedTrack: boolean
  lyricsKey: string | null
}

function toClientTrack(track: RawTrack, region: string | null): Track {
  const blocked = isRawTrackBlockedInRegion(track, region)
  const clientTrack: Track = blocked
    ? {
        audioKey: null,
        discNumber: track.discNumber,
        duration: track.duration,
        id: track.id,
        lyricsKey: null,
        title: track.title,
        trackNumber: track.trackNumber,
        unavailable: true,
      }
    : {
        audioKey: track.audioKey,
        discNumber: track.discNumber,
        duration: track.duration,
        id: track.id,
        lyricsKey: track.lyricsKey,
        title: track.title,
        trackNumber: track.trackNumber,
      }

  if (track.artist) {
    clientTrack.artist = track.artist
  }
  if (!blocked && typeof track.audioVersion === 'number' && track.audioVersion > 1) {
    clientTrack.audioVersion = track.audioVersion
  }
  return clientTrack
}

export function getRegionalCatalog(region: string | null): Catalog {
  const cacheKey = region ?? '__UNRESTRICTED__'
  const cached = regionalCatalogCache.get(cacheKey)
  if (cached) {
    return cached
  }

  const filtered: Catalog = {
    albums: rawCatalog.albums.map((album) => ({
      cover: album.cover,
      description: album.description,
      releaseDate: album.releaseDate,
      slug: album.slug,
      theme: album.theme,
      title: album.title,
      tracks: album.tracks.map((track) => toClientTrack(track, region)),
      vinyl: album.vinyl,
    })),
    artist: rawCatalog.artist,
    generatedAt: rawCatalog.generatedAt,
    version: rawCatalog.version,
  }

  regionalCatalogCache.set(cacheKey, filtered)
  return filtered
}

export function getRegionalCatalogForRequest(options: { applyCookie?: boolean } = {}): Catalog {
  const region = resolveEffectiveRegion(options)
  setResponseHeader('Cache-Control', 'private, no-store')
  return getRegionalCatalog(region)
}

export function getRegionalAlbumForRequest(albumSlug: string): RegionalAlbumResult {
  const region = resolveEffectiveRegion({ applyCookie: false })
  setResponseHeader('Cache-Control', 'private, no-store')
  const catalog = getRegionalCatalog(region)
  const album = catalog.albums.find((item) => item.slug === albumSlug) ?? null
  return {
    album,
    artistName: catalog.artist.name,
  }
}

export function resolveLyricsAccessForRequest(trackId: string): LyricsAccessResult {
  const entry = rawTrackMap.get(trackId)
  if (!entry) {
    return { isRegionRestrictedTrack: false, lyricsKey: null }
  }

  const { track } = entry
  const isRegionRestrictedTrack = Boolean(track.blockedRegions && track.blockedRegions.length > 0)
  const region = resolveEffectiveRegion({ applyCookie: false })

  if (isRawTrackBlockedInRegion(track, region)) {
    return { isRegionRestrictedTrack: true, lyricsKey: null }
  }

  return {
    isRegionRestrictedTrack,
    lyricsKey: track.lyricsKey,
  }
}
