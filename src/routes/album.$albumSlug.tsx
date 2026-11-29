import { createFileRoute, notFound, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import {
  cancelAlbumTransition,
  completeAlbumTransitionSetup,
  getActiveAlbumTransition,
  rectToDetailSleevePose,
  registerAlbumReturnHandler,
  resolveDetailTargetAngles,
  startAlbumTransition,
} from '#/lib/albumTransition'
import { playTrack, togglePlayPause, useAudioPlayerMeta } from '#/lib/audioPlayer'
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
  const player = useAudioPlayerMeta()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const coverButtonRef = useRef<HTMLButtonElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)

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

  const isPlayingThisAlbum = player.albumSlug === album.slug
  const isActivelyPlayingThisAlbum = isPlayingThisAlbum && player.isPlaying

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

  const handlePlayAlbum = useCallback(() => {
    if (isPlayingThisAlbum) {
      togglePlayPause()
      return
    }
    const firstTrack = album.tracks[0]
    if (firstTrack) {
      playTrack(album, firstTrack)
    }
  }, [album, isPlayingThisAlbum])

  const handleSelectTrack = useCallback(
    (track: Track) => {
      if (isPlayingThisAlbum && player.trackId === track.id) {
        togglePlayPause()
      } else {
        playTrack(album, track)
      }
    },
    [album, isPlayingThisAlbum, player.trackId]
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
  }, [album, coverUrl, imageLoaded, navigate])

  const returnToCoverflowRef = useRef(returnToCoverflow)
  useIsomorphicLayoutEffect(() => {
    returnToCoverflowRef.current = returnToCoverflow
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

    const unregisterReturnHandler = registerAlbumReturnHandler(() => {
      returnToCoverflowRef.current()
    })
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        returnToCoverflowRef.current()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      unregisterReturnHandler()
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
      className="relative min-h-dvh w-full landscape:h-dvh landscape:overflow-hidden"
      style={{
        color: textColor,
      }}
    >
      <div className="relative z-10 mx-auto flex min-h-dvh max-w-6xl flex-col items-center gap-8 px-6 pt-[max(32px,env(safe-area-inset-top,0px))] pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] landscape:h-full landscape:flex-row landscape:items-center landscape:gap-12 landscape:px-12 landscape:py-10 landscape:pr-24">
        {/* Left (landscape) / Top (portrait): Centered Cover + Single Play Button */}
        <section className="flex shrink-0 flex-col items-center justify-center landscape:w-[42%]">
          <button
            aria-label={`返回封面墙（${album.title}）`}
            className="group relative aspect-square w-[min(74dvw,320px)] cursor-pointer rounded-md border-0 p-0 transition-transform duration-200 ease-out focus-visible:outline-2 focus-visible:outline-offset-4 active:scale-[0.98] landscape:w-[min(36dvw,56dvh,380px)]"
            onClick={returnToCoverflow}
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
                  <span className="text-xs tracking-widest uppercase" style={{ color: mutedColor }}>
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

          <button
            className="mt-7 min-w-36 cursor-pointer rounded-full border px-10 py-2.5 text-sm font-semibold tracking-wide transition-[transform,opacity] duration-320 ease-out focus-visible:outline-2 focus-visible:outline-offset-4 active:scale-[0.97]"
            onClick={handlePlayAlbum}
            style={{
              borderColor: buttonBorderColor,
              color: textColor,
              outlineColor: textColor,
              opacity: isContentEntered ? 1 : 0,
            }}
            type="button"
          >
            {isActivelyPlayingThisAlbum ? 'Pause' : 'Play'}
          </button>
        </section>

        {/* Right (landscape) / Bottom (portrait): Album Title + Tracklist */}
        <section
          className="flex w-full min-w-0 flex-1 flex-col transition-opacity duration-360 ease-out landscape:h-full landscape:max-h-[82dvh] landscape:overflow-hidden"
          style={{ opacity: isContentEntered ? 1 : 0 }}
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
              const isTrackPlaying = isCurrentTrack && player.isPlaying
              return (
                <li
                  key={track.id}
                  style={{
                    borderTop: idx === 0 ? 'none' : `1px solid ${dividerColor}`,
                  }}
                >
                  <button
                    className={`flex w-full cursor-pointer items-center gap-4 rounded-lg border-0 bg-transparent px-2.5 py-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] ${rowHoverClass}`}
                    onClick={() => handleSelectTrack(track)}
                    style={{
                      outlineColor: textColor,
                      backgroundColor: isCurrentTrack ? activeRowBg : undefined,
                    }}
                    type="button"
                  >
                    <span
                      className="flex w-6 shrink-0 items-center justify-center text-sm tabular-nums"
                      style={{ color: isCurrentTrack ? textColor : mutedColor }}
                    >
                      {isCurrentTrack ? (
                        <span
                          aria-label={isTrackPlaying ? '正在播放' : '已暂停'}
                          className="inline-flex h-3.5 items-end gap-[2px]"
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
    </main>
  )
}
