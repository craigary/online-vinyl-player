import { memo } from 'react'

import type { Album, Track } from '#/lib/catalog'

export interface VinylDiscProps {
  album: Album
  artistName: string
  track: Track | null
  coverUrl: string | null
  isPlaying: boolean
  /** 'paper' for landscape (classic printed label), 'cover' for portrait (circular album cover). */
  labelStyle: 'paper' | 'cover'
  className?: string
}

export const VinylDisc = memo(function VinylDisc({
  album,
  artistName,
  track,
  coverUrl,
  isPlaying,
  labelStyle,
  className = '',
}: VinylDiscProps) {
  const discColor = album.vinyl.discColor || '#141414'
  const labelBg = album.theme.accent || album.theme.dominant
  const labelText = album.theme.isDark ? 'rgba(255, 255, 255, 0.94)' : 'rgba(18, 18, 22, 0.92)'
  const labelMuted = album.theme.isDark ? 'rgba(255, 255, 255, 0.65)' : 'rgba(18, 18, 22, 0.6)'

  return (
    <div
      className={`relative aspect-square rounded-full select-none ${className}`}
      style={{
        boxShadow:
          '0 24px 60px rgba(0, 0, 0, 0.34), 0 6px 18px rgba(0, 0, 0, 0.2), inset 0 0 0 1px rgba(255, 255, 255, 0.14)',
      }}
    >
      {/* Spinning vinyl grooves + center label */}
      <div
        className="vinyl-spin-layer relative h-full w-full overflow-hidden rounded-full"
        style={{
          animationPlayState: isPlaying ? 'running' : 'paused',
          backgroundColor: discColor,
          backgroundImage: `
            radial-gradient(circle at center, transparent 32%, rgba(255, 255, 255, 0.04) 32.5%, transparent 33.2%),
            repeating-radial-gradient(
              circle at center,
              rgba(255, 255, 255, 0.045) 0px,
              rgba(255, 255, 255, 0.045) 1px,
              transparent 1px,
              transparent 3.5px
            )
          `,
        }}
      >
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
              <span className="relative max-w-full truncate text-[11px] font-semibold tracking-tight">
                {track?.title ?? album.title}
              </span>
            </div>
          )}
        </div>

        {/* Metallic spindle hole */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-1/2 h-[5.2%] w-[5.2%] -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{
            background: 'radial-gradient(circle at 35% 35%, #d6d8dd, #5b5e66 58%, #1e2024 100%)',
            boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.65), 0 0 0 1px rgba(255,255,255,0.22)',
          }}
        />
      </div>

      {/* Stationary conical specular light sheen (doesn't rotate with disc) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-full"
        style={{
          background: `conic-gradient(
            from 25deg,
            rgba(255, 255, 255, 0) 0deg,
            rgba(255, 255, 255, 0.16) 28deg,
            rgba(255, 255, 255, 0.03) 62deg,
            rgba(255, 255, 255, 0) 125deg,
            rgba(255, 255, 255, 0.13) 202deg,
            rgba(255, 255, 255, 0.02) 242deg,
            rgba(255, 255, 255, 0) 360deg
          )`,
          mixBlendMode: 'screen',
        }}
      />
    </div>
  )
})
