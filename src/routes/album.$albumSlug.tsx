import { createFileRoute, notFound, useNavigate } from '@tanstack/react-router'
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import { LiquidGlassButton } from '#/components/LiquidGlassButton'
import { Modal } from '#/components/Modal'
import { OverlayScrollArea } from '#/components/OverlayScrollArea'
import { SnowCap, SnowFrostOverlay } from '#/components/SeasonalSnow'
import { AlbumFallbackCover } from '#/components/VinylSleeve'
import {
  attachCoverCanvasBridge,
  cancelAlbumTransition,
  captureCoverCanvas,
  captureElementFlipPose,
  clearJacketFlip,
  completeAlbumTransitionSetup,
  consumeExitingPlayer,
  getActiveAlbumTransition,
  peekJacketFlip,
  rectToDetailSleevePose,
  registerAlbumReturnHandler,
  registerAlbumToPlayerHandler,
  resolveDetailTargetAngles,
  startAlbumTransition,
  startJacketFlip,
} from '#/lib/albumTransition'
import { playTrack, togglePlayPause, useAudioPlayerMeta } from '#/lib/audioPlayer'
import {
  DEFAULT_ARTIST_NAME,
  computeStageMetrics,
  ensureShelfStateForDirectAlbumVisit,
  formatAlbumDuration,
  formatReleaseDate,
  formatTrackDuration,
  getAbsoluteSiteUrl,
  getAlbumOgUrl,
  getClientAlbum,
  getClientCatalog,
  getFirstPlayableTrack,
  getMediaUrl,
  getOptimizedCoverUrl,
  getSavedShelfOffset,
  getTrackOgUrl,
  isCoverUrlLoaded,
  isOptimizedCoverUnavailable,
  isTrackUnavailable,
  markCoverUrlLoaded,
  markOptimizedCoverUnavailable,
  markReturningToShelf,
  preloadAllAlbumCovers,
  type Track,
} from '#/lib/catalog'
import { getRegionalAlbumFn, useCatalog } from '#/lib/catalogContext'
import { claimDocumentBackground } from '#/lib/colorScheme'
import { showToast } from '#/lib/toast'

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

interface AlbumRouteSearch {
  track?: string
}

export const Route = createFileRoute('/album/$albumSlug')({
  validateSearch: (search): AlbumRouteSearch => ({
    track: typeof search.track === 'string' && search.track.length > 0 ? search.track : undefined,
  }),
  loaderDeps: ({ search }) => ({
    track: search.track,
  }),
  loader: ({ params, deps }) => {
    const clientCatalog = getClientCatalog()
    if (clientCatalog) {
      const album = getClientAlbum(params.albumSlug)
      if (!album) {
        throw notFound()
      }
      const sharedTrack = deps.track
        ? (album.tracks.find((track) => track.id === deps.track) ?? null)
        : null
      return { album, artistName: clientCatalog.artist.name, sharedTrack }
    }
    return getRegionalAlbumFn({ data: params.albumSlug }).then((result) => {
      if (!result.album) {
        throw notFound()
      }
      const sharedTrack = deps.track
        ? (result.album.tracks.find((track) => track.id === deps.track) ?? null)
        : null
      return { album: result.album, artistName: result.artistName, sharedTrack }
    })
  },
  head: ({ loaderData }) => {
    const siteTitle = `${loaderData?.artistName ?? DEFAULT_ARTIST_NAME} FM`
    if (!loaderData) {
      return { meta: [{ title: siteTitle }] }
    }
    const { album, sharedTrack } = loaderData
    const releaseYear = album.releaseDate.slice(0, 4)
    const ogImage = sharedTrack ? getTrackOgUrl(sharedTrack.id) : getAlbumOgUrl(album.slug)
    const ogImageAlt = sharedTrack ? `${sharedTrack.title} · ${album.title}` : album.title

    const pageTitle = sharedTrack
      ? `${sharedTrack.title} · ${siteTitle}`
      : `${album.title} · ${siteTitle}`
    const totalDuration = album.tracks.reduce((sum, track) => sum + track.duration, 0)
    const description = sharedTrack
      ? `${album.title} · ${releaseYear} · ${formatTrackDuration(sharedTrack.duration)}`
      : `${releaseYear} · ${album.tracks.length} 首 · ${formatAlbumDuration(totalDuration)}`
    const pageUrl = getAbsoluteSiteUrl(
      sharedTrack
        ? `/album/${album.slug}?track=${encodeURIComponent(sharedTrack.id)}`
        : `/album/${album.slug}`
    )

    return {
      meta: [
        { title: pageTitle },
        { name: 'theme-color', content: album.theme.dominant },
        { name: 'description', content: description },
        ...(pageUrl ? [{ property: 'og:url', content: pageUrl }] : []),
        { property: 'og:title', content: pageTitle },
        { property: 'og:description', content: description },
        ...(ogImage
          ? [
              { property: 'og:image', content: ogImage },
              { property: 'og:image:type', content: 'image/png' },
              { property: 'og:image:width', content: '1200' },
              { property: 'og:image:height', content: '630' },
              { property: 'og:image:alt', content: ogImageAlt },
            ]
          : []),
      ],
    }
  },
  component: AlbumDetailPage,
})

function AlbumDetailPage() {
  const { album } = Route.useLoaderData()
  const { track: sharedTrackParam } = Route.useSearch()
  const { albums, catalog } = useCatalog()
  const navigate = useNavigate()
  const player = useAudioPlayerMeta()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const coverButtonRef = useRef<HTMLButtonElement>(null)
  const coverMediaRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const descriptionRef = useRef<HTMLParagraphElement>(null)
  const highlightedTrackRef = useRef<HTMLLIElement>(null)
  const [isDescriptionTruncated, setIsDescriptionTruncated] = useState(false)
  const [isDescriptionModalOpen, setIsDescriptionModalOpen] = useState(false)
  const [dismissedSharedKey, setDismissedSharedKey] = useState<string | null>(null)

  const [incomingFlip] = useState(() => peekJacketFlip('to-album', album.slug))
  const hasIncomingFlip = incomingFlip !== null
  const [hasIncomingTransition] = useState(() => {
    if (hasIncomingFlip) {
      return false
    }
    const tr = getActiveAlbumTransition()
    return Boolean(tr && tr.direction === 'to-album' && tr.album.slug === album.slug)
  })
  const [hasPlayerHighlightFadeOut] = useState(() => {
    if (hasIncomingFlip) {
      return true
    }
    const tr = getActiveAlbumTransition()
    return Boolean(
      tr &&
      tr.direction === 'to-album' &&
      tr.album.slug === album.slug &&
      tr.startPose.shadeStrength < 0.01
    )
  })
  const [hasFromPlayerFade] = useState(() =>
    Boolean(!hasIncomingFlip && !hasIncomingTransition && consumeExitingPlayer())
  )
  const [isCoverRevealed, setIsCoverRevealed] = useState(() => !hasIncomingTransition)
  const [isContentEntered, setIsContentEntered] = useState(
    () => !hasIncomingFlip && !hasIncomingTransition && !hasFromPlayerFade
  )
  const [useRawFallback, setUseRawFallback] = useState(() => isOptimizedCoverUnavailable())
  const optimizedCoverUrl = getOptimizedCoverUrl(album.cover.key)
  const rawCoverUrl = getMediaUrl(album.cover.key)
  const coverUrl = useRawFallback ? rawCoverUrl : (optimizedCoverUrl ?? rawCoverUrl)
  const [imgStatus, setImgStatus] = useState<'idle' | 'loaded' | 'error'>(() =>
    isCoverUrlLoaded(coverUrl) ? 'loaded' : 'idle'
  )
  const showImage = coverUrl !== null && imgStatus !== 'error'
  const imageLoaded = showImage && imgStatus === 'loaded'

  const isPlayingThisAlbum = player.albumSlug === album.slug
  const isActivelyPlayingThisAlbum = isPlayingThisAlbum && player.isPlaying
  const firstPlayableTrack = getFirstPlayableTrack(album)
  const canPlayAlbum = Boolean(firstPlayableTrack || isPlayingThisAlbum)
  const sharedTrack = sharedTrackParam
    ? (album.tracks.find((track) => track.id === sharedTrackParam) ?? null)
    : null
  const sharedTrackKey = sharedTrack ? `${album.slug}:${sharedTrack.id}` : null
  const highlightedTrack = sharedTrack && sharedTrackKey !== dismissedSharedKey ? sharedTrack : null
  const playableHighlightedTrack =
    highlightedTrack && !isTrackUnavailable(highlightedTrack) ? highlightedTrack : null
  const isActivelyPlayingTarget = playableHighlightedTrack
    ? isActivelyPlayingThisAlbum && player.trackId === playableHighlightedTrack.id
    : isActivelyPlayingThisAlbum
  const albumDescription = album.description.trim()
  const albumDescriptionParagraphs = albumDescription
    ? albumDescription
        .replaceAll(/\n{3,}/g, '\n\n')
        .split('\n\n')
        .map((paragraph) => paragraph.trim())
        .filter(Boolean)
    : []
  const releaseYearMatch = album.releaseDate.match(/^(\d{4})/)
  const releaseYear = releaseYearMatch ? releaseYearMatch[1] : album.releaseDate
  const albumModalSubtitle = releaseYearMatch
    ? `${catalog.artist.name} · ${releaseYearMatch[1]}年`
    : catalog.artist.name
  const formattedReleaseDate = formatReleaseDate(album.releaseDate)
  const totalDurationSeconds = album.tracks.reduce((sum, track) => sum + track.duration, 0)
  const formattedTotalDuration = formatAlbumDuration(totalDurationSeconds)
  const discGroups: Array<{ discNumber: number; tracks: Array<Track> }> = []
  for (const track of album.tracks) {
    const currentGroup = discGroups.at(-1)
    if (currentGroup && currentGroup.discNumber === track.discNumber) {
      currentGroup.tracks.push(track)
    } else {
      discGroups.push({ discNumber: track.discNumber, tracks: [track] })
    }
  }
  const hasMultipleDiscs = discGroups.length > 1
  const revealBaseOffsetMs = hasFromPlayerFade ? 80 : 0
  const revealDelay = (delayMs: number) =>
    hasIncomingTransition || hasFromPlayerFade
      ? { transitionDelay: `${delayMs + revealBaseOffsetMs}ms` }
      : undefined
  const trackRevealBaseMs = albumDescription ? 95 : 70
  const trackRevealStepMs = 26
  const maxStaggerIndex = 10
  let revealCursor = 0
  const discRevealGroups: Array<{
    discNumber: number
    labelIndex: number
    tracks: Array<{ track: Track; revealIndex: number }>
  }> = []
  for (const group of discGroups) {
    const labelIndex = hasMultipleDiscs ? revealCursor++ : -1
    const tracks: Array<{ track: Track; revealIndex: number }> = []
    for (const track of group.tracks) {
      tracks.push({ track, revealIndex: revealCursor++ })
    }
    discRevealGroups.push({
      discNumber: group.discNumber,
      labelIndex,
      tracks,
    })
  }
  const footerRevealDelayMs =
    trackRevealBaseMs + Math.min(revealCursor, maxStaggerIndex) * trackRevealStepMs

  // Recover if the SSR <img> already loaded or errored before React hydrated
  useEffect(() => {
    const img = imgRef.current
    if (!img || !img.complete || imgStatus !== 'idle') {
      return
    }
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) {
        return
      }
      if (img.naturalWidth > 0) {
        markCoverUrlLoaded(coverUrl)
        setImgStatus('loaded')
      } else if (
        !useRawFallback &&
        optimizedCoverUrl &&
        rawCoverUrl &&
        optimizedCoverUrl !== rawCoverUrl
      ) {
        markOptimizedCoverUnavailable()
        setUseRawFallback(true)
        setImgStatus(isCoverUrlLoaded(rawCoverUrl) ? 'loaded' : 'idle')
      } else {
        setImgStatus('error')
      }
    })
    return () => {
      cancelled = true
    }
  }, [coverUrl, imgStatus, optimizedCoverUrl, rawCoverUrl, useRawFallback])

  const textColor = album.theme.isDark ? 'rgba(255, 255, 255, 0.94)' : 'rgba(18, 18, 22, 0.92)'
  const mutedColor = album.theme.isDark ? 'rgba(255, 255, 255, 0.6)' : 'rgba(18, 18, 22, 0.56)'
  const dividerColor = album.theme.isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(18, 18, 22, 0.12)'
  const playButtonBg = album.theme.isDark ? '#ffffff' : '#141518'
  const playButtonColor = album.theme.dominant
  const rowHoverClass = album.theme.isDark ? 'hover:bg-white/8' : 'hover:bg-black/6'
  const activeRowBg = album.theme.isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(18, 18, 22, 0.07)'
  const sharedRowBg = album.theme.isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(18, 18, 22, 0.1)'
  const sharedRowRing = album.theme.isDark
    ? 'inset 0 0 0 1px rgba(255, 255, 255, 0.22)'
    : 'inset 0 0 0 1px rgba(18, 18, 22, 0.16)'
  const overlayScrollbarStyle = {
    '--overlay-scrollbar-thumb': album.theme.isDark
      ? 'rgba(255, 255, 255, 0.36)'
      : 'rgba(18, 18, 22, 0.3)',
    '--overlay-scrollbar-thumb-active': album.theme.isDark
      ? 'rgba(255, 255, 255, 0.6)'
      : 'rgba(18, 18, 22, 0.54)',
  } as CSSProperties
  const playButtonIcon = (
    <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
      {isActivelyPlayingTarget ? (
        <svg
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0"
          fill="currentColor"
          viewBox="0 0 16 16"
        >
          <rect height="11" rx="1" width="3.25" x="3.5" y="2.5" />
          <rect height="11" rx="1" width="3.25" x="9.25" y="2.5" />
        </svg>
      ) : (
        <svg
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0"
          fill="currentColor"
          viewBox="0 0 16 16"
        >
          <path d="M4.2 2.75a1.1 1.1 0 0 1 1.65-.95l7.55 4.4a1.1 1.1 0 0 1 0 1.9l-7.55 4.4a1.1 1.1 0 0 1-1.65-.95V2.75Z" />
        </svg>
      )}
    </span>
  )
  const playButtonLabel = isActivelyPlayingTarget ? '暂停' : '播放'
  const playButtonTheme = album.theme.isDark ? 'dark' : 'light'
  const playButtonStyle = {
    '--lg-control-font': '15px',
    '--lg-control-pad': '36px',
    color: playButtonColor,
  } as CSSProperties

  const handlePlayAlbum = useCallback(() => {
    if (playableHighlightedTrack) {
      setDismissedSharedKey(sharedTrackKey)
      if (isPlayingThisAlbum && player.trackId === playableHighlightedTrack.id) {
        togglePlayPause()
      } else {
        playTrack(album, playableHighlightedTrack)
      }
      return
    }
    if (isPlayingThisAlbum) {
      togglePlayPause()
      return
    }
    if (firstPlayableTrack) {
      if (sharedTrackKey) {
        setDismissedSharedKey(sharedTrackKey)
      }
      playTrack(album, firstPlayableTrack)
    }
  }, [
    album,
    firstPlayableTrack,
    isPlayingThisAlbum,
    playableHighlightedTrack,
    player.trackId,
    sharedTrackKey,
  ])

  const handleSelectTrack = useCallback(
    (track: Track) => {
      if (isTrackUnavailable(track)) {
        showToast('当前地区暂不可播放', { id: 'track-unavailable' })
        return
      }
      if (sharedTrackKey) {
        setDismissedSharedKey(sharedTrackKey)
      }
      if (isPlayingThisAlbum && player.trackId === track.id) {
        togglePlayPause()
      } else {
        playTrack(album, track)
      }
    },
    [album, isPlayingThisAlbum, player.trackId, sharedTrackKey]
  )

  const returnToCoverflow = useCallback(() => {
    const reducedMotion =
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

    cancelAlbumTransition()
    markReturningToShelf(album.slug)

    const coverEl = coverButtonRef.current
    if (!reducedMotion && coverEl && typeof window !== 'undefined') {
      const rect = coverEl.getBoundingClientRect()
      const viewport = { width: window.innerWidth, height: window.innerHeight }
      const metrics = computeStageMetrics(viewport.width, viewport.height)
      const index = albums.findIndex((item) => item.slug === album.slug)
      const savedOffset = getSavedShelfOffset()
      const distance = index >= 0 ? index - savedOffset : 0
      const startAngles = resolveDetailTargetAngles(metrics.orientation)

      const resolvedCoverUrl = imgRef.current?.currentSrc || coverUrl

      setIsCoverRevealed(false)
      startAlbumTransition({
        direction: 'to-home',
        album,
        artistName: catalog.artist.name,
        orientation: metrics.orientation,
        viewport,
        perspective: metrics.perspective,
        distance,
        coverUrl: resolvedCoverUrl,
        imageLoaded,
        startPose: rectToDetailSleevePose({
          rect,
          viewport,
          depth: 0,
          ...startAngles,
        }),
      })
    }

    void navigate({ to: '/' })
  }, [album, albums, catalog.artist.name, coverUrl, imageLoaded, navigate])

  const returnToCoverflowRef = useRef(returnToCoverflow)
  useIsomorphicLayoutEffect(() => {
    returnToCoverflowRef.current = returnToCoverflow
  })

  const goToPlayer = useCallback(
    (playingAlbumSlug: string) => {
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches

      cancelAlbumTransition()

      const coverEl = coverButtonRef.current
      if (!reducedMotion && coverEl && typeof window !== 'undefined') {
        const rect = coverEl.getBoundingClientRect()
        const viewport = { width: window.innerWidth, height: window.innerHeight }
        const metrics = computeStageMetrics(viewport.width, viewport.height)
        const index = albums.findIndex((item) => item.slug === album.slug)
        const savedOffset = getSavedShelfOffset()
        const distance = index >= 0 ? index - savedOffset : 0
        const startAngles = resolveDetailTargetAngles(metrics.orientation)
        const isMatchedLandscape =
          playingAlbumSlug === album.slug && metrics.orientation === 'landscape'
        const resolvedCoverUrl = imgRef.current?.currentSrc || coverUrl
        if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
          markCoverUrlLoaded(resolvedCoverUrl)
          markCoverUrlLoaded(coverUrl)
        }

        const coverCanvas = captureCoverCanvas(imgRef.current)

        if (isMatchedLandscape) {
          const flipPose = captureElementFlipPose(coverEl)
          if (flipPose.size > 0) {
            startJacketFlip({
              direction: 'to-player',
              albumSlug: album.slug,
              coverCanvas,
              ...flipPose,
            })
            void navigate({ to: '/player' })
            return
          }
        }

        setIsCoverRevealed(false)
        startAlbumTransition({
          direction: 'to-player-exit',
          album,
          artistName: catalog.artist.name,
          orientation: metrics.orientation,
          viewport,
          perspective: metrics.perspective,
          distance,
          coverUrl: resolvedCoverUrl,
          coverCanvas,
          imageLoaded,
          durationMs: 620,
          fadeOut: true,
          startPose: rectToDetailSleevePose({
            rect,
            viewport,
            depth: 0,
            ...startAngles,
          }),
        })
      }

      void navigate({ to: '/player' })
    },
    [album, albums, catalog.artist.name, coverUrl, imageLoaded, navigate]
  )

  const goToPlayerRef = useRef(goToPlayer)
  useIsomorphicLayoutEffect(() => {
    goToPlayerRef.current = goToPlayer
  })

  useIsomorphicLayoutEffect(() => {
    window.scrollTo(0, 0)
    const coverEl = coverButtonRef.current

    if (incomingFlip && coverEl) {
      clearJacketFlip(incomingFlip.id)
      const cleanupCanvas = coverMediaRef.current
        ? attachCoverCanvasBridge(coverMediaRef.current, incomingFlip.coverCanvas)
        : null
      let flipAnimation: Animation | null = null
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const destRect = coverEl.getBoundingClientRect()
      const destSize = coverEl.offsetWidth || destRect.width
      if (!reducedMotion && destSize > 0 && typeof coverEl.animate === 'function') {
        const dx = incomingFlip.centerX - (destRect.left + destRect.width / 2)
        const dy = incomingFlip.centerY - (destRect.top + destRect.height / 2)
        const scale = incomingFlip.size / destSize
        flipAnimation = coverEl.animate(
          [
            {
              transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) rotate(${incomingFlip.rotateZ.toFixed(2)}deg) scale(${scale.toFixed(5)})`,
            },
            {
              transform: 'translate3d(0, 0, 0) rotate(0deg) scale(1)',
            },
          ],
          {
            duration: 560,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          }
        )
      }

      let innerRafId = 0
      const outerRafId = window.requestAnimationFrame(() => {
        innerRafId = window.requestAnimationFrame(() => {
          setIsContentEntered(true)
        })
      })
      return () => {
        cleanupCanvas?.()
        flipAnimation?.cancel()
        window.cancelAnimationFrame(outerRafId)
        window.cancelAnimationFrame(innerRafId)
      }
    }

    if (!hasIncomingTransition || !coverEl) {
      setIsCoverRevealed(true)
      if (!hasFromPlayerFade) {
        setIsContentEntered(true)
        return
      }
      let innerRafId = 0
      const outerRafId = window.requestAnimationFrame(() => {
        innerRafId = window.requestAnimationFrame(() => {
          setIsContentEntered(true)
        })
      })
      return () => {
        window.cancelAnimationFrame(outerRafId)
        window.cancelAnimationFrame(innerRafId)
      }
    }

    const rect = coverEl.getBoundingClientRect()
    const viewport = { width: window.innerWidth, height: window.innerHeight }

    const attached = completeAlbumTransitionSetup(
      'to-album',
      album.slug,
      (tr) => {
        const targetAngles = resolveDetailTargetAngles(tr.orientation)
        return rectToDetailSleevePose({
          rect,
          viewport,
          depth: 0,
          ...targetAngles,
        })
      },
      () => {
        setIsCoverRevealed(true)
      }
    )

    if (!attached) {
      setIsCoverRevealed(true)
      setIsContentEntered(true)
      return
    }

    let innerRafId = 0
    const outerRafId = window.requestAnimationFrame(() => {
      innerRafId = window.requestAnimationFrame(() => {
        setIsContentEntered(true)
      })
    })
    return () => {
      window.cancelAnimationFrame(outerRafId)
      window.cancelAnimationFrame(innerRafId)
    }
  }, [album.slug, hasFromPlayerFade, hasIncomingTransition, incomingFlip])

  useEffect(() => {
    ensureShelfStateForDirectAlbumVisit(album.slug)

    // Route keyboard focus to the new page heading after navigation settles
    headingRef.current?.focus({ preventScroll: true })

    const unregisterReturnHandler = registerAlbumReturnHandler(() => {
      returnToCoverflowRef.current()
    })
    const unregisterToPlayerHandler = registerAlbumToPlayerHandler((playingAlbumSlug) => {
      goToPlayerRef.current(playingAlbumSlug)
    })
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (document.querySelector('dialog:modal')) {
          return
        }
        event.preventDefault()
        returnToCoverflowRef.current()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      unregisterReturnHandler()
      unregisterToPlayerHandler()
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [album.slug])

  useEffect(() => {
    if (!sharedTrack || typeof window === 'undefined') {
      return
    }
    const rafId = window.requestAnimationFrame(() => {
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      highlightedTrackRef.current?.scrollIntoView({
        block: 'center',
        behavior: reducedMotion ? 'auto' : 'smooth',
      })
    })
    return () => {
      window.cancelAnimationFrame(rafId)
    }
  }, [album.slug, sharedTrack])

  useIsomorphicLayoutEffect(() => {
    const el = descriptionRef.current
    if (!el || !albumDescription) {
      setIsDescriptionTruncated(false)
      return
    }

    const measure = () => {
      setIsDescriptionTruncated(el.scrollHeight > el.clientHeight + 1)
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)

    let cancelled = false
    if ('fonts' in document) {
      void document.fonts.ready.then(() => {
        if (!cancelled) {
          measure()
        }
      })
    }

    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [albumDescription])

  useEffect(() => {
    const albumIndex = albums.findIndex((item) => item.slug === album.slug)
    return preloadAllAlbumCovers(albumIndex >= 0 ? albumIndex : 0)
  }, [album.slug, albums])

  useEffect(() => {
    return claimDocumentBackground(album.theme.dominant, {
      immediate: !hasIncomingFlip && !hasIncomingTransition && !hasFromPlayerFade,
    })
  }, [album.theme.dominant, hasFromPlayerFade, hasIncomingFlip, hasIncomingTransition])

  return (
    <main
      className="relative min-h-dvh w-full landscape:h-dvh landscape:overflow-hidden"
      style={{
        color: textColor,
      }}
    >
      {hasPlayerHighlightFadeOut ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -top-32 -bottom-32 transition-opacity duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          style={{
            background:
              'radial-gradient(ellipse 76% 66% at 34% 28%, rgba(255,255,255,0.11) 0%, rgba(255,255,255,0.03) 48%, transparent 100%)',
            opacity: isContentEntered ? 0 : 1,
          }}
        />
      ) : null}
      <div className="relative z-10 mx-auto flex min-h-dvh max-w-6xl flex-col items-center gap-6 px-3.5 pt-[calc(max(16px,env(safe-area-inset-top,0px))+52px)] pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] landscape:h-full landscape:flex-row landscape:items-center landscape:gap-12 landscape:px-12 landscape:py-10 landscape:pr-24">
        {/* Left (landscape) / Top (portrait): Centered Cover + Single Play Button */}
        <section className="flex shrink-0 flex-col items-center justify-center landscape:relative landscape:z-10 landscape:w-[42%]">
          <button
            aria-label={`返回封面墙（${album.title}）`}
            className={`group relative aspect-square w-[min(74dvw,320px)] cursor-pointer rounded-md border-0 p-0 focus-visible:outline-2 focus-visible:outline-offset-4 active:scale-[0.98] landscape:w-[min(36dvw,56dvh,380px)] ${
              hasFromPlayerFade
                ? 'album-cover-drop-in'
                : 'transition-transform duration-200 ease-out'
            }`}
            data-entered={hasFromPlayerFade ? isContentEntered : undefined}
            onClick={returnToCoverflow}
            ref={coverButtonRef}
            style={{
              outlineColor: textColor,
              visibility: isCoverRevealed ? 'visible' : 'hidden',
              boxShadow: isCoverRevealed ? '0 24px 60px rgba(0,0,0,0.28)' : 'none',
            }}
            type="button"
          >
            <SnowCap
              className={`transition-opacity duration-700 ease-out motion-reduce:transition-none landscape:transition-none ${
                isCoverRevealed && isContentEntered
                  ? 'opacity-100'
                  : 'opacity-0 landscape:opacity-100'
              }`}
              variant="sleeve-face"
            />
            <div
              className="relative h-full w-full overflow-hidden rounded-md"
              ref={coverMediaRef}
              style={{
                backgroundColor: album.theme.dominant,
              }}
            >
              {!imageLoaded ? (
                <AlbumFallbackCover album={album} artistName={catalog.artist.name} />
              ) : null}

              {showImage ? (
                <img
                  alt={`${album.title} 专辑封面`}
                  className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
                    imageLoaded ? 'opacity-100' : 'opacity-0'
                  }`}
                  decoding={imageLoaded ? 'sync' : 'async'}
                  draggable={false}
                  fetchPriority="high"
                  onError={() => {
                    if (
                      !useRawFallback &&
                      optimizedCoverUrl &&
                      rawCoverUrl &&
                      optimizedCoverUrl !== rawCoverUrl
                    ) {
                      markOptimizedCoverUnavailable()
                      setUseRawFallback(true)
                      setImgStatus(isCoverUrlLoaded(rawCoverUrl) ? 'loaded' : 'idle')
                    } else {
                      setImgStatus('error')
                    }
                  }}
                  onLoad={() => {
                    markCoverUrlLoaded(coverUrl)
                    setImgStatus('loaded')
                  }}
                  ref={imgRef}
                  src={coverUrl}
                />
              ) : null}
              <SnowFrostOverlay
                className={`transition-opacity duration-700 ease-out motion-reduce:transition-none landscape:transition-none ${
                  isCoverRevealed && isContentEntered
                    ? 'opacity-100'
                    : 'opacity-0 landscape:opacity-100'
                }`}
              />
            </div>
          </button>

          <div
            className="album-reveal mt-7 hidden landscape:absolute landscape:top-full landscape:left-1/2 landscape:inline-flex landscape:-translate-x-1/2"
            data-entered={isContentEntered}
            style={revealDelay(40)}
          >
            <LiquidGlassButton
              className="min-w-36 font-medium tracking-wide"
              disabled={!canPlayAlbum}
              icon={playButtonIcon}
              onClick={handlePlayAlbum}
              size="lg"
              style={playButtonStyle}
              theme={playButtonTheme}
              tint={playButtonBg}
              variant="filled"
            >
              {playButtonLabel}
            </LiquidGlassButton>
          </div>
        </section>

        {/* Right (landscape) / Bottom (portrait): Album Meta + Tracklist */}
        <section className="flex w-full min-w-0 flex-1 flex-col landscape:max-h-[62dvh] landscape:overflow-hidden">
          <header className="mb-5 shrink-0 px-2.5 text-center landscape:mb-4 landscape:pt-2 landscape:pr-4.5 landscape:text-left">
            <div
              className="album-reveal flex flex-col items-center gap-1.5 landscape:flex-row landscape:items-baseline landscape:justify-between landscape:gap-4"
              data-entered={isContentEntered}
              style={revealDelay(0)}
            >
              <h1
                className="font-album-title text-xl tracking-tight text-balance focus:outline-none landscape:text-2xl"
                ref={headingRef}
                tabIndex={-1}
              >
                {album.title}
              </h1>
              <span className="shrink-0 text-sm tabular-nums" style={{ color: mutedColor }}>
                {releaseYear}
              </span>
            </div>

            <div
              className="album-reveal mt-5 flex justify-center landscape:hidden"
              data-entered={isContentEntered}
              style={revealDelay(40)}
            >
              <LiquidGlassButton
                className="min-w-36 font-medium tracking-wide"
                disabled={!canPlayAlbum}
                icon={playButtonIcon}
                onClick={handlePlayAlbum}
                size="lg"
                style={playButtonStyle}
                theme={playButtonTheme}
                tint={playButtonBg}
                variant="filled"
              >
                {playButtonLabel}
              </LiquidGlassButton>
            </div>

            {albumDescription ? (
              <div
                className="album-reveal relative mt-5 text-left select-none landscape:mt-2.5"
                data-entered={isContentEntered}
                style={revealDelay(65)}
              >
                <p
                  className="line-clamp-3 text-sm leading-relaxed"
                  ref={descriptionRef}
                  style={{ color: mutedColor }}
                >
                  {albumDescription}
                </p>
                {isDescriptionTruncated ? (
                  <button
                    aria-label="查看完整专辑简介"
                    className="absolute inset-0 cursor-pointer rounded-sm border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2"
                    onClick={() => setIsDescriptionModalOpen(true)}
                    style={{ outlineColor: textColor }}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className="absolute right-0 bottom-0 pl-8 text-sm leading-relaxed font-medium"
                      style={{
                        background: `linear-gradient(to right, transparent, ${album.theme.dominant} 42%)`,
                        color: textColor,
                      }}
                    >
                      更多
                    </span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </header>

          <OverlayScrollArea
            style={overlayScrollbarStyle}
            viewportClassName="landscape:scroll-fade-y landscape:overflow-y-auto landscape:pr-2"
          >
            {discRevealGroups.map((group, groupIdx) => (
              <div className="track-disc-group" key={group.discNumber}>
                {hasMultipleDiscs ? (
                  <div
                    className="album-reveal"
                    data-entered={isContentEntered}
                    style={revealDelay(
                      trackRevealBaseMs +
                        Math.min(group.labelIndex, maxStaggerIndex) * trackRevealStepMs
                    )}
                  >
                    <div
                      aria-hidden="true"
                      className="track-divider track-divider-disc mx-2.5"
                      style={{ borderTop: `1px solid ${dividerColor}` }}
                    />
                    <h2
                      className="px-2.5 pt-5 pb-2.5 text-xs font-medium tracking-wider uppercase"
                      style={{ color: mutedColor }}
                    >
                      Disc {group.discNumber}
                    </h2>
                  </div>
                ) : null}
                <ol className="m-0 list-none p-0">
                  {group.tracks.map(({ track, revealIndex }, idx) => {
                    const isUnavailable = isTrackUnavailable(track)
                    const isCurrentTrack =
                      !isUnavailable && isPlayingThisAlbum && player.trackId === track.id
                    const isTrackPlaying = isCurrentTrack && player.isPlaying
                    const isSharedHighlight = Boolean(
                      highlightedTrack && highlightedTrack.id === track.id && !isCurrentTrack
                    )
                    const isRowHighlighted = isCurrentTrack || isSharedHighlight
                    const showTopDivider = idx > 0 || !hasMultipleDiscs
                    const showBottomDivider =
                      groupIdx === discRevealGroups.length - 1 && idx === group.tracks.length - 1
                    return (
                      <li
                        className="album-reveal track-row"
                        data-active={isRowHighlighted || undefined}
                        data-entered={isContentEntered}
                        data-unavailable={isUnavailable || undefined}
                        key={track.id}
                        ref={sharedTrack?.id === track.id ? highlightedTrackRef : undefined}
                        style={revealDelay(
                          trackRevealBaseMs +
                            Math.min(revealIndex, maxStaggerIndex) * trackRevealStepMs
                        )}
                      >
                        {showTopDivider ? (
                          <div
                            aria-hidden="true"
                            className={`track-divider track-divider-top ${idx === 0 ? 'mx-2.5' : 'mr-2.5 ml-12.5'}`}
                            style={{ borderTop: `1px solid ${dividerColor}` }}
                          />
                        ) : null}
                        <button
                          aria-disabled={isUnavailable || undefined}
                          aria-label={
                            isUnavailable ? `${track.title}，当前地区暂不可播放` : undefined
                          }
                          className={`flex w-full items-center gap-4 rounded-lg border-0 bg-transparent px-2.5 py-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 ${
                            isUnavailable ? 'cursor-not-allowed' : `cursor-pointer ${rowHoverClass}`
                          }`}
                          onClick={() => handleSelectTrack(track)}
                          style={{
                            outlineColor: textColor,
                            backgroundColor: isSharedHighlight
                              ? sharedRowBg
                              : isCurrentTrack
                                ? activeRowBg
                                : undefined,
                            boxShadow: isSharedHighlight ? sharedRowRing : undefined,
                          }}
                          tabIndex={isUnavailable ? -1 : undefined}
                          title={isUnavailable ? '当前地区暂不可播放' : undefined}
                          type="button"
                        >
                          <span
                            className={`flex w-6 shrink-0 items-center justify-start text-sm tabular-nums ${
                              isUnavailable ? 'opacity-40' : ''
                            }`}
                            style={{
                              color: isRowHighlighted && !isUnavailable ? textColor : mutedColor,
                            }}
                          >
                            {isCurrentTrack ? (
                              <span
                                aria-label={isTrackPlaying ? '正在播放' : '已暂停'}
                                className="inline-flex h-3.5 items-end gap-0.5"
                              >
                                <span
                                  className={`w-[2.5px] rounded-full bg-current ${
                                    isTrackPlaying ? 'now-playing-bar-1' : 'h-1.5 opacity-60'
                                  }`}
                                />
                                <span
                                  className={`w-[2.5px] rounded-full bg-current ${
                                    isTrackPlaying ? 'now-playing-bar-2' : 'h-2.5 opacity-60'
                                  }`}
                                />
                                <span
                                  className={`w-[2.5px] rounded-full bg-current ${
                                    isTrackPlaying ? 'now-playing-bar-3' : 'h-1 opacity-60'
                                  }`}
                                />
                              </span>
                            ) : (
                              String(track.trackNumber).padStart(2, '0')
                            )}
                          </span>
                          <span
                            className={`min-w-0 flex-1 truncate text-[15px] font-medium ${
                              isUnavailable ? 'opacity-40' : ''
                            }`}
                          >
                            {track.title}
                          </span>
                          <span
                            className={`shrink-0 text-sm tabular-nums ${
                              isUnavailable ? 'opacity-40' : ''
                            }`}
                            style={{ color: mutedColor }}
                          >
                            {formatTrackDuration(track.duration)}
                          </span>
                        </button>
                        {showBottomDivider ? (
                          <div
                            aria-hidden="true"
                            className="track-divider mx-2.5"
                            style={{ borderTop: `1px solid ${dividerColor}` }}
                          />
                        ) : null}
                      </li>
                    )
                  })}
                </ol>
              </div>
            ))}

            <footer
              className="album-reveal px-2.5 pt-4 pb-2 text-xs leading-relaxed tabular-nums"
              data-entered={isContentEntered}
              style={{ color: mutedColor, ...revealDelay(footerRevealDelayMs) }}
            >
              {formattedReleaseDate ? <p>{formattedReleaseDate}</p> : null}
              <p>
                {album.tracks.length} 首歌曲、{formattedTotalDuration}
              </p>
            </footer>
          </OverlayScrollArea>
        </section>
      </div>
      <Modal
        onClose={() => setIsDescriptionModalOpen(false)}
        open={isDescriptionModalOpen}
        subtitle={albumModalSubtitle}
        title={album.title}
        titleClassName="font-album-title"
      >
        <div className="space-y-4">
          {albumDescriptionParagraphs.map((paragraph, index) => (
            <p className="whitespace-pre-line" key={`${album.slug}-desc-${index}`}>
              {paragraph}
            </p>
          ))}
        </div>
      </Modal>
    </main>
  )
}
