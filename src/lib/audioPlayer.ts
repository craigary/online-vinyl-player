import { useSyncExternalStore } from 'react'

import {
  cacheTrackAudio,
  getCachedTrackMedia,
  hasCachedTrackAudio,
  updateCachedTrackLyrics,
  warmAudioCacheIndex,
} from '#/lib/audioCache'
import {
  DEFAULT_ARTIST_NAME,
  getClientAlbum,
  getClientAlbums,
  getClientCatalog,
  getMediaUrl,
  getOgCoverUrl,
  getTrackAudioUrl,
  getTrackAudioVersion,
  isOptimizedCoverUnavailable,
  isTrackUnavailable,
  type Album,
  type Track,
} from '#/lib/catalog'
import {
  findActiveLyricIndex,
  getCachedTrackLyrics,
  loadTrackLyrics,
  seedCachedTrackLyrics,
  type LyricLine,
} from '#/lib/lyrics'
import { showToast } from '#/lib/toast'
import {
  cancelSpinRamp,
  connectAudioElement,
  playNeedleDrop,
  playNeedleLift,
  rampSpinDownAndPause,
  rampSpinUp,
} from '#/lib/vinylAudioEngine'

export interface AudioPlayerState {
  albumSlug: string | null
  trackId: string | null
  isPlaying: boolean
  isLoading: boolean
  currentTime: number
  duration: number
  error: string | null
}

export interface AudioPlayerMetaState {
  albumSlug: string | null
  trackId: string | null
  isPlaying: boolean
  isLoading: boolean
  error: string | null
}

const initialState: AudioPlayerState = {
  albumSlug: null,
  trackId: null,
  isPlaying: false,
  isLoading: false,
  currentTime: 0,
  duration: 0,
  error: null,
}

const initialMetaState: AudioPlayerMetaState = {
  albumSlug: null,
  trackId: null,
  isPlaying: false,
  isLoading: false,
  error: null,
}

const STORAGE_KEY = 'vinyl-player-playback-v1'
const PERSIST_INTERVAL_MS = 2000
const CACHE_AFTER_PLAY_MS = 12_000

let state: AudioPlayerState = initialState
let metaState: AudioPlayerMetaState = initialMetaState
let audioEl: HTMLAudioElement | null = null
let loadedAudioUrl: string | null = null
let loadedTrackCacheKey: string | null = null
let activeBlobUrl: string | null = null
let cacheScheduleTimerId: number | null = null
let cacheAbortController: AbortController | null = null
let cacheCandidate: { trackId: string; version: number; audioUrl: string } | null = null
let nextPreloadTrackKey: string | null = null
let nextPreloadAbortController: AbortController | null = null
let isSpinningDownToPause = false
let pendingSeekTime: number | null = null
let playRequestId = 0
let isSwitchingSource = false
let mockTimerId: number | null = null
let hasRestored = false
let lifecycleBound = false
let lastPersistedAt = 0
let activeLyricsTrackId: string | null = null
let activeLyrics: Array<LyricLine> | null = null
let lyricTimerId: number | null = null
let lastMediaSessionSignature: string | null = null
let lastMediaSessionPositionSyncAt = 0
const listeners = new Set<() => void>()
const metaListeners = new Set<() => void>()

interface PersistedPlayback {
  albumSlug: string
  trackId: string
  currentTime: number
}

function persistPlayback(force = false): void {
  if (typeof window === 'undefined' || !state.albumSlug || !state.trackId) {
    return
  }
  const now = Date.now()
  if (!force && now - lastPersistedAt < PERSIST_INTERVAL_MS) {
    return
  }
  lastPersistedAt = now
  const payload: PersistedPlayback = {
    albumSlug: state.albumSlug,
    trackId: state.trackId,
    currentTime: Math.max(0, state.currentTime),
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // Ignore quota / private-mode storage errors
  }
}

export function flushPersistedPlayback(): void {
  persistPlayback(true)
}

function handleVisibilityChange(): void {
  if (document.visibilityState === 'hidden') {
    persistPlayback(true)
  }
  if (getActiveTrackContext()) {
    syncMediaSessionActionHandlers()
  }
  syncMediaSessionMetadata()
  syncMediaSessionPositionState()
}

function revokeActiveBlobUrl(): void {
  if (activeBlobUrl) {
    URL.revokeObjectURL(activeBlobUrl)
    activeBlobUrl = null
  }
}

function cancelScheduledCaching(): void {
  if (cacheScheduleTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(cacheScheduleTimerId)
    cacheScheduleTimerId = null
  }
  if (cacheAbortController) {
    cacheAbortController.abort()
    cacheAbortController = null
  }
  cacheCandidate = null
}

function flushTrackCacheNow(): void {
  if (!cacheCandidate) {
    return
  }
  const candidate = cacheCandidate
  if (cacheScheduleTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(cacheScheduleTimerId)
    cacheScheduleTimerId = null
  }
  cacheCandidate = null
  if (cacheAbortController) {
    cacheAbortController.abort()
  }
  const controller = new AbortController()
  cacheAbortController = controller
  void cacheTrackAudio({
    audioUrl: candidate.audioUrl,
    lyrics: getCachedTrackLyrics(candidate.trackId) ?? null,
    signal: controller.signal,
    trackId: candidate.trackId,
    version: candidate.version,
  }).finally(() => {
    if (cacheAbortController === controller) {
      cacheAbortController = null
    }
  })
}

function cancelNextTrackPreload(): void {
  if (nextPreloadAbortController) {
    nextPreloadAbortController.abort()
    nextPreloadAbortController = null
  }
  nextPreloadTrackKey = null
}

function maybePreloadNextTrack(currentTime: number, duration: number): void {
  if (
    typeof window === 'undefined' ||
    !state.isPlaying ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration - currentTime > 15
  ) {
    return
  }
  const active = getActiveTrackContext()
  if (!active) {
    return
  }
  const nextContext = getAdjacentTrackContext(active.album, active.track.id, 1)
  if (!nextContext || nextContext.track.id === active.track.id) {
    return
  }
  const nextTrack = nextContext.track
  const nextVersion = getTrackAudioVersion(nextTrack)
  const nextKey = `${nextTrack.id}:${nextVersion}`
  if (nextPreloadTrackKey === nextKey || hasCachedTrackAudio(nextTrack.id, nextVersion)) {
    return
  }
  const nextAudioUrl = getTrackAudioUrl(nextTrack)
  if (!nextAudioUrl) {
    return
  }

  cancelNextTrackPreload()
  nextPreloadTrackKey = nextKey
  const controller = new AbortController()
  nextPreloadAbortController = controller

  void (nextTrack.lyricsKey ? loadTrackLyrics(nextTrack.id) : Promise.resolve(null))
    .then((lyrics) => {
      if (controller.signal.aborted) {
        return
      }
      return cacheTrackAudio({
        audioUrl: nextAudioUrl,
        lyrics: lyrics ?? null,
        signal: controller.signal,
        trackId: nextTrack.id,
        version: nextVersion,
      })
    })
    .finally(() => {
      if (nextPreloadAbortController === controller) {
        nextPreloadAbortController = null
      }
    })
}

function scheduleTrackCaching(track: Track, audioUrl: string): void {
  cancelScheduledCaching()
  if (typeof window === 'undefined' || isTrackUnavailable(track)) {
    return
  }
  const version = getTrackAudioVersion(track)
  if (hasCachedTrackAudio(track.id, version)) {
    return
  }
  cacheCandidate = {
    audioUrl,
    trackId: track.id,
    version,
  }
  cacheScheduleTimerId = window.setTimeout(() => {
    cacheScheduleTimerId = null
    if (state.isPlaying && state.trackId === track.id) {
      flushTrackCacheNow()
    } else {
      cacheCandidate = null
    }
  }, CACHE_AFTER_PLAY_MS)
}

function bindPersistenceLifecycle(): void {
  if (lifecycleBound || typeof window === 'undefined') {
    return
  }
  lifecycleBound = true
  warmAudioCacheIndex()
  window.addEventListener('pagehide', flushPersistedPlayback)
  window.addEventListener('beforeunload', flushPersistedPlayback)
  document.addEventListener('visibilitychange', handleVisibilityChange)
}

function restorePersistedPlayback(): void {
  if (hasRestored || typeof window === 'undefined') {
    return
  }
  hasRestored = true
  bindPersistenceLifecycle()

  // Don't overwrite if playback was already started before subscribe
  if (state.albumSlug && state.trackId) {
    return
  }

  let raw: string | null
  try {
    raw = window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return
  }
  if (!raw) {
    return
  }

  try {
    const parsed = JSON.parse(raw) as Partial<PersistedPlayback>
    if (typeof parsed.albumSlug !== 'string' || typeof parsed.trackId !== 'string') {
      return
    }
    const album = getClientAlbum(parsed.albumSlug)
    const track = album?.tracks.find((item) => item.id === parsed.trackId)
    if (!album || !track || isTrackUnavailable(track)) {
      return
    }
    const rawTime =
      typeof parsed.currentTime === 'number' && Number.isFinite(parsed.currentTime)
        ? parsed.currentTime
        : 0
    const restoredTime = rawTime > 0 && rawTime < Math.max(0, track.duration - 1) ? rawTime : 0

    pendingSeekTime = restoredTime > 0 ? restoredTime : null
    setState({
      albumSlug: album.slug,
      trackId: track.id,
      isPlaying: false,
      isLoading: false,
      currentTime: restoredTime,
      duration: track.duration,
      error: null,
    })
    prepareTrackLyrics(album, track)
    syncMediaSessionMetadata(true)
    syncMediaSessionPositionState()
  } catch {
    // Ignore corrupted storage payload
  }
}

function applyPendingSeek(el: HTMLAudioElement): void {
  if (pendingSeekTime === null) {
    return
  }
  const target = pendingSeekTime
  const maxDuration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : state.duration
  const clamped = maxDuration > 0 ? Math.max(0, Math.min(maxDuration, target)) : Math.max(0, target)
  try {
    el.currentTime = clamped
    pendingSeekTime = null
  } catch {
    // Wait for loadedmetadata if element is not seekable yet
  }
}

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function emitMeta(): void {
  for (const listener of metaListeners) {
    listener()
  }
}

function setState(patch: Partial<AudioPlayerState>): void {
  state = { ...state, ...patch }
  emit()

  if (
    metaState.albumSlug !== state.albumSlug ||
    metaState.trackId !== state.trackId ||
    metaState.isPlaying !== state.isPlaying ||
    metaState.isLoading !== state.isLoading ||
    metaState.error !== state.error
  ) {
    metaState = {
      albumSlug: state.albumSlug,
      trackId: state.trackId,
      isPlaying: state.isPlaying,
      isLoading: state.isLoading,
      error: state.error,
    }
    emitMeta()
  }
}

function stopMockClock(): void {
  if (mockTimerId !== null && typeof window !== 'undefined') {
    window.clearInterval(mockTimerId)
    mockTimerId = null
  }
}

function startMockClock(): void {
  stopMockClock()
  if (typeof window === 'undefined') {
    return
  }
  mockTimerId = window.setInterval(() => {
    if (!state.isPlaying) {
      return
    }
    const nextTime = state.currentTime + 0.25
    if (state.duration > 0 && nextTime >= state.duration) {
      playNextTrack()
    } else {
      setState({ currentTime: nextTime })
      persistPlayback()
      syncMediaSessionMetadata()
    }
  }, 250)
}

function getAudioElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined') {
    return null
  }
  if (!audioEl) {
    audioEl = new Audio()
    audioEl.crossOrigin = 'anonymous'
    audioEl.preload = 'metadata'
    audioEl.addEventListener('timeupdate', () => {
      if (!audioEl || !isLoadedAudioCurrent() || pendingSeekTime !== null) {
        return
      }
      const nextDuration = Number.isFinite(audioEl.duration) ? audioEl.duration : state.duration
      setState({
        currentTime: audioEl.currentTime,
        duration: nextDuration,
      })
      persistPlayback()
      syncMediaSessionMetadata()
      const nowMs = Date.now()
      if (nowMs - lastMediaSessionPositionSyncAt >= 1000) {
        lastMediaSessionPositionSyncAt = nowMs
        syncMediaSessionPositionState()
      }
      maybePreloadNextTrack(audioEl.currentTime, nextDuration)
    })
    audioEl.addEventListener('loadedmetadata', () => {
      if (!audioEl || !isLoadedAudioCurrent()) {
        return
      }
      applyPendingSeek(audioEl)
      setState({
        currentTime: pendingSeekTime ?? audioEl.currentTime,
        duration: Number.isFinite(audioEl.duration) ? audioEl.duration : state.duration,
        isLoading: false,
      })
      syncMediaSessionActionHandlers()
      syncMediaSessionMetadata()
      syncMediaSessionPositionState()
    })
    audioEl.addEventListener('durationchange', () => {
      if (!audioEl || !isLoadedAudioCurrent() || !Number.isFinite(audioEl.duration)) {
        return
      }
      setState({ duration: audioEl.duration })
      syncMediaSessionPositionState()
    })
    audioEl.addEventListener('seeked', () => {
      if (!audioEl || !isLoadedAudioCurrent()) {
        return
      }
      setState({ currentTime: audioEl.currentTime })
      syncMediaSessionMetadata()
      syncMediaSessionPositionState()
    })
    audioEl.addEventListener('ratechange', () => {
      if (!isLoadedAudioCurrent()) {
        return
      }
      syncMediaSessionMetadata()
      syncMediaSessionPositionState()
    })
    audioEl.addEventListener('playing', () => {
      if (!isLoadedAudioCurrent() || isSpinningDownToPause) {
        return
      }
      setState({ isPlaying: true, isLoading: false, error: null })
      persistPlayback(true)
      syncMediaSessionActionHandlers()
      syncMediaSessionMetadata()
      syncMediaSessionPositionState()
    })
    audioEl.addEventListener('pause', () => {
      if (!audioEl || isSwitchingSource || !isLoadedAudioCurrent() || !audioEl.paused) {
        return
      }
      if (audioEl.readyState === 0 && state.isLoading && state.isPlaying) {
        return
      }
      setState({ isPlaying: false })
      persistPlayback(true)
      clearLyricSyncTimer()
      syncMediaSessionMetadata()
      syncMediaSessionPositionState()
    })
    audioEl.addEventListener('canplay', () => {
      if (!isLoadedAudioCurrent()) {
        return
      }
      if (state.isLoading) {
        setState({ isLoading: false })
      }
    })
    audioEl.addEventListener('waiting', () => {
      if (!isLoadedAudioCurrent()) {
        return
      }
      setState({ isLoading: true })
    })
    audioEl.addEventListener('ended', () => {
      if (!isLoadedAudioCurrent()) {
        return
      }
      flushTrackCacheNow()
      playNextTrack()
    })
    audioEl.addEventListener('error', () => {
      if (!isLoadedAudioCurrent()) {
        return
      }
      cancelScheduledCaching()
      setState({ isPlaying: false, isLoading: false, error: '音频加载失败' })
      showToast('音频加载失败，请重试', { id: 'audio-error', tone: 'error' })
      clearLyricSyncTimer()
      syncMediaSessionPositionState()
    })
  }
  return audioEl
}

function getActiveTrackContext(): { album: Album; track: Track } | null {
  if (!state.albumSlug || !state.trackId) {
    return null
  }
  const album = getClientAlbum(state.albumSlug)
  const track = album?.tracks.find((item) => item.id === state.trackId)
  if (!album || !track || isTrackUnavailable(track)) {
    return null
  }
  return { album, track }
}

function isLoadedAudioCurrent(): boolean {
  if (!audioEl || !audioEl.src || !loadedAudioUrl || !loadedTrackCacheKey) {
    return false
  }
  const ctx = getActiveTrackContext()
  if (!ctx) {
    return false
  }
  return `${ctx.track.id}:${getTrackAudioVersion(ctx.track)}` === loadedTrackCacheKey
}

function getPlaybackCurrentTime(): number {
  if (isLoadedAudioCurrent() && audioEl && pendingSeekTime === null) {
    return audioEl.currentTime
  }
  return state.currentTime
}

function getPlaybackDuration(track: Track): number {
  if (
    isLoadedAudioCurrent() &&
    audioEl &&
    Number.isFinite(audioEl.duration) &&
    audioEl.duration > 0
  ) {
    return audioEl.duration
  }
  return state.duration > 0 ? state.duration : track.duration
}

function clearLyricSyncTimer(): void {
  if (lyricTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(lyricTimerId)
    lyricTimerId = null
  }
}

function setMediaSessionActionHandler(
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null
): void {
  try {
    navigator.mediaSession.setActionHandler(action, handler)
  } catch {
    // Ignore unsupported MediaSession actions
  }
}

function syncMediaSessionActionHandlers(): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
    return
  }

  setMediaSessionActionHandler('play', () => togglePlayPause(true))
  setMediaSessionActionHandler('pause', () => togglePlayPause(false))
  // Explicitly clear ±10s skip handlers so iOS Lock Screen / Control Center shows previous/next track
  setMediaSessionActionHandler('seekbackward', null)
  setMediaSessionActionHandler('seekforward', null)
  setMediaSessionActionHandler('previoustrack', () => playPrevTrack({ autoPlay: state.isPlaying }))
  setMediaSessionActionHandler('nexttrack', () => playNextTrack({ autoPlay: state.isPlaying }))
  setMediaSessionActionHandler('seekto', (details) => {
    if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
      seekTo(details.seekTime, { fastSeek: Boolean(details.fastSeek) })
    }
  })
}

interface MediaSessionLyricResolution {
  lyricText: string | null
  nextChangeTime: number | null
}

function resolveMediaSessionLyric(
  lines: ReadonlyArray<LyricLine> | null,
  currentTime: number
): MediaSessionLyricResolution {
  if (!lines || lines.length === 0) {
    return { lyricText: null, nextChangeTime: null }
  }
  const idx = findActiveLyricIndex(lines, currentTime)
  const rawText = idx >= 0 ? lines[idx].text.trim() : ''
  const lyricText = rawText.length > 0 ? rawText : null

  let nextChangeTime: number | null = null
  for (let i = idx + 1; i < lines.length; i += 1) {
    const candidate = lines[i]
    if (candidate.time <= currentTime) {
      continue
    }
    const candidateText = candidate.text.trim()
    const normalizedCandidate = candidateText.length > 0 ? candidateText : null
    if (normalizedCandidate !== lyricText) {
      nextChangeTime = candidate.time
      break
    }
  }

  return { lyricText, nextChangeTime }
}

function scheduleNextLyricSync(nextChangeTime: number | null): void {
  clearLyricSyncTimer()
  if (typeof window === 'undefined' || !state.isPlaying || nextChangeTime === null) {
    return
  }
  const currentTime = getPlaybackCurrentTime()
  const playbackRate =
    audioEl && Number.isFinite(audioEl.playbackRate) && audioEl.playbackRate > 0
      ? audioEl.playbackRate
      : 1
  const remainingMs = ((nextChangeTime - currentTime) / playbackRate) * 1000
  const delayMs = Math.max(20, Math.ceil(remainingMs) + 16)
  lyricTimerId = window.setTimeout(() => {
    lyricTimerId = null
    syncMediaSessionMetadata()
  }, delayMs)
}

function syncMediaSessionMetadata(force = false): void {
  const ctx = getActiveTrackContext()
  if (!ctx) {
    clearLyricSyncTimer()
    return
  }

  const { album, track } = ctx
  const lines = activeLyricsTrackId === track.id ? activeLyrics : null
  const currentTime = getPlaybackCurrentTime()
  const { lyricText, nextChangeTime } = resolveMediaSessionLyric(lines, currentTime)

  const artist = lyricText ?? getClientCatalog()?.artist.name ?? DEFAULT_ARTIST_NAME
  const optimizedCoverUrl = isOptimizedCoverUnavailable() ? null : getOgCoverUrl(album.cover.key)
  const coverUrl = optimizedCoverUrl ?? getMediaUrl(album.cover.key)
  const artworkSize = optimizedCoverUrl ? '600x600' : '512x512'
  const signature = `${track.id}\0${track.title}\0${artist}\0${album.title}\0${coverUrl ?? ''}`

  if (force || signature !== lastMediaSessionSignature) {
    lastMediaSessionSignature = signature
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      if (force) {
        syncMediaSessionActionHandlers()
      }
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.title,
          artist,
          album: album.title,
          artwork: coverUrl ? [{ src: coverUrl, sizes: artworkSize, type: 'image/jpeg' }] : [],
        })
        syncMediaSessionPositionState()
      } catch {
        // Ignore unsupported MediaSession metadata errors
      }
    }
  }

  scheduleNextLyricSync(nextChangeTime)
}

function syncMediaSessionPositionState(): void {
  if (
    typeof navigator === 'undefined' ||
    !('mediaSession' in navigator) ||
    typeof navigator.mediaSession.setPositionState !== 'function'
  ) {
    return
  }
  const ctx = getActiveTrackContext()
  if (!ctx) {
    return
  }
  const duration = getPlaybackDuration(ctx.track)
  if (!Number.isFinite(duration) || duration <= 0) {
    return
  }
  const rawPosition = getPlaybackCurrentTime()
  const position = Math.max(0, Math.min(duration, Number.isFinite(rawPosition) ? rawPosition : 0))
  const playbackRate =
    audioEl && Number.isFinite(audioEl.playbackRate) && audioEl.playbackRate > 0
      ? audioEl.playbackRate
      : 1
  try {
    navigator.mediaSession.playbackState = state.isPlaying ? 'playing' : 'paused'
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate,
      position,
    })
  } catch {
    // Ignore unsupported or invalid position state
  }
}

function prepareTrackLyrics(album: Album, track: Track): void {
  if (typeof window === 'undefined' || isTrackUnavailable(track)) {
    return
  }
  const cached = track.lyricsKey ? getCachedTrackLyrics(track.id) : null
  if (cached !== undefined) {
    activeLyricsTrackId = track.id
    activeLyrics = cached
  } else {
    activeLyricsTrackId = track.id
    activeLyrics = null
    const requestedTrackId = track.id
    const requestedVersion = getTrackAudioVersion(track)
    void loadTrackLyrics(requestedTrackId).then((lines) => {
      if (lines) {
        void updateCachedTrackLyrics(requestedTrackId, requestedVersion, lines)
      }
      if (state.trackId !== requestedTrackId) {
        return
      }
      activeLyricsTrackId = requestedTrackId
      activeLyrics = lines
      syncMediaSessionMetadata()
    })
  }

  // Warm the next track's LRC cache (including across album boundaries) so auto-advance switches seamlessly
  const nextCtx = getAdjacentTrackContext(album, track.id, 1)
  if (
    nextCtx &&
    nextCtx.track.id !== track.id &&
    nextCtx.track.lyricsKey &&
    getCachedTrackLyrics(nextCtx.track.id) === undefined
  ) {
    void loadTrackLyrics(nextCtx.track.id)
  }
}

export function subscribeAudioPlayer(listener: () => void): () => void {
  restorePersistedPlayback()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getAudioPlayerSnapshot(): AudioPlayerState {
  return state
}

export function subscribeAudioPlayerMeta(listener: () => void): () => void {
  restorePersistedPlayback()
  metaListeners.add(listener)
  return () => {
    metaListeners.delete(listener)
  }
}

export function getAudioPlayerMetaSnapshot(): AudioPlayerMetaState {
  return metaState
}

export function useAudioPlayer(): AudioPlayerState {
  return useSyncExternalStore(subscribeAudioPlayer, getAudioPlayerSnapshot, () => initialState)
}

/**
 * Subscribe only to track/playback metadata (excludes high-frequency `currentTime` updates)
 * so components like PlayerDock and AlbumDetailPage do not re-render 4x/sec during playback.
 */
export function useAudioPlayerMeta(): AudioPlayerMetaState {
  return useSyncExternalStore(
    subscribeAudioPlayerMeta,
    getAudioPlayerMetaSnapshot,
    () => initialMetaState
  )
}

export interface PlayTrackOptions {
  autoPlay?: boolean
}

function startElementPlayback(params: {
  album: Album
  audioUrl: string
  el: HTMLAudioElement
  isRetry: boolean
  nextTime: number
  track: Track
}): void {
  const { album, audioUrl, el, isRetry, nextTime, track } = params
  const version = getTrackAudioVersion(track)
  const trackCacheKey = `${track.id}:${version}`
  const isAlreadyLoaded =
    !isRetry && loadedTrackCacheKey === trackCacheKey && loadedAudioUrl !== null
  const requestId = ++playRequestId

  const playLoadedElement = () => {
    void el.play().catch((error: unknown) => {
      if (requestId !== playRequestId) {
        return
      }
      if (error instanceof DOMException && error.name === 'AbortError') {
        return
      }
      setState({ isPlaying: false, isLoading: false })
      clearLyricSyncTimer()
      syncMediaSessionPositionState()
    })
  }

  if (isAlreadyLoaded) {
    if (pendingSeekTime !== null && el.readyState >= 1) {
      applyPendingSeek(el)
    }
    if (!activeBlobUrl) {
      scheduleTrackCaching(track, audioUrl)
    }
    playLoadedElement()
    return
  }

  cancelScheduledCaching()

  const assignAndPlay = (
    srcUrl: string,
    ownedBlobUrl: string | null,
    shouldScheduleCache: boolean
  ) => {
    if (requestId !== playRequestId) {
      if (ownedBlobUrl) {
        URL.revokeObjectURL(ownedBlobUrl)
      }
      return
    }
    if (activeBlobUrl && activeBlobUrl !== ownedBlobUrl) {
      revokeActiveBlobUrl()
    }
    activeBlobUrl = ownedBlobUrl
    loadedAudioUrl = srcUrl
    loadedTrackCacheKey = trackCacheKey
    isSwitchingSource = true
    el.src = srcUrl
    if (nextTime > 0) {
      pendingSeekTime = nextTime
    } else {
      pendingSeekTime = null
      el.currentTime = 0
    }
    if (isRetry) {
      el.load()
    }
    isSwitchingSource = false
    if (shouldScheduleCache) {
      scheduleTrackCaching(track, audioUrl)
    }
    playLoadedElement()
  }

  if (!isRetry && hasCachedTrackAudio(track.id, version)) {
    void getCachedTrackMedia(track.id, version).then((cached) => {
      if (requestId !== playRequestId) {
        return
      }
      if (cached) {
        if (cached.lyrics) {
          seedCachedTrackLyrics(track.id, cached.lyrics)
          prepareTrackLyrics(album, track)
          syncMediaSessionMetadata()
        }
        const blobUrl = URL.createObjectURL(cached.blob)
        assignAndPlay(blobUrl, blobUrl, false)
      } else {
        assignAndPlay(audioUrl, null, true)
      }
    })
    return
  }

  assignAndPlay(audioUrl, null, true)
}

export function playTrack(album: Album, track: Track, options?: PlayTrackOptions): void {
  if (isTrackUnavailable(track)) {
    return
  }
  bindPersistenceLifecycle()
  const shouldPlay = options?.autoPlay ?? true
  const wasPlaying = state.isPlaying
  const audioUrl = getTrackAudioUrl(track)
  const isSameTrack = state.albumSlug === album.slug && state.trackId === track.id
  const nextTime = isSameTrack ? state.currentTime : 0

  // Graceful preview mode when VITE_MEDIA_BASE_URL is not configured locally
  if (!audioUrl) {
    pendingSeekTime = null
    if (shouldPlay && !wasPlaying) {
      playNeedleDrop()
    } else if (!shouldPlay && wasPlaying) {
      playNeedleLift()
    }
    setState({
      albumSlug: album.slug,
      trackId: track.id,
      isPlaying: shouldPlay,
      isLoading: false,
      currentTime: nextTime,
      duration: track.duration,
      error: null,
    })
    persistPlayback(true)
    prepareTrackLyrics(album, track)
    if (shouldPlay) {
      startMockClock()
    } else {
      stopMockClock()
      clearLyricSyncTimer()
    }
    syncMediaSessionMetadata(true)
    syncMediaSessionPositionState()
    return
  }

  stopMockClock()
  if (!shouldPlay) {
    playRequestId += 1
    cancelScheduledCaching()
    cancelNextTrackPreload()
    isSpinningDownToPause = false
    if (audioEl) {
      cancelSpinRamp(audioEl)
      isSwitchingSource = true
      audioEl.pause()
      isSwitchingSource = false
    }
    if (!isSameTrack) {
      revokeActiveBlobUrl()
      loadedAudioUrl = null
      loadedTrackCacheKey = null
      pendingSeekTime = null
    }
    setState({
      albumSlug: album.slug,
      trackId: track.id,
      isPlaying: false,
      isLoading: false,
      currentTime: nextTime,
      duration: track.duration,
      error: null,
    })
    persistPlayback(true)
    prepareTrackLyrics(album, track)
    clearLyricSyncTimer()
    syncMediaSessionMetadata(true)
    syncMediaSessionPositionState()
    return
  }

  const el = getAudioElement()
  if (!el) {
    return
  }

  isSpinningDownToPause = false
  connectAudioElement(el)
  if (!wasPlaying) {
    // Only trigger needle drop + spin-up when transitioning from paused/idle to playing
    playNeedleDrop()
    rampSpinUp(el)
  } else {
    // Track-to-track skip while already playing: crisp transition without needle drop
    cancelSpinRamp(el)
  }

  const trackCacheKey = `${track.id}:${getTrackAudioVersion(track)}`
  const isAlreadyLoaded =
    isSameTrack && loadedTrackCacheKey === trackCacheKey && loadedAudioUrl !== null

  setState({
    albumSlug: album.slug,
    trackId: track.id,
    isPlaying: true,
    isLoading: !isAlreadyLoaded || el.readyState < 2,
    currentTime: nextTime,
    duration: track.duration,
    error: null,
  })
  persistPlayback(true)
  prepareTrackLyrics(album, track)

  startElementPlayback({
    album,
    audioUrl,
    el,
    isRetry: false,
    nextTime,
    track,
  })
  syncMediaSessionMetadata(true)
  syncMediaSessionPositionState()
}

export function togglePlayPause(forcePlay?: boolean): void {
  bindPersistenceLifecycle()
  const targetPlay = forcePlay ?? !state.isPlaying
  const album = state.albumSlug ? getClientAlbum(state.albumSlug) : null
  const track = album?.tracks.find((t) => t.id === state.trackId) ?? null
  if (!album || !track || isTrackUnavailable(track)) {
    return
  }

  const audioUrl = getTrackAudioUrl(track)
  if (!audioUrl) {
    if (targetPlay && !state.isPlaying) {
      playNeedleDrop()
    } else if (!targetPlay && state.isPlaying) {
      playNeedleLift()
    }
    setState({ isPlaying: targetPlay })
    persistPlayback(true)
    if (targetPlay) {
      prepareTrackLyrics(album, track)
      startMockClock()
    } else {
      stopMockClock()
      clearLyricSyncTimer()
    }
    syncMediaSessionMetadata()
    syncMediaSessionPositionState()
    return
  }

  const el = getAudioElement()
  if (!el) {
    return
  }

  if (targetPlay) {
    const isRetry = Boolean(state.error)
    const trackCacheKey = `${track.id}:${getTrackAudioVersion(track)}`
    const isAlreadyLoaded =
      !isRetry && loadedTrackCacheKey === trackCacheKey && loadedAudioUrl !== null

    isSpinningDownToPause = false
    connectAudioElement(el)
    if (!state.isPlaying) {
      playNeedleDrop()
      rampSpinUp(el)
    }

    setState({
      isPlaying: true,
      isLoading: !isAlreadyLoaded || el.readyState < 2,
      error: null,
    })
    prepareTrackLyrics(album, track)

    startElementPlayback({
      album,
      audioUrl,
      el,
      isRetry,
      nextTime: state.currentTime,
      track,
    })
    syncMediaSessionMetadata()
    syncMediaSessionPositionState()
  } else {
    playRequestId += 1
    cancelScheduledCaching()
    playNeedleLift()
    isSpinningDownToPause = true
    rampSpinDownAndPause(el, () => {
      isSpinningDownToPause = false
    })
    setState({ isPlaying: false })
    persistPlayback(true)
    clearLyricSyncTimer()
    syncMediaSessionMetadata()
    syncMediaSessionPositionState()
  }
}

function getAdjacentTrackContext(
  album: Album,
  trackId: string | null,
  direction: 1 | -1
): { album: Album; track: Track } | null {
  const currentTrackIdx = album.tracks.findIndex((item) => item.id === trackId)
  if (direction === 1) {
    if (currentTrackIdx >= 0) {
      for (let i = currentTrackIdx + 1; i < album.tracks.length; i += 1) {
        const candidate = album.tracks[i]
        if (candidate && !isTrackUnavailable(candidate)) {
          return { album, track: candidate }
        }
      }
    }
  } else if (currentTrackIdx > 0) {
    for (let i = currentTrackIdx - 1; i >= 0; i -= 1) {
      const candidate = album.tracks[i]
      if (candidate && !isTrackUnavailable(candidate)) {
        return { album, track: candidate }
      }
    }
  }

  const allAlbums = getClientAlbums()
  const currentAlbumIdx = allAlbums.findIndex((item) => item.slug === album.slug)
  if (currentAlbumIdx < 0 || allAlbums.length === 0) {
    return null
  }

  for (let offset = 1; offset <= allAlbums.length; offset += 1) {
    const candidateIdx =
      (currentAlbumIdx + direction * offset + allAlbums.length) % allAlbums.length
    const candidateAlbum = allAlbums[candidateIdx]
    if (!candidateAlbum || candidateAlbum.tracks.length === 0) {
      continue
    }
    if (direction === 1) {
      for (const candidateTrack of candidateAlbum.tracks) {
        if (!isTrackUnavailable(candidateTrack)) {
          return { album: candidateAlbum, track: candidateTrack }
        }
      }
    } else {
      for (let i = candidateAlbum.tracks.length - 1; i >= 0; i -= 1) {
        const candidateTrack = candidateAlbum.tracks[i]
        if (candidateTrack && !isTrackUnavailable(candidateTrack)) {
          return { album: candidateAlbum, track: candidateTrack }
        }
      }
    }
  }

  return null
}

export function retryCurrentTrack(): void {
  if (!state.albumSlug || !state.trackId) {
    return
  }
  togglePlayPause(true)
}

export function playNextTrack(options?: PlayTrackOptions): void {
  if (!state.albumSlug) {
    return
  }
  const album = getClientAlbum(state.albumSlug)
  if (!album || album.tracks.length === 0) {
    return
  }
  const nextCtx = getAdjacentTrackContext(album, state.trackId, 1)
  if (nextCtx) {
    playTrack(nextCtx.album, nextCtx.track, options)
  }
}

export function playPrevTrack(options?: PlayTrackOptions): void {
  if (!state.albumSlug) {
    return
  }
  const album = getClientAlbum(state.albumSlug)
  if (!album || album.tracks.length === 0) {
    return
  }
  const currentIdx = album.tracks.findIndex((t) => t.id === state.trackId)
  // If >3 seconds in, restart current track like a real player
  if (state.currentTime > 3 && currentIdx >= 0) {
    seekTo(0)
    return
  }
  const prevCtx = getAdjacentTrackContext(album, state.trackId, -1)
  if (prevCtx) {
    playTrack(prevCtx.album, prevCtx.track, options)
  }
}

export interface SeekToOptions {
  fastSeek?: boolean
}

export function seekTo(seconds: number, options?: SeekToOptions): void {
  const maxDuration =
    isLoadedAudioCurrent() && audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0
      ? audioEl.duration
      : state.duration > 0
        ? state.duration
        : 0
  const clamped = Math.max(0, Math.min(maxDuration, seconds))
  if (isLoadedAudioCurrent() && audioEl && audioEl.readyState >= 1) {
    if (options?.fastSeek && typeof audioEl.fastSeek === 'function') {
      audioEl.fastSeek(clamped)
    } else {
      audioEl.currentTime = clamped
    }
    pendingSeekTime = null
  } else {
    pendingSeekTime = clamped
  }
  setState({ currentTime: clamped })
  if (!options?.fastSeek) {
    persistPlayback(true)
    syncMediaSessionMetadata()
  }
  syncMediaSessionPositionState()
}

export function engageTouchBrake(): void {
  if (!state.isPlaying) {
    return
  }
  if (audioEl && !audioEl.paused) {
    isSpinningDownToPause = true
    rampSpinDownAndPause(audioEl, () => {
      isSpinningDownToPause = false
    })
  } else {
    stopMockClock()
  }
  setState({ isPlaying: false })
  clearLyricSyncTimer()
  syncMediaSessionMetadata()
  syncMediaSessionPositionState()
}

export function releaseTouchBrake(resumePlay: boolean): void {
  if (!resumePlay) {
    return
  }
  const active = getActiveTrackContext()
  if (!active) {
    return
  }
  const audioUrl = getTrackAudioUrl(active.track)
  if (!audioUrl) {
    setState({ isPlaying: true })
    prepareTrackLyrics(active.album, active.track)
    startMockClock()
    syncMediaSessionMetadata()
    syncMediaSessionPositionState()
    return
  }
  const el = getAudioElement()
  if (!el) {
    return
  }
  isSpinningDownToPause = false
  connectAudioElement(el)
  rampSpinUp(el)
  setState({ isPlaying: true, error: null })
  prepareTrackLyrics(active.album, active.track)
  startElementPlayback({
    album: active.album,
    audioUrl,
    el,
    isRetry: false,
    nextTime: state.currentTime,
    track: active.track,
  })
  syncMediaSessionMetadata()
  syncMediaSessionPositionState()
}
