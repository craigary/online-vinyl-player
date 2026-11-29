import { useNavigate } from '@tanstack/react-router'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { flushSync } from 'react-dom'

import { VinylSleeve, type VinylSleeveBoxHandle } from '#/components/VinylSleeve'
import {
  cancelAlbumTransition,
  completeAlbumTransitionSetup,
  computeShelfSleevePose,
  getActiveAlbumTransition,
  startAlbumTransition,
} from '#/lib/albumTransition'
import {
  albums,
  catalog,
  clamp,
  clearShelfReturnFlag,
  computeStageMetrics,
  getMediaUrl,
  getOptimizedCoverUrl,
  isCoverUrlLoaded,
  isOptimizedCoverUnavailable,
  peekShelfReturnState,
  saveShelfBeforeAlbumOpen,
} from '#/lib/catalog'

interface PhysicsState {
  offset: number
  velocity: number
  target: number | null
  isDragging: boolean
  tiltX: number
  tiltY: number
  targetTiltX: number
  targetTiltY: number
  partProgress: number
  targetPartProgress: number
  gyroBaseBeta: number | null
  gyroBaseGamma: number | null
}

interface PointerHistorySample {
  pos: number
  time: number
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
type GyroPermissionState = 'auto' | 'granted' | 'dismissed'
let persistedGyroPermissionState: GyroPermissionState = 'auto'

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
  const [returnBootstrap] = useState(() => peekShelfReturnState())
  const initialIndex = clamp(returnBootstrap.offset, 0, maxIndex)
  const hasIncomingHomeTransition = Boolean(
    returnBootstrap.returningSlug &&
    getActiveAlbumTransition()?.direction === 'to-home' &&
    getActiveAlbumTransition()?.album.slug === returnBootstrap.returningSlug
  )
  const initialReturningIndex = hasIncomingHomeTransition
    ? albums.findIndex((item) => item.slug === returnBootstrap.returningSlug)
    : -1
  const initialPartProgress = initialReturningIndex >= 0 ? 1 : 0

  const physicsRef = useRef<PhysicsState>({
    offset: initialIndex,
    velocity: 0,
    target: initialIndex,
    isDragging: false,
    tiltX: 0,
    tiltY: 0,
    targetTiltX: 0,
    targetTiltY: 0,
    partProgress: initialPartProgress,
    targetPartProgress: initialPartProgress,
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

  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(() =>
    hasClientHydrated && typeof window !== 'undefined'
      ? { width: window.innerWidth, height: window.innerHeight }
      : null
  )
  const resolvedViewport = viewport ?? { width: 1280, height: 800 }
  const isViewportReady = viewport !== null
  const [activeIndex, setActiveIndex] = useState(initialIndex)
  const activeIndexRef = useRef(initialIndex)
  const [isDragging, setIsDragging] = useState(false)
  const isDraggingRef = useRef(false)
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const hoveredIndexRef = useRef<number | null>(null)
  const suppressHoverUntilMoveRef = useRef(initialReturningIndex >= 0)
  const [hiddenSlug, setHiddenSlug] = useState<string | null>(
    initialReturningIndex >= 0 ? returnBootstrap.returningSlug : null
  )
  const hiddenSlugRef = useRef<string | null>(
    initialReturningIndex >= 0 ? returnBootstrap.returningSlug : null
  )
  const [partingIndex, setPartingIndex] = useState<number | null>(
    initialReturningIndex >= 0 ? initialReturningIndex : null
  )
  const partingIndexRef = useRef<number | null>(
    initialReturningIndex >= 0 ? initialReturningIndex : null
  )
  const [returningBackdropOpacity, setReturningBackdropOpacity] = useState(
    initialReturningIndex >= 0 ? 1 : 0
  )
  const returningAlbum = initialReturningIndex >= 0 ? (albums[initialReturningIndex] ?? null) : null
  const navigateTimerRef = useRef<number | null>(null)
  const [gyroPermissionState, setGyroPermissionState] = useState<GyroPermissionState>(
    () => persistedGyroPermissionState
  )

  const stageTiltRef = useRef<HTMLDivElement>(null)
  const slotRefs = useRef<Array<HTMLDivElement | null>>([])
  const sleeveHandlesRef = useRef<Array<VinylSleeveBoxHandle | null>>([])
  const rafIdRef = useRef(0)
  const lastTimeRef = useRef(0)

  const sleeveRefSetters = useMemo(
    () =>
      albums.map((_, idx) => (handle: VinylSleeveBoxHandle | null) => {
        sleeveHandlesRef.current[idx] = handle
      }),
    []
  )

  const touchDevice = isMounted && isTouchDevice()
  const hasPermissionGate = touchDevice && getRequestPermissionFn() !== null
  const needsGyroPermission = hasPermissionGate && gyroPermissionState === 'auto'
  const gyroEnabled =
    touchDevice &&
    (!hasPermissionGate || gyroPermissionState === 'granted') &&
    'DeviceOrientationEvent' in window

  const { orientation, sleeveSize, sleeveDepth, slotSpacing, perspective } = computeStageMetrics(
    resolvedViewport.width,
    resolvedViewport.height
  )

  const layoutRef = useRef({
    orientation,
    sleeveSize,
    sleeveDepth,
    slotSpacing,
    perspective,
    resolvedViewport,
  })

  const applyFrame = useCallback(() => {
    const state = physicsRef.current
    const {
      orientation: curOrientation,
      sleeveSize: curSleeveSize,
      sleeveDepth: curSleeveDepth,
      slotSpacing: curSlotSpacing,
    } = layoutRef.current
    const curHoveredIndex = hoveredIndexRef.current
    const curPartingIndex = partingIndexRef.current
    const curHiddenSlug = hiddenSlugRef.current
    const curIsDragging = state.isDragging || isDraggingRef.current

    const stageTiltY = curOrientation === 'landscape' ? state.tiltX * 2.2 : 0
    const stageTiltX = curOrientation === 'portrait' ? -state.tiltY * 2.5 : 0
    if (stageTiltRef.current) {
      stageTiltRef.current.style.transform = `rotateX(${stageTiltX.toFixed(2)}deg) rotateY(${stageTiltY.toFixed(2)}deg)`
    }

    const halfSize = curSleeveSize / 2
    for (let index = 0; index < albums.length; index++) {
      const slotEl = slotRefs.current[index]
      if (!slotEl) {
        continue
      }
      const album = albums[index]
      const distance = index - state.offset
      const absDist = Math.abs(distance)

      if (absDist > 5.6) {
        if (slotEl.style.display !== 'none') {
          slotEl.style.display = 'none'
        }
        continue
      }

      if (slotEl.style.display === 'none') {
        slotEl.style.display = ''
      }

      const isParted = curPartingIndex !== null && index !== curPartingIndex
      const partOffsetPx =
        !isParted || state.partProgress <= 0.001
          ? 0
          : (index < curPartingIndex ? -1 : 1) *
            Math.round(curSleeveSize * 0.65 * state.partProgress)

      const sign = distance === 0 ? 1 : Math.sign(distance)
      const pose = computeShelfSleevePose({
        distance,
        orientation: curOrientation,
        sleeveSize: curSleeveSize,
        sleeveDepth: curSleeveDepth,
        slotSpacing: curSlotSpacing,
        partOffsetPx,
      })

      slotEl.style.transform =
        curOrientation === 'landscape'
          ? `translate3d(${(pose.centerX - halfSize).toFixed(2)}px, ${(-halfSize).toFixed(2)}px, ${pose.centerZ.toFixed(2)}px) rotateY(${pose.rotateY.toFixed(2)}deg)`
          : `translate3d(${(-halfSize).toFixed(2)}px, ${(pose.centerY - halfSize).toFixed(2)}px, ${pose.centerZ.toFixed(2)}px) rotateX(${pose.rotateX.toFixed(2)}deg)`
      slotEl.style.zIndex = String(Math.round(1000 - absDist * 40) + (sign > 0 ? 0 : 1))

      const isHiddenForTransition = curHiddenSlug === album.slug
      const partedOpacity = isHiddenForTransition
        ? 0
        : isParted
          ? Math.max(0, 1 - state.partProgress)
          : 1
      const effectiveHovered =
        curHoveredIndex === index &&
        !curIsDragging &&
        curHiddenSlug === null &&
        (curPartingIndex === null || curPartingIndex === index)

      sleeveHandlesRef.current[index]?.updateFrame({
        distance,
        tiltX: state.tiltX,
        tiltY: state.tiltY,
        opacity: partedOpacity,
        isHovered: effectiveHovered,
      })
    }

    const nextActiveIndex = clamp(Math.round(state.offset), 0, maxIndex)
    if (nextActiveIndex !== activeIndexRef.current) {
      activeIndexRef.current = nextActiveIndex
      setActiveIndex(nextActiveIndex)
    }
  }, [maxIndex])

  const scheduleTick = useCallback(() => {
    if (rafIdRef.current !== 0 || typeof window === 'undefined') {
      return
    }
    lastTimeRef.current = performance.now()

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTimeRef.current) / 1000)
      lastTimeRef.current = now

      const state = physicsRef.current
      let dirty = false
      let needsMoreFrames = state.isDragging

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
        } else {
          needsMoreFrames = true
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
        if (
          Math.abs(state.targetTiltX - state.tiltX) > 0.001 ||
          Math.abs(state.targetTiltY - state.tiltY) > 0.001
        ) {
          needsMoreFrames = true
        }
      }

      const partDiff = state.targetPartProgress - state.partProgress
      if (Math.abs(partDiff) > 0.002) {
        if (state.targetPartProgress === 1) {
          // Finish outward parting slightly before the 150ms navigation trigger
          state.partProgress = Math.min(1, state.partProgress + dt / 0.13)
        } else {
          const partLerp = 1 - Math.exp(-11 * dt)
          state.partProgress += partDiff * partLerp
        }
        dirty = true
        needsMoreFrames = true
      } else if (state.partProgress !== state.targetPartProgress) {
        state.partProgress = state.targetPartProgress
        dirty = true
        if (state.targetPartProgress === 0) {
          partingIndexRef.current = null
          setPartingIndex(null)
        }
      }

      if (dirty) {
        applyFrame()
      }

      if (needsMoreFrames) {
        rafIdRef.current = window.requestAnimationFrame(tick)
      } else {
        rafIdRef.current = 0
      }
    }

    rafIdRef.current = window.requestAnimationFrame(tick)
  }, [applyFrame])

  const snapToIndex = useCallback(
    (index: number, initialVelocity = 0) => {
      const clamped = clamp(Math.round(index), 0, maxIndex)
      const state = physicsRef.current
      state.target = clamped
      if (reducedMotion) {
        state.offset = clamped
        state.velocity = 0
        state.isDragging = false
        setIsDragging(false)
        applyFrame()
      } else {
        state.velocity = initialVelocity
        scheduleTick()
      }
    },
    [applyFrame, maxIndex, reducedMotion, scheduleTick]
  )

  // Sync stage viewport dimensions synchronously before paint and wire any
  // incoming to-home 3D sleeve flight to land pixel-exact in its shelf slot.
  useIsomorphicLayoutEffect(() => {
    hasClientHydrated = true

    const measureViewport = () => ({
      width: window.innerWidth,
      height: window.innerHeight,
    })

    const updateSize = () => {
      const next = measureViewport()
      setViewport((prev) =>
        prev && prev.width === next.width && prev.height === next.height ? prev : next
      )
    }

    updateSize()

    if (initialReturningIndex >= 0 && returnBootstrap.returningSlug) {
      const measured = measureViewport()
      const metrics = computeStageMetrics(measured.width, measured.height)
      const distance = initialReturningIndex - initialIndex

      const attached = completeAlbumTransitionSetup(
        'to-home',
        returnBootstrap.returningSlug,
        () =>
          computeShelfSleevePose({
            distance,
            orientation: metrics.orientation,
            sleeveSize: metrics.sleeveSize,
            sleeveDepth: metrics.sleeveDepth,
            slotSpacing: metrics.slotSpacing,
            stageTiltX: 0,
            stageTiltY: 0,
          }),
        () => {
          flushSync(() => {
            hiddenSlugRef.current = null
            setHiddenSlug(null)
          })
          physicsRef.current.targetPartProgress = 0
          if (reducedMotion) {
            physicsRef.current.partProgress = 0
            partingIndexRef.current = null
            setPartingIndex(null)
            applyFrame()
          } else {
            scheduleTick()
          }
        }
      )

      if (!attached) {
        hiddenSlugRef.current = null
        partingIndexRef.current = null
        setHiddenSlug(null)
        setPartingIndex(null)
        physicsRef.current.partProgress = 0
        physicsRef.current.targetPartProgress = 0
      }
    }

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
  }, [
    applyFrame,
    initialIndex,
    initialReturningIndex,
    reducedMotion,
    returnBootstrap.returningSlug,
    scheduleTick,
  ])

  // Keep imperative DOM poses synced synchronously before paint whenever layout or discrete UI state changes
  useIsomorphicLayoutEffect(() => {
    layoutRef.current = {
      orientation,
      sleeveSize,
      sleeveDepth,
      slotSpacing,
      perspective,
      resolvedViewport,
    }
    hoveredIndexRef.current = hoveredIndex
    partingIndexRef.current = partingIndex
    hiddenSlugRef.current = hiddenSlug
    isDraggingRef.current = isDragging
    applyFrame()
  }, [
    applyFrame,
    hiddenSlug,
    hoveredIndex,
    isDragging,
    isViewportReady,
    orientation,
    partingIndex,
    perspective,
    resolvedViewport,
    sleeveDepth,
    sleeveSize,
    slotSpacing,
  ])

  // Smoothly dissolve the detail theme background back into the shelf
  useEffect(() => {
    clearShelfReturnFlag()
    if (initialReturningIndex < 0) {
      return
    }
    let innerRafId = 0
    const outerRafId = window.requestAnimationFrame(() => {
      innerRafId = window.requestAnimationFrame(() => {
        setReturningBackdropOpacity(0)
      })
    })
    return () => {
      window.cancelAnimationFrame(outerRafId)
      window.cancelAnimationFrame(innerRafId)
    }
  }, [initialReturningIndex])

  useEffect(() => {
    return () => {
      if (navigateTimerRef.current !== null) {
        window.clearTimeout(navigateTimerRef.current)
      }
      if (rafIdRef.current !== 0) {
        window.cancelAnimationFrame(rafIdRef.current)
        rafIdRef.current = 0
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
      suppressHoverUntilMoveRef.current = false
      const nx = (event.clientX / Math.max(1, window.innerWidth)) * 2 - 1
      const ny = (event.clientY / Math.max(1, window.innerHeight)) * 2 - 1
      physicsRef.current.targetTiltX = clamp(nx, -1, 1)
      physicsRef.current.targetTiltY = clamp(ny, -1, 1)
      scheduleTick()
    }
    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    return () => window.removeEventListener('pointermove', handlePointerMove)
  }, [reducedMotion, scheduleTick])

  // Passively detect if iOS Safari already granted DeviceOrientation permission in this session
  useEffect(() => {
    if (!needsGyroPermission || reducedMotion) {
      return
    }
    const handleProbe = (event: DeviceOrientationEvent) => {
      if (event.beta === null || event.gamma === null) {
        return
      }
      persistedGyroPermissionState = 'granted'
      setGyroPermissionState('granted')
    }
    window.addEventListener('deviceorientation', handleProbe, { passive: true })
    return () => window.removeEventListener('deviceorientation', handleProbe)
  }, [needsGyroPermission, reducedMotion])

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
      scheduleTick()
    }
    window.addEventListener('deviceorientation', handleOrientation, {
      passive: true,
    })
    return () => window.removeEventListener('deviceorientation', handleOrientation)
  }, [gyroEnabled, reducedMotion, scheduleTick])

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
      if (isDraggingRef.current) {
        isDraggingRef.current = false
        setIsDragging(false)
      }

      const nextOffset = clamp(
        state.offset + rawDelta / Math.max(90, slotSpacing * 1.15),
        -0.35,
        maxIndex + 0.35
      )
      state.offset = rubberband(nextOffset, 0, maxIndex)
      applyFrame()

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
  }, [applyFrame, maxIndex, orientation, slotSpacing, snapToIndex])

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
    isDraggingRef.current = true
    setIsDragging(true)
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
    applyFrame()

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
    isDraggingRef.current = false
    setIsDragging(false)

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

  const handleSelectIndex = useCallback(
    (index: number) => {
      const album = albums[index]
      if (!album || lastDragDistanceRef.current >= 6 || partingIndexRef.current !== null) {
        return
      }
      const currentShelfOffset = physicsRef.current.offset
      saveShelfBeforeAlbumOpen(currentShelfOffset, album.slug)

      if (reducedMotion) {
        cancelAlbumTransition()
        void navigate({
          to: '/album/$albumSlug',
          params: { albumSlug: album.slug },
        })
        return
      }

      const wasHovered = hoveredIndexRef.current === index
      partingIndexRef.current = index
      setPartingIndex(index)
      physicsRef.current.targetPartProgress = 1
      scheduleTick()

      navigateTimerRef.current = window.setTimeout(() => {
        const {
          orientation: curOrientation,
          sleeveSize: curSleeveSize,
          sleeveDepth: curSleeveDepth,
          slotSpacing: curSlotSpacing,
          perspective: curPerspective,
          resolvedViewport: curViewport,
        } = layoutRef.current
        const state = physicsRef.current
        const liveDistance = index - state.offset
        const curStageTiltY = curOrientation === 'landscape' ? state.tiltX * 2.2 : 0
        const curStageTiltX = curOrientation === 'portrait' ? -state.tiltY * 2.5 : 0
        const startPose = computeShelfSleevePose({
          distance: liveDistance,
          orientation: curOrientation,
          sleeveSize: curSleeveSize,
          sleeveDepth: curSleeveDepth,
          slotSpacing: curSlotSpacing,
          stageTiltX: curStageTiltX,
          stageTiltY: curStageTiltY,
        })
        if (wasHovered) {
          const hoverOffset = curOrientation === 'landscape' ? -10 : liveDistance <= 0 ? -14 : 14
          if (curOrientation === 'landscape') {
            startPose.centerY += hoverOffset
          } else {
            const rxRad = (startPose.rotateX * Math.PI) / 180
            startPose.centerY += hoverOffset * Math.cos(rxRad)
            startPose.centerZ += hoverOffset * Math.sin(rxRad)
          }
        }

        const optUrl = isOptimizedCoverUnavailable() ? null : getOptimizedCoverUrl(album.cover.key)
        const rawUrl = getMediaUrl(album.cover.key)
        const coverUrl = optUrl ?? rawUrl

        flushSync(() => {
          hiddenSlugRef.current = album.slug
          setHiddenSlug(album.slug)
        })
        startAlbumTransition({
          direction: 'to-album',
          album,
          artistName: catalog.artist.name,
          orientation: curOrientation,
          viewport: curViewport,
          perspective: curPerspective,
          distance: liveDistance,
          coverUrl,
          imageLoaded: isCoverUrlLoaded(coverUrl),
          startPose,
        })
        void navigate({
          to: '/album/$albumSlug',
          params: { albumSlug: album.slug },
        })
      }, 150)
    },
    [navigate, reducedMotion, scheduleTick]
  )

  const requestGyroAccess = async () => {
    const requestPermission = getRequestPermissionFn()
    if (!requestPermission) {
      persistedGyroPermissionState = 'granted'
      setGyroPermissionState('granted')
      return
    }
    try {
      const result = await requestPermission()
      const nextState: GyroPermissionState = result === 'granted' ? 'granted' : 'dismissed'
      persistedGyroPermissionState = nextState
      setGyroPermissionState(nextState)
    } catch {
      persistedGyroPermissionState = 'dismissed'
      setGyroPermissionState('dismissed')
    }
  }

  const activeAlbum = albums[activeIndex]

  return (
    <main
      aria-label={`${catalog.artist.name} 专辑黑胶封面墙`}
      className="relative h-lvh w-full overflow-x-clip overscroll-none select-none landscape:overflow-hidden"
      onPointerCancel={handlePointerUpOrCancel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUpOrCancel}
      ref={stageRef}
      style={{
        touchAction: 'none',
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

      {/* Returning detail backdrop dissolve */}
      {returningAlbum ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 transition-opacity duration-360 ease-out"
          style={{
            backgroundColor: returningAlbum.theme.dominant,
            opacity: returningBackdropOpacity,
          }}
        />
      ) : null}

      {/* 3D Perspective Stage */}
      <div
        className="relative flex h-dvh w-full items-center justify-center"
        style={{
          perspective: `${perspective}px`,
          perspectiveOrigin: '50% 50%',
          opacity: isViewportReady ? 1 : 0,
        }}
      >
        <div
          className="relative flex items-center justify-center"
          ref={stageTiltRef}
          style={{
            width: 0,
            height: 0,
            transformStyle: 'preserve-3d',
            transform: 'rotateX(0deg) rotateY(0deg)',
          }}
        >
          {albums.map((album, index) => {
            const initialDistance = index - initialIndex
            const isHovered = hoveredIndex === index
            const isParted = partingIndex !== null && index !== partingIndex
            const initialPartOffsetPx =
              !isParted || initialPartProgress <= 0.001
                ? 0
                : (index < partingIndex ? -1 : 1) *
                  Math.round(sleeveSize * 0.65 * initialPartProgress)

            const sign = initialDistance === 0 ? 1 : Math.sign(initialDistance)
            const absDist = Math.abs(initialDistance)
            const pose = computeShelfSleevePose({
              distance: initialDistance,
              orientation,
              sleeveSize,
              sleeveDepth,
              slotSpacing,
              partOffsetPx: initialPartOffsetPx,
            })
            const halfSize = sleeveSize / 2
            const transformValue =
              orientation === 'landscape'
                ? `translate3d(${(pose.centerX - halfSize).toFixed(2)}px, ${(-halfSize).toFixed(2)}px, ${pose.centerZ.toFixed(2)}px) rotateY(${pose.rotateY.toFixed(2)}deg)`
                : `translate3d(${(-halfSize).toFixed(2)}px, ${(pose.centerY - halfSize).toFixed(2)}px, ${pose.centerZ.toFixed(2)}px) rotateX(${pose.rotateX.toFixed(2)}deg)`

            // Use sign for clean z-index ordering away from center
            const zIndex = Math.round(1000 - absDist * 40) + (sign > 0 ? 0 : 1)

            return (
              <div
                key={album.slug}
                onMouseEnter={() => {
                  if (!suppressHoverUntilMoveRef.current && hiddenSlugRef.current === null) {
                    setHoveredIndex(index)
                  }
                }}
                onMouseLeave={() => setHoveredIndex((prev) => (prev === index ? null : prev))}
                onMouseMove={() => {
                  if (!suppressHoverUntilMoveRef.current && hiddenSlugRef.current === null) {
                    setHoveredIndex((prev) => (prev === index ? prev : index))
                  }
                }}
                ref={(el) => {
                  slotRefs.current[index] = el
                }}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  display: absDist > 5.6 ? 'none' : undefined,
                  transformStyle: 'preserve-3d',
                  transform: transformValue,
                  zIndex,
                }}
              >
                <VinylSleeve
                  album={album}
                  artistName={catalog.artist.name}
                  depth={sleeveDepth}
                  imperativeRef={sleeveRefSetters[index]}
                  index={index}
                  initialDistance={initialDistance}
                  initialPartProgress={initialPartProgress}
                  isHiddenForTransition={hiddenSlug === album.slug}
                  isHovered={
                    isHovered &&
                    !isDragging &&
                    hiddenSlug === null &&
                    (partingIndex === null || partingIndex === index)
                  }
                  isParted={isParted}
                  isPriorityImage={Math.abs(index - activeIndex) <= 2}
                  onSelectIndex={handleSelectIndex}
                  orientation={orientation}
                  size={sleeveSize}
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
      {activeAlbum && isViewportReady ? (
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
