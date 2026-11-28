import { createFileRoute, notFound, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import { PlayerDock } from '#/components/PlayerDock'
import { VinylDisc } from '#/components/VinylDisc'
import { VinylTonearm } from '#/components/VinylTonearm'
import {
  cancelAlbumTransition,
  completeAlbumTransitionSetup,
  getActiveAlbumTransition,
  rectToDetailSleevePose,
  resolveDetailTargetAngles,
  startAlbumTransition,
} from '#/lib/albumTransition'
import {
  consumeOpenPlayerRequest,
  playNextTrack,
  playPrevTrack,
  playTrack,
  seekTo,
  togglePlayPause,
  useAudioPlayer,
} from '#/lib/audioPlayer'
import {
  albumMap,
  albums,
  catalog,
  computeStageMetrics,
  ensureShelfStateForDirectAlbumVisit,
  formatTrackDuration,
  getMediaUrl,
  getOptimizedCoverUrl,
  getSavedShelfOffset,
  isCoverUrlLoaded,
  isOptimizedCoverUnavailable,
  markCoverUrlLoaded,
  markOptimizedCoverUnavailable,
  markReturningToShelf,
  type Track,
} from '#/lib/catalog'

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

export const Route = createFileRoute('/album/$albumSlug')({
  loader: ({ params }) => {
    const album = albumMap.get(params.albumSlug)
    if (!album) {
      throw notFound()
    }
    return { album }
  },
  head: ({ loaderData }) => {
    if (!loaderData) {
      return { meta: [{ title: `${catalog.artist.name} · Online Vinyl Player` }] }
    }
    const { album } = loaderData
    const ogImage = getOptimizedCoverUrl(album.cover.ogKey, {
      maxSize: 1200,
      quality: 82,
      format: 'jpeg',
    })
    return {
      meta: [
        { title: `${album.title} · ${catalog.artist.name}` },
        { name: 'theme-color', content: album.theme.dominant },
        { property: 'og:title', content: `${album.title} — ${catalog.artist.name}` },
        ...(ogImage ? [{ property: 'og:image', content: ogImage }] : []),
      ],
    }
  },
  component: AlbumDetailPage,
})

function AlbumDetailPage() {
  const { album } = Route.useLoaderData()
  const navigate = useNavigate()
  const player = useAudioPlayer()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const coverButtonRef = useRef<HTMLButtonElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)

  const [viewMode, setViewMode] = useState<'detail' | 'playing'>(() =>
    consumeOpenPlayerRequest(album.slug) ? 'playing' : 'detail'
  )
  const [hasIncomingTransition] = useState(() => {
    const tr = getActiveAlbumTransition()
    return Boolean(tr && tr.direction === 'to-album' && tr.album.slug === album.slug)
  })
  const [isCoverRevealed, setIsCoverRevealed] = useState(() => !hasIncomingTransition)
  const [isContentEntered, setIsContentEntered] = useState(() => !hasIncomingTransition)
  const [useRawFallback, setUseRawFallback] = useState(() => isOptimizedCoverUnavailable())
  const optimizedCoverUrl = getOptimizedCoverUrl(album.cover.key)
  const rawCoverUrl = getMediaUrl(album.cover.key)
  const coverUrl = useRawFallback ? rawCoverUrl : (optimizedCoverUrl ?? rawCoverUrl)
  const [imgStatus, setImgStatus] = useState<'idle' | 'loaded' | 'error'>(() =>
    isCoverUrlLoaded(coverUrl) ? 'loaded' : 'idle'
  )
  const showImage = coverUrl !== null && imgStatus !== 'error'
  const imageLoaded = showImage && imgStatus === 'loaded'

  const isPlayerMode = viewMode === 'playing'
  const isPlayingThisAlbum = player.albumSlug === album.slug
  const activeTrack: Track | null =
    (isPlayingThisAlbum ? album.tracks.find((t) => t.id === player.trackId) : null) ??
    album.tracks[0] ??
    null
  const isTurntableSpinning = isPlayingThisAlbum && player.isPlaying
  const activeDuration =
    isPlayingThisAlbum && player.duration > 0 ? player.duration : (activeTrack?.duration ?? 0)
  const activeTime = isPlayingThisAlbum ? player.currentTime : 0
  const playbackProgress = activeDuration > 0 ? Math.min(1, activeTime / activeDuration) : 0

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
  const buttonBorderColor = album.theme.isDark
    ? 'rgba(255, 255, 255, 0.42)'
    : 'rgba(18, 18, 22, 0.42)'
  const rowHoverClass = album.theme.isDark ? 'hover:bg-white/8' : 'hover:bg-black/6'
  const activeRowBg = album.theme.isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(18, 18, 22, 0.07)'
  const glassButtonStyle = album.theme.isDark
    ? {
        background: 'rgba(255, 255, 255, 0.14)',
        borderColor: 'rgba(255, 255, 255, 0.24)',
        color: textColor,
      }
    : {
        background: 'rgba(255, 255, 255, 0.5)',
        borderColor: 'rgba(255, 255, 255, 0.7)',
        color: textColor,
      }

  const startPlayingTrack = useCallback(
    (track: Track | null) => {
      const target = track ?? album.tracks[0]
      if (!target) {
        return
      }
      playTrack(album, target)
      setViewMode('playing')
    },
    [album]
  )

  const handleTogglePlayOrStart = useCallback(() => {
    if (isPlayingThisAlbum) {
      togglePlayPause()
    } else {
      startPlayingTrack(activeTrack)
    }
  }, [activeTrack, isPlayingThisAlbum, startPlayingTrack])

  const returnToCoverflow = useCallback(
    (skip3DFlight = false) => {
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches

      cancelAlbumTransition()
      markReturningToShelf(album.slug)

      const coverEl = coverButtonRef.current
      if (!skip3DFlight && !reducedMotion && coverEl && typeof window !== 'undefined') {
        const rect = coverEl.getBoundingClientRect()
        const viewport = { width: window.innerWidth, height: window.innerHeight }
        const metrics = computeStageMetrics(viewport.width, viewport.height)
        const index = albums.findIndex((item) => item.slug === album.slug)
        const savedOffset = getSavedShelfOffset()
        const distance = index >= 0 ? index - savedOffset : 0
        const startAngles = resolveDetailTargetAngles(metrics.orientation)

        startAlbumTransition({
          direction: 'to-home',
          album,
          artistName: catalog.artist.name,
          orientation: metrics.orientation,
          viewport,
          perspective: metrics.perspective,
          distance,
          coverUrl,
          imageLoaded,
          startPose: rectToDetailSleevePose({
            rect,
            viewport,
            depth: metrics.sleeveDepth,
            ...startAngles,
          }),
        })
      }

      void navigate({ to: '/' })
    },
    [album, coverUrl, imageLoaded, navigate]
  )

  const escapeHandlerRef = useRef<() => void>(() => {})
  useIsomorphicLayoutEffect(() => {
    escapeHandlerRef.current = () => {
      if (isPlayerMode) {
        setViewMode('detail')
      } else {
        returnToCoverflow()
      }
    }
  })

  useIsomorphicLayoutEffect(() => {
    window.scrollTo(0, 0)
    const coverEl = coverButtonRef.current
    if (!hasIncomingTransition || !coverEl) {
      setIsCoverRevealed(true)
      setIsContentEntered(true)
      return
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
          depth: tr.startPose.depth,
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
  }, [album.slug, hasIncomingTransition])

  useEffect(() => {
    ensureShelfStateForDirectAlbumVisit(album.slug)

    // Route keyboard focus to the new page heading after navigation settles
    headingRef.current?.focus({ preventScroll: true })

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        escapeHandlerRef.current()
      } else if (event.key === ' ') {
        const tagName = (event.target as { tagName?: string } | null)?.tagName
        if (tagName !== 'BUTTON' && tagName !== 'INPUT') {
          event.preventDefault()
          togglePlayPause()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [album.slug])

  useEffect(() => {
    const html = document.documentElement
    const body = document.body
    const prevHtmlBg = html.style.backgroundColor
    const prevBodyBg = body.style.backgroundColor

    if (!hasIncomingTransition) {
      const prevHtmlTransition = html.style.transition
      const prevBodyTransition = body.style.transition
      html.style.transition = 'none'
      body.style.transition = 'none'
      html.style.backgroundColor = album.theme.dominant
      body.style.backgroundColor = album.theme.dominant
      void html.offsetHeight
      html.style.transition = prevHtmlTransition
      body.style.transition = prevBodyTransition
    } else {
      html.style.backgroundColor = album.theme.dominant
      body.style.backgroundColor = album.theme.dominant
    }

    return () => {
      html.style.backgroundColor = prevHtmlBg
      body.style.backgroundColor = prevBodyBg
    }
  }, [album.theme.dominant, hasIncomingTransition])

  return (
    <main
      className={`relative min-h-dvh w-full overflow-x-hidden landscape:h-dvh landscape:overflow-hidden ${
        isPlayerMode ? 'h-dvh overflow-hidden' : ''
      }`}
      style={{
        color: textColor,
      }}
    >
      {/* Subtle atmospheric vignette that deepens slightly in turntable player mode */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 transition-opacity duration-500 ease-out"
        style={{
          background:
            'radial-gradient(ellipse 90% 80% at 30% 25%, rgba(255,255,255,0.1) 0%, rgba(0,0,0,0.22) 100%)',
          opacity: isPlayerMode ? 1 : 0,
        }}
      />

      {/* Portrait top navigation bar in player mode */}
      <div
        className={`fixed inset-x-0 top-0 z-30 flex items-center justify-between px-5 pt-[max(16px,env(safe-area-inset-top,0px))] transition-all duration-350 ease-out landscape:hidden ${
          isPlayerMode
            ? 'pointer-events-auto translate-y-0 opacity-100'
            : 'pointer-events-none -translate-y-3 opacity-0'
        }`}
      >
        <button
          aria-label="返回专辑曲目列表"
          className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border backdrop-blur-xl transition-transform active:scale-95"
          onClick={() => setViewMode('detail')}
          style={glassButtonStyle}
          type="button"
        >
          <svg
            className="h-5 w-5 -translate-x-[1px]"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            viewBox="0 0 24 24"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>

        <button
          aria-label="返回黑胶书架"
          className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border backdrop-blur-xl transition-transform active:scale-95"
          onClick={() => returnToCoverflow(true)}
          style={glassButtonStyle}
          type="button"
        >
          <svg
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            viewBox="0 0 24 24"
          >
            <rect height="14" rx="1.2" width="3.5" x="4" y="5" />
            <path d="M10.5 5.5 14 4.5v15l-3.5-1v-13Z" />
            <rect height="14" rx="1.2" width="3.5" x="16.5" y="5" />
          </svg>
        </button>
      </div>

      <div className="relative z-10 mx-auto flex min-h-dvh max-w-6xl flex-col items-center gap-8 px-6 pt-[max(32px,env(safe-area-inset-top,0px))] pb-[calc(6rem+env(safe-area-inset-bottom,0px))] landscape:h-full landscape:flex-row landscape:items-center landscape:gap-12 landscape:px-12 landscape:py-10">
        {/* Left (landscape) / Top (portrait): Jacket + Vinyl Disc + Tonearm Stage */}
        <section
          className={`relative flex shrink-0 flex-col items-center justify-center transition-transform duration-520 ease-[cubic-bezier(0.22,1,0.36,1)] landscape:w-[42%] ${
            isPlayerMode
              ? 'translate-y-4 landscape:translate-x-[8%] landscape:translate-y-0'
              : 'translate-y-0 landscape:translate-x-0'
          }`}
        >
          {/* Shared Jacket + Vinyl Anchor Box */}
          <div className="relative aspect-square w-[min(74dvw,320px)] landscape:w-[min(36dvw,56dvh,380px)]">
            {/* Vinyl disc tucked behind the jacket; slides right in landscape, scales up & shifts left in portrait */}
            <div
              className={`pointer-events-none absolute inset-[2%] z-0 transition-all duration-560 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isPlayerMode
                  ? '-translate-x-[24%] translate-y-[6%] scale-[1.42] opacity-100 landscape:translate-x-[68%] landscape:translate-y-0 landscape:scale-100'
                  : 'translate-x-0 translate-y-0 scale-[0.94] opacity-0'
              }`}
            >
              {/* Landscape: paper printed label */}
              <div className="hidden h-full w-full landscape:block">
                <VinylDisc
                  album={album}
                  artistName={catalog.artist.name}
                  className="h-full w-full"
                  coverUrl={coverUrl}
                  isPlaying={isTurntableSpinning}
                  labelStyle="paper"
                  track={activeTrack}
                />
              </div>
              {/* Portrait: circular album cover center label */}
              <div className="h-full w-full landscape:hidden">
                <VinylDisc
                  album={album}
                  artistName={catalog.artist.name}
                  className="h-full w-full"
                  coverUrl={coverUrl}
                  isPlaying={isTurntableSpinning}
                  labelStyle="cover"
                  track={activeTrack}
                />
              </div>
            </div>

            {/* Interactive Tonearm: glides in from the right & drops onto the spinning grooves */}
            <div
              className={`absolute z-20 transition-all duration-520 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isPlayerMode
                  ? 'pointer-events-auto -top-[4%] -right-[16%] h-[116%] w-[46%] translate-x-0 opacity-100 delay-100 landscape:-top-[6%] landscape:-right-[74%] landscape:h-[104%] landscape:w-[40%]'
                  : 'pointer-events-none -top-[4%] -right-[16%] h-[116%] w-[46%] translate-x-10 opacity-0 landscape:-top-[6%] landscape:-right-[74%] landscape:h-[104%] landscape:w-[40%]'
              }`}
            >
              <VinylTonearm
                className="h-full w-full"
                isEngaged={isPlayerMode && isTurntableSpinning}
                onToggle={handleTogglePlayOrStart}
                progress={playbackProgress}
              />
            </div>

            {/* Album Jacket (Cover):
                - Detail mode: click to fly back to 3D shelf
                - Landscape player mode: tilts -2.5deg on the left; click to return to tracklist
                - Portrait player mode: slides off to the left to reveal the giant vinyl disc */}
            <button
              aria-label={
                isPlayerMode ? `返回《${album.title}》曲目列表` : `返回封面墙（${album.title}）`
              }
              className={`group relative z-10 h-full w-full cursor-pointer rounded-md border-0 p-0 transition-[transform,opacity] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-2 focus-visible:outline-offset-4 active:scale-[0.98] ${
                isPlayerMode
                  ? 'pointer-events-none -translate-x-[125%] -rotate-3 opacity-0 landscape:pointer-events-auto landscape:translate-x-0 landscape:-rotate-[2.5deg] landscape:opacity-100'
                  : 'translate-x-0 rotate-0 opacity-100'
              }`}
              onClick={() => {
                if (isPlayerMode) {
                  setViewMode('detail')
                } else {
                  returnToCoverflow()
                }
              }}
              ref={coverButtonRef}
              style={{
                outlineColor: textColor,
                visibility: isCoverRevealed ? 'visible' : 'hidden',
                boxShadow: isCoverRevealed ? '0 24px 60px rgba(0,0,0,0.28)' : 'none',
              }}
              type="button"
            >
              <div
                className="relative h-full w-full overflow-hidden rounded-md"
                style={{
                  backgroundColor: album.theme.accent,
                }}
              >
                {!imageLoaded ? (
                  <div
                    className="flex h-full w-full flex-col justify-between p-6 text-left select-none"
                    style={{
                      background: `radial-gradient(circle at 28% 24%, ${album.theme.accent}, ${album.theme.dominant} 72%)`,
                    }}
                  >
                    <span
                      className="text-xs tracking-widest uppercase"
                      style={{ color: mutedColor }}
                    >
                      {album.releaseDate}
                    </span>
                    <div>
                      <p className="text-xs tracking-wider uppercase" style={{ color: mutedColor }}>
                        {catalog.artist.name}
                      </p>
                      <p className="font-album-title mt-1 text-2xl leading-tight tracking-tight">
                        {album.title}
                      </p>
                    </div>
                  </div>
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
              </div>
            </button>
          </div>

          {/* Detail-mode Play button: fades downward out of sight when entering turntable mode */}
          <button
            className={`mt-7 min-w-36 cursor-pointer rounded-full border px-10 py-2.5 text-sm font-semibold tracking-wide transition-all duration-320 ease-out focus-visible:outline-2 focus-visible:outline-offset-4 active:scale-[0.97] ${
              isPlayerMode
                ? 'pointer-events-none translate-y-4 opacity-0'
                : 'translate-y-0 opacity-100'
            }`}
            onClick={() => startPlayingTrack(activeTrack)}
            style={{
              borderColor: buttonBorderColor,
              color: textColor,
              outlineColor: textColor,
              opacity: isPlayerMode ? 0 : isContentEntered ? 1 : 0,
            }}
            type="button"
          >
            {isTurntableSpinning ? 'Now Playing' : 'Play'}
          </button>
        </section>

        {/* Right (landscape) / Bottom (portrait): Album Title + Tracklist (exits downward on play) */}
        <section
          className={`flex w-full min-w-0 flex-1 flex-col transition-all duration-360 ease-[cubic-bezier(0.22,1,0.36,1)] landscape:h-full landscape:max-h-[82dvh] landscape:overflow-hidden ${
            isPlayerMode
              ? 'pointer-events-none translate-y-10 opacity-0'
              : 'translate-y-0 opacity-100'
          }`}
          style={{ opacity: isPlayerMode ? 0 : isContentEntered ? 1 : 0 }}
        >
          <header className="mb-4 shrink-0 text-center landscape:text-left">
            <h1
              className="text-xl font-semibold tracking-tight focus:outline-none landscape:text-2xl"
              ref={headingRef}
              tabIndex={-1}
            >
              {album.title}
            </h1>
          </header>

          <ol className="m-0 flex-1 list-none p-0 landscape:overflow-y-auto landscape:pr-2">
            {album.tracks.map((track, idx) => {
              const isCurrentTrack = isPlayingThisAlbum && player.trackId === track.id
              return (
                <li
                  key={track.id}
                  style={{
                    borderTop: idx === 0 ? 'none' : `1px solid ${dividerColor}`,
                  }}
                >
                  <button
                    className={`flex w-full cursor-pointer items-center gap-4 rounded-lg border-0 bg-transparent px-2.5 py-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] ${rowHoverClass}`}
                    onClick={() => startPlayingTrack(track)}
                    style={{
                      outlineColor: textColor,
                      backgroundColor: isCurrentTrack ? activeRowBg : undefined,
                    }}
                    type="button"
                  >
                    <span
                      className="w-6 shrink-0 text-sm tabular-nums"
                      style={{ color: isCurrentTrack ? textColor : mutedColor }}
                    >
                      {isCurrentTrack && player.isPlaying
                        ? '♪'
                        : String(track.trackNumber).padStart(2, '0')}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[15px] font-medium">
                      {track.title}
                    </span>
                    <span className="shrink-0 text-sm tabular-nums" style={{ color: mutedColor }}>
                      {formatTrackDuration(track.duration)}
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
        </section>
      </div>

      {/* Landscape bottom minimal playback bar (appears gently from below in player mode) */}
      <div
        className={`fixed inset-x-0 bottom-[max(20px,env(safe-area-inset-bottom,0px))] z-20 hidden justify-center px-6 transition-all duration-400 ease-[cubic-bezier(0.22,1,0.36,1)] landscape:flex ${
          isPlayerMode
            ? 'pointer-events-auto translate-y-0 opacity-100 delay-150'
            : 'pointer-events-none translate-y-6 opacity-0'
        }`}
      >
        <div
          className="flex w-full max-w-lg items-center gap-4 rounded-full border px-5 py-2.5 backdrop-blur-2xl"
          style={glassButtonStyle}
        >
          <div className="flex items-center gap-1.5">
            <button
              aria-label="上一首"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-inherit opacity-80 transition-opacity hover:opacity-100 active:scale-95"
              onClick={playPrevTrack}
              type="button"
            >
              <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 16 16">
                <rect height="10" rx="1" width="2" x="2.5" y="3" />
                <path d="M13 3.2a.7.7 0 0 0-1.08-.58L5.3 7.42a.7.7 0 0 0 0 1.16l6.62 4.8A.7.7 0 0 0 13 12.8V3.2Z" />
              </svg>
            </button>
            <button
              aria-label={isTurntableSpinning ? '暂停' : '播放'}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-inherit transition-transform active:scale-95"
              onClick={handleTogglePlayOrStart}
              type="button"
            >
              {isTurntableSpinning ? (
                <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 16 16">
                  <rect height="11" rx="1.2" width="3.5" x="3" y="2.5" />
                  <rect height="11" rx="1.2" width="3.5" x="9.5" y="2.5" />
                </svg>
              ) : (
                <svg
                  className="h-4 w-4 translate-x-[0.5px]"
                  fill="currentColor"
                  viewBox="0 0 16 16"
                >
                  <path d="M4 2.75a.75.75 0 0 1 1.14-.64l8.5 5.25a.75.75 0 0 1 0 1.28l-8.5 5.25A.75.75 0 0 1 4 13.25V2.75Z" />
                </svg>
              )}
            </button>
            <button
              aria-label="下一首"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-inherit opacity-80 transition-opacity hover:opacity-100 active:scale-95"
              onClick={playNextTrack}
              type="button"
            >
              <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 16 16">
                <rect height="10" rx="1" width="2" x="11.5" y="3" />
                <path d="M3 3.2a.7.7 0 0 1 1.08-.58l6.62 4.8a.7.7 0 0 1 0 1.16l-6.62 4.8A.7.7 0 0 1 3 12.8V3.2Z" />
              </svg>
            </button>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="truncate font-semibold">{activeTrack?.title ?? album.title}</span>
              <span className="shrink-0 tabular-nums opacity-65">
                {formatTrackDuration(activeTime)} / {formatTrackDuration(activeDuration)}
              </span>
            </div>
            <input
              aria-label="播放进度"
              className="mt-1 h-1 w-full cursor-pointer accent-current"
              max={activeDuration || 1}
              min={0}
              onChange={(event) => seekTo(Number(event.target.value))}
              step={0.5}
              type="range"
              value={activeTime}
            />
          </div>
        </div>
      </div>

      {/* Portrait bottom physical turntable console (MD Vinyl portrait layout) */}
      <div
        className={`fixed inset-x-0 bottom-0 z-20 flex flex-col px-7 pb-[max(32px,env(safe-area-inset-bottom,0px))] transition-all duration-440 ease-[cubic-bezier(0.22,1,0.36,1)] landscape:hidden ${
          isPlayerMode
            ? 'pointer-events-auto translate-y-0 opacity-100 delay-120'
            : 'pointer-events-none translate-y-12 opacity-0'
        }`}
      >
        <div className="mb-6">
          <h2 className="truncate text-2xl font-bold tracking-tight">
            {activeTrack?.title ?? album.title}
          </h2>
          <p className="mt-1 truncate text-sm font-medium" style={{ color: mutedColor }}>
            {catalog.artist.name}
          </p>
          <div className="mt-4 flex items-center gap-3">
            <input
              aria-label="播放进度"
              className="h-1 flex-1 cursor-pointer accent-current"
              max={activeDuration || 1}
              min={0}
              onChange={(event) => seekTo(Number(event.target.value))}
              step={0.5}
              type="range"
              value={activeTime}
            />
            <span className="shrink-0 text-xs tabular-nums" style={{ color: mutedColor }}>
              {formatTrackDuration(activeTime)}
            </span>
          </div>
        </div>

        <div className="flex items-end justify-between">
          <button
            aria-label={isTurntableSpinning ? '暂停播放' : '开始播放'}
            className="flex cursor-pointer flex-col items-center gap-2 border-0 bg-transparent p-0 text-inherit"
            onClick={handleTogglePlayOrStart}
            type="button"
          >
            <span className="turntable-physical-key flex h-11 w-22 items-center justify-center rounded-full transition-transform">
              <span
                className="h-1.5 w-1.5 rounded-full transition-colors duration-300"
                style={{
                  backgroundColor: isTurntableSpinning ? '#4ade80' : 'rgba(255,255,255,0.22)',
                  boxShadow: isTurntableSpinning ? '0 0 8px rgba(74, 222, 128, 0.8)' : 'none',
                }}
              />
            </span>
            <span className="text-[11px] font-semibold tracking-widest uppercase opacity-80">
              {isTurntableSpinning ? 'PAUSE' : 'PLAY'}
            </span>
          </button>

          <div className="flex items-end gap-4">
            <button
              aria-label="上一首"
              className="flex cursor-pointer flex-col items-center gap-2 border-0 bg-transparent p-0 text-inherit"
              onClick={playPrevTrack}
              type="button"
            >
              <span className="turntable-physical-key flex h-11 w-20 items-center justify-center rounded-full transition-transform" />
              <svg className="h-3.5 w-3.5 opacity-80" fill="currentColor" viewBox="0 0 16 16">
                <rect height="10" rx="1" width="2" x="2.5" y="3" />
                <path d="M13 3.2a.7.7 0 0 0-1.08-.58L5.3 7.42a.7.7 0 0 0 0 1.16l6.62 4.8A.7.7 0 0 0 13 12.8V3.2Z" />
              </svg>
            </button>

            <button
              aria-label="下一首"
              className="flex cursor-pointer flex-col items-center gap-2 border-0 bg-transparent p-0 text-inherit"
              onClick={playNextTrack}
              type="button"
            >
              <span className="turntable-physical-key flex h-11 w-20 items-center justify-center rounded-full transition-transform" />
              <svg className="h-3.5 w-3.5 opacity-80" fill="currentColor" viewBox="0 0 16 16">
                <rect height="10" rx="1" width="2" x="11.5" y="3" />
                <path d="M3 3.2a.7.7 0 0 1 1.08-.58l6.62 4.8a.7.7 0 0 1 0 1.16l-6.62 4.8A.7.7 0 0 1 3 12.8V3.2Z" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* Landscape right-side Liquid Glass capsule dock */}
      <PlayerDock
        isDarkSurface={album.theme.isDark}
        onGoShelf={() => returnToCoverflow(isPlayerMode)}
        onTogglePlayerView={() => {
          if (isPlayerMode) {
            setViewMode('detail')
          } else {
            startPlayingTrack(activeTrack)
          }
        }}
        surface={isPlayerMode ? 'player' : 'detail'}
      />
    </main>
  )
}
