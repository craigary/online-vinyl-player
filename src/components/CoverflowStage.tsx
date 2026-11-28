import { useNavigate } from '@tanstack/react-router'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { flushSync } from 'react-dom'

import { VinylSleeve } from '#/components/VinylSleeve'
import {
  ALBUM_HERO_TRANSITION_NAME,
  albums,
  catalog,
  clearViewTransitionContext,
  consumeShelfReturnState,
  saveShelfBeforeAlbumOpen,
  setViewTransitionContext,
} from '#/lib/catalog'

type Orientation = 'landscape' | 'portrait'

interface PhysicsState {
  offset: number
  velocity: number
  target: number | null
  isDragging: boolean
  tiltX: number
  tiltY: number
  targetTiltX: number
  targetTiltY: number
  gyroBaseBeta: number | null
  gyroBaseGamma: number | null
}

interface PointerHistorySample {
  pos: number
  time: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function rubberband(offset: number, min: number, max: number): number {
  if (offset < min) {
    const overshoot = min - offset
    return min - (overshoot * 0.55) / (1 + overshoot * 0.45)
  }
  if (offset > max) {
    const overshoot = offset - max
    return max + (overshoot * 0.55) / (1 + overshoot * 0.45)
  }
  return offset
}

function projectOffset(current: number, velocityPerSec: number): number {
  const decelerationRate = 0.996
  const projection = ((velocityPerSec / 1000) * decelerationRate) / (1 - decelerationRate)
  return current + projection * 0.18
}

function computeSleeveAngleDeg(distance: number): number {
  const abs = Math.abs(distance)
  if (abs < 0.0001) {
    return 90
  }
  // Keep sleeves steeper so adjacent covers have crisp air gaps between them
  const openAmount = 24 * (1 - Math.exp(-abs * 0.65))
  return 90 - openAmount
}

function getOrientation(width: number, height: number): Orientation {
  return height > width && width < 1024 ? 'portrait' : 'landscape'
}

function isTouchDevice(): boolean {
  if (typeof window === 'undefined') {
    return false
  }
  return window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0
}

function getRequestPermissionFn(): (() => Promise<'granted' | 'denied'>) | null {
  if (typeof window === 'undefined' || !isTouchDevice() || !('DeviceOrientationEvent' in window)) {
    return null
  }
  const ctor = window.DeviceOrientationEvent
  if ('requestPermission' in ctor && typeof ctor.requestPermission === 'function') {
    return ctor.requestPermission as () => Promise<'granted' | 'denied'>
  }
  return null
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

function subscribeReducedMotion(onStoreChange: () => void): () => void {
  const query = window.matchMedia(REDUCED_MOTION_QUERY)
  query.addEventListener('change', onStoreChange)
  return () => query.removeEventListener('change', onStoreChange)
}

function getReducedMotionSnapshot(): boolean {
  return window.matchMedia(REDUCED_MOTION_QUERY).matches
}

function getReducedMotionServerSnapshot(): boolean {
  return false
}

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect
let hasClientHydrated = false

function subscribeClientMount(): () => void {
  return () => {}
}

export function CoverflowStage() {
  const navigate = useNavigate()
  const stageRef = useRef<HTMLDivElement>(null)
  const wheelTimerRef = useRef<number | null>(null)
  const lastDragDistanceRef = useRef(0)
  const pointerStateRef = useRef<{
    pointerId: number | null
    startCoord: number
    startOffset: number
    history: Array<PointerHistorySample>
  }>({
    pointerId: null,
    startCoord: 0,
    startOffset: 0,
    history: [],
  })

  const maxIndex = Math.max(0, albums.length - 1)
  const [returnBootstrap] = useState(() => consumeShelfReturnState())
  const initialIndex = clamp(returnBootstrap.offset, 0, maxIndex)
  const initialReturningIndex = returnBootstrap.returningSlug
    ? albums.findIndex((item) => item.slug === returnBootstrap.returningSlug)
    : -1

  const physicsRef = useRef<PhysicsState>({
    offset: initialIndex,
    velocity: 0,
    target: initialIndex,
    isDragging: false,
    tiltX: 0,
    tiltY: 0,
    targetTiltX: 0,
    targetTiltY: 0,
    gyroBaseBeta: null,
    gyroBaseGamma: null,
  })

  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot
  )
  const isMounted = useSyncExternalStore(
    subscribeClientMount,
    () => true,
    () => false
  )

  const [viewport, setViewport] = useState(() =>
    hasClientHydrated && typeof window !== 'undefined'
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1280, height: 800 }
  )
  const [renderState, setRenderState] = useState({
    offset: initialIndex,
    tiltX: 0,
    tiltY: 0,
    isDragging: false,
  })
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const [transitioningSlug, setTransitioningSlug] = useState<string | null>(
    returnBootstrap.returningSlug
  )
  const [partingIndex, setPartingIndex] = useState<number | null>(
    initialReturningIndex >= 0 ? initialReturningIndex : null
  )
  const [isUnparting, setIsUnparting] = useState(initialReturningIndex >= 0)
  const navigateTimerRef = useRef<number | null>(null)
  const [gyroPermissionState, setGyroPermissionState] = useState<'auto' | 'granted' | 'dismissed'>(
    'auto'
  )

  const touchDevice = isMounted && isTouchDevice()
  const hasPermissionGate = touchDevice && getRequestPermissionFn() !== null
  const needsGyroPermission = hasPermissionGate && gyroPermissionState === 'auto'
  const gyroEnabled =
    touchDevice &&
    (!hasPermissionGate || gyroPermissionState === 'granted') &&
    'DeviceOrientationEvent' in window

  const orientation = getOrientation(viewport.width, viewport.height)
  const sleeveSize =
    orientation === 'landscape'
      ? clamp(Math.round(viewport.height * 0.64), 240, 440)
      : clamp(Math.round(viewport.width * 0.78), 248, 360)
  const sleeveDepth = Math.round(clamp(sleeveSize * 0.036, 12, 16) / 2) * 2
  const slotSpacing =
    orientation === 'landscape' ? Math.round(sleeveSize * 0.39) : Math.round(sleeveSize * 0.4)

  const snapToIndex = useCallback(
    (index: number, initialVelocity = 0) => {
      const clamped = clamp(Math.round(index), 0, maxIndex)
      const state = physicsRef.current
      state.target = clamped
      if (reducedMotion) {
        state.offset = clamped
        state.velocity = 0
        setRenderState((prev) => ({
          ...prev,
          offset: clamped,
          isDragging: false,
        }))
      } else {
        state.velocity = initialVelocity
      }
    },
    [maxIndex, reducedMotion]
  )

  // Sync stage viewport dimensions synchronously before paint so View Transition
  // snapshots capture the exact h-dvh / w-dvw layout on iOS Safari without a 1-frame jump
  useIsomorphicLayoutEffect(() => {
    hasClientHydrated = true

    const updateSize = () => {
      const el = stageRef.current
      const nextWidth = el?.clientWidth || window.innerWidth
      const nextHeight = el?.clientHeight || window.innerHeight
      setViewport((prev) =>
        prev.width === nextWidth && prev.height === nextHeight
          ? prev
          : { width: nextWidth, height: nextHeight }
      )
    }

    updateSize()

    const observer =
      typeof ResizeObserver !== 'undefined' && stageRef.current
        ? new ResizeObserver(updateSize)
        : null
    if (observer && stageRef.current) {
      observer.observe(stageRef.current)
    }
    window.addEventListener('resize', updateSize)

    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', updateSize)
    }
  }, [])

  // Glide neighboring sleeves back in after returning from an album detail page
  useEffect(() => {
    if (initialReturningIndex < 0) {
      return
    }
    const unpartTimer = window.setTimeout(
      () => {
        setPartingIndex(null)
      },
      reducedMotion ? 0 : 140
    )
    const cleanupTimer = window.setTimeout(
      () => {
        setIsUnparting(false)
        setTransitioningSlug(null)
        clearViewTransitionContext()
      },
      reducedMotion ? 50 : 480
    )
    return () => {
      window.clearTimeout(unpartTimer)
      window.clearTimeout(cleanupTimer)
    }
  }, [initialReturningIndex, reducedMotion])

  useEffect(() => {
    return () => {
      if (navigateTimerRef.current !== null) {
        window.clearTimeout(navigateTimerRef.current)
      }
    }
  }, [])

  // Desktop subtle pointer parallax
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
      physicsRef.current.targetTiltX = clamp(nx, -1, 1)
      physicsRef.current.targetTiltY = clamp(ny, -1, 1)
    }
    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    return () => window.removeEventListener('pointermove', handlePointerMove)
  }, [reducedMotion])

  // Mobile gyroscope parallax with slow EMA baseline calibration
  useEffect(() => {
    if (!gyroEnabled || reducedMotion) {
      return
    }
    const handleOrientation = (event: DeviceOrientationEvent) => {
      if (event.beta === null || event.gamma === null) {
        return
      }
      const state = physicsRef.current
      if (state.gyroBaseBeta === null || state.gyroBaseGamma === null) {
        state.gyroBaseBeta = event.beta
        state.gyroBaseGamma = event.gamma
      } else {
        // Slow EMA adapts naturally to sitting / lying posture
        state.gyroBaseBeta = state.gyroBaseBeta * 0.985 + event.beta * 0.015
        state.gyroBaseGamma = state.gyroBaseGamma * 0.985 + event.gamma * 0.015
      }
      const deltaGamma = clamp((event.gamma - state.gyroBaseGamma) / 28, -1, 1)
      const deltaBeta = clamp((event.beta - state.gyroBaseBeta) / 28, -1, 1)
      state.targetTiltX = deltaGamma
      state.targetTiltY = deltaBeta
    }
    window.addEventListener('deviceorientation', handleOrientation, {
      passive: true,
    })
    return () => window.removeEventListener('deviceorientation', handleOrientation)
  }, [gyroEnabled, reducedMotion])

  // Spring + parallax rAF loop
  useEffect(() => {
    let rafId = 0
    let lastTime = performance.now()

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000)
      lastTime = now

      const state = physicsRef.current
      let dirty = false

      if (!state.isDragging && state.target !== null) {
        const displacement = state.offset - state.target
        // Critically damped-leaning spring (omega ~ 12, zeta ~ 0.9)
        const stiffness = 148
        const damping = 22
        const accel = -stiffness * displacement - damping * state.velocity
        state.velocity += accel * dt
        state.offset += state.velocity * dt

        if (Math.abs(displacement) < 0.0008 && Math.abs(state.velocity) < 0.004) {
          state.offset = state.target
          state.velocity = 0
        }
        dirty = true
      }

      const tiltDiffX = state.targetTiltX - state.tiltX
      const tiltDiffY = state.targetTiltY - state.tiltY
      if (Math.abs(tiltDiffX) > 0.001 || Math.abs(tiltDiffY) > 0.001) {
        const lerp = 1 - Math.exp(-9 * dt)
        state.tiltX += tiltDiffX * lerp
        state.tiltY += tiltDiffY * lerp
        dirty = true
      }

      if (dirty) {
        setRenderState({
          offset: state.offset,
          tiltX: state.tiltX,
          tiltY: state.tiltY,
          isDragging: state.isDragging,
        })
      }

      rafId = window.requestAnimationFrame(tick)
    }

    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [])

  // Wheel scrolling mapped to horizontal/vertical axis
  useEffect(() => {
    const el = stageRef.current
    if (!el) {
      return
    }

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()

      const rawDelta =
        orientation === 'landscape'
          ? Math.abs(event.deltaX) > Math.abs(event.deltaY)
            ? event.deltaX
            : event.deltaY
          : event.deltaY

      const state = physicsRef.current
      state.isDragging = false
      state.target = null
      state.velocity = 0

      const nextOffset = clamp(
        state.offset + rawDelta / Math.max(90, slotSpacing * 1.15),
        -0.35,
        maxIndex + 0.35
      )
      state.offset = rubberband(nextOffset, 0, maxIndex)
      setRenderState((prev) => ({
        ...prev,
        offset: state.offset,
        isDragging: false,
      }))

      if (wheelTimerRef.current !== null) {
        window.clearTimeout(wheelTimerRef.current)
      }
      wheelTimerRef.current = window.setTimeout(() => {
        snapToIndex(Math.round(physicsRef.current.offset))
      }, 110)
    }

    el.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', handleWheel)
      if (wheelTimerRef.current !== null) {
        window.clearTimeout(wheelTimerRef.current)
      }
    }
  }, [maxIndex, orientation, slotSpacing, snapToIndex])

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const currentTarget = physicsRef.current.target ?? Math.round(physicsRef.current.offset)
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault()
        snapToIndex(currentTarget + 1)
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault()
        snapToIndex(currentTarget - 1)
      } else if (event.key === 'Home') {
        event.preventDefault()
        snapToIndex(0)
      } else if (event.key === 'End') {
        event.preventDefault()
        snapToIndex(maxIndex)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [maxIndex, snapToIndex])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return
    }
    const coord = orientation === 'landscape' ? event.clientX : event.clientY
    lastDragDistanceRef.current = 0

    pointerStateRef.current = {
      pointerId: event.pointerId,
      startCoord: coord,
      startOffset: physicsRef.current.offset,
      history: [{ pos: coord, time: performance.now() }],
    }

    physicsRef.current.isDragging = true
    physicsRef.current.target = null
    physicsRef.current.velocity = 0
    setRenderState((prev) => ({ ...prev, isDragging: true }))
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pState = pointerStateRef.current
    if (!physicsRef.current.isDragging || pState.pointerId !== event.pointerId) {
      return
    }

    const coord = orientation === 'landscape' ? event.clientX : event.clientY
    const deltaPx = pState.startCoord - coord
    lastDragDistanceRef.current = Math.max(lastDragDistanceRef.current, Math.abs(deltaPx))

    const rawOffset = pState.startOffset + deltaPx / Math.max(70, slotSpacing)
    const boundedOffset = rubberband(rawOffset, 0, maxIndex)
    physicsRef.current.offset = boundedOffset
    setRenderState((prev) => ({ ...prev, offset: boundedOffset }))

    const now = performance.now()
    pState.history.push({ pos: coord, time: now })
    if (pState.history.length > 6) {
      pState.history.shift()
    }
  }

  const handlePointerUpOrCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pState = pointerStateRef.current
    if (!physicsRef.current.isDragging || pState.pointerId !== event.pointerId) {
      return
    }

    physicsRef.current.isDragging = false
    pState.pointerId = null
    setRenderState((prev) => ({ ...prev, isDragging: false }))

    if (lastDragDistanceRef.current < 6) {
      snapToIndex(Math.round(physicsRef.current.offset))
      return
    }

    const now = performance.now()
    const recent = pState.history.find((item) => now - item.time <= 120) ?? pState.history[0]
    const latest = pState.history.at(-1)

    let velocityItemsPerSec = 0
    if (recent && latest && latest.time > recent.time) {
      const dtSec = (latest.time - recent.time) / 1000
      const deltaCoord = recent.pos - latest.pos
      velocityItemsPerSec = deltaCoord / slotSpacing / dtSec
    }

    const projected = projectOffset(physicsRef.current.offset, velocityItemsPerSec)
    snapToIndex(projected, clamp(velocityItemsPerSec, -18, 18))
  }

  const requestGyroAccess = async () => {
    const requestPermission = getRequestPermissionFn()
    if (!requestPermission) {
      setGyroPermissionState('granted')
      return
    }
    try {
      const result = await requestPermission()
      setGyroPermissionState(result === 'granted' ? 'granted' : 'dismissed')
    } catch {
      setGyroPermissionState('dismissed')
    }
  }

  const activeIndex = clamp(Math.round(renderState.offset), 0, maxIndex)
  const activeAlbum = albums[activeIndex]

  // Axis-locked subtle parallax: landscape = horizontal only, portrait = vertical only
  const stageTiltY = orientation === 'landscape' ? renderState.tiltX * 2.2 : 0
  const stageTiltX = orientation === 'portrait' ? -renderState.tiltY * 2.5 : 0

  return (
    <main
      aria-label={`${catalog.artist.name} 专辑黑胶封面墙`}
      className="relative h-dvh w-dvw overflow-hidden select-none"
      onPointerCancel={handlePointerUpOrCancel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUpOrCancel}
      ref={stageRef}
      style={{
        touchAction: orientation === 'landscape' ? 'pan-y' : 'pan-x',
        background:
          'radial-gradient(ellipse 88% 76% at 50% 48%, #f2f2f4 0%, #e4e5e9 58%, #d2d4da 100%)',
      }}
    >
      {/* Subtle ambient tint from centered album */}
      {activeAlbum ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 transition-colors duration-700"
          style={{
            background: `radial-gradient(circle at ${
              orientation === 'landscape' ? '50% 50%' : '50% 44%'
            }, ${activeAlbum.theme.dominant}1a 0%, transparent 62%)`,
          }}
        />
      ) : null}

      {/* Fine paper / photographic grain texture */}
      <div
        aria-hidden="true"
        className="vinyl-grain-overlay pointer-events-none absolute inset-0"
      />

      {/* 3D Perspective Stage */}
      <div
        className="relative flex h-full w-full items-center justify-center"
        style={{
          perspective:
            orientation === 'landscape'
              ? `${Math.round(sleeveSize * 2.75)}px`
              : `${Math.round(sleeveSize * 3.1)}px`,
          perspectiveOrigin: '50% 50%',
        }}
      >
        <div
          className="relative flex items-center justify-center"
          style={{
            width: 0,
            height: 0,
            transformStyle: 'preserve-3d',
            transform: `rotateX(${stageTiltX.toFixed(2)}deg) rotateY(${stageTiltY.toFixed(2)}deg)`,
          }}
        >
          {albums.map((album, index) => {
            const distance = index - renderState.offset
            if (Math.abs(distance) > 5.6) {
              return null
            }

            const isCentered = index === activeIndex && Math.abs(distance) < 0.35
            const isHovered = hoveredIndex === index
            const isParted = partingIndex !== null && index !== partingIndex
            const partOffsetPx =
              partingIndex === null || index === partingIndex
                ? 0
                : index < partingIndex
                  ? -Math.round(sleeveSize * 0.65)
                  : Math.round(sleeveSize * 0.65)

            const halfSize = sleeveSize / 2
            const sign = distance === 0 ? 1 : Math.sign(distance)

            const angleDeg = computeSleeveAngleDeg(distance)

            const rad = (angleDeg * Math.PI) / 180
            const cosA = Math.cos(rad)
            const sinA = Math.sin(rad)

            // Keep outer sleeves slightly stepped back in depth while keeping spines aligned
            const absDist = Math.abs(distance)
            const spineZ = -Math.min(absDist, 5) * 4

            const transformValue =
              orientation === 'landscape'
                ? (() => {
                    const spineX = distance * slotSpacing + partOffsetPx
                    const rotateYDeg = distance <= 0 ? angleDeg : -angleDeg
                    const centerX = spineX + (distance <= 0 ? halfSize * cosA : -halfSize * cosA)
                    const centerZ = spineZ - halfSize * sinA
                    return `translate3d(${(centerX - halfSize).toFixed(2)}px, ${(-halfSize).toFixed(2)}px, ${centerZ.toFixed(2)}px) rotateY(${rotateYDeg.toFixed(2)}deg)`
                  })()
                : (() => {
                    const spineY = distance * slotSpacing + partOffsetPx
                    const rotateXDeg = distance <= 0 ? -angleDeg : angleDeg
                    const centerY = spineY + (distance <= 0 ? halfSize * cosA : -halfSize * cosA)
                    const centerZ = spineZ - halfSize * sinA
                    return `translate3d(${(-halfSize).toFixed(2)}px, ${(centerY - halfSize).toFixed(2)}px, ${centerZ.toFixed(2)}px) rotateX(${rotateXDeg.toFixed(2)}deg)`
                  })()

            // Use sign for clean z-index ordering away from center
            const zIndex = Math.round(1000 - absDist * 40) + (sign > 0 ? 0 : 1)

            return (
              <div
                key={album.slug}
                onMouseEnter={() => setHoveredIndex(index)}
                onMouseLeave={() => setHoveredIndex((prev) => (prev === index ? null : prev))}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  transformStyle: 'preserve-3d',
                  transform: transformValue,
                  transition:
                    !renderState.isDragging && (partingIndex !== null || isUnparting)
                      ? 'transform 300ms cubic-bezier(0.22, 1, 0.36, 1)'
                      : undefined,
                  zIndex,
                  willChange: 'transform',
                }}
              >
                <VinylSleeve
                  album={album}
                  artistName={catalog.artist.name}
                  depth={sleeveDepth}
                  distance={distance}
                  isCentered={isCentered}
                  isHeroTransitioning={partingIndex === index || transitioningSlug === album.slug}
                  isHovered={
                    isHovered &&
                    !renderState.isDragging &&
                    (partingIndex === null || partingIndex === index)
                  }
                  isParted={isParted}
                  isPriorityImage={Math.abs(distance) <= 2.5}
                  onSelect={() => {
                    if (lastDragDistanceRef.current >= 6 || partingIndex !== null) {
                      return
                    }
                    const currentShelfOffset = physicsRef.current.offset
                    saveShelfBeforeAlbumOpen(currentShelfOffset, album.slug)

                    const supportsViewTransition =
                      typeof document !== 'undefined' &&
                      typeof document.startViewTransition === 'function'

                    if (supportsViewTransition) {
                      setViewTransitionContext('to-album', orientation)
                    }

                    const triggerNavigation = () => {
                      if (supportsViewTransition) {
                        flushSync(() => {
                          setTransitioningSlug(album.slug)
                        })
                      }
                      void navigate({
                        to: '/album/$albumSlug',
                        params: { albumSlug: album.slug },
                        viewTransition: supportsViewTransition,
                      })
                    }

                    if (reducedMotion || !supportsViewTransition) {
                      triggerNavigation()
                      return
                    }

                    setPartingIndex(index)
                    navigateTimerRef.current = window.setTimeout(triggerNavigation, 95)
                  }}
                  orientation={orientation}
                  size={sleeveSize}
                  tiltX={renderState.tiltX}
                  tiltY={renderState.tiltY}
                  viewTransitionName={
                    transitioningSlug === album.slug ? ALBUM_HERO_TRANSITION_NAME : undefined
                  }
                />
              </div>
            )
          })}
        </div>
      </div>

      {/* Subtle iOS 13+ Motion Permission Chip (only shown when browser gates gyro) */}
      {needsGyroPermission ? (
        <button
          className="liquid-glass-chip fixed top-4 right-4 z-40 cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium text-neutral-800"
          onClick={() => void requestGyroAccess()}
          type="button"
        >
          开启体感视差
        </button>
      ) : null}

      {/* Minimal unobtrusive album index indicator for orientation */}
      {activeAlbum ? (
        <div
          aria-live="polite"
          className={`pointer-events-none fixed z-20 text-xs font-medium tracking-wide text-neutral-600/80 ${
            orientation === 'landscape'
              ? 'bottom-4 left-1/2 -translate-x-1/2'
              : 'top-4 left-1/2 -translate-x-1/2'
          }`}
        >
          <span>{activeAlbum.releaseDate}</span>
          <span className="mx-1.5 opacity-40">·</span>
          <span>{activeAlbum.title}</span>
        </div>
      ) : null}
    </main>
  )
}
