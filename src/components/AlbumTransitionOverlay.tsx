import { useRouterState } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'

import { VinylSleeveBox } from '#/components/VinylSleeve'
import {
  attachCoverCanvasBridge,
  cancelAlbumTransition,
  finishAlbumTransition,
  getActiveAlbumTransition,
  subscribeAlbumTransition,
  type AlbumTransitionState,
  type Sleeve3DPose,
} from '#/lib/albumTransition'
import { getMediaUrl, getOptimizedCoverUrl, isOptimizedCoverUnavailable } from '#/lib/catalog'

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

function lerp(start: number, end: number, t: number): number {
  return start + (end - start) * t
}

/** Smooth cubic-bezier(0.22, 1, 0.36, 1)-like ease-out curve. */
function easeOutQuintic(t: number): number {
  return 1 - (1 - t) ** 4
}

function isFlatPose(pose: Sleeve3DPose): boolean {
  return (
    Math.abs(pose.rotateX) < 0.01 &&
    Math.abs(pose.rotateY) < 0.01 &&
    Math.abs(pose.stageTiltX) < 0.01 &&
    Math.abs(pose.stageTiltY) < 0.01 &&
    pose.shadeStrength < 0.01
  )
}

function isFlat2DTransition(transition: AlbumTransitionState | null): boolean {
  if (!transition || transition.direction === 'to-home') {
    return false
  }
  return (
    isFlatPose(transition.startPose) &&
    (transition.endPose === null || isFlatPose(transition.endPose))
  )
}

function interpolatePose(start: Sleeve3DPose, end: Sleeve3DPose, t: number): Sleeve3DPose {
  return {
    centerX: lerp(start.centerX, end.centerX, t),
    centerY: lerp(start.centerY, end.centerY, t),
    centerZ: lerp(start.centerZ, end.centerZ, t),
    size: lerp(start.size, end.size, t),
    depth: lerp(start.depth, end.depth, t),
    rotateX: lerp(start.rotateX, end.rotateX, t),
    rotateY: lerp(start.rotateY, end.rotateY, t),
    rotateZ: lerp(start.rotateZ, end.rotateZ, t),
    stageTiltX: lerp(start.stageTiltX, end.stageTiltX, t),
    stageTiltY: lerp(start.stageTiltY, end.stageTiltY, t),
    borderRadius: lerp(start.borderRadius, end.borderRadius, t),
    shadeStrength: lerp(start.shadeStrength, end.shadeStrength, t),
    shadowStrength: lerp(start.shadowStrength, end.shadowStrength, t),
  }
}

const DEFAULT_TRANSITION_DURATION_MS = 480

export function AlbumTransitionOverlay() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const transition = useSyncExternalStore(
    subscribeAlbumTransition,
    getActiveAlbumTransition,
    () => null
  )
  const flatCoverRef = useRef<HTMLDivElement>(null)
  const [handoffId, setHandoffId] = useState<number | null>(null)
  const [progressState, setProgressState] = useState<{ id: number; value: number }>({
    id: 0,
    value: 0,
  })

  const transitionId = transition?.id ?? null
  const startPose = transition?.startPose ?? null
  const endPose = transition?.endPose ?? null
  const hasEndPose = endPose !== null
  const transitionDirection = transition?.direction ?? null
  const transitionSlug = transition?.album.slug ?? null
  const transitionOrientation = transition?.orientation ?? 'landscape'
  const transitionViewportWidth = transition?.viewport.width ?? 0
  const transitionViewportHeight = transition?.viewport.height ?? 0
  const transitionFadeOut = Boolean(transition?.fadeOut)
  const transitionCoverCanvas = transition?.coverCanvas ?? null
  const transitionDurationMs = transition?.durationMs ?? DEFAULT_TRANSITION_DURATION_MS
  const isFlat2D = isFlat2DTransition(transition)
  const progress =
    transitionId !== null && progressState.id === transitionId ? progressState.value : 0

  useIsomorphicLayoutEffect(() => {
    if (!isFlat2D || !transitionCoverCanvas || !flatCoverRef.current) {
      return
    }
    return attachCoverCanvasBridge(flatCoverRef.current, transitionCoverCanvas)
  }, [isFlat2D, transitionCoverCanvas, transitionId])

  // Cancel cleanly only if the user actually leaves the destination route mid-flight
  useEffect(() => {
    if (transitionId === null || !hasEndPose || !transitionDirection || !transitionSlug) {
      return
    }
    const decodedPath = (() => {
      try {
        return decodeURIComponent(pathname)
      } catch {
        return pathname
      }
    })()
    const matchesTarget =
      transitionDirection === 'to-home'
        ? decodedPath === '/'
        : transitionDirection === 'to-player-match' || transitionDirection === 'to-player-exit'
          ? decodedPath === '/player'
          : decodedPath === `/album/${transitionSlug}`
    if (!matchesTarget) {
      cancelAlbumTransition()
    }
  }, [hasEndPose, pathname, transitionDirection, transitionId, transitionSlug])

  // Pure 2D compositor-driven WAAPI transition for flat jacket moves (/player <-> /album)
  useIsomorphicLayoutEffect(() => {
    if (!isFlat2D || transitionId === null || !startPose || !endPose) {
      return
    }
    const el = flatCoverRef.current
    if (!el) {
      return
    }
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion || typeof el.animate !== 'function') {
      finishAlbumTransition(transitionId)
      return
    }

    const startSize = startPose.size
    const halfStartSize = startSize / 2
    const startRot =
      transitionOrientation === 'portrait' ? startPose.rotateZ + 90 : startPose.rotateZ
    const endRot = transitionOrientation === 'portrait' ? endPose.rotateZ + 90 : endPose.rotateZ
    const endScale = startSize > 0 ? endPose.size / startSize : 1

    const startTx = startPose.centerX + transitionViewportWidth / 2 - halfStartSize
    const startTy = startPose.centerY + transitionViewportHeight / 2 - halfStartSize
    const endTx = endPose.centerX + transitionViewportWidth / 2 - halfStartSize
    const endTy = endPose.centerY + transitionViewportHeight / 2 - halfStartSize

    const fromTransform = `translate3d(${startTx.toFixed(2)}px, ${startTy.toFixed(2)}px, 0) rotate(${startRot.toFixed(2)}deg) scale(1)`
    const toTransform = `translate3d(${endTx.toFixed(2)}px, ${endTy.toFixed(2)}px, 0) rotate(${endRot.toFixed(2)}deg) scale(${endScale.toFixed(5)})`
    const finalOpacity = transitionFadeOut ? '0' : '1'

    const animation = el.animate(
      [
        { transform: fromTransform, opacity: 1 },
        { transform: toTransform, opacity: transitionFadeOut ? 0 : 1 },
      ],
      {
        duration: transitionDurationMs,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards',
      }
    )

    let cancelled = false
    void animation.finished
      .then(() => {
        if (cancelled) {
          return
        }
        el.style.transform = toTransform
        el.style.opacity = finalOpacity
        animation.cancel()
        setHandoffId(transitionId)
        finishAlbumTransition(transitionId)
      })
      .catch(() => {
        // Animation was cancelled mid-flight
      })

    return () => {
      cancelled = true
      animation.cancel()
    }
  }, [
    endPose,
    isFlat2D,
    startPose,
    transitionDurationMs,
    transitionFadeOut,
    transitionId,
    transitionOrientation,
    transitionViewportHeight,
    transitionViewportWidth,
  ])

  // 3D shelf-to-detail / detail-to-shelf transition via rAF
  useEffect(() => {
    if (isFlat2D || transitionId === null || !hasEndPose) {
      return
    }

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion) {
      finishAlbumTransition(transitionId)
      return
    }

    let rafId = 0
    let startTime: number | null = null

    const tick = (now: number) => {
      if (startTime === null) {
        startTime = now
      }
      const elapsed = now - startTime
      const rawT = Math.min(1, elapsed / transitionDurationMs)
      setProgressState({ id: transitionId, value: easeOutQuintic(rawT) })

      if (rawT < 1) {
        rafId = window.requestAnimationFrame(tick)
      } else {
        finishAlbumTransition(transitionId)
      }
    }

    rafId = window.requestAnimationFrame(tick)
    return () => {
      window.cancelAnimationFrame(rafId)
    }
  }, [hasEndPose, isFlat2D, transitionDurationMs, transitionId])

  if (!transition) {
    return null
  }

  if (isFlat2D) {
    const startSize = transition.startPose.size
    const halfStartSize = startSize / 2
    const startRot =
      transition.orientation === 'portrait'
        ? transition.startPose.rotateZ + 90
        : transition.startPose.rotateZ
    const startTx = transition.startPose.centerX + transition.viewport.width / 2 - halfStartSize
    const startTy = transition.startPose.centerY + transition.viewport.height / 2 - halfStartSize
    const initialTransform = `translate3d(${startTx.toFixed(2)}px, ${startTy.toFixed(2)}px, 0) rotate(${startRot.toFixed(2)}deg) scale(1)`

    const isHandingOff = handoffId === transition.id && transition.endPose !== null
    let currentTransform = initialTransform
    let currentOpacity = 1
    if (isHandingOff && transition.endPose) {
      const endRot =
        transition.orientation === 'portrait'
          ? transition.endPose.rotateZ + 90
          : transition.endPose.rotateZ
      const endScale = startSize > 0 ? transition.endPose.size / startSize : 1
      const endTx = transition.endPose.centerX + transition.viewport.width / 2 - halfStartSize
      const endTy = transition.endPose.centerY + transition.viewport.height / 2 - halfStartSize
      currentTransform = `translate3d(${endTx.toFixed(2)}px, ${endTy.toFixed(2)}px, 0) rotate(${endRot.toFixed(2)}deg) scale(${endScale.toFixed(5)})`
      currentOpacity = transition.fadeOut ? 0 : 1
    }

    const flatCoverUrl =
      transition.coverUrl ??
      (isOptimizedCoverUnavailable() ? null : getOptimizedCoverUrl(transition.album.cover.key)) ??
      getMediaUrl(transition.album.cover.key)
    const flatShadow =
      transition.direction === 'to-album'
        ? '0 28px 72px rgba(0, 0, 0, 0.32)'
        : '0 24px 60px rgba(0, 0, 0, 0.28)'

    return (
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-50 overflow-hidden">
        <div
          className="absolute top-0 left-0 overflow-hidden will-change-transform"
          ref={flatCoverRef}
          style={{
            width: startSize,
            height: startSize,
            borderRadius: `${transition.startPose.borderRadius}px`,
            backgroundColor: transition.album.theme.dominant,
            boxShadow: isHandingOff ? 'none' : flatShadow,
            opacity: currentOpacity,
            transform: currentTransform,
          }}
        >
          {flatCoverUrl ? (
            <img
              alt=""
              className="h-full w-full object-cover"
              decoding="sync"
              draggable={false}
              fetchPriority="high"
              loading="eager"
              src={flatCoverUrl}
            />
          ) : null}
        </div>
      </div>
    )
  }

  const pose = transition.endPose
    ? interpolatePose(transition.startPose, transition.endPose, progress)
    : transition.startPose
  const halfSize = pose.size / 2
  const overlayOpacity = transition.fadeOut ? Math.max(0, 1 - progress * 1.15) : 1
  const shadowVariant =
    transition.shadowVariant ??
    (transition.direction === 'to-player-match' || transition.direction === 'to-player-exit'
      ? 'player'
      : 'detail')

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50 overflow-hidden"
      style={{
        perspective: `${transition.perspective}px`,
        perspectiveOrigin: '50% 50%',
        opacity: overlayOpacity,
      }}
    >
      <div
        className="absolute top-1/2 left-1/2"
        style={{
          width: 0,
          height: 0,
          transformStyle: 'preserve-3d',
          transform: `rotateX(${pose.stageTiltX.toFixed(2)}deg) rotateY(${pose.stageTiltY.toFixed(2)}deg)`,
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: pose.size,
            height: pose.size,
            transformStyle: 'preserve-3d',
            transform: `translate3d(${(pose.centerX - halfSize).toFixed(2)}px, ${(pose.centerY - halfSize).toFixed(2)}px, ${pose.centerZ.toFixed(2)}px) rotateX(${pose.rotateX.toFixed(2)}deg) rotateY(${pose.rotateY.toFixed(2)}deg) rotateZ(${pose.rotateZ.toFixed(2)}deg)`,
          }}
        >
          <VinylSleeveBox
            album={transition.album}
            artistName={transition.artistName}
            borderRadius={pose.borderRadius}
            depth={pose.depth}
            distance={transition.distance}
            isPriorityImage
            opacity={1}
            orientation={transition.orientation}
            shadeStrength={pose.shadeStrength}
            shadowRotateZ={pose.rotateZ}
            shadowStrength={progress >= 1 ? 0 : pose.shadowStrength}
            shadowVariant={shadowVariant}
            size={pose.size}
            tiltX={0}
            tiltY={0}
          />
        </div>
      </div>
    </div>
  )
}
