import {
  memo,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'

export interface VinylTonearmProps {
  /** Whether the tonearm is actively playing on the vinyl grooves. */
  isEngaged: boolean
  /** When true (bare platter with no record), clicking does nothing and dragging retracts after a brief pause. */
  isEmptyPlatter?: boolean
  /** Playback progress in [0, 1] for subtle groove tracking. */
  progress: number
  onToggle: () => void
  /** Called when the user drags the tonearm across the grooves (progress in [0, 1]). */
  onSeekProgress: (progress: number) => void
  /** Called when the user drags the tonearm back to the vertical rest zone. */
  onPark?: () => void
  /** Reports whether the tonearm is currently being dragged outside the vinyl grooves. */
  onDragZoneChange?: (isParkedWhileDragging: boolean | null) => void
  className?: string
}

const REST_ANGLE_DEG = 0
const GROOVE_START_DEG = 7
const GROOVE_END_DEG = 26
const PARK_THRESHOLD_DEG = 4
const EMPTY_RETRACT_PAUSE_MS = 280

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Recessed tonearm plinth base rendered UNDERNEATH the vinyl disc, matching
 * physical turntable layering so the record rim sits above the recessed deck mount.
 */
export const VinylTonearmBase = memo(function VinylTonearmBase({
  className = '',
}: {
  className?: string
}) {
  const plinthGradientId = useId()
  return (
    <div aria-hidden="true" className={`pointer-events-none ${className}`}>
      <svg className="h-full w-full overflow-visible" fill="none" viewBox="0 0 140 340">
        <defs>
          <radialGradient cx="50%" cy="46%" id={plinthGradientId} r="62%">
            <stop offset="0%" stopColor="rgba(255,255,255,0.14)" />
            <stop offset="65%" stopColor="rgba(255,255,255,0.03)" />
            <stop offset="100%" stopColor="rgba(0,0,0,0.12)" />
          </radialGradient>
        </defs>
        <rect
          fill={`url(#${plinthGradientId})`}
          height="84"
          rx="28"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="1"
          width="56"
          x="60"
          y="10"
        />
      </svg>
    </div>
  )
})

export const VinylTonearm = memo(function VinylTonearm({
  isEngaged,
  isEmptyPlatter = false,
  progress,
  onToggle,
  onSeekProgress,
  onPark,
  onDragZoneChange,
  className = '',
}: VinylTonearmProps) {
  const rodGradientId = useId()
  const gimbalGradientId = useId()
  const containerRef = useRef<HTMLDivElement>(null)
  const retractTimerRef = useRef<number | null>(null)
  const dragRef = useRef<{
    pointerId: number | null
    startX: number
    startY: number
    moved: boolean
    lastAngle: number
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    moved: false,
    lastAngle: REST_ANGLE_DEG,
  })
  const [dragAngle, setDragAngle] = useState<number | null>(null)
  const [heldAngle, setHeldAngle] = useState<number | null>(null)

  const clearRetractTimer = () => {
    if (retractTimerRef.current !== null) {
      window.clearTimeout(retractTimerRef.current)
      retractTimerRef.current = null
    }
  }

  useEffect(() => {
    if (!isEmptyPlatter) {
      clearRetractTimer()
      setHeldAngle(null)
    }
  }, [isEmptyPlatter])

  useEffect(() => {
    return () => {
      clearRetractTimer()
    }
  }, [])

  const clampedProgress = clamp(progress, 0, 1)
  const playbackAngleDeg = isEngaged
    ? GROOVE_START_DEG + clampedProgress * (GROOVE_END_DEG - GROOVE_START_DEG)
    : REST_ANGLE_DEG
  const displayAngleDeg = dragAngle ?? heldAngle ?? playbackAngleDeg

  const computeAngleFromPointer = (clientX: number, clientY: number): number => {
    const el = containerRef.current
    if (!el) {
      return displayAngleDeg
    }
    const rect = el.getBoundingClientRect()
    // Pivot sits at (88, 38) inside viewBox 140x340 — concentric with the top semicircle of the capsule plinth
    const pivotX = rect.left + rect.width * (88 / 140)
    const pivotY = rect.top + rect.height * (38 / 340)
    const dx = clientX - pivotX
    const dy = Math.max(12, clientY - pivotY)
    const rawDeg = (Math.atan2(-dx, dy) * 180) / Math.PI
    return clamp(rawDeg, REST_ANGLE_DEG, GROOVE_END_DEG + 2)
  }

  const handlePointerDown = (event: ReactPointerEvent<SVGGElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    clearRetractTimer()
    setHeldAngle(null)
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      lastAngle: displayAngleDeg,
    }
  }

  const handlePointerMove = (event: ReactPointerEvent<SVGGElement>) => {
    const state = dragRef.current
    if (state.pointerId !== event.pointerId) {
      return
    }
    const dist = Math.hypot(event.clientX - state.startX, event.clientY - state.startY)
    if (dist >= 5) {
      state.moved = true
    }
    if (!state.moved) {
      return
    }
    const nextAngle = computeAngleFromPointer(event.clientX, event.clientY)
    state.lastAngle = nextAngle
    setDragAngle(nextAngle)
    onDragZoneChange?.(nextAngle < PARK_THRESHOLD_DEG)
  }

  const handlePointerUpOrCancel = (event: ReactPointerEvent<SVGGElement>) => {
    const state = dragRef.current
    if (state.pointerId !== event.pointerId) {
      return
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    state.pointerId = null
    setDragAngle(null)
    onDragZoneChange?.(null)

    if (isEmptyPlatter) {
      if (!state.moved || state.lastAngle < PARK_THRESHOLD_DEG) {
        return
      }
      // Pause briefly over the bare platter before automatically retracting to rest
      setHeldAngle(state.lastAngle)
      clearRetractTimer()
      retractTimerRef.current = window.setTimeout(() => {
        retractTimerRef.current = null
        setHeldAngle(null)
      }, EMPTY_RETRACT_PAUSE_MS)
      return
    }

    if (!state.moved) {
      onToggle()
      return
    }

    if (state.lastAngle < PARK_THRESHOLD_DEG) {
      onPark?.()
      return
    }

    const nextProgress = clamp(
      (state.lastAngle - GROOVE_START_DEG) / (GROOVE_END_DEG - GROOVE_START_DEG),
      0,
      1
    )
    onSeekProgress(nextProgress)
  }

  return (
    <div className={`pointer-events-none relative select-none ${className}`} ref={containerRef}>
      <svg
        className="pointer-events-none h-full w-full overflow-visible drop-shadow-[0_14px_22px_rgba(0,0,0,0.34)]"
        fill="none"
        viewBox="0 0 140 340"
      >
        <defs>
          <linearGradient id={rodGradientId} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0%" stopColor="#9fa4ae" />
            <stop offset="40%" stopColor="#eef0f4" />
            <stop offset="72%" stopColor="#c5cad3" />
            <stop offset="100%" stopColor="#6f747e" />
          </linearGradient>
          <linearGradient id={gimbalGradientId} x1="0" x2="1" y1="0" y2="1">
            <stop offset="0%" stopColor="rgba(255,255,255,0.14)" />
            <stop offset="55%" stopColor="rgba(255,255,255,0.03)" />
            <stop offset="100%" stopColor="rgba(0,0,0,0.1)" />
          </linearGradient>
        </defs>

        {/* Rotating tonearm assembly anchored at pivot (88, 38) */}
        <g
          style={{
            transformOrigin: '88px 38px',
            transform: `rotate(${displayAngleDeg.toFixed(2)}deg)`,
            transition:
              dragAngle !== null ? 'none' : 'transform 520ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {/* Independent circular gimbal ring concentric with the outer capsule's top arc */}
          <circle
            cx="88"
            cy="38"
            fill={`url(#${gimbalGradientId})`}
            r="22"
            stroke="rgba(255,255,255,0.2)"
            strokeWidth="1"
          />
          <circle cx="88" cy="38" fill="none" r="15" stroke="rgba(0,0,0,0.11)" strokeWidth="0.75" />

          {/* Counterweight & pivot block */}
          <rect fill="#1a1c20" height="32" rx="4" width="22" x="77" y="19" />
          <rect fill="#2a2d33" height="8" rx="2" width="14" x="81" y="14" />
          <rect fill="#14161a" height="14" rx="2" width="10" x="83" y="48" />

          {/* Metallic straight tonearm rod */}
          <rect fill={`url(#${rodGradientId})`} height="212" rx="3.5" width="7" x="84.5" y="58" />

          {/* Interactive headshell collar, angled cartridge & tight drag target */}
          <g
            aria-label={
              isEmptyPlatter
                ? '唱机尚未放置唱片'
                : isEngaged
                  ? '点击或拖动唱针头调节播放进度'
                  : '点击或拖动唱针头到唱片开始播放'
            }
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={Math.round(clampedProgress * 100)}
            className={`pointer-events-auto touch-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white/80 ${
              dragAngle !== null ? 'cursor-grabbing' : 'cursor-grab'
            }`}
            onKeyDown={(event) => {
              if (isEmptyPlatter) {
                return
              }
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onToggle()
              }
            }}
            onPointerCancel={handlePointerUpOrCancel}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUpOrCancel}
            role="slider"
            tabIndex={0}
            transform="translate(88, 268) rotate(22)"
          >
            {/* Tight invisible drag hit area hugging the headshell & finger lift */}
            <rect fill="transparent" height="66" rx="14" width="48" x="-18" y="-12" />
            <rect fill="#181a1e" height="14" rx="2" width="11" x="-5.5" y="-4" />
            <rect fill="#111316" height="36" rx="4" width="18" x="-9" y="8" />
            {/* Finger lift lever */}
            <rect fill="#23262c" height="3.5" rx="1.75" width="16" x="7" y="24" />
            {/* Stylus tip indicator */}
            <circle cx="0" cy="40" fill="#d9dde4" r="1.8" />
          </g>
        </g>
      </svg>
    </div>
  )
})
