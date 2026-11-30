import { useRouterState } from '@tanstack/react-router'
import { useEffect, useState, useSyncExternalStore } from 'react'

import { VinylSleeveBox } from '#/components/VinylSleeve'
import {
  cancelAlbumTransition,
  finishAlbumTransition,
  getActiveAlbumTransition,
  subscribeAlbumTransition,
  type Sleeve3DPose,
} from '#/lib/albumTransition'

function lerp(start: number, end: number, t: number): number {
  return start + (end - start) * t
}

/** Smooth cubic-bezier(0.22, 1, 0.36, 1)-like ease-out curve. */
function easeOutQuintic(t: number): number {
  return 1 - (1 - t) ** 4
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
  const [progressState, setProgressState] = useState<{ id: number; value: number }>({
    id: 0,
    value: 0,
  })

  const transitionId = transition?.id ?? null
  const hasEndPose = transition !== null && transition.endPose !== null
  const transitionDirection = transition?.direction ?? null
  const transitionSlug = transition?.album.slug ?? null
  const transitionDurationMs = transition?.durationMs ?? DEFAULT_TRANSITION_DURATION_MS
  const progress =
    transitionId !== null && progressState.id === transitionId ? progressState.value : 0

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

  useEffect(() => {
    if (transitionId === null || !hasEndPose) {
      return
    }

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion) {
      finishAlbumTransition(transitionId)
      return
    }

    let rafId = 0
    const startTime = performance.now()

    const tick = (now: number) => {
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
  }, [hasEndPose, transitionDurationMs, transitionId])

  if (!transition) {
    return null
  }

  const pose = transition.endPose
    ? interpolatePose(transition.startPose, transition.endPose, progress)
    : transition.startPose
  const halfSize = pose.size / 2
  const overlayOpacity = transition.fadeOut ? Math.max(0, 1 - progress * 1.15) : 1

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
            size={pose.size}
            tiltX={0}
            tiltY={0}
          />
        </div>
      </div>
    </div>
  )
}
