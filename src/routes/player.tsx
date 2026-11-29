import { createFileRoute } from '@tanstack/react-router'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'

import { VinylDisc } from '#/components/VinylDisc'
import { VinylTonearm, VinylTonearmBase } from '#/components/VinylTonearm'
import { playTrack, seekTo, togglePlayPause, useAudioPlayer } from '#/lib/audioPlayer'
import {
  albumMap,
  albums,
  catalog,
  getMediaUrl,
  getOptimizedCoverUrl,
  isOptimizedCoverUnavailable,
  type Album,
  type Track,
} from '#/lib/catalog'

const SWIPE_ACTIVATE_PX = 12
const SWIPE_FLICK_VELOCITY = 0.35
const SLIDE_SETTLE_MS = 420
const LANDSCAPE_STRIDE_MULTIPLIER = 1.5
const LANDSCAPE_JACKET_PARALLAX = 0.7
const LANDSCAPE_VINYL_PARALLAX = 1.2
const PORTRAIT_STRIDE_MULTIPLIER = 1.4
const PORTRAIT_STAGE_BOX_CLASS =
  'relative aspect-square w-[min(120dvw,74dvh)] shrink-0 -translate-x-[18%] transition-[width,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] sm:w-[min(78dvw,58dvh)] sm:-translate-x-[5%]'
const EMPTY_TRACKS: Array<Track> = []

function getSlideStride(containerWidth?: number): number {
  const baseWidth = containerWidth || window.innerWidth || 800
  const isPortrait = window.innerHeight > window.innerWidth
  return baseWidth * (isPortrait ? PORTRAIT_STRIDE_MULTIPLIER : LANDSCAPE_STRIDE_MULTIPLIER)
}

function wrapIndex(index: number, length: number): number {
  return ((index % length) + length) % length
}

export const Route = createFileRoute('/player')({
  head: () => ({
    meta: [{ title: `正在播放 · ${catalog.artist.name}` }],
  }),
  component: NowPlayingPage,
})

function NowPlayingPage() {
  const player = useAudioPlayer()
  const [entered, setEntered] = useState(false)
  const [dragParkedOverride, setDragParkedOverride] = useState<boolean | null>(null)
  const [slideOffsetX, setSlideOffsetX] = useState(0)
  const [previewStep, setPreviewStep] = useState(0)
  const [isSwiping, setIsSwiping] = useState(false)
  const [isSettling, setIsSettling] = useState(false)

  const settleTimerRef = useRef<number | null>(null)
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

  const activeAlbum: Album | null =
    (player.albumSlug ? albumMap.get(player.albumSlug) : null) ?? albums[0] ?? null
  const tracks = activeAlbum?.tracks ?? EMPTY_TRACKS
  const rawTrackIdx = activeAlbum ? tracks.findIndex((t) => t.id === player.trackId) : -1
  const activeTrackIdx = rawTrackIdx >= 0 ? rawTrackIdx : 0
  const activeTrack: Track | null = tracks[activeTrackIdx] ?? null

  const isPlayingCurrent = Boolean(
    activeAlbum && player.albumSlug === activeAlbum.slug && player.isPlaying
  )
  const isDeckSliding = isSwiping || isSettling
  const isTonearmEngaged = isPlayingCurrent && !isDeckSliding
  const isDiscEngaged =
    dragParkedOverride !== null ? !dragParkedOverride : isPlayingCurrent && !isDeckSliding
  const duration =
    player.albumSlug === activeAlbum?.slug && player.duration > 0
      ? player.duration
      : (activeTrack?.duration ?? 0)
  const currentTime = player.albumSlug === activeAlbum?.slug ? player.currentTime : 0
  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0

  const coverUrl = activeAlbum
    ? ((isOptimizedCoverUnavailable() ? null : getOptimizedCoverUrl(activeAlbum.cover.key)) ??
      getMediaUrl(activeAlbum.cover.key))
    : null

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current)
      settleTimerRef.current = null
    }
  }, [])

  const finishSlideTo = useCallback(
    (targetStepDelta: number, stride: number) => {
      if (!activeAlbum || tracks.length === 0) {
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
        if (totalStep !== 0 && tracks.length > 1) {
          const nextIdx = wrapIndex(activeTrackIdx + totalStep, tracks.length)
          const targetTrack = tracks[nextIdx]
          if (targetTrack) {
            playTrack(activeAlbum, targetTrack)
          }
        }
        swipeRef.current.previewStep = 0
        swipeRef.current.offsetX = 0
        setPreviewStep(0)
        setSlideOffsetX(0)
        setIsSettling(false)
      }, SLIDE_SETTLE_MS)
    },
    [activeAlbum, activeTrackIdx, clearSettleTimer, tracks]
  )

  useEffect(() => {
    return () => {
      clearSettleTimer()
    }
  }, [clearSettleTimer])

  // Fade-in transition when entering /player from any route
  useEffect(() => {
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
  }, [])

  // Sync document background with active album theme
  useEffect(() => {
    if (!activeAlbum) {
      return
    }
    const html = document.documentElement
    const body = document.body
    const prevHtmlBg = html.style.backgroundColor
    const prevBodyBg = body.style.backgroundColor
    html.style.backgroundColor = activeAlbum.theme.dominant
    body.style.backgroundColor = activeAlbum.theme.dominant
    return () => {
      html.style.backgroundColor = prevHtmlBg
      body.style.backgroundColor = prevBodyBg
    }
  }, [activeAlbum])

  // Keyboard shortcuts: Space toggles play/pause, Left/Right glide to prev/next vinyl
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const tagName = (event.target as { tagName?: string } | null)?.tagName
      if (tagName === 'BUTTON' || tagName === 'INPUT') {
        return
      }
      if (event.key === ' ') {
        event.preventDefault()
        togglePlayPause()
      } else if (event.key === 'ArrowRight' && tracks.length > 1 && !isDeckSliding) {
        event.preventDefault()
        swipeRef.current.previewStep = 0
        finishSlideTo(1, getSlideStride())
      } else if (event.key === 'ArrowLeft' && tracks.length > 1 && !isDeckSliding) {
        event.preventDefault()
        swipeRef.current.previewStep = 0
        finishSlideTo(-1, getSlideStride())
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [finishSlideTo, isDeckSliding, tracks.length])

  if (!activeAlbum || !activeTrack) {
    return null
  }

  const textColor = activeAlbum.theme.isDark
    ? 'rgba(255, 255, 255, 0.94)'
    : 'rgba(18, 18, 22, 0.92)'
  const mutedColor = activeAlbum.theme.isDark
    ? 'rgba(255, 255, 255, 0.62)'
    : 'rgba(18, 18, 22, 0.58)'

  const handleTogglePlay = () => {
    if (player.albumSlug === activeAlbum.slug) {
      togglePlayPause()
    } else {
      playTrack(activeAlbum, activeTrack)
    }
  }

  const handleTonearmSeek = (nextProgress: number) => {
    if (player.albumSlug !== activeAlbum.slug) {
      playTrack(activeAlbum, activeTrack)
    }
    const targetDuration = duration > 0 ? duration : activeTrack.duration
    seekTo(nextProgress * targetDuration)
    if (!isPlayingCurrent) {
      togglePlayPause(true)
    }
  }

  const handleTonearmPark = () => {
    if (isPlayingCurrent) {
      togglePlayPause(false)
    }
  }

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return
    }
    if (isSettling) {
      return
    }
    const stride = getSlideStride(event.currentTarget.clientWidth)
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
  }

  const handleStagePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const state = swipeRef.current
    if (state.pointerId !== event.pointerId) {
      return
    }
    const rawDx = event.clientX - state.startX
    const rawDy = event.clientY - state.startY

    if (!state.dragging) {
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

    if (tracks.length <= 1) {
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

    if (tracks.length <= 1) {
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

  const centerTrackIdx = wrapIndex(activeTrackIdx + previewStep, tracks.length)
  const centerTrack = tracks[centerTrackIdx] ?? activeTrack
  const prevTrack = tracks[wrapIndex(centerTrackIdx - 1, tracks.length)] ?? activeTrack
  const nextTrack = tracks[wrapIndex(centerTrackIdx + 1, tracks.length)] ?? activeTrack

  const carouselSlots: Array<{ slot: -1 | 0 | 1; track: Track }> =
    tracks.length > 1
      ? [
          { slot: -1, track: prevTrack },
          { slot: 0, track: centerTrack },
          { slot: 1, track: nextTrack },
        ]
      : [{ slot: 0, track: centerTrack }]

  const carouselTransition =
    isSettling && !isSwiping
      ? `transform ${SLIDE_SETTLE_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`
      : 'none'

  return (
    <main
      className="relative h-dvh w-full touch-pan-y overflow-hidden transition-opacity duration-360 ease-out select-none"
      onClickCapture={handleStageClickCapture}
      onPointerCancel={handleStagePointerEnd}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerEnd}
      style={{
        color: textColor,
        opacity: entered ? 1 : 0,
      }}
    >
      {/* Subtle atmospheric vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            'radial-gradient(ellipse 90% 80% at 30% 25%, rgba(255,255,255,0.1) 0%, rgba(0,0,0,0.22) 100%)',
        }}
      />

      {/* Landscape turntable stage: stationary tonearm + continuously draggable jacket & vinyl carousel */}
      <div className="relative z-10 hidden h-full w-full overflow-hidden landscape:block">
        {/* Layer 1 (z-10): Stationary recessed tonearm plinth underneath the sliding vinyls */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center pr-16 pb-28"
        >
          <div className="relative flex items-center">
            <div className="aspect-square w-[min(39dvw,62dvh,460px)]" />
            <div className="relative -ml-[12%] aspect-square w-[min(38dvw,60dvh,446px)]">
              <div className="absolute -top-[4%] -right-[14%] h-[96%] w-[34%]">
                <VinylTonearmBase className="h-full w-full" />
              </div>
            </div>
          </div>
        </div>

        {/* Layer 2 (z-[15]): Continuously draggable 3-slot parallax jacket (0.70x) + vinyl (1.20x) carousel */}
        <div className="absolute inset-0 z-[15]">
          {carouselSlots.map(({ slot, track }) => {
            const isCenterSlot = slot === 0
            const vinylBasePct = slot * LANDSCAPE_STRIDE_MULTIPLIER * LANDSCAPE_VINYL_PARALLAX * 100
            const jacketBasePct =
              slot * LANDSCAPE_STRIDE_MULTIPLIER * LANDSCAPE_JACKET_PARALLAX * 100
            const vinylTransform = `translate3d(calc(${vinylBasePct}% + ${(slideOffsetX * LANDSCAPE_VINYL_PARALLAX).toFixed(1)}px), 0, 0)`
            const jacketTransform = `translate3d(calc(${jacketBasePct}% + ${(slideOffsetX * LANDSCAPE_JACKET_PARALLAX).toFixed(1)}px), 0, 0)`
            return (
              <div className="pointer-events-none absolute inset-0" key={`${slot}-${track.id}`}>
                {/* Vinyl disc layer (moves faster: 1.20x, sits behind the opaque jacket opening) */}
                <div
                  className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center pr-16 pb-28 will-change-transform"
                  style={{
                    transform: vinylTransform,
                    transition: carouselTransition,
                  }}
                >
                  <div className="relative flex items-center">
                    <div className="aspect-square w-[min(39dvw,62dvh,460px)]" />
                    <div className="pointer-events-auto relative -ml-[12%] aspect-square w-[min(38dvw,60dvh,446px)]">
                      <div
                        className={`relative h-full w-full transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                          isCenterSlot && isDiscEngaged ? 'scale-100' : 'scale-[0.95]'
                        }`}
                      >
                        <VinylDisc
                          album={activeAlbum}
                          artistName={catalog.artist.name}
                          className="h-full w-full"
                          coverUrl={coverUrl}
                          isPlaying={isCenterSlot && isTonearmEngaged}
                          labelStyle="cover"
                          onTogglePlay={isCenterSlot ? handleTogglePlay : undefined}
                          track={track}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Album jacket layer (always opaque, moves slower: 0.70x, solidly covers vinyl) */}
                <div
                  className="pointer-events-none absolute inset-0 z-[2] flex items-center justify-center pr-16 pb-28 will-change-transform"
                  style={{
                    transform: jacketTransform,
                    transition: carouselTransition,
                  }}
                >
                  <div className="relative flex items-center">
                    <div
                      className="pointer-events-auto relative aspect-square w-[min(39dvw,62dvh,460px)] -rotate-[2.5deg] overflow-hidden rounded-md shadow-[0_28px_72px_rgba(0,0,0,0.32)]"
                      style={{ backgroundColor: activeAlbum.theme.accent }}
                    >
                      {coverUrl ? (
                        <img
                          alt={`${activeAlbum.title} 专辑封面`}
                          className="h-full w-full object-cover"
                          draggable={false}
                          src={coverUrl}
                        />
                      ) : null}
                    </div>
                    <div className="-ml-[12%] aspect-square w-[min(38dvw,60dvh,446px)]" />
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        {/* Layer 3 (z-20): Stationary interactive tonearm above the sliding vinyls */}
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center pr-16 pb-28">
          <div className="relative flex items-center">
            <div className="aspect-square w-[min(39dvw,62dvh,460px)]" />
            <div className="relative -ml-[12%] aspect-square w-[min(38dvw,60dvh,446px)]">
              <div className="pointer-events-none absolute -top-[4%] -right-[14%] h-[96%] w-[34%]">
                <VinylTonearm
                  className="h-full w-full"
                  isEngaged={isTonearmEngaged}
                  onDragZoneChange={setDragParkedOverride}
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

      {/* Portrait turntable stage: stationary tonearm + continuously draggable giant vinyl carousel */}
      <div className="relative z-10 flex h-full w-full flex-col justify-between pt-[max(20px,env(safe-area-inset-top,0px))] pb-[calc(11.5rem+env(safe-area-inset-bottom,0px))] landscape:hidden">
        {/* Vinyl + stationary tonearm viewport (no vertical overflow clip so vinyl drop-shadow breathes cleanly) */}
        <div className="relative flex-1">
          {/* Layer 1 (z-10): Stationary recessed tonearm plinth */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
          >
            <div className={PORTRAIT_STAGE_BOX_CLASS}>
              <div className="absolute -top-[4%] -right-[14%] h-[96%] w-[34%]">
                <VinylTonearmBase className="h-full w-full" />
              </div>
            </div>
          </div>

          {/* Layer 2 (z-[15]): Continuously draggable 3-slot vinyl carousel */}
          <div className="absolute inset-0 z-[15]">
            {carouselSlots.map(({ slot, track }) => {
              const isCenterSlot = slot === 0
              return (
                <div
                  className="absolute inset-0 flex items-center justify-center will-change-transform"
                  key={`${slot}-${track.id}`}
                  style={{
                    transform: `translate3d(calc(${slot * PORTRAIT_STRIDE_MULTIPLIER * 100}% + ${slideOffsetX.toFixed(1)}px), 0, 0)`,
                    transition: carouselTransition,
                  }}
                >
                  <div className={PORTRAIT_STAGE_BOX_CLASS}>
                    <div
                      className={`relative h-full w-full transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                        isCenterSlot && isDiscEngaged ? 'scale-100' : 'scale-[0.95]'
                      }`}
                    >
                      <VinylDisc
                        album={activeAlbum}
                        artistName={catalog.artist.name}
                        className="h-full w-full"
                        coverUrl={coverUrl}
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
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
            <div className={PORTRAIT_STAGE_BOX_CLASS}>
              <div className="pointer-events-none absolute -top-[4%] -right-[14%] h-[96%] w-[34%]">
                <VinylTonearm
                  className="h-full w-full"
                  isEngaged={isTonearmEngaged}
                  onDragZoneChange={setDragParkedOverride}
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
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(7.5rem+env(safe-area-inset-bottom,0px))] z-20 px-7 landscape:px-10 landscape:pr-24">
        <div className="mx-auto w-full max-w-lg landscape:max-w-none">
          <TrackMetaMarquee
            albumTitle={activeAlbum.title}
            key={`${activeAlbum.slug}-${centerTrack.id}`}
            mutedColor={mutedColor}
            trackTitle={centerTrack.title}
          />
          {/* Fixed-height lyrics slot so title never shifts vertically when lyrics are absent */}
          <div aria-hidden="true" className="mt-1 h-5" />
        </div>
      </div>
    </main>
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
      <span className="font-album-title -translate-y-[0.08em] text-2xl leading-none tracking-tight">
        {trackTitle}
      </span>
      <span
        aria-hidden="true"
        className="mx-2 -translate-y-[0.05em] text-base leading-none font-normal"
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
        className={`relative -my-0.5 flex overflow-hidden py-0.5 whitespace-nowrap ${
          marquee.overflowing
            ? '-mx-4 justify-start px-4'
            : 'w-full justify-start landscape:justify-center'
        }`}
        style={
          marquee.overflowing
            ? {
                maskImage:
                  'linear-gradient(to right, transparent 0%, black 16px, black calc(100% - 16px), transparent 100%)',
                WebkitMaskImage:
                  'linear-gradient(to right, transparent 0%, black 16px, black calc(100% - 16px), transparent 100%)',
              }
            : undefined
        }
      >
        <span
          className={`inline-flex w-max items-center ${
            marquee.overflowing ? 'vinyl-marquee-track' : ''
          }`}
          style={
            marquee.overflowing
              ? ({ '--marquee-duration': `${marquee.durationSec.toFixed(2)}s` } as CSSProperties)
              : undefined
          }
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
