import { memo } from 'react'

export interface VinylTonearmProps {
  /** Whether the tonearm is actively playing on the vinyl grooves. */
  isEngaged: boolean
  /** Playback progress in [0, 1] for subtle groove tracking. */
  progress: number
  onToggle: () => void
  className?: string
}

export const VinylTonearm = memo(function VinylTonearm({
  isEngaged,
  progress,
  onToggle,
  className = '',
}: VinylTonearmProps) {
  // Rest angle swings arm off the disc; engaged angle tracks gently inward across grooves
  const clampedProgress = Math.max(0, Math.min(1, progress))
  const armAngleDeg = isEngaged ? 2 + clampedProgress * 15 : -24

  return (
    <button
      aria-label={isEngaged ? '抬起唱针暂停播放' : '落下唱针开始播放'}
      aria-pressed={isEngaged}
      className={`group relative cursor-pointer border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white/80 ${className}`}
      onClick={onToggle}
      type="button"
    >
      <svg
        className="h-full w-full overflow-visible drop-shadow-[0_14px_22px_rgba(0,0,0,0.34)]"
        fill="none"
        viewBox="0 0 140 340"
      >
        <defs>
          <linearGradient id="tonearm-rod" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0%" stopColor="#9fa4ae" />
            <stop offset="40%" stopColor="#eef0f4" />
            <stop offset="72%" stopColor="#c5cad3" />
            <stop offset="100%" stopColor="#6f747e" />
          </linearGradient>
          <radialGradient cx="50%" cy="45%" id="tonearm-base" r="55%">
            <stop offset="0%" stopColor="rgba(255,255,255,0.22)" />
            <stop offset="68%" stopColor="rgba(255,255,255,0.06)" />
            <stop offset="100%" stopColor="rgba(0,0,0,0.26)" />
          </radialGradient>
        </defs>

        {/* Subtle circular plinth recess */}
        <rect
          fill="url(#tonearm-base)"
          height="104"
          rx="36"
          stroke="rgba(255,255,255,0.16)"
          strokeWidth="1"
          width="72"
          x="52"
          y="8"
        />

        {/* Rotating tonearm assembly anchored at pivot (88, 52) */}
        <g
          style={{
            transformOrigin: '88px 52px',
            transform: `rotate(${armAngleDeg.toFixed(2)}deg)`,
            transition: 'transform 540ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {/* Counterweight & pivot block */}
          <rect fill="#1a1c20" height="36" rx="4" width="24" x="76" y="24" />
          <rect fill="#2a2d33" height="10" rx="2" width="16" x="80" y="18" />
          <rect fill="#14161a" height="16" rx="2" width="10" x="83" y="56" />

          {/* Metallic straight tonearm rod */}
          <rect fill="url(#tonearm-rod)" height="202" rx="3.5" width="7" x="84.5" y="68" />

          {/* Headshell collar & angled cartridge */}
          <g transform="translate(88, 268) rotate(22)">
            <rect fill="#181a1e" height="14" rx="2" width="11" x="-5.5" y="-4" />
            <rect fill="#111316" height="36" rx="4" width="18" x="-9" y="8" />
            {/* Finger lift lever */}
            <rect fill="#23262c" height="3.5" rx="1.75" width="16" x="7" y="24" />
            {/* Stylus tip indicator */}
            <circle cx="0" cy="40" fill="#d9dde4" r="1.8" />
          </g>
        </g>
      </svg>
    </button>
  )
})
