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
  openPlayerRequestedSlug: string | null
}

const initialState: AudioPlayerState = {
  albumSlug: null,
  trackId: null,
  isPlaying: false,
  isLoading: false,
  currentTime: 0,
  duration: 0,
  error: null,
  openPlayerRequestedSlug: null,
}

let state: AudioPlayerState = initialState
let audioEl: HTMLAudioElement | null = null
let mockTimerId: number | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function setState(patch: Partial<AudioPlayerState>): void {
  state = { ...state, ...patch }
  emit()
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
      setState({
        currentTime: audioEl.currentTime,
        duration: Number.isFinite(audioEl.duration) ? audioEl.duration : state.duration,
      })
    })
    audioEl.addEventListener('loadedmetadata', () => {
      if (!audioEl) {
        return
      }
      setState({
        duration: Number.isFinite(audioEl.duration) ? audioEl.duration : state.duration,
        isLoading: false,
      })
    })
    audioEl.addEventListener('playing', () => {
      setState({ isPlaying: true, isLoading: false, error: null })
    })
    audioEl.addEventListener('pause', () => {
      setState({ isPlaying: false })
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
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getAudioPlayerSnapshot(): AudioPlayerState {
  return state
}

export function useAudioPlayer(): AudioPlayerState {
  return useSyncExternalStore(subscribeAudioPlayer, getAudioPlayerSnapshot, () => initialState)
}

export function requestOpenPlayerOnAlbum(albumSlug: string): void {
  setState({ openPlayerRequestedSlug: albumSlug })
}

export function consumeOpenPlayerRequest(albumSlug: string): boolean {
  if (state.openPlayerRequestedSlug !== albumSlug) {
    return false
  }
  state = { ...state, openPlayerRequestedSlug: null }
  return true
}

export function playTrack(album: Album, track: Track): void {
  const audioUrl = getMediaUrl(track.audioKey)
  const isSameTrack = state.albumSlug === album.slug && state.trackId === track.id

  updateMediaSession(album, track)

  // Graceful preview mode when VITE_MEDIA_BASE_URL is not configured locally
  if (!audioUrl) {
    setState({
      albumSlug: album.slug,
      trackId: track.id,
      isPlaying: true,
      isLoading: false,
      currentTime: isSameTrack ? state.currentTime : 0,
      duration: track.duration,
      error: null,
    })
    startMockClock()
    return
  }

  stopMockClock()
  const el = getAudioElement()
  if (!el) {
    return
  }

  if (!isSameTrack || el.src !== audioUrl) {
    el.src = audioUrl
    el.currentTime = 0
  }

  setState({
    albumSlug: album.slug,
    trackId: track.id,
    isPlaying: true,
    isLoading: !isSameTrack,
    currentTime: isSameTrack ? el.currentTime : 0,
    duration: track.duration,
    error: null,
  })

  void el.play().catch(() => {
    setState({ isPlaying: false, isLoading: false })
  })
}

export function togglePlayPause(forcePlay?: boolean): void {
  const targetPlay = forcePlay ?? !state.isPlaying
  const album = state.albumSlug ? albumMap.get(state.albumSlug) : null
  const track = album?.tracks.find((t) => t.id === state.trackId) ?? null
  if (!album || !track) {
    return
  }

  const audioUrl = getMediaUrl(track.audioKey)
  if (!audioUrl) {
    setState({ isPlaying: targetPlay })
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
    if (el.src !== audioUrl) {
      el.src = audioUrl
    }
    setState({ isPlaying: true })
    void el.play().catch(() => {
      setState({ isPlaying: false })
    })
  } else {
    el.pause()
    setState({ isPlaying: false })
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
  if (audioEl && audioEl.src) {
    audioEl.currentTime = clamped
  }
  setState({ currentTime: clamped })
}
