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
              rgba(255, 255, 255, 0.14) 24deg,
              rgba(255, 255, 255, 0.03) 56deg,
              rgba(255, 255, 255, 0) 128deg,
              rgba(255, 255, 255, 0.12) 198deg,
              rgba(255, 255, 255, 0.02) 236deg,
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

      {/* Soft stationary ambient light sheen for 3D depth */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-full"
        style={{
          background: `conic-gradient(
            from 32deg,
            rgba(255, 255, 255, 0) 0deg,
            rgba(255, 255, 255, 0.07) 30deg,
            rgba(255, 255, 255, 0) 75deg,
            rgba(255, 255, 255, 0) 190deg,
            rgba(255, 255, 255, 0.05) 220deg,
            rgba(255, 255, 255, 0) 270deg
          )`,
          mixBlendMode: 'screen',
        }}
      />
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
