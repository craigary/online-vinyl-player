import { useSyncExternalStore } from 'react'

import { albumMap, catalog, getMediaUrl, type Album, type Track } from '#/lib/catalog'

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

let state: AudioPlayerState = initialState
let metaState: AudioPlayerMetaState = initialMetaState
let audioEl: HTMLAudioElement | null = null
let loadedAudioUrl: string | null = null
let pendingSeekTime: number | null = null
let mockTimerId: number | null = null
let hasRestored = false
let lifecycleBound = false
let lastPersistedAt = 0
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

function flushPersistedPlayback(): void {
  persistPlayback(true)
}

function handleVisibilityChange(): void {
  if (document.visibilityState === 'hidden') {
    persistPlayback(true)
  }
}

function bindPersistenceLifecycle(): void {
  if (lifecycleBound || typeof window === 'undefined') {
    return
  }
  lifecycleBound = true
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
    const album = albumMap.get(parsed.albumSlug)
    const track = album?.tracks.find((item) => item.id === parsed.trackId)
    if (!album || !track) {
      return
    }
    const rawTime =
      typeof parsed.currentTime === 'number' && Number.isFinite(parsed.currentTime)
        ? parsed.currentTime
        : 0
    const restoredTime = rawTime > 0 && rawTime < Math.max(0, track.duration - 1) ? rawTime : 0

    pendingSeekTime = restoredTime > 0 ? restoredTime : null
    updateMediaSession(album, track)
    setState({
      albumSlug: album.slug,
      trackId: track.id,
      isPlaying: false,
      isLoading: false,
      currentTime: restoredTime,
      duration: track.duration,
      error: null,
    })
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
    }
  }, 250)
}

function getAudioElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined') {
    return null
  }
  if (!audioEl) {
    audioEl = new Audio()
    audioEl.preload = 'metadata'
    audioEl.addEventListener('timeupdate', () => {
      if (!audioEl) {
        return
      }
      if (pendingSeekTime !== null) {
        return
      }
      setState({
        currentTime: audioEl.currentTime,
        duration: Number.isFinite(audioEl.duration) ? audioEl.duration : state.duration,
      })
      persistPlayback()
    })
    audioEl.addEventListener('loadedmetadata', () => {
      if (!audioEl) {
        return
      }
      applyPendingSeek(audioEl)
      setState({
        currentTime: pendingSeekTime ?? audioEl.currentTime,
        duration: Number.isFinite(audioEl.duration) ? audioEl.duration : state.duration,
        isLoading: false,
      })
    })
    audioEl.addEventListener('playing', () => {
      setState({ isPlaying: true, isLoading: false, error: null })
      persistPlayback(true)
    })
    audioEl.addEventListener('pause', () => {
      setState({ isPlaying: false })
      persistPlayback(true)
    })
    audioEl.addEventListener('waiting', () => {
      setState({ isLoading: true })
    })
    audioEl.addEventListener('ended', () => {
      playNextTrack()
    })
    audioEl.addEventListener('error', () => {
      setState({ isLoading: false, error: '音频加载失败' })
    })
  }
  return audioEl
}

function updateMediaSession(album: Album, track: Track): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
    return
  }
  const coverUrl = getMediaUrl(album.cover.key)
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: catalog.artist.name,
      album: album.title,
      artwork: coverUrl ? [{ src: coverUrl, sizes: '512x512', type: 'image/jpeg' }] : [],
    })
    navigator.mediaSession.setActionHandler('play', () => togglePlayPause(true))
    navigator.mediaSession.setActionHandler('pause', () => togglePlayPause(false))
    navigator.mediaSession.setActionHandler('previoustrack', () => playPrevTrack())
    navigator.mediaSession.setActionHandler('nexttrack', () => playNextTrack())
  } catch {
    // Ignore unsupported MediaSession actions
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

export function playTrack(album: Album, track: Track): void {
  bindPersistenceLifecycle()
  const audioUrl = getMediaUrl(track.audioKey)
  const isSameTrack = state.albumSlug === album.slug && state.trackId === track.id

  updateMediaSession(album, track)

  // Graceful preview mode when VITE_MEDIA_BASE_URL is not configured locally
  if (!audioUrl) {
    pendingSeekTime = null
    setState({
      albumSlug: album.slug,
      trackId: track.id,
      isPlaying: true,
      isLoading: false,
      currentTime: isSameTrack ? state.currentTime : 0,
      duration: track.duration,
      error: null,
    })
    persistPlayback(true)
    startMockClock()
    return
  }

  stopMockClock()
  const el = getAudioElement()
  if (!el) {
    return
  }

  const nextTime = isSameTrack ? state.currentTime : 0
  if (!isSameTrack || loadedAudioUrl !== audioUrl) {
    loadedAudioUrl = audioUrl
    el.src = audioUrl
    if (nextTime > 0) {
      pendingSeekTime = nextTime
    } else {
      pendingSeekTime = null
      el.currentTime = 0
    }
  }

  setState({
    albumSlug: album.slug,
    trackId: track.id,
    isPlaying: true,
    isLoading: !isSameTrack || el.readyState < 2,
    currentTime: nextTime,
    duration: track.duration,
    error: null,
  })
  persistPlayback(true)

  void el.play().catch(() => {
    setState({ isPlaying: false, isLoading: false })
  })
}

export function togglePlayPause(forcePlay?: boolean): void {
  bindPersistenceLifecycle()
  const targetPlay = forcePlay ?? !state.isPlaying
  const album = state.albumSlug ? albumMap.get(state.albumSlug) : null
  const track = album?.tracks.find((t) => t.id === state.trackId) ?? null
  if (!album || !track) {
    return
  }

  const audioUrl = getMediaUrl(track.audioKey)
  if (!audioUrl) {
    setState({ isPlaying: targetPlay })
    persistPlayback(true)
    if (targetPlay) {
      startMockClock()
    } else {
      stopMockClock()
    }
    return
  }

  const el = getAudioElement()
  if (!el) {
    return
  }

  if (targetPlay) {
    if (loadedAudioUrl !== audioUrl) {
      loadedAudioUrl = audioUrl
      el.src = audioUrl
      pendingSeekTime = state.currentTime > 0 ? state.currentTime : null
    } else if (pendingSeekTime !== null && el.readyState >= 1) {
      applyPendingSeek(el)
    }
    setState({ isPlaying: true })
    void el.play().catch(() => {
      setState({ isPlaying: false })
    })
  } else {
    el.pause()
    setState({ isPlaying: false })
    persistPlayback(true)
  }
}

export function playNextTrack(): void {
  if (!state.albumSlug) {
    return
  }
  const album = albumMap.get(state.albumSlug)
  if (!album || album.tracks.length === 0) {
    return
  }
  const currentIdx = album.tracks.findIndex((t) => t.id === state.trackId)
  const nextTrack = album.tracks[(currentIdx + 1) % album.tracks.length]
  if (nextTrack) {
    playTrack(album, nextTrack)
  }
}

export function playPrevTrack(): void {
  if (!state.albumSlug) {
    return
  }
  const album = albumMap.get(state.albumSlug)
  if (!album || album.tracks.length === 0) {
    return
  }
  const currentIdx = album.tracks.findIndex((t) => t.id === state.trackId)
  // If >3 seconds in, restart current track like a real player
  if (state.currentTime > 3 && currentIdx >= 0) {
    seekTo(0)
    return
  }
  const prevIdx = currentIdx <= 0 ? album.tracks.length - 1 : currentIdx - 1
  const prevTrack = album.tracks[prevIdx]
  if (prevTrack) {
    playTrack(album, prevTrack)
  }
}

export function seekTo(seconds: number): void {
  const clamped = Math.max(0, Math.min(state.duration || 0, seconds))
  if (audioEl && audioEl.src && audioEl.readyState >= 1) {
    audioEl.currentTime = clamped
    pendingSeekTime = null
  } else {
    pendingSeekTime = clamped
  }
  setState({ currentTime: clamped })
  persistPlayback(true)
}
