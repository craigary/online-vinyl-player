import { createServerFn } from '@tanstack/react-start'
import { setResponseHeader } from '@tanstack/react-start/server'
import { useEffect, useState } from 'react'

import { getMediaUrl, isTrackUnavailable, type Track } from '#/lib/catalog'

export interface LyricLine {
  time: number
  text: string
}

const OFFSET_TAG_REGEX = /^\[offset:\s*([+-]?\d+)\s*\]$/i
const TIMESTAMP_REGEX = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g

export function parseLrc(raw: string): Array<LyricLine> {
  const normalized = raw.replace(/^\uFEFF/, '').replaceAll(/\r\n?/g, '\n')
  const rawLines = normalized.split('\n')

  let offsetSec = 0
  for (const line of rawLines) {
    const offsetMatch = OFFSET_TAG_REGEX.exec(line.trim())
    if (offsetMatch) {
      offsetSec = Number(offsetMatch[1]) / 1000
      break
    }
  }

  const parsed: Array<LyricLine> = []
  for (const line of rawLines) {
    const timestamps: Array<number> = []
    TIMESTAMP_REGEX.lastIndex = 0

    let match = TIMESTAMP_REGEX.exec(line)
    while (match !== null) {
      const minutes = Number(match[1])
      const seconds = Number(match[2])
      const fracStr = match[3]
      const fraction = fracStr ? Number(fracStr.padEnd(3, '0')) / 1000 : 0
      const time = Math.max(0, minutes * 60 + seconds + fraction - offsetSec)
      timestamps.push(time)
      match = TIMESTAMP_REGEX.exec(line)
    }

    if (timestamps.length === 0) {
      continue
    }

    const text = line.replaceAll(TIMESTAMP_REGEX, '').trim()
    for (const time of timestamps) {
      parsed.push({ text, time })
    }
  }

  parsed.sort((a, b) => a.time - b.time)
  return parsed
}

export function findActiveLyricIndex(lines: ReadonlyArray<LyricLine>, currentTime: number): number {
  if (lines.length === 0 || currentTime < lines[0].time) {
    return -1
  }

  let low = 0
  let high = lines.length - 1
  while (low <= high) {
    const mid = (low + high) >>> 1
    if (lines[mid].time <= currentTime) {
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return high
}

const fetchTrackLyricsFn = createServerFn({ method: 'GET' })
  .validator((trackId: string) => trackId)
  .handler(async ({ data: trackId }) => {
    const { resolveLyricsAccessForRequest } = await import('#/lib/catalog.server')
    const { isRegionRestrictedTrack, lyricsKey } = resolveLyricsAccessForRequest(trackId)
    if (!lyricsKey) {
      setResponseHeader('Cache-Control', 'private, no-store')
      return null
    }
    const url = getMediaUrl(lyricsKey)
    if (!url) {
      return null
    }
    try {
      const response = await fetch(url)
      if (!response.ok) {
        return null
      }
      setResponseHeader(
        'Cache-Control',
        isRegionRestrictedTrack ? 'private, no-store' : 'public, max-age=86400, s-maxage=86400'
      )
      return await response.text()
    } catch {
      return null
    }
  })

const lyricsCache = new Map<string, Array<LyricLine> | null>()
const inFlightLyrics = new Map<string, Promise<Array<LyricLine> | null>>()

export function getCachedTrackLyrics(trackId: string): Array<LyricLine> | null | undefined {
  return lyricsCache.has(trackId) ? (lyricsCache.get(trackId) ?? null) : undefined
}

export function seedCachedTrackLyrics(trackId: string, lines: Array<LyricLine> | null): void {
  if (!lines || lines.length === 0 || lyricsCache.has(trackId)) {
    return
  }
  lyricsCache.set(trackId, lines)
}

export async function loadTrackLyrics(trackId: string): Promise<Array<LyricLine> | null> {
  if (lyricsCache.has(trackId)) {
    return lyricsCache.get(trackId) ?? null
  }
  const existing = inFlightLyrics.get(trackId)
  if (existing) {
    return existing
  }

  const request = fetchTrackLyricsFn({ data: trackId })
    .then((raw) => {
      const parsed = raw ? parseLrc(raw) : null
      const result = parsed && parsed.length > 0 ? parsed : null
      lyricsCache.set(trackId, result)
      return result
    })
    .catch(() => null)
    .finally(() => {
      inFlightLyrics.delete(trackId)
    })

  inFlightLyrics.set(trackId, request)
  return request
}

export function useTrackLyrics(track: Track | null): Array<LyricLine> | null {
  const trackId = track?.id ?? null
  const hasLyrics = Boolean(track && !isTrackUnavailable(track) && track.lyricsKey)

  const [loaded, setLoaded] = useState<{
    lines: Array<LyricLine> | null
    trackId: string | null
  }>(() => ({
    lines: trackId && hasLyrics ? (lyricsCache.get(trackId) ?? null) : null,
    trackId,
  }))

  useEffect(() => {
    if (!trackId || !hasLyrics) {
      return
    }
    if (lyricsCache.has(trackId)) {
      return
    }

    let cancelled = false
    void loadTrackLyrics(trackId).then((lines) => {
      if (!cancelled) {
        setLoaded({ lines, trackId })
      }
    })
    return () => {
      cancelled = true
    }
  }, [hasLyrics, trackId])

  if (!trackId || !hasLyrics) {
    return null
  }
  if (lyricsCache.has(trackId)) {
    return lyricsCache.get(trackId) ?? null
  }
  return loaded.trackId === trackId ? loaded.lines : null
}
