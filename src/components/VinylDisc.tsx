import { memo } from 'react'

import type { Album, Track } from '#/lib/catalog'

export interface VinylDiscProps {
  album: Album
  artistName: string
  track: Track | null
  coverUrl: string | null
  isPlaying: boolean
  /** 'cover' for circular album cover label, 'paper' for classic printed label fallback. */
  labelStyle: 'paper' | 'cover'
  onTogglePlay?: () => void
  className?: string
}

export const VinylDisc = memo(function VinylDisc({
  album,
  artistName,
  track,
  coverUrl,
  isPlaying,
  labelStyle,
  onTogglePlay,
  className = '',
}: VinylDiscProps) {
  const discColor = album.vinyl.discColor || '#141414'
  const labelBg = album.theme.accent || album.theme.dominant
  const labelText = album.theme.isDark ? 'rgba(255, 255, 255, 0.94)' : 'rgba(18, 18, 22, 0.92)'
  const labelMuted = album.theme.isDark ? 'rgba(255, 255, 255, 0.65)' : 'rgba(18, 18, 22, 0.6)'

  const innerContent = (
    <>
      {/* Spinning vinyl grooves + rotating groove sheen + center label */}
      <div
        className="vinyl-spin-layer relative h-full w-full overflow-hidden rounded-full"
        style={{
          animationPlayState: isPlaying ? 'running' : 'paused',
          backgroundColor: discColor,
          backgroundImage: `
            radial-gradient(circle at center, transparent 32%, rgba(255, 255, 255, 0.04) 32.5%, transparent 33.2%),
            repeating-radial-gradient(
              circle at center,
              rgba(255, 255, 255, 0.048) 0px,
              rgba(255, 255, 255, 0.048) 1px,
              transparent 1px,
              transparent 3.5px
            )
          `,
        }}
      >
        {/* Rotating conical groove sheen so rotation is unmistakably alive on dark black vinyl */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-full"
          style={{
            background: `conic-gradient(
              from 18deg,
              rgba(255, 255, 255, 0) 0deg,
              rgba(255, 255, 255, 0.09) 24deg,
              rgba(255, 255, 255, 0.02) 56deg,
              rgba(255, 255, 255, 0) 128deg,
              rgba(255, 255, 255, 0.07) 198deg,
              rgba(255, 255, 255, 0.015) 236deg,
              rgba(255, 255, 255, 0) 360deg
            )`,
            mixBlendMode: 'screen',
          }}
        />

        {/* Subtle outer bevel & lead-in ring */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-full"
          style={{
            boxShadow:
              'inset 0 0 0 2px rgba(255, 255, 255, 0.09), inset 0 0 0 7px rgba(0, 0, 0, 0.22)',
          }}
        />

        {/* Run-out groove band near label */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-[26%] rounded-full"
          style={{
            border: '1px solid rgba(255, 255, 255, 0.07)',
          }}
        />

        {/* Center label */}
        <div
          className="absolute inset-[29.5%] overflow-hidden rounded-full"
          style={{
            backgroundColor: labelBg,
            boxShadow: '0 0 0 1.5px rgba(0, 0, 0, 0.35), inset 0 0 0 1px rgba(255, 255, 255, 0.22)',
          }}
        >
          {labelStyle === 'cover' && coverUrl ? (
            <img
              alt={`${album.title} 唱片圆标`}
              className="h-full w-full object-cover"
              draggable={false}
              src={coverUrl}
            />
          ) : (
            <div
              className="relative flex h-full w-full flex-col items-center justify-between px-[12%] py-[14%] text-center"
              style={{
                background: `radial-gradient(circle at 35% 30%, ${album.theme.accent}, ${album.theme.dominant} 85%)`,
                color: labelText,
              }}
            >
              {/* Fine outer printed ring */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-[6%] rounded-full"
                style={{
                  border: `1px solid ${album.theme.isDark ? 'rgba(255,255,255,0.28)' : 'rgba(18,18,22,0.28)'}`,
                }}
              />
              <span
                className="relative max-w-full truncate text-[9px] font-medium tracking-wider uppercase"
                style={{ color: labelMuted }}
              >
                {artistName}
              </span>
              <span className="relative max-w-full truncate text-[11px] font-medium tracking-tight">
                {track?.title ?? album.title}
              </span>
            </div>
          )}
        </div>

        {/* Metallic spindle hole (true 7.24mm / 300mm ≈ 2.4% scale) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-1/2 h-[2.4%] w-[2.4%] -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{
            background:
              'radial-gradient(circle at 35% 32%, #f4f5f7 0%, #c6cbd3 42%, #767c86 78%, #343840 100%)',
            boxShadow:
              '0 0 0 1px rgba(0, 0, 0, 0.55), 0 0 0 2px rgba(255, 255, 255, 0.14), inset 0 0.5px 1px rgba(255, 255, 255, 0.8)',
          }}
        />
      </div>

      {/* Stationary ambient + tilt-reactive specular light sheen (stays anchored to room light while disc spins) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-full"
      >
        {/* Anisotropic conical groove sheen that rotates as the phone tilts or cursor moves */}
        <div
          className="absolute inset-0 rounded-full will-change-transform"
          style={{
            transform: 'rotate(var(--vinyl-sheen-rot, 0deg))',
            background: `conic-gradient(
              from 32deg,
              rgba(255, 255, 255, 0) 0deg,
              rgba(255, 255, 255, 0.08) 12deg,
              rgba(255, 255, 255, 0.24) 24deg,
              rgba(255, 255, 255, 0.07) 38deg,
              rgba(255, 255, 255, 0) 56deg,
              rgba(255, 255, 255, 0) 184deg,
              rgba(255, 255, 255, 0.06) 196deg,
              rgba(255, 255, 255, 0.18) 208deg,
              rgba(255, 255, 255, 0.05) 222deg,
              rgba(255, 255, 255, 0) 242deg
            )`,
            mixBlendMode: 'screen',
          }}
        />
        {/* Soft directional highlight drifting across vinyl grooves & center label */}
        <div
          className="absolute inset-[-45%] will-change-transform"
          style={{
            transform: 'translate3d(var(--vinyl-light-x, 0%), var(--vinyl-light-y, 0%), 0)',
            background:
              'radial-gradient(circle closest-side at 42% 37%, rgba(255, 255, 255, 0.18) 0%, rgba(255, 255, 255, 0.06) 55%, transparent 100%)',
            mixBlendMode: 'screen',
          }}
        />
      </div>
    </>
  )

  const containerStyle = {
    boxShadow:
      '0 24px 60px rgba(0, 0, 0, 0.34), 0 6px 18px rgba(0, 0, 0, 0.2), inset 0 0 0 1px rgba(255, 255, 255, 0.14)',
  }

  if (onTogglePlay) {
    return (
      <button
        aria-label={isPlaying ? '暂停黑胶播放' : '点击黑胶开始播放'}
        className={`relative block aspect-square cursor-pointer rounded-full border-0 bg-transparent p-0 select-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white/80 ${className}`}
        onClick={onTogglePlay}
        style={containerStyle}
        type="button"
      >
        {innerContent}
      </button>
    )
  }

  return (
    <div
      className={`relative aspect-square rounded-full select-none ${className}`}
      style={containerStyle}
    >
      {innerContent}
    </div>
  )
})

/**
 * Bare matte white turntable platter / slipmat with recessed label well and
 * exposed metallic spindle, shown when /player opens with no record mounted.
 */
export const VinylPlatter = memo(function VinylPlatter({ className = '' }: { className?: string }) {
  return (
    <div
      aria-label="未放置唱片的空白唱盘"
      className={`relative aspect-square rounded-full select-none ${className}`}
      role="img"
      style={{
        background: 'radial-gradient(circle at 36% 30%, #f9f9f7 0%, #f1f1ee 58%, #e4e4e0 100%)',
        boxShadow:
          '0 24px 60px rgba(0, 0, 0, 0.42), 0 6px 18px rgba(0, 0, 0, 0.24), inset 0 1px 1px rgba(255, 255, 255, 0.92), inset 0 -2px 5px rgba(0, 0, 0, 0.08)',
      }}
    >
      {/* Subtle outer platter bevel */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-full"
        style={{
          boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.72)',
        }}
      />

      {/* Recessed center label well matching minimalist matte white slipmats */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-[30%] rounded-full"
        style={{
          background: 'radial-gradient(circle at 42% 38%, #f3f3f0 0%, #ebebe7 100%)',
          border: '1px solid rgba(0, 0, 0, 0.08)',
          boxShadow: 'inset 0 1px 3px rgba(0, 0, 0, 0.08), 0 1px 0 rgba(255, 255, 255, 0.75)',
        }}
      />

      {/* Exposed metallic center spindle (true 7.24mm / 300mm ≈ 2.4% scale) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-1/2 h-[2.4%] w-[2.4%] -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{
          background:
            'radial-gradient(circle at 34% 30%, #ffffff 0%, #d4d8df 38%, #828892 74%, #40454e 100%)',
          boxShadow:
            '1px 1.5px 3px rgba(0, 0, 0, 0.34), 0 0 0 0.75px rgba(0, 0, 0, 0.2), inset 0 0.5px 0.75px rgba(255, 255, 255, 0.9)',
        }}
      />

      {/* Soft tilt-reactive matte sheen anchored to room light */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-full"
      >
        <div
          className="absolute inset-[-45%] will-change-transform"
          style={{
            transform: 'translate3d(var(--vinyl-light-x, 0%), var(--vinyl-light-y, 0%), 0)',
            background:
              'radial-gradient(circle closest-side at 40% 35%, rgba(255, 255, 255, 0.32) 0%, rgba(255, 255, 255, 0.08) 58%, transparent 100%)',
          }}
        />
      </div>
    </div>
  )
})
