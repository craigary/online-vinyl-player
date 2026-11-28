import { memo, useEffect, useRef, useState } from 'react'

import {
  getMediaUrl,
  getOptimizedCoverUrl,
  isCoverUrlLoaded,
  isOptimizedCoverUnavailable,
  markCoverUrlLoaded,
  markOptimizedCoverUnavailable,
  type Album,
} from '#/lib/catalog'

export interface VinylSleeveProps {
  album: Album
  artistName: string
  size: number
  depth: number
  orientation: 'landscape' | 'portrait'
  /** Continuous signed distance from center (`index - offset`). */
  distance: number
  /** Tilt contribution from pointer / gyroscope in [-1, 1]. */
  tiltX: number
  tiltY: number
  isCentered: boolean
  isHovered: boolean
  isParted: boolean
  isHeroTransitioning: boolean
  isPriorityImage: boolean
  viewTransitionName?: string
  onSelect: () => void
}

function getSpineTextColor(isDark: boolean): string {
  return isDark ? 'rgba(255, 255, 255, 0.94)' : 'rgba(18, 18, 22, 0.9)'
}

function getSpineMutedColor(isDark: boolean): string {
  return isDark ? 'rgba(255, 255, 255, 0.62)' : 'rgba(18, 18, 22, 0.56)'
}

export const VinylSleeve = memo(function VinylSleeve({
  album,
  artistName,
  size,
  depth,
  orientation,
  distance,
  tiltX,
  tiltY,
  isCentered,
  isHovered,
  isParted,
  isHeroTransitioning,
  isPriorityImage,
  viewTransitionName,
  onSelect,
}: VinylSleeveProps) {
  const imgRef = useRef<HTMLImageElement>(null)
  const [useRawFallback, setUseRawFallback] = useState(() => isOptimizedCoverUnavailable())
  const optimizedCoverUrl = getOptimizedCoverUrl(album.cover.key)
  const rawCoverUrl = getMediaUrl(album.cover.key)
  const coverUrl = useRawFallback ? rawCoverUrl : (optimizedCoverUrl ?? rawCoverUrl)
  const [imgStatus, setImgStatus] = useState<'idle' | 'loaded' | 'error'>(() =>
    isCoverUrlLoaded(coverUrl) ? 'loaded' : 'idle'
  )
  const showImage = coverUrl !== null && imgStatus !== 'error'
  const imageLoaded = showImage && imgStatus === 'loaded'

  // Recover if the SSR <img> already loaded or errored before React hydrated
  useEffect(() => {
    const img = imgRef.current
    if (!img || !img.complete || imgStatus !== 'idle') {
      return
    }
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) {
        return
      }
      if (img.naturalWidth > 0) {
        markCoverUrlLoaded(coverUrl)
        setImgStatus('loaded')
      } else if (
        !useRawFallback &&
        optimizedCoverUrl &&
        rawCoverUrl &&
        optimizedCoverUrl !== rawCoverUrl
      ) {
        markOptimizedCoverUnavailable()
        setUseRawFallback(true)
        setImgStatus(isCoverUrlLoaded(rawCoverUrl) ? 'loaded' : 'idle')
      } else {
        setImgStatus('error')
      }
    })
    return () => {
      cancelled = true
    }
  }, [coverUrl, imgStatus, optimizedCoverUrl, rawCoverUrl, useRawFallback])

  const textColor = getSpineTextColor(album.theme.isDark)
  const mutedColor = getSpineMutedColor(album.theme.isDark)
  const spineHighlight = album.theme.isDark
    ? 'rgba(255, 255, 255, 0.14)'
    : 'rgba(255, 255, 255, 0.45)'
  const spineShadow = album.theme.isDark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(0, 0, 0, 0.16)'

  // Directional face shading based on angle from center
  const absDist = Math.abs(distance)
  const faceShadeOpacity = Math.min(0.28, Math.max(0.03, (1 - Math.min(absDist, 4) / 4) * 0.22))

  // Edge blur for outer sleeves, applied only on 2D leaf faces so preserve-3d never flattens
  const edgeBlur = absDist > 2.85 ? Math.min(5.5, (absDist - 2.85) * 2.1) : 0
  const faceBlurFilter = edgeBlur > 0.15 ? `blur(${edgeBlur.toFixed(2)}px)` : undefined

  // Gloss angle shifts gently with axis-locked parallax tilt & scroll position
  const glossAngle =
    orientation === 'landscape' ? 114 + tiltX * 10 + distance * 5 : 148 + tiltY * 10 + distance * 5
  const glossPosition = 48 + (orientation === 'landscape' ? tiltX : tiltY) * 10

  const spineLabel = (
    <div
      className="flex h-full w-full items-center justify-between gap-2 overflow-hidden px-2.5 select-none"
      style={{
        color: textColor,
        fontSize: Math.max(9, Math.round(depth * 0.62)),
        letterSpacing: '-0.01em',
      }}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          className={`font-album-title truncate leading-none tracking-tight ${
            orientation === 'landscape' ? '-translate-y-[0.06em]' : '-translate-y-[0.12em]'
          }`}
        >
          {album.title}
        </span>
        <span className="shrink-0 text-[0.82em] font-medium" style={{ color: mutedColor }}>
          {artistName}
        </span>
      </div>
      <span className="shrink-0 font-mono text-[0.82em]" style={{ color: mutedColor }}>
        {album.releaseDate}
      </span>
    </div>
  )

  const fallbackCover = (
    <div
      className="relative flex h-full w-full flex-col justify-between overflow-hidden p-5 select-none"
      style={{
        background: `radial-gradient(circle at 28% 24%, ${album.theme.accent}, ${album.theme.dominant} 72%)`,
        color: textColor,
      }}
    >
      {/* Subtle vinyl disc silhouette inside fallback jacket */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-[18%] -bottom-[18%] h-[78%] w-[78%] rounded-full opacity-20"
        style={{
          background:
            'repeating-radial-gradient(circle, rgba(255,255,255,0.22) 0 1px, transparent 1px 6px)',
          border: '1px solid rgba(255,255,255,0.28)',
        }}
      />
      <div className="relative flex items-center justify-between text-xs tracking-widest uppercase">
        <span style={{ color: mutedColor }}>{album.releaseDate}</span>
        <span style={{ color: mutedColor }}>{album.tracks.length} tracks</span>
      </div>
      <div className="relative">
        <p className="text-xs font-medium tracking-wider uppercase" style={{ color: mutedColor }}>
          {artistName}
        </p>
        <h2 className="font-album-title mt-1 line-clamp-3 text-xl leading-tight tracking-tight">
          {album.title}
        </h2>
      </div>
    </div>
  )

  const halfDepth = depth / 2
  const halfSize = size / 2
  const faceOpacity = isParted ? 0 : 1
  // Hide the clicked/returning album's spine during cover-hero View Transitions so no orphan spine lingers
  const spineOpacity = isParted || (isHeroTransitioning && !isCentered) ? 0 : 1
  const faceOpacityTransition = 'opacity 220ms cubic-bezier(0.22, 1, 0.36, 1)'
  const spineOpacityTransition =
    isHeroTransitioning && !isCentered
      ? 'opacity 90ms ease-out'
      : 'opacity 220ms cubic-bezier(0.22, 1, 0.36, 1)'
  const useFrontForTransition = Boolean(viewTransitionName) && !isCentered
  const frontTransitionName = useFrontForTransition ? viewTransitionName : undefined
  const primarySpineName =
    Boolean(viewTransitionName) && isCentered && distance <= 0 ? viewTransitionName : undefined
  const secondarySpineName =
    Boolean(viewTransitionName) && isCentered && distance > 0 ? viewTransitionName : undefined

  return (
    <button
      aria-label={`${album.title} (${album.releaseDate})`}
      className="group relative block cursor-pointer border-0 bg-transparent p-0 text-left focus-visible:outline-2 focus-visible:outline-offset-6 focus-visible:outline-neutral-900"
      onClick={onSelect}
      style={{
        width: size,
        height: size,
        transformStyle: 'preserve-3d',
      }}
      type="button"
    >
      <div
        className="relative h-full w-full"
        style={{
          transformStyle: 'preserve-3d',
          // Landscape lifts upward out of the horizontal crate; portrait pulls outward toward the viewer along the sleeve plane
          transform: isHovered
            ? orientation === 'landscape'
              ? 'translate3d(0, -10px, 0)'
              : `translate3d(0, ${distance <= 0 ? -14 : 14}px, 0)`
            : 'translate3d(0, 0, 0)',
          transition: isHeroTransitioning
            ? undefined
            : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {/* Front album cover */}
        <div
          className="absolute inset-0 overflow-hidden"
          style={{
            transform: `translateZ(${halfDepth}px)`,
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
            boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.18)',
            backgroundColor: album.theme.dominant,
            filter: faceBlurFilter,
            opacity: faceOpacity,
            transition: faceOpacityTransition,
            viewTransitionName: frontTransitionName,
          }}
        >
          <div
            className="relative h-full w-full"
            style={{
              transform: orientation === 'portrait' ? 'rotate(90deg)' : undefined,
              transition: 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          >
            {!imageLoaded ? fallbackCover : null}
            {showImage ? (
              <img
                alt={`${album.title} 专辑封面`}
                className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
                  imageLoaded ? 'opacity-100' : 'opacity-0'
                }`}
                decoding={imageLoaded ? 'sync' : 'async'}
                draggable={false}
                fetchPriority={isPriorityImage ? 'high' : 'auto'}
                loading={isPriorityImage ? 'eager' : 'lazy'}
                onError={() => {
                  if (
                    !useRawFallback &&
                    optimizedCoverUrl &&
                    rawCoverUrl &&
                    optimizedCoverUrl !== rawCoverUrl
                  ) {
                    markOptimizedCoverUnavailable()
                    setUseRawFallback(true)
                    setImgStatus(isCoverUrlLoaded(rawCoverUrl) ? 'loaded' : 'idle')
                  } else {
                    setImgStatus('error')
                  }
                }}
                onLoad={() => {
                  markCoverUrlLoaded(coverUrl)
                  setImgStatus('loaded')
                }}
                ref={imgRef}
                src={coverUrl}
              />
            ) : null}
          </div>

          {/* Directional cardboard shading */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundColor: `rgba(10, 12, 16, ${faceShadeOpacity.toFixed(3)})`,
            }}
          />

          {/* Plastic sleeve diagonal specular sheen */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 mix-blend-screen"
            style={{
              background: `linear-gradient(${glossAngle.toFixed(1)}deg, transparent ${
                glossPosition - 24
              }%, rgba(255,255,255,0.24) ${glossPosition}%, rgba(255,255,255,0.06) ${
                glossPosition + 12
              }%, transparent ${glossPosition + 28}%)`,
            }}
          />

          {/* Subtle cardboard edge highlight */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              boxShadow:
                'inset 1px 0 0 rgba(255,255,255,0.2), inset -1px 0 0 rgba(0,0,0,0.16), inset 0 1px 0 rgba(255,255,255,0.16)',
            }}
          />
        </div>

        {/* Back face (prevents hollow box during rotation) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            transform: `rotateY(180deg) translateZ(${halfDepth}px)`,
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
            backgroundColor: album.theme.dominant,
            filter: 'brightness(0.76)',
          }}
        />

        {orientation === 'landscape' ? (
          <>
            {/* Left spine (visible for sleeves on the left of center) */}
            <div
              aria-hidden="true"
              className="absolute top-0 left-1/2 overflow-hidden"
              style={{
                width: depth,
                height: size,
                marginLeft: -halfDepth,
                transform: `translateX(${-halfSize}px) rotateY(-90deg)`,
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                backgroundColor: album.theme.dominant,
                backgroundImage: `linear-gradient(90deg, ${spineHighlight} 0%, transparent 24%, transparent 78%, ${spineShadow} 100%)`,
                boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.2), 0 8px 20px rgba(0,0,0,0.12)',
                filter: faceBlurFilter,
                opacity: spineOpacity,
                transition: spineOpacityTransition,
                viewTransitionName: primarySpineName,
              }}
            >
              <div
                style={{
                  width: size,
                  height: depth,
                  transform: `translateY(${size}px) rotate(-90deg)`,
                  transformOrigin: 'top left',
                }}
              >
                {spineLabel}
              </div>
            </div>

            {/* Right spine (visible for sleeves on the right of center) */}
            <div
              aria-hidden="true"
              className="absolute top-0 left-1/2 overflow-hidden"
              style={{
                width: depth,
                height: size,
                marginLeft: -halfDepth,
                transform: `translateX(${halfSize}px) rotateY(90deg)`,
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                backgroundColor: album.theme.dominant,
                backgroundImage: `linear-gradient(90deg, ${spineShadow} 0%, transparent 22%, transparent 76%, ${spineHighlight} 100%)`,
                boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.2), 0 8px 20px rgba(0,0,0,0.12)',
                filter: faceBlurFilter,
                opacity: spineOpacity,
                transition: spineOpacityTransition,
                viewTransitionName: secondarySpineName,
              }}
            >
              <div
                style={{
                  width: size,
                  height: depth,
                  transform: `translateY(${size}px) rotate(-90deg)`,
                  transformOrigin: 'top left',
                }}
              >
                {spineLabel}
              </div>
            </div>

            {/* Top & bottom cardboard edges */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-0"
              style={{
                width: size,
                height: depth,
                marginTop: -halfDepth,
                transform: `translateY(${-halfSize}px) rotateX(90deg)`,
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                backgroundColor: album.theme.dominant,
                filter: 'brightness(1.08)',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-0"
              style={{
                width: size,
                height: depth,
                marginTop: -halfDepth,
                transform: `translateY(${halfSize}px) rotateX(-90deg)`,
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                backgroundColor: album.theme.dominant,
                filter: 'brightness(0.68)',
              }}
            />
          </>
        ) : (
          <>
            {/* Top spine (visible for sleeves above center in portrait) */}
            <div
              aria-hidden="true"
              className="absolute top-1/2 left-0 overflow-hidden"
              style={{
                width: size,
                height: depth,
                marginTop: -halfDepth,
                transform: `translateY(${-halfSize}px) rotateX(90deg)`,
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                backgroundColor: album.theme.dominant,
                backgroundImage: `linear-gradient(180deg, ${spineHighlight} 0%, transparent 24%, transparent 78%, ${spineShadow} 100%)`,
                boxShadow: 'inset 1px 0 0 rgba(255,255,255,0.2), 0 8px 20px rgba(0,0,0,0.12)',
                filter: faceBlurFilter,
                opacity: spineOpacity,
                transition: spineOpacityTransition,
                viewTransitionName: primarySpineName,
              }}
            >
              {spineLabel}
            </div>

            {/* Bottom spine (visible for sleeves below center in portrait) */}
            <div
              aria-hidden="true"
              className="absolute top-1/2 left-0 overflow-hidden"
              style={{
                width: size,
                height: depth,
                marginTop: -halfDepth,
                transform: `translateY(${halfSize}px) rotateX(-90deg)`,
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                backgroundColor: album.theme.dominant,
                backgroundImage: `linear-gradient(180deg, ${spineShadow} 0%, transparent 22%, transparent 76%, ${spineHighlight} 100%)`,
                boxShadow: 'inset 1px 0 0 rgba(255,255,255,0.2), 0 8px 20px rgba(0,0,0,0.12)',
                filter: faceBlurFilter,
                opacity: spineOpacity,
                transition: spineOpacityTransition,
                viewTransitionName: secondarySpineName,
              }}
            >
              {spineLabel}
            </div>

            {/* Left & right cardboard edges */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-1/2"
              style={{
                width: depth,
                height: size,
                marginLeft: -halfDepth,
                transform: `translateX(${-halfSize}px) rotateY(-90deg)`,
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                backgroundColor: album.theme.dominant,
                filter: 'brightness(0.88)',
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-1/2"
              style={{
                width: depth,
                height: size,
                marginLeft: -halfDepth,
                transform: `translateX(${halfSize}px) rotateY(90deg)`,
                backfaceVisibility: 'hidden',
                WebkitBackfaceVisibility: 'hidden',
                backgroundColor: album.theme.dominant,
                filter: 'brightness(0.75)',
              }}
            />
          </>
        )}
      </div>
    </button>
  )
})
