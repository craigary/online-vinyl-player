import { useNavigate } from '@tanstack/react-router'
import { Glass } from 'glisse'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { flushSync } from 'react-dom'

import { SnowCap } from '#/components/SeasonalSnow'
import { VinylSleeve, type VinylSleeveBoxHandle } from '#/components/VinylSleeve'
import {
  cancelAlbumTransition,
  completeAlbumTransitionSetup,
  computeShelfSleevePose,
  consumeExitingPlayer,
  getActiveAlbumTransition,
  registerAlbumOpenHandler,
  registerHomeToPlayerHandler,
  startAlbumTransition,
} from '#/lib/albumTransition'
import {
  clamp,
  clearShelfReturnFlag,
  computeStageMetrics,
  getMediaUrl,
  getOptimizedCoverUrl,
  isCoverUrlLoaded,
  isOptimizedCoverUnavailable,
  peekShelfReturnState,
  preloadAllAlbumCovers,
  saveShelfBeforeAlbumOpen,
} from '#/lib/catalog'
import { useCatalog } from '#/lib/catalogContext'
import { syncHomeThemeColor, useColorScheme } from '#/lib/colorScheme'
import {
  getScreenOrientationAngle,
  mapGyroDeltaToScreenTilt,
  useGyroPermission,
  useReducedMotion,
} from '#/lib/gyroPermission'

interface PhysicsState {
  offset: number
  velocity: number
  target: number | null
  hasOvershot: boolean
  springMode: 'touch' | 'wheel'
  isDragging: boolean
  tiltX: number
  tiltY: number
  targetTiltX: number
  targetTiltY: number
  partProgress: number
  targetPartProgress: number
  gyroBaseBeta: number | null
  gyroBaseGamma: number | null
  gyroAngle: number | null
}

interface PointerHistorySample {
  pos: number
  time: number
}

function rubberband(offset: number, min: number, max: number): number {
  if (offset < min) {
    const overshoot = min - offset
    return min - (overshoot * 0.84) / (1 + overshoot * 0.22)
  }
  if (offset > max) {
    const overshoot = offset - max
    return max + (overshoot * 0.84) / (1 + overshoot * 0.22)
  }
  return offset
}

function projectOffset(current: number, velocityPerSec: number): number {
  const decelerationRate = 0.996
  const projection = ((velocityPerSec / 1000) * decelerationRate) / (1 - decelerationRate)
  return current + projection * 0.72
}

function getDragSpacing(orientation: 'landscape' | 'portrait', slotSpacing: number): number {
  return orientation === 'portrait'
    ? Math.max(54, slotSpacing * 0.68)
    : Math.max(64, slotSpacing * 0.78)
}

const WHEEL_SNAP_DELAY_MS = 180
const ACTIVE_INDEX_THROTTLE_MS = 140

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect
let hasClientHydrated = false

export function CoverflowStage() {
  const { albums, catalog } = useCatalog()
  const navigate = useNavigate()
  const { isDark, resolvedScheme } = useColorScheme()
  const stageRef = useRef<HTMLDivElement>(null)
  const wheelTimerRef = useRef<number | null>(null)
  const isWheelScrollingRef = useRef(false)
  const lastActiveIndexSyncTimeRef = useRef(0)
  const wheelRafIdRef = useRef<number>(0)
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

  const reducedMotion = useReducedMotion()

  const maxIndex = Math.max(0, albums.length - 1)
  const [returnBootstrap] = useState(() => peekShelfReturnState())
  const initialIndex = clamp(returnBootstrap.offset, 0, maxIndex)
  const hasIncomingHomeTransition = Boolean(
    returnBootstrap.returningSlug &&
    getActiveAlbumTransition()?.direction === 'to-home' &&
    getActiveAlbumTransition()?.album.slug === returnBootstrap.returningSlug
  )
  const [fromPlayerExit] = useState(() =>
    hasIncomingHomeTransition ? null : consumeExitingPlayer()
  )
  const hasFromPlayerFade = fromPlayerExit !== null
  const [isStageEntered, setIsStageEntered] = useState(() => !hasFromPlayerFade)
  const initialReturningIndex = hasIncomingHomeTransition
    ? albums.findIndex((item) => item.slug === returnBootstrap.returningSlug)
    : -1
  const initialPartProgress = initialReturningIndex >= 0 ? 1 : 0
  const initialShelfOffset =
    hasFromPlayerFade && !reducedMotion && maxIndex > 0
      ? initialIndex >= 1
        ? initialIndex - 1.35
        : Math.min(maxIndex, initialIndex + 1.35)
      : initialIndex

  const physicsRef = useRef<PhysicsState>({
    offset: initialShelfOffset,
    velocity: 0,
    target: initialIndex,
    hasOvershot: false,
    springMode: 'wheel',
    isDragging: false,
    tiltX: 0,
    tiltY: 0,
    targetTiltX: 0,
    targetTiltY: 0,
    partProgress: initialPartProgress,
    targetPartProgress: initialPartProgress,
    gyroBaseBeta: null,
    gyroBaseGamma: null,
    gyroAngle: null,
  })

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
  const [isPartingToLeave, setIsPartingToLeave] = useState(false)
  const partingIndexRef = useRef<number | null>(
    initialReturningIndex >= 0 ? initialReturningIndex : null
  )
  const returningAlbum = initialReturningIndex >= 0 ? (albums[initialReturningIndex] ?? null) : null
  const dissolveBackdropColor =
    returningAlbum?.theme.dominant ?? fromPlayerExit?.backgroundColor ?? null
  const [returningBackdropOpacity, setReturningBackdropOpacity] = useState(
    dissolveBackdropColor ? 1 : 0
  )
  const navigateTimerRef = useRef<number | null>(null)

  const stageTiltRef = useRef<HTMLDivElement>(null)
  const indicatorPrefixRef = useRef<HTMLSpanElement>(null)
  const indicatorTitleRef = useRef<HTMLSpanElement>(null)
  const [indicatorWidth, setIndicatorWidth] = useState<number | null>(null)
  const slotRefs = useRef<Array<HTMLDivElement | null>>([])
  const sleeveHandlesRef = useRef<Array<VinylSleeveBoxHandle | null>>([])
  const rafIdRef = useRef(0)
  const lastTimeRef = useRef(0)

  const sleeveRefSetters = useMemo(
    () =>
      albums.map((_, idx) => (handle: VinylSleeveBoxHandle | null) => {
        sleeveHandlesRef.current[idx] = handle
      }),
    [albums]
  )

  const { gyroEnabled } = useGyroPermission(reducedMotion)

  const { orientation, sleeveSize, sleeveDepth, slotSpacing, perspective } = computeStageMetrics(
    resolvedViewport.width,
    resolvedViewport.height
  )

  const syncActiveIndex = useCallback(
    (offset: number, force = false) => {
      const nextActiveIndex = clamp(Math.round(offset), 0, maxIndex)
      if (nextActiveIndex === activeIndexRef.current) {
        return
      }
      const state = physicsRef.current
      if (!force) {
        if (isWheelScrollingRef.current) {
          return
        }
        const isFastMotion = state.isDragging || Math.abs(state.velocity) > 1.2
        if (
          isFastMotion &&
          performance.now() - lastActiveIndexSyncTimeRef.current < ACTIVE_INDEX_THROTTLE_MS
        ) {
          return
        }
      }
      lastActiveIndexSyncTimeRef.current = performance.now()
      activeIndexRef.current = nextActiveIndex
      setActiveIndex(nextActiveIndex)
    },
    [maxIndex]
  )

  const clearWheelSnapTimer = useCallback(() => {
    if (wheelTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(wheelTimerRef.current)
      wheelTimerRef.current = null
    }
    isWheelScrollingRef.current = false
  }, [])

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
      const nextZIndex = String(Math.round(1000 - absDist * 40) + (sign > 0 ? 0 : 1))
      if (slotEl.style.zIndex !== nextZIndex) {
        slotEl.style.zIndex = nextZIndex
      }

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

    syncActiveIndex(state.offset)
  }, [albums, syncActiveIndex])

  const scheduleTick = useCallback(() => {
    if (wheelRafIdRef.current !== 0 && typeof window !== 'undefined') {
      window.cancelAnimationFrame(wheelRafIdRef.current)
      wheelRafIdRef.current = 0
    }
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
        let stiffness: number
        let damping: number
        if (state.springMode === 'touch') {
          const isMovingAway = displacement * state.velocity > 0
          if (isMovingAway) {
            state.hasOvershot = true
          }
          // Uniform unhurried tempo across ends & middle; critically damped on return so there is no 2nd bounce
          stiffness = isMovingAway ? 58 : state.hasOvershot ? 62 : 58
          damping = isMovingAway ? 7.5 : state.hasOvershot ? 15.7 : 9.5
        } else {
          const isEdgeReturn = state.offset < 0 || state.offset > maxIndex || state.hasOvershot
          // Softer cushion when returning from first/last album; crisp smooth settle inside the shelf
          stiffness = isEdgeReturn ? 110 : 148
          damping = isEdgeReturn ? 20 : 22.5
        }
        const accel = -stiffness * displacement - damping * state.velocity
        state.velocity += accel * dt
        state.offset += state.velocity * dt

        if (Math.abs(displacement) < 0.0008 && Math.abs(state.velocity) < 0.004) {
          state.offset = state.target
          state.velocity = 0
          state.hasOvershot = false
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
  }, [applyFrame, maxIndex])

  const snapToIndex = useCallback(
    (index: number, initialVelocity = 0) => {
      const clamped = clamp(Math.round(index), 0, maxIndex)
      const state = physicsRef.current
      state.target = clamped
      state.hasOvershot =
        (state.offset < 0 && initialVelocity >= 0) ||
        (state.offset > maxIndex && initialVelocity <= 0)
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
    window.scrollTo(0, 0)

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
        // Slow EMA adapts naturally to sitting / lying posture
        state.gyroBaseBeta = state.gyroBaseBeta * 0.985 + event.beta * 0.015
        state.gyroBaseGamma = state.gyroBaseGamma * 0.985 + event.gamma * 0.015
      }
      const deltaGamma = clamp((event.gamma - state.gyroBaseGamma) / 28, -1, 1)
      const deltaBeta = clamp((event.beta - state.gyroBaseBeta) / 28, -1, 1)
      const { tiltX, tiltY } = mapGyroDeltaToScreenTilt(deltaBeta, deltaGamma, angle)
      state.targetTiltX = tiltX
      state.targetTiltY = tiltY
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
      if (document.querySelector('dialog:modal')) {
        return
      }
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
      state.springMode = 'wheel'
      suppressHoverUntilMoveRef.current = true
      if (hoveredIndexRef.current !== null) {
        hoveredIndexRef.current = null
        setHoveredIndex(null)
      }
      if (isDraggingRef.current) {
        isDraggingRef.current = false
        setIsDragging(false)
      }

      const wheelDelta = rawDelta / Math.max(85, slotSpacing * 0.92)
      const isPushingPastEdge =
        (state.offset < 0 && wheelDelta < 0) || (state.offset > maxIndex && wheelDelta > 0)
      if (isPushingPastEdge) {
        const overshoot = state.offset < 0 ? -state.offset : state.offset - maxIndex
        const dampedDelta = (wheelDelta * 0.45) / (1 + overshoot * 1.4)
        state.offset = clamp(state.offset + dampedDelta, -0.85, maxIndex + 0.85)
      } else {
        state.offset = clamp(state.offset + wheelDelta, -0.85, maxIndex + 0.85)
      }
      // Batch wheel DOM updates to vsync so high-frequency trackpads/mice never apply multiple frames before paint
      if (rafIdRef.current === 0 && wheelRafIdRef.current === 0) {
        wheelRafIdRef.current = window.requestAnimationFrame(() => {
          wheelRafIdRef.current = 0
          applyFrame()
        })
      }

      if (wheelTimerRef.current !== null) {
        window.clearTimeout(wheelTimerRef.current)
      }
      isWheelScrollingRef.current = true
      wheelTimerRef.current = window.setTimeout(() => {
        wheelTimerRef.current = null
        isWheelScrollingRef.current = false
        const targetIndex = Math.round(physicsRef.current.offset)
        syncActiveIndex(targetIndex, true)
        snapToIndex(targetIndex)
      }, WHEEL_SNAP_DELAY_MS)
    }

    el.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', handleWheel)
      if (wheelRafIdRef.current !== 0) {
        window.cancelAnimationFrame(wheelRafIdRef.current)
        wheelRafIdRef.current = 0
      }
      clearWheelSnapTimer()
    }
  }, [
    applyFrame,
    clearWheelSnapTimer,
    maxIndex,
    orientation,
    slotSpacing,
    snapToIndex,
    syncActiveIndex,
  ])

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('dialog:modal')) {
        return
      }
      const currentTarget = physicsRef.current.target ?? Math.round(physicsRef.current.offset)
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault()
        clearWheelSnapTimer()
        snapToIndex(currentTarget + 1)
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault()
        clearWheelSnapTimer()
        snapToIndex(currentTarget - 1)
      } else if (event.key === 'Home') {
        event.preventDefault()
        clearWheelSnapTimer()
        snapToIndex(0)
      } else if (event.key === 'End') {
        event.preventDefault()
        clearWheelSnapTimer()
        snapToIndex(maxIndex)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [clearWheelSnapTimer, maxIndex, snapToIndex])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (document.querySelector('dialog:modal')) {
      return
    }
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return
    }
    clearWheelSnapTimer()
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
    physicsRef.current.springMode = event.pointerType === 'mouse' ? 'wheel' : 'touch'
    if (event.pointerType !== 'mouse') {
      suppressHoverUntilMoveRef.current = true
      if (hoveredIndexRef.current !== null) {
        hoveredIndexRef.current = null
        setHoveredIndex(null)
      }
    }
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
    if (lastDragDistanceRef.current >= 6) {
      suppressHoverUntilMoveRef.current = true
      if (hoveredIndexRef.current !== null) {
        hoveredIndexRef.current = null
        setHoveredIndex(null)
      }
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
        try {
          event.currentTarget.setPointerCapture(event.pointerId)
        } catch {
          // Ignore capture failures for synthetic or ended pointers
        }
      }
    }

    const dragSpacing = getDragSpacing(orientation, slotSpacing)
    const rawOffset = pState.startOffset + deltaPx / dragSpacing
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
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId)
      } catch {
        // Ignore release failures
      }
    }

    if (lastDragDistanceRef.current < 6) {
      snapToIndex(Math.round(physicsRef.current.offset))
      return
    }

    const now = performance.now()
    const recent = pState.history.find((item) => now - item.time <= 80) ?? pState.history[0]
    const latest = pState.history.at(-1)

    const dragSpacing = getDragSpacing(orientation, slotSpacing)
    let velocityItemsPerSec = 0
    if (recent && latest && latest.time > recent.time) {
      const dtSec = (latest.time - recent.time) / 1000
      const deltaCoord = recent.pos - latest.pos
      velocityItemsPerSec = deltaCoord / dragSpacing / dtSec
    }

    const projected = projectOffset(physicsRef.current.offset, velocityItemsPerSec)
    snapToIndex(projected, clamp(velocityItemsPerSec, -32, 32))
  }

  const openAlbumAtIndex = useCallback(
    (index: number, options?: { ignoreDragGuard?: boolean; destination?: 'album' | 'player' }) => {
      const album = albums[index]
      if (!album || (!options?.ignoreDragGuard && lastDragDistanceRef.current >= 6)) {
        return false
      }
      if (partingIndexRef.current !== null) {
        return Boolean(
          options?.ignoreDragGuard &&
          partingIndexRef.current === index &&
          navigateTimerRef.current !== null
        )
      }
      const destination = options?.destination ?? 'album'
      const currentShelfOffset = physicsRef.current.offset
      const isOffscreen = Math.abs(index - currentShelfOffset) > 4.5
      saveShelfBeforeAlbumOpen(isOffscreen ? index : currentShelfOffset, album.slug)

      if (reducedMotion) {
        cancelAlbumTransition()
        if (destination === 'player') {
          void navigate({ to: '/player' })
        } else {
          void navigate({
            to: '/album/$albumSlug',
            params: { albumSlug: album.slug },
          })
        }
        return true
      }

      const wasHovered = !options?.ignoreDragGuard && hoveredIndexRef.current === index
      partingIndexRef.current = index
      setPartingIndex(index)
      setIsPartingToLeave(true)
      physicsRef.current.targetPartProgress = 1
      scheduleTick()

      navigateTimerRef.current = window.setTimeout(() => {
        navigateTimerRef.current = null
        const {
          orientation: curOrientation,
          sleeveSize: curSleeveSize,
          sleeveDepth: curSleeveDepth,
          slotSpacing: curSlotSpacing,
          perspective: curPerspective,
          resolvedViewport: curViewport,
        } = layoutRef.current
        const state = physicsRef.current
        const liveDistance = clamp(index - state.offset, -4.5, 4.5)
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
        if (destination === 'player') {
          const isLandscape = curOrientation === 'landscape'
          startAlbumTransition({
            direction: isLandscape ? 'to-player-match' : 'to-player-exit',
            album,
            artistName: catalog.artist.name,
            orientation: curOrientation,
            viewport: curViewport,
            perspective: curPerspective,
            distance: liveDistance,
            coverUrl,
            imageLoaded: isCoverUrlLoaded(coverUrl),
            durationMs: isLandscape ? 560 : 620,
            fadeOut: !isLandscape,
            startPose,
          })
          void navigate({ to: '/player' })
          return
        }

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

      return true
    },
    [albums, catalog.artist.name, navigate, reducedMotion, scheduleTick]
  )

  const handleSelectIndex = useCallback(
    (index: number) => {
      openAlbumAtIndex(index)
    },
    [openAlbumAtIndex]
  )

  const openAlbumAtIndexRef = useRef(openAlbumAtIndex)
  useIsomorphicLayoutEffect(() => {
    openAlbumAtIndexRef.current = openAlbumAtIndex
  })

  useEffect(() => {
    const unregisterAlbumOpen = registerAlbumOpenHandler((albumSlug) => {
      const index = albums.findIndex((item) => item.slug === albumSlug)
      if (index < 0) {
        return false
      }
      return openAlbumAtIndexRef.current(index, { ignoreDragGuard: true, destination: 'album' })
    })
    const unregisterHomeToPlayer = registerHomeToPlayerHandler((playingAlbumSlug) => {
      const index = albums.findIndex((item) => item.slug === playingAlbumSlug)
      if (index < 0) {
        return false
      }
      return openAlbumAtIndexRef.current(index, { ignoreDragGuard: true, destination: 'player' })
    })
    return () => {
      unregisterAlbumOpen()
      unregisterHomeToPlayer()
    }
  }, [albums])

  useEffect(() => {
    return preloadAllAlbumCovers(initialShelfOffset)
  }, [initialShelfOffset])

  useEffect(() => {
    if (!hasFromPlayerFade) {
      return
    }
    let innerRaf = 0
    const outerRaf = window.requestAnimationFrame(() => {
      innerRaf = window.requestAnimationFrame(() => {
        setIsStageEntered(true)
        setReturningBackdropOpacity(0)
        if (!reducedMotion) {
          scheduleTick()
        }
      })
    })
    return () => {
      window.cancelAnimationFrame(outerRaf)
      window.cancelAnimationFrame(innerRaf)
    }
  }, [hasFromPlayerFade, reducedMotion, scheduleTick])

  useEffect(() => {
    syncHomeThemeColor(isDark)
  }, [isDark])

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = `${catalog.artist.name} FM`
    }
  }, [catalog.artist.name])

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

  const activeAlbum = albums[activeIndex]
  const activeAlbumSlug = activeAlbum?.slug ?? null

  useIsomorphicLayoutEffect(() => {
    if (!isViewportReady || !activeAlbumSlug) {
      return
    }
    const measureIndicator = () => {
      const prefixEl = indicatorPrefixRef.current
      const titleEl = indicatorTitleRef.current
      if (!prefixEl || !titleEl) {
        return
      }
      const maxWidth = Math.max(
        0,
        resolvedViewport.width - (orientation === 'landscape' ? 32 : 140)
      )
      // 28px horizontal padding (px-3.5) + 2px border + 2px subpixel buffer
      const naturalWidth = Math.ceil(
        prefixEl.getBoundingClientRect().width + titleEl.scrollWidth + 32
      )
      const nextWidth = Math.min(naturalWidth, maxWidth)
      setIndicatorWidth((prev) => (prev === nextWidth ? prev : nextWidth))
    }

    measureIndicator()
    let cancelled = false
    if ('fonts' in document) {
      void document.fonts.ready.then(() => {
        if (!cancelled) {
          measureIndicator()
        }
      })
    }
    return () => {
      cancelled = true
    }
  }, [activeAlbumSlug, isViewportReady, orientation, resolvedViewport.width])

  return (
    <main
      aria-label={`${catalog.artist.name} 专辑黑胶封面墙`}
      className="relative h-dvh w-full overflow-x-clip overscroll-none select-none landscape:overflow-hidden"
      data-single-screen="true"
      onPointerCancel={handlePointerUpOrCancel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUpOrCancel}
      ref={stageRef}
      style={{
        touchAction: 'none',
      }}
    >
      {/* Full-bleed shelf backdrop (in-flow overscan so it paints behind Safari's top/bottom bars with zero seam) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 -top-32 -bottom-32"
        style={{
          background:
            'radial-gradient(ellipse 84% 70% at 50% 48%, var(--shelf-radial-start) 0%, var(--shelf-radial-mid) 58%, var(--shelf-bg) 100%)',
        }}
      />

      {/* Fine paper / photographic grain texture */}
      <div
        aria-hidden="true"
        className="vinyl-grain-overlay pointer-events-none absolute inset-x-0 -top-32 -bottom-32"
      />

      {/* Returning detail or player backdrop dissolve */}
      {dissolveBackdropColor ? (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 -top-32 -bottom-32 z-10 transition-opacity motion-reduce:transition-none ${
            hasFromPlayerFade
              ? 'duration-480 ease-[cubic-bezier(0.22,1,0.36,1)]'
              : 'duration-360 ease-out'
          }`}
          style={{
            backgroundColor: dissolveBackdropColor,
            opacity: returningBackdropOpacity,
          }}
        />
      ) : null}

      {/* 3D Perspective Stage (plain relative in-flow so Safari 26 Liquid Glass never clips at top/bottom) */}
      <div
        className={`relative flex h-full w-full items-center justify-center ${
          !isViewportReady ? 'portrait:opacity-0' : ''
        } ${
          hasFromPlayerFade
            ? 'transition-[opacity,transform] duration-580 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
            : ''
        }`}
        style={{
          perspective: `${perspective}px`,
          perspectiveOrigin: '50% 50%',
          opacity: isStageEntered ? undefined : 0,
          transform: hasFromPlayerFade && !isStageEntered ? 'scale(0.94)' : undefined,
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
            const initialDistance = index - initialShelfOffset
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
                  isSnowSuppressed={isParted && isPartingToLeave}
                  onSelectIndex={handleSelectIndex}
                  orientation={orientation}
                  size={sleeveSize}
                />
              </div>
            )
          })}
        </div>
      </div>

      {/* Soft portrait top-edge fade so upper sleeves dissolve cleanly into the shelf canvas instead of hard-clipping at y=0 */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-[calc(max(16px,env(safe-area-inset-top,0px))+56px)] landscape:hidden ${
          dissolveBackdropColor
            ? 'transition-opacity duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
            : ''
        }`}
        style={{
          background:
            'linear-gradient(to bottom, var(--shelf-bg) 0%, color-mix(in srgb, var(--shelf-bg) 72%, transparent) 42%, transparent 100%)',
          opacity: returningBackdropOpacity > 0 ? 0 : 1,
          transitionDelay: dissolveBackdropColor
            ? hasFromPlayerFade
              ? '260ms'
              : '220ms'
            : undefined,
        }}
      />

      {/* Minimal unobtrusive album index indicator for orientation */}
      {activeAlbum ? (
        <div
          className={`fixed left-1/2 z-20 -translate-x-1/2 ${
            !isViewportReady ? 'portrait:opacity-0' : ''
          } ${
            orientation === 'landscape'
              ? 'bottom-5 max-w-[calc(100vw-32px)]'
              : 'top-[max(16px,env(safe-area-inset-top,0px))] max-w-[calc(100vw-140px)]'
          }`}
          data-theme={resolvedScheme}
        >
          <div className="relative inline-flex max-w-full">
            <SnowCap variant="pill" />
            <Glass
              aria-live="polite"
              className="inline-flex h-8 max-w-full items-center overflow-hidden rounded-full px-3.5 text-xs font-medium tracking-wide text-(--glass-text) transition-[width,color] duration-240 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
              interactive
              onPointerDown={(event) => event.stopPropagation()}
              style={indicatorWidth !== null ? { width: `${indicatorWidth}px` } : undefined}
            >
              <span className="flex w-full min-w-0 items-center">
                <span className="inline-flex shrink-0 items-center" ref={indicatorPrefixRef}>
                  <span className="tabular-nums" style={{ color: 'var(--glass-text-muted)' }}>
                    {activeAlbum.releaseDate}
                  </span>
                  <span className="mx-1.5" style={{ color: 'var(--glass-text-sep)' }}>
                    ·
                  </span>
                </span>
                <span className="truncate" ref={indicatorTitleRef}>
                  {activeAlbum.title}
                </span>
              </span>
            </Glass>
          </div>
        </div>
      ) : null}
    </main>
  )
}
