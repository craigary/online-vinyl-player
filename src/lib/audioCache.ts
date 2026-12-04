import { useEffect, useState } from 'react'

import type { LyricLine } from '#/lib/lyrics'

const DB_NAME = 'vinyl-audio-cache-v1'
const DB_VERSION = 1
const META_STORE = 'meta'
const BLOB_STORE = 'blobs'

export const AUDIO_CACHE_MAX_BYTES = 300 * 1024 * 1024 // 300 MB
const AUDIO_CACHE_TTL_MS = 90 * 24 * 60 * 60 * 1000 // 90-day idle safety net
const MIN_STORAGE_HEADROOM_BYTES = 25 * 1024 * 1024 // Skip background fetch when < 25 MB quota remains

interface CachedTrackMeta {
  trackId: string
  version: number
  sizeBytes: number
  mimeType: string
  cachedAt: number
  lastPlayedAt: number
  lyrics: Array<LyricLine> | null
}

interface CachedTrackBlob {
  trackId: string
  version: number
  blob: Blob
}

export interface CachedTrackMedia {
  blob: Blob
  lyrics: Array<LyricLine> | null
}

export interface AudioCacheStats {
  supported: boolean
  isLoading: boolean
  trackCount: number
  totalBytes: number
  maxBytes: number
}

const DEFAULT_STATS: AudioCacheStats = {
  isLoading: true,
  maxBytes: AUDIO_CACHE_MAX_BYTES,
  supported: true,
  totalBytes: 0,
  trackCount: 0,
}

let dbPromise: Promise<IDBDatabase | null> | null = null
let indexWarmed = false
let indexWarmPromise: Promise<void> | null = null
let storageQuotaExhausted = false
const cachedVersionByTrackId = new Map<string, number>()
const inFlightWrites = new Map<string, Promise<boolean>>()
let currentStats: AudioCacheStats = DEFAULT_STATS
const statsListeners = new Set<() => void>()

export function isAudioCacheSupported(): boolean {
  return typeof window !== 'undefined' && window.indexedDB !== undefined
}

function emitStats(nextStats: AudioCacheStats): void {
  currentStats = nextStats
  for (const listener of statsListeners) {
    listener()
  }
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (!isAudioCacheSupported()) {
    return Promise.resolve(null)
  }
  if (dbPromise) {
    return dbPromise
  }

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE, { keyPath: 'trackId' })
        }
        if (!db.objectStoreNames.contains(BLOB_STORE)) {
          db.createObjectStore(BLOB_STORE, { keyPath: 'trackId' })
        }
      }
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => {
          db.close()
          dbPromise = null
        }
        resolve(db)
      }
      request.onerror = () => {
        dbPromise = null
        resolve(null)
      }
      request.onblocked = () => {
        resolve(null)
      }
    } catch {
      dbPromise = null
      resolve(null)
    }
  })

  return dbPromise
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })
}

function waitForTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
  })
}

async function readAllMeta(db: IDBDatabase): Promise<Array<CachedTrackMeta>> {
  const tx = db.transaction(META_STORE, 'readonly')
  const store = tx.objectStore(META_STORE)
  const items = await idbRequest(store.getAll() as IDBRequest<Array<CachedTrackMeta>>)
  return Array.isArray(items) ? items : []
}

async function deleteTrackEntries(db: IDBDatabase, trackIds: ReadonlyArray<string>): Promise<void> {
  if (trackIds.length === 0) {
    return
  }
  const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite')
  const metaStore = tx.objectStore(META_STORE)
  const blobStore = tx.objectStore(BLOB_STORE)
  for (const trackId of trackIds) {
    metaStore.delete(trackId)
    blobStore.delete(trackId)
    cachedVersionByTrackId.delete(trackId)
  }
  await waitForTransaction(tx)
}

function syncIndexAndStatsFromMeta(metas: ReadonlyArray<CachedTrackMeta>): AudioCacheStats {
  cachedVersionByTrackId.clear()
  let totalBytes = 0
  for (const meta of metas) {
    cachedVersionByTrackId.set(meta.trackId, meta.version)
    totalBytes += Math.max(0, meta.sizeBytes)
  }
  indexWarmed = true
  const stats: AudioCacheStats = {
    isLoading: false,
    maxBytes: AUDIO_CACHE_MAX_BYTES,
    supported: true,
    totalBytes,
    trackCount: metas.length,
  }
  emitStats(stats)
  return stats
}

export async function refreshAudioCacheStats(): Promise<AudioCacheStats> {
  if (!isAudioCacheSupported()) {
    const unsupported: AudioCacheStats = {
      isLoading: false,
      maxBytes: AUDIO_CACHE_MAX_BYTES,
      supported: false,
      totalBytes: 0,
      trackCount: 0,
    }
    emitStats(unsupported)
    return unsupported
  }

  const db = await openCacheDb()
  if (!db) {
    const unsupported: AudioCacheStats = {
      isLoading: false,
      maxBytes: AUDIO_CACHE_MAX_BYTES,
      supported: false,
      totalBytes: 0,
      trackCount: 0,
    }
    emitStats(unsupported)
    return unsupported
  }

  try {
    const allMeta = await readAllMeta(db)
    const now = Date.now()
    const expiredIds: Array<string> = []
    const activeMeta: Array<CachedTrackMeta> = []

    for (const item of allMeta) {
      if (now - item.lastPlayedAt > AUDIO_CACHE_TTL_MS) {
        expiredIds.push(item.trackId)
      } else {
        activeMeta.push(item)
      }
    }

    if (expiredIds.length > 0) {
      await deleteTrackEntries(db, expiredIds)
    }

    return syncIndexAndStatsFromMeta(activeMeta)
  } catch {
    return currentStats
  }
}

export function warmAudioCacheIndex(): void {
  if (indexWarmed || indexWarmPromise || !isAudioCacheSupported()) {
    return
  }
  indexWarmPromise = refreshAudioCacheStats()
    .then(() => undefined)
    .finally(() => {
      indexWarmPromise = null
    })
}

export function hasCachedTrackAudio(trackId: string, expectedVersion: number): boolean {
  if (!indexWarmed) {
    return false
  }
  return cachedVersionByTrackId.get(trackId) === expectedVersion
}

export async function getCachedTrackMedia(
  trackId: string,
  expectedVersion: number
): Promise<CachedTrackMedia | null> {
  const db = await openCacheDb()
  if (!db) {
    return null
  }

  try {
    const tx = db.transaction([META_STORE, BLOB_STORE], 'readonly')
    const metaReq = tx.objectStore(META_STORE).get(trackId) as IDBRequest<
      CachedTrackMeta | undefined
    >
    const blobReq = tx.objectStore(BLOB_STORE).get(trackId) as IDBRequest<
      CachedTrackBlob | undefined
    >
    const [meta, blobEntry] = await Promise.all([idbRequest(metaReq), idbRequest(blobReq)])

    if (!meta || !blobEntry) {
      cachedVersionByTrackId.delete(trackId)
      return null
    }

    const now = Date.now()
    if (
      meta.version !== expectedVersion ||
      blobEntry.version !== expectedVersion ||
      now - meta.lastPlayedAt > AUDIO_CACHE_TTL_MS
    ) {
      if (now - meta.lastPlayedAt > AUDIO_CACHE_TTL_MS) {
        void deleteTrackEntries(db, [trackId]).then(() => refreshAudioCacheStats())
      }
      return null
    }

    cachedVersionByTrackId.set(trackId, expectedVersion)

    // Touch lastPlayedAt asynchronously for LRU accuracy
    const touchTx = db.transaction(META_STORE, 'readwrite')
    touchTx.objectStore(META_STORE).put({
      ...meta,
      lastPlayedAt: now,
    })

    const resolvedType =
      blobEntry.blob.type && blobEntry.blob.type !== 'application/octet-stream'
        ? blobEntry.blob.type
        : meta.mimeType && meta.mimeType !== 'application/octet-stream'
          ? meta.mimeType
          : 'audio/mp4'
    const blob =
      blobEntry.blob.type === resolvedType
        ? blobEntry.blob
        : blobEntry.blob.slice(0, blobEntry.blob.size, resolvedType)

    return {
      blob,
      lyrics: meta.lyrics,
    }
  } catch {
    return null
  }
}

async function evictToBudget(
  db: IDBDatabase,
  maxBytes: number,
  protectedTrackId?: string
): Promise<void> {
  const allMeta = await readAllMeta(db)
  let totalBytes = allMeta.reduce((sum, item) => sum + Math.max(0, item.sizeBytes), 0)
  if (totalBytes <= maxBytes) {
    syncIndexAndStatsFromMeta(allMeta)
    return
  }

  const evictable = allMeta
    .filter((item) => item.trackId !== protectedTrackId)
    .sort((a, b) => a.lastPlayedAt - b.lastPlayedAt || a.cachedAt - b.cachedAt)

  const toDelete: Array<string> = []
  for (const candidate of evictable) {
    if (totalBytes <= maxBytes) {
      break
    }
    toDelete.push(candidate.trackId)
    totalBytes -= Math.max(0, candidate.sizeBytes)
  }

  if (toDelete.length > 0) {
    await deleteTrackEntries(db, toDelete)
  }

  const remaining = allMeta.filter((item) => !toDelete.includes(item.trackId))
  syncIndexAndStatsFromMeta(remaining)
}

async function writeTrackEntry(
  db: IDBDatabase,
  meta: CachedTrackMeta,
  blobEntry: CachedTrackBlob
): Promise<void> {
  const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite')
  tx.objectStore(META_STORE).put(meta)
  tx.objectStore(BLOB_STORE).put(blobEntry)
  await waitForTransaction(tx)
  cachedVersionByTrackId.set(meta.trackId, meta.version)
}

export interface CacheTrackAudioParams {
  trackId: string
  version: number
  audioUrl: string
  lyrics?: Array<LyricLine> | null
  signal?: AbortSignal
}

async function hasSufficientStorageHeadroom(
  minBytes = MIN_STORAGE_HEADROOM_BYTES
): Promise<boolean> {
  if (typeof navigator === 'undefined' || typeof navigator.storage?.estimate !== 'function') {
    return true
  }
  try {
    const estimate = await navigator.storage.estimate()
    if (
      typeof estimate.quota === 'number' &&
      Number.isFinite(estimate.quota) &&
      typeof estimate.usage === 'number' &&
      Number.isFinite(estimate.usage)
    ) {
      return estimate.quota - estimate.usage >= minBytes
    }
  } catch {
    // Allow caching attempt when storage estimate is unavailable
  }
  return true
}

export async function cacheTrackAudio({
  trackId,
  version,
  audioUrl,
  lyrics = null,
  signal,
}: CacheTrackAudioParams): Promise<boolean> {
  if (!isAudioCacheSupported() || storageQuotaExhausted) {
    return false
  }

  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (connection?.saveData) {
    return false
  }

  if (cachedVersionByTrackId.get(trackId) === version) {
    return true
  }

  const flightKey = `${trackId}:${version}`
  const existing = inFlightWrites.get(flightKey)
  if (existing) {
    return existing
  }

  const task = (async (): Promise<boolean> => {
    const db = await openCacheDb()
    if (!db) {
      return false
    }

    if (!(await hasSufficientStorageHeadroom())) {
      return false
    }

    try {
      const response = await fetch(audioUrl, { signal })
      if (!response.ok) {
        return false
      }
      const rawBlob = await response.blob()
      if (signal?.aborted || rawBlob.size === 0 || rawBlob.size > AUDIO_CACHE_MAX_BYTES) {
        return false
      }

      const headerMime = response.headers.get('content-type')?.split(';')[0]?.trim()
      const resolvedMime =
        rawBlob.type && rawBlob.type !== 'application/octet-stream'
          ? rawBlob.type
          : headerMime && headerMime !== 'application/octet-stream'
            ? headerMime
            : 'audio/mp4'
      const blob =
        rawBlob.type === resolvedMime ? rawBlob : rawBlob.slice(0, rawBlob.size, resolvedMime)

      const now = Date.now()
      const meta: CachedTrackMeta = {
        cachedAt: now,
        lastPlayedAt: now,
        lyrics,
        mimeType: resolvedMime,
        sizeBytes: blob.size,
        trackId,
        version,
      }
      const blobEntry: CachedTrackBlob = {
        blob,
        trackId,
        version,
      }

      await evictToBudget(db, Math.max(0, AUDIO_CACHE_MAX_BYTES - blob.size), trackId)

      try {
        await writeTrackEntry(db, meta, blobEntry)
      } catch (error: unknown) {
        if (error instanceof DOMException && error.name === 'QuotaExceededError') {
          await evictToBudget(db, Math.floor(AUDIO_CACHE_MAX_BYTES / 2), trackId)
          try {
            await writeTrackEntry(db, meta, blobEntry)
          } catch (retryError: unknown) {
            if (retryError instanceof DOMException && retryError.name === 'QuotaExceededError') {
              storageQuotaExhausted = true
            }
            return false
          }
        } else {
          return false
        }
      }

      await refreshAudioCacheStats()
      return true
    } catch {
      return false
    } finally {
      inFlightWrites.delete(flightKey)
    }
  })()

  inFlightWrites.set(flightKey, task)
  return task
}

export async function updateCachedTrackLyrics(
  trackId: string,
  version: number,
  lyrics: Array<LyricLine> | null
): Promise<void> {
  if (!lyrics || lyrics.length === 0) {
    return
  }
  const db = await openCacheDb()
  if (!db) {
    return
  }

  try {
    const tx = db.transaction(META_STORE, 'readwrite')
    const store = tx.objectStore(META_STORE)
    const existing = await idbRequest(store.get(trackId) as IDBRequest<CachedTrackMeta | undefined>)
    if (!existing || existing.version !== version || existing.lyrics) {
      return
    }
    store.put({
      ...existing,
      lyrics,
    })
    await waitForTransaction(tx)
  } catch {
    // Ignore background lyrics cache sync failures
  }
}

export async function clearAudioCache(): Promise<void> {
  const db = await openCacheDb()
  if (!db) {
    cachedVersionByTrackId.clear()
    emitStats({
      isLoading: false,
      maxBytes: AUDIO_CACHE_MAX_BYTES,
      supported: false,
      totalBytes: 0,
      trackCount: 0,
    })
    return
  }

  try {
    const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite')
    tx.objectStore(META_STORE).clear()
    tx.objectStore(BLOB_STORE).clear()
    await waitForTransaction(tx)
  } catch {
    // Ignore storage errors while clearing
  }

  cachedVersionByTrackId.clear()
  indexWarmed = true
  storageQuotaExhausted = false
  emitStats({
    isLoading: false,
    maxBytes: AUDIO_CACHE_MAX_BYTES,
    supported: true,
    totalBytes: 0,
    trackCount: 0,
  })
}

export function formatCacheBytes(bytes: number): string {
  if (bytes <= 0) {
    return '0 MB'
  }
  const megabytes = bytes / (1024 * 1024)
  if (megabytes < 0.1) {
    return '< 0.1 MB'
  }
  if (megabytes >= 100) {
    return `${Math.round(megabytes)} MB`
  }
  return `${megabytes.toFixed(1)} MB`
}

export function useAudioCacheStats(active = true): AudioCacheStats {
  const [stats, setStats] = useState<AudioCacheStats>(() => currentStats)

  useEffect(() => {
    const handleChange = () => {
      setStats(currentStats)
    }
    statsListeners.add(handleChange)
    if (active) {
      void refreshAudioCacheStats()
    }
    return () => {
      statsListeners.delete(handleChange)
    }
  }, [active])

  return stats
}
