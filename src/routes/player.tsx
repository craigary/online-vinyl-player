import { createFileRoute, useNavigate } from '@tanstack/react-router'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'

import { SnowCap, SnowFrostOverlay } from '#/components/SeasonalSnow'
import { VinylDisc, VinylPlatter } from '#/components/VinylDisc'
import { VinylTonearm, VinylTonearmBase } from '#/components/VinylTonearm'
import {
  attachCoverCanvasBridge,
  cancelAlbumTransition,
  captureCoverCanvas,
  captureElementFlipPose,
  clearJacketFlip,
  completeAlbumTransitionSetup,
  getActiveAlbumTransition,
  markExitingPlayer,
  peekJacketFlip,
  rectToDetailSleevePose,
  registerPlayerExitToAlbumHandler,
  registerPlayerExitToHomeHandler,
  startAlbumTransition,
  startJacketFlip,
} from '#/lib/albumTransition'
import {
  engageTouchBrake,
  getAudioPlayerSnapshot,
  playTrack,
  releaseTouchBrake,
  retryCurrentTrack,
  seekTo,
  togglePlayPause,
  useAudioPlayer,
} from '#/lib/audioPlayer'
import {
  DEFAULT_ARTIST_NAME,
  clamp,
  computeStageMetrics,
  ensureShelfStateForDirectAlbumVisit,
  formatTrackDuration,
  getFirstPlayableEntry,
  getMediaUrl,
  getOptimizedCoverUrl,
  getPlayablePlaylistItems,
  getSavedShelfOffset,
  isCoverUrlLoaded,
  isOptimizedCoverUnavailable,
  markCoverUrlLoaded,
  markOptimizedCoverUnavailable,
  markReturningToShelf,
  preloadAllAlbumCovers,
  type Album,
  type Track,
} from '#/lib/catalog'
import { useCatalog } from '#/lib/catalogContext'
import { claimDocumentBackground } from '#/lib/colorScheme'
import {
  getScreenOrientationAngle,
  mapGyroDeltaToScreenTilt,
  useGyroPermission,
  useReducedMotion,
} from '#/lib/gyroPermission'
import { findActiveLyricIndex, useTrackLyrics } from '#/lib/lyrics'
import { playNeedleDrop } from '#/lib/vinylAudioEngine'

const SWIPE_ACTIVATE_PX = 12
const SWIPE_FLICK_VELOCITY = 0.35
const SLIDE_SETTLE_MS = 420
const AUTO_SLIDE_SETTLE_MS = 620
const MOUNT_SETTLE_MS = 560
const PLAYER_MATCH_VINYL_MS = 760
const PLAYER_SLIDE_IN_MS = 860
const LANDSCAPE_EXIT_TO_ALBUM_MS = 140
const PORTRAIT_EXIT_MS = 220
const EMPTY_DECK_BG = '#26282d'
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect
const LANDSCAPE_STRIDE_MULTIPLIER = 1.5
const LANDSCAPE_JACKET_PARALLAX = 0.7
const LANDSCAPE_VINYL_TUCK_PCT = -78
const LANDSCAPE_VINYL_TUCK_SLOPE = 0.55
const PORTRAIT_STRIDE_MULTIPLIER = 1.4
const PORTRAIT_STAGE_BOX_CLASS =
  'relative aspect-square w-[min(120dvw,74dvh)] shrink-0 translate-x-[-18%] transition-[width,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] sm:w-[min(78dvw,58dvh)] sm:translate-x-[-5%]'
const EMPTY_TRACKS: Array<Track> = []

function getAlbumCoverUrl(album: Album): string | null {
  return (
    (isOptimizedCoverUnavailable() ? null : getOptimizedCoverUrl(album.cover.key)) ??
    getMediaUrl(album.cover.key)
  )
}

function getSlideStride(containerWidth?: number): number {
  const baseWidth = containerWidth || window.innerWidth || 800
  const isPortrait = window.innerHeight > window.innerWidth
  return baseWidth * (isPortrait ? PORTRAIT_STRIDE_MULTIPLIER : LANDSCAPE_STRIDE_MULTIPLIER)
}

function wrapIndex(index: number, length: number): number {
  return ((index % length) + length) % length
}

/**
 * Computes the vinyl's horizontal tuck percentage inside its jacket for a given carousel slot.
 * Always tucks inward (negative X) symmetrically regardless of whether the user swipes left or right.
 */
function getLandscapeVinylTuckPct(slot: -1 | 0 | 1, slideOffsetX: number): number {
  if (slideOffsetX === 0) {
    return slot === 0 ? 0 : LANDSCAPE_VINYL_TUCK_PCT
  }
  if (typeof window === 'undefined') {
    return slot === 0 ? 0 : LANDSCAPE_VINYL_TUCK_PCT
  }
  const viewportWidth = window.innerWidth || 800
  const viewportHeight = window.innerHeight || 600
  const stride = viewportWidth * LANDSCAPE_STRIDE_MULTIPLIER
  const vinylSize = Math.min(viewportWidth * 0.38, viewportHeight * 0.6, 446)
  const maxTuckPx = (Math.abs(LANDSCAPE_VINYL_TUCK_PCT) / 100) * vinylSize
  const tuckTravelPx = (2 * maxTuckPx) / LANDSCAPE_VINYL_TUCK_SLOPE
  const absDistance = Math.abs(slot * stride + slideOffsetX)
  const t = clamp(absDistance / Math.max(1, tuckTravelPx), 0, 1)
  const eased = 1 - (1 - t) * (1 - t)
  return LANDSCAPE_VINYL_TUCK_PCT * eased
}

const DEFAULT_SITE_TITLE = `${DEFAULT_ARTIST_NAME} FM`

export const Route = createFileRoute('/player')({
  head: () => ({
    meta: [{ title: `未播放 · ${DEFAULT_SITE_TITLE}` }],
  }),
  component: NowPlayingPage,
})

function NowPlayingPage() {
  const { albumMap, albums, catalog } = useCatalog()
  const siteTitle = `${catalog.artist.name} FM`
  const playablePlaylistItems = useMemo(() => getPlayablePlaylistItems(albums), [albums])
  const navigate = useNavigate()
  const player = useAudioPlayer()
  const [incomingFlip] = useState(() => peekJacketFlip('to-player'))
  const [incomingTransition] = useState(() => {
    const tr = getActiveAlbumTransition()
    if (!tr || (tr.direction !== 'to-player-match' && tr.direction !== 'to-player-exit')) {
      return null
    }
    return tr
  })
  const hasMatchedJacketFlip = Boolean(incomingFlip && incomingFlip.albumSlug === player.albumSlug)
  const hasMatchedJacketOverlay = Boolean(
    !hasMatchedJacketFlip &&
    incomingTransition &&
    incomingTransition.direction === 'to-player-match' &&
    incomingTransition.orientation === 'landscape' &&
    incomingTransition.album.slug === player.albumSlug
  )
  const hasMatchedJacketTransition = hasMatchedJacketFlip || hasMatchedJacketOverlay
  const hasSlideInTransition = Boolean(
    !hasMatchedJacketFlip && incomingTransition && !hasMatchedJacketOverlay
  )
  const [isJacketRevealed, setIsJacketRevealed] = useState(() => !hasMatchedJacketOverlay)
  const [routeEntryPhase, setRouteEntryPhase] = useState<'idle' | 'entering' | 'settling'>(() =>
    hasMatchedJacketTransition || hasSlideInTransition ? 'entering' : 'idle'
  )
  const [entered, setEntered] = useState(() => hasMatchedJacketTransition || hasSlideInTransition)
  const [chromeEntered, setChromeEntered] = useState(
    () => !hasMatchedJacketTransition && !hasSlideInTransition
  )
  const [dragParkedOverride, setDragParkedOverride] = useState<boolean | null>(null)
  const [dragProgress, setDragProgress] = useState<number | null>(null)
  const [isDiscBraked, setIsDiscBraked] = useState(false)
  const [slideOffsetX, setSlideOffsetX] = useState(0)
  const [previewStep, setPreviewStep] = useState(0)
  const [isSwiping, setIsSwiping] = useState(false)
  const [isSettling, setIsSettling] = useState(false)
  const [autoSlidePhase, setAutoSlidePhase] = useState<'idle' | 'entering' | 'settling'>('idle')
  const [isRouteExiting, setIsRouteExiting] = useState(false)
  const [isLandscapeExitingToAlbum, setIsLandscapeExitingToAlbum] = useState(false)

  const settleTimerRef = useRef<number | null>(null)
  const autoSlideTimerRef = useRef<number | null>(null)
  const exitTimerRef = useRef<number | null>(null)
  const brakeRef = useRef<{
    holdTimerId: number | null
    active: boolean
    pointerId: number | null
    wasPlaying: boolean
  }>({
    holdTimerId: null,
    active: false,
    pointerId: null,
    wasPlaying: false,
  })
  const prevActiveTrackRef = useRef<{ albumSlug: string; trackId: string } | null>(null)
  const suppressAutoSlideKeyRef = useRef<string | null>(null)
  const stageRef = useRef<HTMLElement>(null)
  const trackMetaRef = useRef<HTMLDivElement>(null)
  const landscapeJacketRef = useRef<HTMLDivElement>(null)
  const reducedMotion = useReducedMotion()
  const { gyroEnabled } = useGyroPermission(reducedMotion)
  const tiltRef = useRef<{
    tiltX: number
    tiltY: number
    targetTiltX: number
    targetTiltY: number
    gyroBaseBeta: number | null
    gyroBaseGamma: number | null
    gyroAngle: number | null
    rafId: number
    lastTime: number
  }>({
    tiltX: 0,
    tiltY: 0,
    targetTiltX: 0,
    targetTiltY: 0,
    gyroBaseBeta: null,
    gyroBaseGamma: null,
    gyroAngle: null,
    rafId: 0,
    lastTime: 0,
  })
  const swipeRef = useRef<{
    pointerId: number | null
    startX: number
    startY: number
    lastX: number
    lastTime: number
    velocityX: number
    stride: number
    dragging: boolean
    previewStep: number
    offsetX: number
    suppressClick: boolean
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastTime: 0,
    velocityX: 0,
    stride: 800,
    dragging: false,
    previewStep: 0,
    offsetX: 0,
    suppressClick: false,
  })

  const activeAlbum: Album | null = player.albumSlug
    ? (albumMap.get(player.albumSlug) ?? null)
    : null
  const tracks = activeAlbum?.tracks ?? EMPTY_TRACKS
  const rawTrackIdx = activeAlbum ? tracks.findIndex((t) => t.id === player.trackId) : -1
  const activeTrackIdx = rawTrackIdx >= 0 ? rawTrackIdx : 0
  const activeTrack: Track | null = activeAlbum ? (tracks[activeTrackIdx] ?? null) : null
  const currentPlayingTrack: Track | null =
    player.albumSlug && player.trackId && rawTrackIdx >= 0 ? (tracks[rawTrackIdx] ?? null) : null
  const isEmptyDeck = !activeAlbum || !activeTrack
  const totalPlaylistLength = playablePlaylistItems.length
  const rawPlaylistIdx =
    activeAlbum && activeTrack
      ? playablePlaylistItems.findIndex(
          (item) => item.album.slug === activeAlbum.slug && item.track.id === activeTrack.id
        )
      : -1
  const activePlaylistIdx = rawPlaylistIdx >= 0 ? rawPlaylistIdx : 0
  const centerPlaylistIdx =
    totalPlaylistLength > 0 ? wrapIndex(activePlaylistIdx + previewStep, totalPlaylistLength) : 0
  const centerItem =
    activeAlbum && activeTrack ? (playablePlaylistItems[centerPlaylistIdx] ?? null) : null
  const centerAlbum = centerItem?.album ?? activeAlbum
  const centerTrack = centerItem?.track ?? activeTrack

  const [prevEmptyDeck, setPrevEmptyDeck] = useState(isEmptyDeck)
  const [mountPhase, setMountPhase] = useState<'idle' | 'entering' | 'settling'>('idle')
  if (prevEmptyDeck !== isEmptyDeck) {
    setPrevEmptyDeck(isEmptyDeck)
    // Only animate mounting when the user actively starts playback from a visible empty deck,
    // not during initial SSR hydration -> localStorage playback restore.
    if (prevEmptyDeck && !isEmptyDeck && entered && player.isPlaying && !reducedMotion) {
      setMountPhase('entering')
    } else {
      setMountPhase('idle')
    }
  }

  // Silently preload the first playable album's cover while on the empty deck so mounting slides in seamlessly
  useEffect(() => {
    if (!entered || !isEmptyDeck) {
      return
    }
    const firstAlbum = getFirstPlayableEntry(albums)?.album ?? albums[0]
    if (!firstAlbum) {
      return
    }
    const optimizedUrl = isOptimizedCoverUnavailable()
      ? null
      : getOptimizedCoverUrl(firstAlbum.cover.key)
    const rawUrl = getMediaUrl(firstAlbum.cover.key)
    const primaryUrl = optimizedUrl ?? rawUrl
    if (!primaryUrl || isCoverUrlLoaded(primaryUrl)) {
      return
    }
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (!cancelled) {
        markCoverUrlLoaded(primaryUrl)
      }
    }
    img.onerror = () => {
      if (cancelled || !optimizedUrl || !rawUrl || optimizedUrl === rawUrl) {
        return
      }
      markOptimizedCoverUnavailable()
      if (isCoverUrlLoaded(rawUrl)) {
        return
      }
      const fallbackImg = new Image()
      fallbackImg.onload = () => {
        if (!cancelled) {
          markCoverUrlLoaded(rawUrl)
        }
      }
      fallbackImg.src = rawUrl
    }
    img.src = primaryUrl
    return () => {
      cancelled = true
    }
  }, [albums, entered, isEmptyDeck])

  // Warm the browser cache with all album covers in the background when landing directly on /player
  useEffect(() => {
    if (!entered) {
      return
    }
    const activeIndex = activeAlbum
      ? albums.findIndex((item) => item.slug === activeAlbum.slug)
      : -1
    const centerIndex = activeIndex >= 0 ? activeIndex : getSavedShelfOffset()
    return preloadAllAlbumCovers(centerIndex)
  }, [activeAlbum, albums, entered])

  useEffect(() => {
    if (mountPhase === 'entering') {
      let innerRaf = 0
      const outerRaf = window.requestAnimationFrame(() => {
        innerRaf = window.requestAnimationFrame(() => {
          setMountPhase('settling')
        })
      })
      return () => {
        window.cancelAnimationFrame(outerRaf)
        window.cancelAnimationFrame(innerRaf)
      }
    }
    if (mountPhase === 'settling') {
      const timerId = window.setTimeout(() => {
        setMountPhase('idle')
      }, MOUNT_SETTLE_MS)
      return () => {
        window.clearTimeout(timerId)
      }
    }
    return undefined
  }, [mountPhase])

  const isMountingDisc = mountPhase !== 'idle'
  const isRouteEntering = routeEntryPhase !== 'idle'
  const showEmptyPlatter = isEmptyDeck || isMountingDisc

  // Visually slide the turntable carousel whenever audio auto-advances (ended / MediaSession)
  // without delaying or blocking audio playback.
  useIsomorphicLayoutEffect(() => {
    if (!activeAlbum || !activeTrack) {
      prevActiveTrackRef.current = null
      return
    }

    const prev = prevActiveTrackRef.current
    prevActiveTrackRef.current = { albumSlug: activeAlbum.slug, trackId: activeTrack.id }
    if (!prev || (prev.albumSlug === activeAlbum.slug && prev.trackId === activeTrack.id)) {
      return
    }

    const currentKey = `${activeAlbum.slug}:${activeTrack.id}`
    if (suppressAutoSlideKeyRef.current === currentKey) {
      suppressAutoSlideKeyRef.current = null
      return
    }

    if (
      !entered ||
      isMountingDisc ||
      isRouteEntering ||
      isRouteExiting ||
      reducedMotion ||
      totalPlaylistLength <= 1 ||
      typeof document === 'undefined' ||
      document.visibilityState !== 'visible'
    ) {
      return
    }

    const prevIdx = playablePlaylistItems.findIndex(
      (item) => item.album.slug === prev.albumSlug && item.track.id === prev.trackId
    )
    const nextIdx = playablePlaylistItems.findIndex(
      (item) => item.album.slug === activeAlbum.slug && item.track.id === activeTrack.id
    )
    if (prevIdx < 0 || nextIdx < 0) {
      return
    }

    let direction: 1 | -1 | 0 = 0
    if (wrapIndex(prevIdx + 1, totalPlaylistLength) === nextIdx) {
      direction = 1
    } else if (wrapIndex(prevIdx - 1, totalPlaylistLength) === nextIdx) {
      direction = -1
    }
    if (direction === 0) {
      return
    }

    if (autoSlideTimerRef.current !== null) {
      window.clearTimeout(autoSlideTimerRef.current)
      autoSlideTimerRef.current = null
    }
    const stride = getSlideStride(stageRef.current?.clientWidth)
    setAutoSlidePhase('entering')
    setSlideOffsetX(direction * stride)
  }, [
    activeAlbum,
    activeTrack,
    entered,
    isMountingDisc,
    isRouteEntering,
    isRouteExiting,
    playablePlaylistItems,
    reducedMotion,
    totalPlaylistLength,
  ])

  useEffect(() => {
    if (autoSlidePhase === 'entering') {
      let innerRaf = 0
      const outerRaf = window.requestAnimationFrame(() => {
        innerRaf = window.requestAnimationFrame(() => {
          setAutoSlidePhase('settling')
          setSlideOffsetX(0)
        })
      })
      return () => {
        window.cancelAnimationFrame(outerRaf)
        window.cancelAnimationFrame(innerRaf)
      }
    }
    if (autoSlidePhase === 'settling') {
      autoSlideTimerRef.current = window.setTimeout(() => {
        autoSlideTimerRef.current = null
        setAutoSlidePhase('idle')
      }, AUTO_SLIDE_SETTLE_MS)
      return () => {
        if (autoSlideTimerRef.current !== null) {
          window.clearTimeout(autoSlideTimerRef.current)
          autoSlideTimerRef.current = null
        }
      }
    }
    return undefined
  }, [autoSlidePhase])

  useEffect(() => {
    document.title = currentPlayingTrack
      ? `${currentPlayingTrack.title} · ${siteTitle}`
      : `未播放 · ${siteTitle}`
  }, [currentPlayingTrack, siteTitle])

  const isPlayingCurrent = Boolean(
    activeAlbum && player.albumSlug === activeAlbum.slug && player.isPlaying
  )

  // Keep the screen awake while playing on the vinyl player page
  useEffect(() => {
    if (
      !isPlayingCurrent ||
      typeof navigator === 'undefined' ||
      !('wakeLock' in navigator) ||
      typeof document === 'undefined'
    ) {
      return
    }

    let cancelled = false
    let sentinel: WakeLockSentinel | null = null
    let requesting = false

    const requestWakeLock = async () => {
      if (
        cancelled ||
        requesting ||
        (sentinel && !sentinel.released) ||
        document.visibilityState !== 'visible'
      ) {
        return
      }
      requesting = true
      try {
        const nextSentinel = await navigator.wakeLock.request('screen')
        if (cancelled) {
          void nextSentinel.release().catch(() => {})
          return
        }
        sentinel = nextSentinel
        nextSentinel.addEventListener(
          'release',
          () => {
            if (sentinel === nextSentinel) {
              sentinel = null
            }
          },
          { once: true }
        )
      } catch {
        // Ignore non-HTTPS contexts or system rejections (e.g. low power mode)
      } finally {
        requesting = false
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void requestWakeLock()
      }
    }

    void requestWakeLock()
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      if (sentinel && !sentinel.released) {
        void sentinel.release().catch(() => {})
      }
      sentinel = null
    }
  }, [isPlayingCurrent])
  const isDeckSliding = isSwiping || isSettling || autoSlidePhase !== 'idle'
  const isTonearmEngaged =
    !isEmptyDeck &&
    !isMountingDisc &&
    !isRouteEntering &&
    !isRouteExiting &&
    (isPlayingCurrent || isDiscBraked) &&
    !isDeckSliding
  const isDiscEngaged =
    !isEmptyDeck &&
    !isMountingDisc &&
    !isRouteEntering &&
    !isRouteExiting &&
    (dragParkedOverride !== null
      ? !dragParkedOverride
      : (isPlayingCurrent || isDiscBraked) && !isDeckSliding)
  const duration =
    player.albumSlug === activeAlbum?.slug && player.duration > 0
      ? player.duration
      : (activeTrack?.duration ?? 0)
  const currentTime = player.albumSlug === activeAlbum?.slug ? player.currentTime : 0
  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0

  const coverUrl = activeAlbum ? getAlbumCoverUrl(activeAlbum) : null

  const stageBg = centerAlbum ? centerAlbum.theme.dominant : EMPTY_DECK_BG

  const exitToHome = useCallback(() => {
    if (exitTimerRef.current !== null) {
      return
    }
    cancelAlbumTransition()
    const jacketEl = landscapeJacketRef.current
    if (!reducedMotion && activeAlbum && jacketEl && typeof window !== 'undefined') {
      const rect = jacketEl.getBoundingClientRect()
      const unrotatedSize = jacketEl.offsetWidth || rect.width
      const viewport = { width: window.innerWidth, height: window.innerHeight }
      const metrics = computeStageMetrics(viewport.width, viewport.height)

      if (metrics.orientation === 'landscape' && rect.width > 0 && unrotatedSize > 0) {
        ensureShelfStateForDirectAlbumVisit(activeAlbum.slug)
        markReturningToShelf(activeAlbum.slug)
        const index = albums.findIndex((item) => item.slug === activeAlbum.slug)
        const savedOffset = getSavedShelfOffset()
        const distance = index >= 0 ? index - savedOffset : 0

        setIsJacketRevealed(false)
        startAlbumTransition({
          direction: 'to-home',
          album: activeAlbum,
          artistName: catalog.artist.name,
          orientation: metrics.orientation,
          viewport,
          perspective: metrics.perspective,
          distance,
          coverUrl,
          imageLoaded: isCoverUrlLoaded(coverUrl),
          durationMs: 560,
          shadowVariant: 'player',
          startPose: rectToDetailSleevePose({
            rect,
            viewport,
            depth: 0,
            size: unrotatedSize,
            rotateX: 0,
            rotateY: 0,
            rotateZ: -2.5,
          }),
        })
        void navigate({ to: '/' })
        return
      }
    }

    if (activeAlbum) {
      ensureShelfStateForDirectAlbumVisit(activeAlbum.slug)
    }

    if (reducedMotion || typeof window === 'undefined') {
      void navigate({ to: '/' })
      return
    }

    markExitingPlayer({
      albumSlug: activeAlbum?.slug ?? null,
      backgroundColor: stageBg,
    })
    setIsRouteExiting(true)
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null
      void navigate({ to: '/' })
    }, PORTRAIT_EXIT_MS)
  }, [activeAlbum, albums, catalog.artist.name, coverUrl, navigate, reducedMotion, stageBg])

  const exitToAlbum = useCallback(() => {
    if (!activeAlbum || exitTimerRef.current !== null) {
      return
    }
    cancelAlbumTransition()
    const jacketEl = landscapeJacketRef.current
    if (!reducedMotion && jacketEl && typeof window !== 'undefined') {
      const metrics = computeStageMetrics(window.innerWidth, window.innerHeight)

      if (metrics.orientation === 'landscape') {
        const targetSlug = activeAlbum.slug
        setIsLandscapeExitingToAlbum(true)
        exitTimerRef.current = window.setTimeout(() => {
          exitTimerRef.current = null
          const liveJacketEl = landscapeJacketRef.current ?? jacketEl
          const imgEl = liveJacketEl.querySelector('img')
          if (imgEl?.complete && imgEl.naturalWidth > 0) {
            markCoverUrlLoaded(imgEl.currentSrc || coverUrl)
            markCoverUrlLoaded(coverUrl)
          }
          const flipPose = captureElementFlipPose(liveJacketEl)
          const coverCanvas = captureCoverCanvas(imgEl)
          if (flipPose.size > 0) {
            startJacketFlip({
              direction: 'to-album',
              albumSlug: targetSlug,
              coverCanvas,
              ...flipPose,
            })
          }
          void navigate({
            to: '/album/$albumSlug',
            params: { albumSlug: targetSlug },
          })
        }, LANDSCAPE_EXIT_TO_ALBUM_MS)
        return
      }
    }

    if (reducedMotion || typeof window === 'undefined') {
      void navigate({
        to: '/album/$albumSlug',
        params: { albumSlug: activeAlbum.slug },
      })
      return
    }

    markExitingPlayer({
      albumSlug: activeAlbum.slug,
      backgroundColor: stageBg,
    })
    setIsRouteExiting(true)
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null
      void navigate({
        to: '/album/$albumSlug',
        params: { albumSlug: activeAlbum.slug },
      })
    }, PORTRAIT_EXIT_MS)
  }, [activeAlbum, coverUrl, navigate, reducedMotion, stageBg])

  const exitToHomeRef = useRef(exitToHome)
  const exitToAlbumRef = useRef(exitToAlbum)
  useIsomorphicLayoutEffect(() => {
    exitToHomeRef.current = exitToHome
    exitToAlbumRef.current = exitToAlbum
  })

  useEffect(() => {
    const unregisterHome = registerPlayerExitToHomeHandler(() => {
      exitToHomeRef.current()
    })
    const unregisterAlbum = registerPlayerExitToAlbumHandler(() => {
      exitToAlbumRef.current()
    })
    return () => {
      unregisterHome()
      unregisterAlbum()
    }
  }, [])

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current)
      settleTimerRef.current = null
    }
  }, [])

  const finishSlideTo = useCallback(
    (targetStepDelta: number, stride: number) => {
      if (!activeAlbum || totalPlaylistLength === 0) {
        return
      }
      clearSettleTimer()
      const totalStep = swipeRef.current.previewStep + targetStepDelta
      const targetOffsetX = -targetStepDelta * stride

      setIsSwiping(false)
      setIsSettling(true)
      setSlideOffsetX(targetOffsetX)

      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null
        if (totalStep !== 0 && totalPlaylistLength > 1) {
          const nextIdx = wrapIndex(activePlaylistIdx + totalStep, totalPlaylistLength)
          const targetItem = playablePlaylistItems[nextIdx]
          if (targetItem) {
            suppressAutoSlideKeyRef.current = `${targetItem.album.slug}:${targetItem.track.id}`
            playTrack(targetItem.album, targetItem.track, {
              autoPlay: getAudioPlayerSnapshot().isPlaying,
            })
          }
        }
        swipeRef.current.previewStep = 0
        swipeRef.current.offsetX = 0
        setPreviewStep(0)
        setSlideOffsetX(0)
        setIsSettling(false)
      }, SLIDE_SETTLE_MS)
    },
    [activeAlbum, activePlaylistIdx, clearSettleTimer, playablePlaylistItems, totalPlaylistLength]
  )

  const scheduleTiltTick = useCallback(() => {
    const state = tiltRef.current
    if (state.rafId !== 0 || typeof window === 'undefined') {
      return
    }
    state.lastTime = performance.now()

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - state.lastTime) / 1000)
      state.lastTime = now

      const diffX = state.targetTiltX - state.tiltX
      const diffY = state.targetTiltY - state.tiltY
      const lerp = 1 - Math.exp(-6 * dt)
      state.tiltX += diffX * lerp
      state.tiltY += diffY * lerp

      const stage = stageRef.current
      if (stage) {
        const sheenRot = state.tiltX * 42 + state.tiltY * 22
        const lightX = state.tiltX * 14
        const lightY = state.tiltY * 14
        stage.style.setProperty('--vinyl-sheen-rot', `${sheenRot.toFixed(2)}deg`)
        stage.style.setProperty('--vinyl-light-x', `${lightX.toFixed(2)}%`)
        stage.style.setProperty('--vinyl-light-y', `${lightY.toFixed(2)}%`)
      }

      if (
        Math.abs(state.targetTiltX - state.tiltX) > 0.001 ||
        Math.abs(state.targetTiltY - state.tiltY) > 0.001
      ) {
        state.rafId = window.requestAnimationFrame(tick)
      } else {
        state.rafId = 0
      }
    }

    state.rafId = window.requestAnimationFrame(tick)
  }, [])

  // Desktop subtle pointer sheen parallax on the vinyl grooves
  useEffect(() => {
    if (reducedMotion) {
      return
    }
    const handlePointerMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') {
        return
      }
      const nx = (event.clientX / Math.max(1, window.innerWidth)) * 2 - 1
      const ny = (event.clientY / Math.max(1, window.innerHeight)) * 2 - 1
      tiltRef.current.targetTiltX = clamp(nx, -1, 1)
      tiltRef.current.targetTiltY = clamp(ny, -1, 1)
      scheduleTiltTick()
    }
    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    return () => window.removeEventListener('pointermove', handlePointerMove)
  }, [reducedMotion, scheduleTiltTick])

  // Mobile gyroscope sheen parallax with slow EMA baseline calibration
  useEffect(() => {
    if (!gyroEnabled || reducedMotion) {
      return
    }
    const handleOrientation = (event: DeviceOrientationEvent) => {
      if (event.beta === null || event.gamma === null) {
        return
      }
      const state = tiltRef.current
      const angle = getScreenOrientationAngle()
      if (
        state.gyroBaseBeta === null ||
        state.gyroBaseGamma === null ||
        state.gyroAngle !== angle
      ) {
        state.gyroBaseBeta = event.beta
        state.gyroBaseGamma = event.gamma
        state.gyroAngle = angle
      } else {
        // Gentle EMA (~3s half-life at 60Hz) adapts to posture without eating deliberate tilts
        state.gyroBaseBeta = state.gyroBaseBeta * 0.996 + event.beta * 0.004
        state.gyroBaseGamma = state.gyroBaseGamma * 0.996 + event.gamma * 0.004
      }
      const deltaGamma = clamp((event.gamma - state.gyroBaseGamma) / 20, -1, 1)
      const deltaBeta = clamp((event.beta - state.gyroBaseBeta) / 20, -1, 1)
      const { tiltX, tiltY } = mapGyroDeltaToScreenTilt(deltaBeta, deltaGamma, angle)
      state.targetTiltX = tiltX
      state.targetTiltY = tiltY
      scheduleTiltTick()
    }
    window.addEventListener('deviceorientation', handleOrientation, { passive: true })
    return () => window.removeEventListener('deviceorientation', handleOrientation)
  }, [gyroEnabled, reducedMotion, scheduleTiltTick])

  useEffect(() => {
    const tiltState = tiltRef.current
    return () => {
      clearSettleTimer()
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current)
        exitTimerRef.current = null
      }
      if (tiltState.rafId !== 0) {
        window.cancelAnimationFrame(tiltState.rafId)
        tiltState.rafId = 0
      }
    }
  }, [clearSettleTimer])

  // Reset any scroll offset carried over from /album/$albumSlug
  useIsomorphicLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [])

  // Prevent iOS Safari document scroll / rubber-band without locking html/body overflow (which breaks Liquid Glass edge-to-edge)
  useEffect(() => {
    const handleTouchMove = (event: TouchEvent) => {
      if (document.querySelector('dialog[open]')) {
        return
      }
      event.preventDefault()
    }
    document.addEventListener('touchmove', handleTouchMove, { passive: false })
    return () => {
      document.removeEventListener('touchmove', handleTouchMove)
    }
  }, [])

  // Coordinate shared-cover FLIP morph, 3D shelf handoff, or slide-out/slide-in when arriving on /player
  useIsomorphicLayoutEffect(() => {
    if (hasMatchedJacketFlip && incomingFlip) {
      clearJacketFlip(incomingFlip.id)
      const jacketEl = landscapeJacketRef.current
      const cleanupCanvas = jacketEl
        ? attachCoverCanvasBridge(jacketEl, incomingFlip.coverCanvas)
        : null
      let flipAnimation: Animation | null = null
      let attached = false

      if (jacketEl) {
        const destRect = jacketEl.getBoundingClientRect()
        const destSize = jacketEl.offsetWidth || destRect.width
        if (destRect.width > 0 && destSize > 0) {
          attached = true
          if (!reducedMotion && typeof jacketEl.animate === 'function') {
            const dx = incomingFlip.centerX - (destRect.left + destRect.width / 2)
            const dy = incomingFlip.centerY - (destRect.top + destRect.height / 2)
            const scale = incomingFlip.size / destSize
            flipAnimation = jacketEl.animate(
              [
                {
                  transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) rotate(${incomingFlip.rotateZ.toFixed(2)}deg) scale(${scale.toFixed(5)})`,
                },
                {
                  transform: 'translate3d(0, 0, 0) rotate(-2.5deg) scale(1)',
                },
              ],
              {
                duration: 560,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              }
            )
          }
        }
      }

      if (!attached) {
        cleanupCanvas?.()
        setIsJacketRevealed(true)
        setRouteEntryPhase('idle')
        setChromeEntered(true)
        return
      }

      let innerRaf = 0
      let settleTimer = 0
      const outerRaf = window.requestAnimationFrame(() => {
        innerRaf = window.requestAnimationFrame(() => {
          setRouteEntryPhase('settling')
          setChromeEntered(true)
          settleTimer = window.setTimeout(() => {
            setRouteEntryPhase('idle')
          }, PLAYER_MATCH_VINYL_MS)
        })
      })
      return () => {
        cleanupCanvas?.()
        flipAnimation?.cancel()
        window.cancelAnimationFrame(outerRaf)
        window.cancelAnimationFrame(innerRaf)
        window.clearTimeout(settleTimer)
      }
    }

    if (!incomingTransition) {
      return
    }
    const viewport = { width: window.innerWidth, height: window.innerHeight }
    let attached = false

    if (hasMatchedJacketOverlay) {
      const jacketEl = landscapeJacketRef.current
      if (jacketEl) {
        const rect = jacketEl.getBoundingClientRect()
        const unrotatedSize = jacketEl.offsetWidth || rect.width
        if (rect.width > 0 && unrotatedSize > 0) {
          attached = completeAlbumTransitionSetup(
            'to-player-match',
            incomingTransition.album.slug,
            () =>
              rectToDetailSleevePose({
                rect,
                viewport,
                depth: 0,
                size: unrotatedSize,
                rotateX: 0,
                rotateY: 0,
                rotateZ: -2.5,
              }),
            () => {
              setIsJacketRevealed(true)
            }
          )
        }
      }
    } else if (hasSlideInTransition) {
      attached = completeAlbumTransitionSetup(
        incomingTransition.direction,
        incomingTransition.album.slug,
        (tr) => ({
          ...tr.startPose,
          centerX: -viewport.width / 2 - tr.startPose.size * 0.72,
          rotateZ: tr.startPose.rotateZ - 6,
          shadowStrength: 0.35,
        }),
        () => {}
      )
    }

    if (!attached) {
      setIsJacketRevealed(true)
      setRouteEntryPhase('idle')
      setChromeEntered(true)
      return
    }

    let innerRaf = 0
    let settleTimer = 0
    const outerRaf = window.requestAnimationFrame(() => {
      innerRaf = window.requestAnimationFrame(() => {
        setRouteEntryPhase('settling')
        setChromeEntered(true)
        settleTimer = window.setTimeout(
          () => {
            setRouteEntryPhase('idle')
          },
          hasMatchedJacketOverlay ? PLAYER_MATCH_VINYL_MS : PLAYER_SLIDE_IN_MS
        )
      })
    })
    return () => {
      window.cancelAnimationFrame(outerRaf)
      window.cancelAnimationFrame(innerRaf)
      window.clearTimeout(settleTimer)
    }
  }, [
    hasMatchedJacketFlip,
    hasMatchedJacketOverlay,
    hasSlideInTransition,
    incomingFlip,
    incomingTransition,
    reducedMotion,
  ])

  // Fade-in transition when entering /player without an album cover handoff
  useEffect(() => {
    if (entered) {
      return
    }
    let innerRaf = 0
    const outerRaf = window.requestAnimationFrame(() => {
      innerRaf = window.requestAnimationFrame(() => {
        setEntered(true)
      })
    })
    return () => {
      window.cancelAnimationFrame(outerRaf)
      window.cancelAnimationFrame(innerRaf)
    }
  }, [entered])

  const isDarkTheme = centerAlbum ? centerAlbum.theme.isDark : true

  // Sync document background and browser theme-color with active album theme (or charcoal default when deck is empty)
  useEffect(() => {
    return claimDocumentBackground(stageBg)
  }, [stageBg])

  // Keyboard shortcuts: Space toggles play/pause, Left/Right glide to prev/next vinyl
  useEffect(() => {
    if (isEmptyDeck || isMountingDisc) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('dialog:modal')) {
        return
      }
      const tagName = (event.target as { tagName?: string } | null)?.tagName
      if (tagName === 'BUTTON' || tagName === 'INPUT') {
        return
      }
      if (event.key === ' ') {
        event.preventDefault()
        togglePlayPause()
      } else if (event.key === 'ArrowRight' && totalPlaylistLength > 1 && !isDeckSliding) {
        event.preventDefault()
        const targetItem =
          playablePlaylistItems[wrapIndex(activePlaylistIdx + 1, totalPlaylistLength)]
        if (targetItem) {
          playTrack(targetItem.album, targetItem.track, {
            autoPlay: getAudioPlayerSnapshot().isPlaying,
          })
        }
      } else if (event.key === 'ArrowLeft' && totalPlaylistLength > 1 && !isDeckSliding) {
        event.preventDefault()
        const targetItem =
          playablePlaylistItems[wrapIndex(activePlaylistIdx - 1, totalPlaylistLength)]
        if (targetItem) {
          playTrack(targetItem.album, targetItem.track, {
            autoPlay: getAudioPlayerSnapshot().isPlaying,
          })
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    activePlaylistIdx,
    isDeckSliding,
    isEmptyDeck,
    isMountingDisc,
    playablePlaylistItems,
    totalPlaylistLength,
  ])

  const textColor = isDarkTheme ? 'rgba(255, 255, 255, 0.94)' : 'rgba(18, 18, 22, 0.92)'
  const lyricColor = isDarkTheme ? 'rgba(255, 255, 255, 0.78)' : 'rgba(18, 18, 22, 0.72)'
  const mutedColor = isDarkTheme ? 'rgba(255, 255, 255, 0.62)' : 'rgba(18, 18, 22, 0.58)'
  const lyrics = useTrackLyrics(activeTrack)

  const handleTogglePlay = () => {
    if (!activeAlbum || !activeTrack) {
      return
    }
    if (player.albumSlug === activeAlbum.slug) {
      togglePlayPause()
    } else {
      playTrack(activeAlbum, activeTrack)
    }
  }

  const handleTonearmSeek = (nextProgress: number) => {
    if (!activeAlbum || !activeTrack) {
      return
    }
    const wasPlayingCurrent = isPlayingCurrent
    if (player.albumSlug !== activeAlbum.slug) {
      playTrack(activeAlbum, activeTrack)
    }
    const targetDuration = duration > 0 ? duration : activeTrack.duration
    seekTo(nextProgress * targetDuration)
    if (!wasPlayingCurrent) {
      togglePlayPause(true)
    } else {
      // Physically dropping the tonearm onto a new groove while already playing
      playNeedleDrop()
    }
  }

  const handleTonearmPark = () => {
    if (isPlayingCurrent) {
      togglePlayPause(false)
    }
  }

  const clearBrakeHoldTimer = () => {
    if (brakeRef.current.holdTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(brakeRef.current.holdTimerId)
      brakeRef.current.holdTimerId = null
    }
  }

  useEffect(() => {
    return () => {
      clearBrakeHoldTimer()
    }
  }, [])

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return
    }
    if (
      isEmptyDeck ||
      isMountingDisc ||
      isRouteEntering ||
      isRouteExiting ||
      isSettling ||
      autoSlidePhase !== 'idle'
    ) {
      return
    }
    const trackMetaRect = trackMetaRef.current?.getBoundingClientRect()
    if (trackMetaRect && trackMetaRect.height > 0 && event.clientY >= trackMetaRect.top) {
      return
    }
    clearBrakeHoldTimer()
    const stageEl = event.currentTarget
    const stride = getSlideStride(stageEl.clientWidth)
    swipeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastTime: performance.now(),
      velocityX: 0,
      stride,
      dragging: false,
      previewStep: 0,
      offsetX: 0,
      suppressClick: false,
    }

    // C1 gesture: if pointer starts on the center vinyl disc while playing, arm hold-to-brake timer
    const targetEl = event.target && 'closest' in event.target ? (event.target as Element) : null
    const discContainer = targetEl?.closest('[data-vinyl-disc="center"]')
    if (discContainer && isPlayingCurrent) {
      const pointerId = event.pointerId
      brakeRef.current = {
        holdTimerId: window.setTimeout(() => {
          brakeRef.current.holdTimerId = null
          if (swipeRef.current.pointerId !== pointerId || swipeRef.current.dragging) {
            return
          }
          brakeRef.current.active = true
          brakeRef.current.pointerId = pointerId
          brakeRef.current.wasPlaying = isPlayingCurrent
          setIsDiscBraked(true)
          engageTouchBrake()
          try {
            stageEl.setPointerCapture(pointerId)
          } catch {
            // Ignore pointer capture errors
          }
        }, 140),
        active: false,
        pointerId,
        wasPlaying: isPlayingCurrent,
      }
    }
  }

  const handleStagePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const brake = brakeRef.current
    if (brake.active && brake.pointerId === event.pointerId) {
      return
    }

    const state = swipeRef.current
    if (state.pointerId !== event.pointerId) {
      return
    }
    const rawDx = event.clientX - state.startX
    const rawDy = event.clientY - state.startY

    if (!state.dragging) {
      if (Math.abs(rawDx) >= SWIPE_ACTIVATE_PX || Math.abs(rawDy) >= SWIPE_ACTIVATE_PX) {
        clearBrakeHoldTimer()
      }
      if (Math.abs(rawDx) < SWIPE_ACTIVATE_PX) {
        return
      }
      if (Math.abs(rawDy) > Math.abs(rawDx)) {
        state.pointerId = null
        return
      }
      state.dragging = true
      setIsSwiping(true)
      event.currentTarget.setPointerCapture(event.pointerId)
    }

    const now = performance.now()
    const dt = now - state.lastTime
    if (dt > 0) {
      state.velocityX = (event.clientX - state.lastX) / dt
      state.lastX = event.clientX
      state.lastTime = now
    }

    if (totalPlaylistLength <= 1) {
      const damped = rawDx * 0.25
      state.offsetX = damped
      setSlideOffsetX(damped)
      return
    }

    // Continuous multi-record dragging: wrap each full viewport stride into previewStep
    let localDx = rawDx + state.previewStep * state.stride
    if (localDx <= -state.stride) {
      const advance = Math.floor(-localDx / state.stride)
      state.previewStep += advance
      localDx += advance * state.stride
      setPreviewStep(state.previewStep)
    } else if (localDx >= state.stride) {
      const retreat = Math.floor(localDx / state.stride)
      state.previewStep -= retreat
      localDx -= retreat * state.stride
      setPreviewStep(state.previewStep)
    }

    state.offsetX = localDx
    setSlideOffsetX(localDx)
  }

  const handleStagePointerEnd = (event: ReactPointerEvent<HTMLElement>) => {
    clearBrakeHoldTimer()
    const brake = brakeRef.current
    if (brake.active && brake.pointerId === event.pointerId) {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
      const wasPlaying = brake.wasPlaying
      brake.active = false
      brake.pointerId = null

      swipeRef.current.pointerId = null
      swipeRef.current.dragging = false
      swipeRef.current.suppressClick = true
      window.setTimeout(() => {
        swipeRef.current.suppressClick = false
      }, 0)

      setIsDiscBraked(false)
      releaseTouchBrake(wasPlaying)
      return
    }

    const state = swipeRef.current
    if (state.pointerId !== event.pointerId) {
      return
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }

    const wasDragging = state.dragging
    const offsetX = state.offsetX
    const velocityX = state.velocityX
    const stride = state.stride
    state.pointerId = null
    state.dragging = false

    if (!wasDragging) {
      return
    }

    state.suppressClick = true
    window.setTimeout(() => {
      swipeRef.current.suppressClick = false
    }, 0)

    if (totalPlaylistLength <= 1) {
      finishSlideTo(0, stride)
      return
    }

    const commitDistance = Math.min(140, stride * 0.22)
    if (offsetX <= -commitDistance || velocityX <= -SWIPE_FLICK_VELOCITY) {
      finishSlideTo(1, stride)
    } else if (offsetX >= commitDistance || velocityX >= SWIPE_FLICK_VELOCITY) {
      finishSlideTo(-1, stride)
    } else {
      finishSlideTo(0, stride)
    }
  }

  const handleStageClickCapture = (event: ReactMouseEvent<HTMLElement>) => {
    if (swipeRef.current.suppressClick) {
      swipeRef.current.suppressClick = false
      event.preventDefault()
      event.stopPropagation()
    }
  }

  const showActiveLyrics =
    !isEmptyDeck &&
    Boolean(activeTrack) &&
    centerTrack?.id === activeTrack?.id &&
    centerAlbum?.slug === activeAlbum?.slug &&
    Boolean(lyrics)
  const activeLyricIdx = showActiveLyrics && lyrics ? findActiveLyricIndex(lyrics, currentTime) : -1
  const activeLyricText = activeLyricIdx >= 0 && lyrics ? (lyrics[activeLyricIdx]?.text ?? '') : ''
  const prevItem =
    totalPlaylistLength > 0
      ? (playablePlaylistItems[wrapIndex(centerPlaylistIdx - 1, totalPlaylistLength)] ?? centerItem)
      : null
  const nextItem =
    totalPlaylistLength > 0
      ? (playablePlaylistItems[wrapIndex(centerPlaylistIdx + 1, totalPlaylistLength)] ?? centerItem)
      : null

  const carouselSlots: Array<{ slot: -1 | 0 | 1; album: Album; track: Track }> = !centerItem
    ? []
    : isMountingDisc ||
        isRouteEntering ||
        isRouteExiting ||
        totalPlaylistLength <= 1 ||
        !prevItem ||
        !nextItem
      ? [{ slot: 0, album: centerItem.album, track: centerItem.track }]
      : [
          { slot: -1, album: prevItem.album, track: prevItem.track },
          { slot: 0, album: centerItem.album, track: centerItem.track },
          { slot: 1, album: nextItem.album, track: nextItem.track },
        ]

  const isRouteSlideEntering = hasSlideInTransition && routeEntryPhase === 'entering'
  const isRouteMatchEntering = hasMatchedJacketTransition && routeEntryPhase === 'entering'
  const isRouteSettling = routeEntryPhase === 'settling'

  const carouselTransition =
    mountPhase === 'entering' || routeEntryPhase === 'entering' || autoSlidePhase === 'entering'
      ? 'none'
      : mountPhase === 'settling'
        ? `transform ${MOUNT_SETTLE_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`
        : autoSlidePhase === 'settling'
          ? `transform ${AUTO_SLIDE_SETTLE_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`
          : isRouteSettling
            ? hasMatchedJacketTransition
              ? 'none'
              : 'transform 780ms cubic-bezier(0.22, 1, 0.36, 1) 80ms'
            : isSettling && !isSwiping
              ? `transform ${SLIDE_SETTLE_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`
              : 'none'

  const matchedVinylStyle: CSSProperties | undefined = isLandscapeExitingToAlbum
    ? {
        transform: 'translate3d(-12%, 0, 0) scale(0.96)',
        opacity: 0,
        transition: 'transform 150ms ease-out, opacity 140ms ease-out',
      }
    : hasMatchedJacketTransition
      ? isRouteMatchEntering
        ? {
            transform: 'translate3d(-78%, 0, 0) scale(0.88)',
            opacity: 0,
            transition: 'none',
          }
        : isRouteSettling
          ? {
              transform: 'translate3d(0, 0, 0) scale(1)',
              opacity: 1,
              transition:
                'transform 560ms cubic-bezier(0.22, 1, 0.36, 1) 200ms, opacity 220ms ease-out 200ms',
            }
          : undefined
      : undefined

  return (
    <main
      className="relative h-dvh w-full touch-none overflow-x-clip overscroll-none transition-opacity duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] select-none motion-reduce:transition-none landscape:overflow-hidden"
      data-single-screen="true"
      onClickCapture={handleStageClickCapture}
      onPointerCancel={handleStagePointerEnd}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerEnd}
      ref={stageRef}
      style={{
        color: textColor,
        opacity: entered ? 1 : 0,
      }}
    >
      {/* Subtle atmospheric highlight (in-flow overscan and fades to transparent at edges to match Safari chrome seamlessly) */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 -top-32 -bottom-32 transition-opacity ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          isRouteExiting ? 'duration-200' : 'duration-700'
        }`}
        style={{
          background:
            'radial-gradient(ellipse 76% 66% at 34% 28%, rgba(255,255,255,0.11) 0%, rgba(255,255,255,0.03) 48%, transparent 100%)',
          opacity: chromeEntered && !isRouteExiting ? 1 : 0,
        }}
      />

      {/* Landscape turntable stage: stationary tonearm + continuously draggable jacket & vinyl carousel */}
      <div className="relative z-10 hidden h-full w-full overflow-hidden landscape:block">
        {/* Layer 1 (z-10): Stationary recessed tonearm plinth underneath the sliding vinyls */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center pr-16 pb-28 transition-opacity ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
            isLandscapeExitingToAlbum ? 'duration-150' : 'duration-700'
          }`}
          style={{ opacity: chromeEntered && !isLandscapeExitingToAlbum ? 1 : 0 }}
        >
          <div className="relative flex items-center">
            <div className="aspect-square w-[min(39dvw,62dvh,460px)]" />
            <div className="relative ml-[-12%] aspect-square w-[min(38dvw,60dvh,446px)]">
              <div className="absolute top-[-4%] right-[-14%] h-[96%] w-[34%]">
                <VinylTonearmBase className="h-full w-full" />
              </div>
            </div>
          </div>
        </div>

        {/* Layer 1.5 (z-12): Bare matte white platter when empty (and while first disc slides in) */}
        {showEmptyPlatter ? (
          <div className="pointer-events-none absolute inset-0 z-12 flex items-center justify-center pr-16 pb-28">
            <div className="relative flex items-center">
              <div className="aspect-square w-[min(39dvw,62dvh,460px)]" />
              <div className="relative ml-[-12%] aspect-square w-[min(38dvw,60dvh,446px)]">
                <div className="relative h-full w-full scale-[0.95]">
                  <VinylPlatter className="h-full w-full" />
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* Layer 2 (z-15): Continuously draggable 3-slot jacket + symmetric tucked vinyl carousel */}
        <div className="absolute inset-0 z-15">
          {carouselSlots.map(({ slot, album, track }) => {
            const isCenterSlot = slot === 0
            const slotCoverUrl = getAlbumCoverUrl(album)
            const jacketBasePct =
              slot * LANDSCAPE_STRIDE_MULTIPLIER * LANDSCAPE_JACKET_PARALLAX * 100
            const jacketTransform =
              mountPhase === 'entering' || isRouteSlideEntering
                ? 'translate3d(-115%, 0, 0)'
                : `translate3d(calc(${jacketBasePct}% + ${(slideOffsetX * LANDSCAPE_JACKET_PARALLAX).toFixed(1)}px), 0, 0)`
            const vinylTransform =
              mountPhase === 'entering' || isRouteSlideEntering
                ? 'translate3d(-145%, 0, 0)'
                : jacketTransform
            const vinylTuckPct =
              mountPhase === 'entering' || isRouteSlideEntering
                ? 0
                : getLandscapeVinylTuckPct(slot, slideOffsetX)
            return (
              <div
                className="pointer-events-none absolute inset-0"
                key={`${slot}-${album.slug}-${track.id}`}
              >
                {/* Vinyl disc layer (tracks jacket horizontally, tucks symmetrically behind opaque sleeve on left & right drags) */}
                <div
                  className="pointer-events-none absolute inset-0 z-1 flex items-center justify-center pr-16 pb-28 will-change-transform"
                  style={{
                    transform: vinylTransform,
                    transition: carouselTransition,
                  }}
                >
                  <div className="relative flex items-center">
                    <div className="aspect-square w-[min(39dvw,62dvh,460px)]" />
                    <div
                      className={`pointer-events-none relative ml-[-12%] aspect-square w-[min(38dvw,60dvh,446px)] ${
                        hasMatchedJacketTransition && isRouteEntering ? 'will-change-transform' : ''
                      }`}
                      style={matchedVinylStyle}
                    >
                      <div
                        className="pointer-events-auto relative h-full w-full will-change-transform"
                        style={{
                          transform: `translate3d(${vinylTuckPct.toFixed(2)}%, 0, 0)`,
                          transition: carouselTransition,
                        }}
                      >
                        <div
                          className={`relative h-full w-full transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                            isCenterSlot && isDiscBraked
                              ? 'scale-[0.985]'
                              : isCenterSlot && isDiscEngaged
                                ? 'scale-100'
                                : 'scale-[0.95]'
                          }`}
                          data-vinyl-disc={isCenterSlot ? 'center' : undefined}
                        >
                          <VinylDisc
                            album={album}
                            artistName={catalog.artist.name}
                            className="h-full w-full"
                            coverUrl={slotCoverUrl}
                            isBraked={isCenterSlot && isDiscBraked}
                            isPlaying={isCenterSlot && isTonearmEngaged}
                            labelStyle="cover"
                            onTogglePlay={isCenterSlot ? handleTogglePlay : undefined}
                            track={track}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Album jacket layer (always opaque, solidly covers tucked vinyl) */}
                <div
                  className="pointer-events-none absolute inset-0 z-2 flex items-center justify-center pr-16 pb-28 will-change-transform"
                  style={{
                    transform: jacketTransform,
                    transition: carouselTransition,
                  }}
                >
                  <div className="relative flex items-center">
                    <div
                      className="pointer-events-auto relative aspect-square w-[min(39dvw,62dvh,460px)] rounded-md shadow-[0_28px_72px_rgba(0,0,0,0.32)]"
                      ref={isCenterSlot ? landscapeJacketRef : undefined}
                      style={{
                        transform: 'rotate(-2.5deg)',
                        backgroundColor: album.theme.dominant,
                        opacity: isCenterSlot && !isJacketRevealed ? 0 : 1,
                        pointerEvents: isCenterSlot && !isJacketRevealed ? 'none' : undefined,
                      }}
                    >
                      {isCenterSlot ? <SnowCap variant="sleeve-face" /> : null}
                      <div className="relative h-full w-full overflow-hidden rounded-md">
                        {slotCoverUrl ? (
                          <img
                            alt={`${album.title} 专辑封面`}
                            className="h-full w-full object-cover"
                            decoding="sync"
                            draggable={false}
                            fetchPriority="high"
                            loading="eager"
                            onLoad={() => markCoverUrlLoaded(slotCoverUrl)}
                            src={slotCoverUrl}
                          />
                        ) : null}
                        {isCenterSlot ? <SnowFrostOverlay /> : null}
                      </div>
                    </div>
                    <div className="ml-[-12%] aspect-square w-[min(38dvw,60dvh,446px)]" />
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {/* Layer 3 (z-20): Stationary interactive tonearm above the sliding vinyls */}
        <div
          className={`pointer-events-none absolute inset-0 z-20 flex items-center justify-center pr-16 pb-28 transition-opacity ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
            isLandscapeExitingToAlbum ? 'duration-150' : 'duration-700'
          }`}
          style={{ opacity: chromeEntered && !isLandscapeExitingToAlbum ? 1 : 0 }}
        >
          <div className="relative flex items-center">
            <div className="aspect-square w-[min(39dvw,62dvh,460px)]" />
            <div className="relative ml-[-12%] aspect-square w-[min(38dvw,60dvh,446px)]">
              <div className="pointer-events-none absolute top-[-4%] right-[-14%] h-[96%] w-[34%]">
                <VinylTonearm
                  className="h-full w-full"
                  glowColor={activeAlbum?.theme.accent || activeAlbum?.theme.dominant}
                  isDiscSpinning={isPlayingCurrent && !isDiscBraked && !isDeckSliding}
                  isEmptyPlatter={isEmptyDeck}
                  isEngaged={isTonearmEngaged}
                  onDragProgressChange={isEmptyDeck ? undefined : setDragProgress}
                  onDragZoneChange={isEmptyDeck ? undefined : setDragParkedOverride}
                  onPark={handleTonearmPark}
                  onSeekProgress={handleTonearmSeek}
                  onToggle={handleTogglePlay}
                  progress={progress}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Portrait turntable stage: plain relative in-flow so Safari 26 Liquid Glass never clips at top/bottom */}
      <div className="relative z-10 flex h-full w-full flex-col justify-between pt-[max(20px,env(safe-area-inset-top,0px))] pb-[calc(11.5rem+env(safe-area-inset-bottom,0px))] landscape:hidden">
        {/* Vinyl + stationary tonearm viewport (no vertical overflow clip so vinyl drop-shadow breathes cleanly) */}
        <div className="relative flex-1">
          {/* Layer 1 (z-10): Stationary recessed tonearm plinth */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center transition-opacity ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              isRouteExiting ? 'duration-200' : 'duration-700'
            }`}
            style={{ opacity: chromeEntered && !isRouteExiting ? 1 : 0 }}
          >
            <div className={PORTRAIT_STAGE_BOX_CLASS}>
              <div className="absolute top-[-4%] right-[-14%] h-[96%] w-[34%]">
                <VinylTonearmBase className="h-full w-full" />
              </div>
            </div>
          </div>

          {/* Layer 1.5 (z-12): Bare matte white platter when empty (and while first disc slides in) */}
          {showEmptyPlatter ? (
            <div
              className="pointer-events-none absolute inset-0 z-12 flex items-center justify-center transition-opacity duration-200 motion-reduce:transition-none"
              style={{ opacity: isRouteExiting ? 0 : 1 }}
            >
              <div className={PORTRAIT_STAGE_BOX_CLASS}>
                <div className="relative h-full w-full scale-[0.95]">
                  <VinylPlatter className="h-full w-full" />
                </div>
              </div>
            </div>
          ) : null}

          {/* Layer 2 (z-15): Continuously draggable 3-slot vinyl carousel */}
          <div className="absolute inset-0 z-15">
            {carouselSlots.map(({ slot, album, track }) => {
              const isCenterSlot = slot === 0
              const slotCoverUrl = getAlbumCoverUrl(album)
              const portraitTransform = isRouteExiting
                ? 'translate3d(-44%, 0, 0) scale(0.95)'
                : mountPhase === 'entering'
                  ? 'translate3d(-135%, 0, 0)'
                  : isRouteSlideEntering
                    ? 'translate3d(-125%, 0, 0)'
                    : `translate3d(calc(${slot * PORTRAIT_STRIDE_MULTIPLIER * 100}% + ${slideOffsetX.toFixed(1)}px), 0, 0)`
              const portraitTransition = isRouteExiting
                ? `transform ${PORTRAIT_EXIT_MS}ms cubic-bezier(0.32, 0, 0.67, 0), opacity 190ms ease-in`
                : carouselTransition
              return (
                <div
                  className="absolute inset-0 flex items-center justify-center will-change-transform"
                  key={`${slot}-${album.slug}-${track.id}`}
                  style={{
                    transform: portraitTransform,
                    opacity: isRouteExiting ? 0 : 1,
                    transition: portraitTransition,
                  }}
                >
                  <div className={PORTRAIT_STAGE_BOX_CLASS}>
                    <div
                      className={`relative h-full w-full transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                        isCenterSlot && isDiscBraked
                          ? 'scale-[0.985]'
                          : isCenterSlot && isDiscEngaged
                            ? 'scale-100'
                            : 'scale-[0.95]'
                      }`}
                      data-vinyl-disc={isCenterSlot ? 'center' : undefined}
                    >
                      <VinylDisc
                        album={album}
                        artistName={catalog.artist.name}
                        className="h-full w-full"
                        coverUrl={slotCoverUrl}
                        isBraked={isCenterSlot && isDiscBraked}
                        isPlaying={isCenterSlot && isTonearmEngaged}
                        labelStyle="cover"
                        onTogglePlay={isCenterSlot ? handleTogglePlay : undefined}
                        track={track}
                      />
                    </div>
                  </div>
                </div>
              )
            })}
          </div>

          {/* Layer 3 (z-20): Stationary interactive tonearm */}
          <div
            className={`pointer-events-none absolute inset-0 z-20 flex items-center justify-center transition-opacity ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              isRouteExiting ? 'duration-200' : 'duration-700'
            }`}
            style={{ opacity: chromeEntered && !isRouteExiting ? 1 : 0 }}
          >
            <div className={PORTRAIT_STAGE_BOX_CLASS}>
              <div className="pointer-events-none absolute top-[-4%] right-[-14%] h-[96%] w-[34%]">
                <VinylTonearm
                  className="h-full w-full"
                  glowColor={activeAlbum?.theme.accent || activeAlbum?.theme.dominant}
                  isDiscSpinning={isPlayingCurrent && !isDiscBraked && !isDeckSliding}
                  isEmptyPlatter={isEmptyDeck}
                  isEngaged={isTonearmEngaged}
                  onDragProgressChange={isEmptyDeck ? undefined : setDragProgress}
                  onDragZoneChange={isEmptyDeck ? undefined : setDragParkedOverride}
                  onPark={handleTonearmPark}
                  onSeekProgress={handleTonearmSeek}
                  onToggle={handleTogglePlay}
                  progress={progress}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Unified track/album title + reserved lyrics slot at consistent vertical position across mobile & desktop */}
      <div
        className={`pointer-events-none fixed inset-x-0 bottom-[calc(7.5rem+env(safe-area-inset-bottom,0px))] z-20 px-7 transition-opacity ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none landscape:px-10 landscape:pr-24 ${
          isLandscapeExitingToAlbum
            ? 'duration-150'
            : isRouteExiting
              ? 'duration-200'
              : 'duration-700'
        }`}
        ref={trackMetaRef}
        style={{
          opacity: chromeEntered && !isRouteExiting && !isLandscapeExitingToAlbum ? 1 : 0,
        }}
      >
        <div className="mx-auto w-full max-w-lg landscape:max-w-none">
          {centerAlbum && centerTrack ? (
            <TrackMetaMarquee
              albumTitle={centerAlbum.title}
              key={`${centerAlbum.slug}-${centerTrack.id}`}
              mutedColor={mutedColor}
              trackTitle={centerTrack.title}
            />
          ) : (
            <div className="w-full">
              <h1
                className="relative -my-0.5 flex w-full justify-start py-0.5 whitespace-nowrap landscape:justify-center"
                style={{ color: mutedColor }}
              >
                <span className="font-album-title translate-y-[-0.08em] text-2xl leading-none tracking-tight">
                  未放置唱片
                </span>
              </h1>
            </div>
          )}
          {/* Fixed-height single-line status / scrub time / lyrics slot so title never shifts vertically */}
          {isDiscBraked ? (
            <SingleLineLyric
              color={mutedColor}
              lineKey="disc-brake"
              text="请不要在播放器上按压唱片"
            />
          ) : dragParkedOverride === true ? (
            <SingleLineLyric color={mutedColor} lineKey="scrub-park" text="松手暂停" />
          ) : dragProgress !== null && duration > 0 ? (
            <SingleLineLyric
              color={lyricColor}
              lineKey="scrub-time"
              tabularNums
              text={`${formatTrackDuration(dragProgress * duration)} / ${formatTrackDuration(duration)}`}
            />
          ) : player.error && !isEmptyDeck ? (
            <div className="relative mt-3 flex h-5 w-full items-center justify-start overflow-hidden landscape:justify-center">
              <button
                className="lyric-line-enter pointer-events-auto m-0 inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-sm leading-5 font-normal underline decoration-current/40 underline-offset-4 transition-opacity hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80"
                onClick={retryCurrentTrack}
                onPointerDown={(event) => event.stopPropagation()}
                style={{ color: lyricColor }}
                type="button"
              >
                <span>{player.error} · 点击重试</span>
              </button>
            </div>
          ) : player.isLoading && isPlayingCurrent && !activeLyricText ? (
            <SingleLineLyric color={mutedColor} lineKey="buffering" text="正在缓冲…" />
          ) : (
            <SingleLineLyric
              color={lyricColor}
              lineKey={`${activeTrack?.id ?? ''}-${activeLyricIdx}`}
              text={activeLyricText}
            />
          )}
        </div>
      </div>
    </main>
  )
}

const LYRIC_EXIT_MS = 440

function SingleLineLyric({
  lineKey,
  text,
  color,
  tabularNums = false,
}: {
  lineKey: string
  text: string
  color: string
  tabularNums?: boolean
}) {
  const prevRef = useRef<{ key: string; text: string }>({ key: lineKey, text })
  const [exiting, setExiting] = useState<{ key: string; text: string } | null>(null)

  useEffect(() => {
    const prev = prevRef.current
    if (prev.key === lineKey) {
      prevRef.current = { key: lineKey, text }
      return
    }
    prevRef.current = { key: lineKey, text }

    if (!prev.text || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setExiting(null)
      return
    }

    setExiting(prev)
    const timer = window.setTimeout(() => {
      setExiting((current) => (current?.key === prev.key ? null : current))
    }, LYRIC_EXIT_MS)
    return () => window.clearTimeout(timer)
  }, [lineKey, text])

  return (
    <div className="relative mt-3 flex h-5 w-full items-center justify-start overflow-hidden landscape:justify-center">
      {exiting ? (
        <p
          aria-hidden="true"
          className="lyric-line-exit pointer-events-none absolute inset-0 m-0 flex items-center justify-start landscape:justify-center"
          key={`exit-${exiting.key}`}
          style={{ color }}
        >
          <span className="max-w-full truncate text-sm leading-5 font-normal">{exiting.text}</span>
        </p>
      ) : null}
      {text ? (
        <p
          className={`lyric-line-enter m-0 max-w-full truncate text-sm leading-5 font-normal ${
            tabularNums ? 'tabular-nums' : ''
          }`}
          key={`enter-${lineKey}`}
          style={{ color }}
        >
          {text}
        </p>
      ) : null}
    </div>
  )
}

const MARQUEE_GAP_PX = 48
const MARQUEE_SPEED_PX_PER_SEC = 34
const MARQUEE_PAUSE_RATIO = 0.18

function TrackMetaMarquee({
  trackTitle,
  albumTitle,
  mutedColor,
}: {
  trackTitle: string
  albumTitle: string
  mutedColor: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLSpanElement>(null)
  const [marquee, setMarquee] = useState<{ overflowing: boolean; durationSec: number }>({
    overflowing: false,
    durationSec: 12,
  })

  useEffect(() => {
    const container = containerRef.current
    const content = contentRef.current
    if (!container || !content) {
      return
    }

    const measure = () => {
      const containerWidth = container.clientWidth
      const contentWidth = content.getBoundingClientRect().width
      const overflowing = contentWidth > containerWidth + 1
      const scrollSec = (contentWidth + MARQUEE_GAP_PX) / MARQUEE_SPEED_PX_PER_SEC
      const durationSec = Math.max(8, scrollSec / (1 - MARQUEE_PAUSE_RATIO))
      setMarquee((prev) =>
        prev.overflowing === overflowing && Math.abs(prev.durationSec - durationSec) < 0.1
          ? prev
          : { overflowing, durationSec }
      )
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    observer.observe(content)
    return () => observer.disconnect()
  }, [albumTitle, trackTitle])

  const metaContent = (
    <>
      <span className="font-album-title translate-y-[-0.08em] text-2xl leading-none tracking-tight">
        {trackTitle}
      </span>
      <span
        aria-hidden="true"
        className="mx-2 translate-y-[-0.05em] text-base leading-none font-normal"
        style={{ color: mutedColor }}
      >
        •
      </span>
      <span className="text-base leading-none font-medium" style={{ color: mutedColor }}>
        {albumTitle}
      </span>
    </>
  )

  return (
    <div className="w-full" ref={containerRef}>
      <h1
        className={`relative -my-0.5 flex w-full overflow-hidden py-0.5 whitespace-nowrap ${
          marquee.overflowing
            ? 'vinyl-marquee-mask justify-start'
            : 'justify-start landscape:justify-center'
        }`}
        style={
          marquee.overflowing
            ? ({ '--marquee-duration': `${marquee.durationSec.toFixed(2)}s` } as CSSProperties)
            : undefined
        }
      >
        <span
          className={`inline-flex w-max items-center ${
            marquee.overflowing ? 'vinyl-marquee-track' : ''
          }`}
        >
          <span className={`inline-flex items-center ${marquee.overflowing ? 'pr-12' : ''}`}>
            <span className="inline-flex items-center" ref={contentRef}>
              {metaContent}
            </span>
          </span>
          {marquee.overflowing ? (
            <span aria-hidden="true" className="inline-flex items-center pr-12">
              {metaContent}
            </span>
          ) : null}
        </span>
      </h1>
    </div>
  )
}
