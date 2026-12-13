import { memo, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'

import { SnowCap, SnowFrostOverlay, useSeasonalSnowEnabled } from '#/components/SeasonalSnow'
import {
  getMediaUrl,
  getOptimizedCoverUrl,
  isCoverUrlLoaded,
  isOptimizedCoverUnavailable,
  markCoverUrlLoaded,
  markOptimizedCoverUnavailable,
  type Album,
} from '#/lib/catalog'

export interface VinylSleeveFrameUpdate {
  distance: number
  tiltX: number
  tiltY: number
  opacity: number
  isHovered: boolean
}

export interface VinylSleeveBoxHandle {
  updateFrame: (frame: VinylSleeveFrameUpdate) => void
}

export interface VinylSleeveBoxProps {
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
  isHovered?: boolean
  isPriorityImage?: boolean
  isSnowSuppressed?: boolean
  opacity?: number
  borderRadius?: number
  shadeStrength?: number
  shadowStrength?: number
  shadowRotateZ?: number
  shadowVariant?: 'detail' | 'player'
  imperativeRef?: Ref<VinylSleeveBoxHandle>
  onSelect?: () => void
}

export interface VinylSleeveProps {
  album: Album
  artistName: string
  index: number
  size: number
  depth: number
  orientation: 'landscape' | 'portrait'
  /** Initial signed distance from center used for SSR / first paint. */
  initialDistance: number
  isHovered: boolean
  isParted: boolean
  /** Initial parting progress used for SSR / first paint. */
  initialPartProgress: number
  isHiddenForTransition: boolean
  isPriorityImage: boolean
  isSnowSuppressed?: boolean
  onSelectIndex: (index: number) => void
  imperativeRef?: Ref<VinylSleeveBoxHandle>
}

function getSpineTextColor(isDark: boolean): string {
  return isDark ? 'rgba(255, 255, 255, 0.94)' : 'rgba(18, 18, 22, 0.9)'
}

function getSpineMutedColor(isDark: boolean): string {
  return isDark ? 'rgba(255, 255, 255, 0.62)' : 'rgba(18, 18, 22, 0.56)'
}

export function AlbumFallbackCover({ album, artistName }: { album: Album; artistName: string }) {
  const textColor = getSpineTextColor(album.theme.isDark)
  const mutedColor = getSpineMutedColor(album.theme.isDark)

  return (
    <div
      className="relative flex h-full w-full flex-col justify-between overflow-hidden p-5 text-left select-none"
      style={{
        background: `radial-gradient(circle at 28% 24%, ${album.theme.accent}, ${album.theme.dominant} 72%)`,
        color: textColor,
      }}
    >
      {/* Subtle vinyl disc silhouette inside fallback jacket */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute right-[-18%] bottom-[-18%] h-[78%] w-[78%] rounded-full opacity-20"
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
        <h2 className="font-album-title mt-1 line-clamp-3 text-xl leading-tight tracking-tight text-balance">
          {album.title}
        </h2>
      </div>
    </div>
  )
}

export const VinylSleeveBox = memo(function VinylSleeveBox({
  album,
  artistName,
  size,
  depth,
  orientation,
  distance,
  tiltX,
  tiltY,
  isHovered = false,
  isPriorityImage = false,
  isSnowSuppressed = false,
  opacity = 1,
  borderRadius = 0,
  shadeStrength = 1,
  shadowStrength = 0,
  shadowRotateZ = 0,
  shadowVariant = 'detail',
  imperativeRef,
}: VinylSleeveBoxProps) {
  const imgRef = useRef<HTMLImageElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const frontRef = useRef<HTMLDivElement>(null)
  const frontSnowRef = useRef<HTMLDivElement>(null)
  const shadeRef = useRef<HTMLDivElement>(null)
  const glossRef = useRef<HTMLDivElement>(null)
  const backRef = useRef<HTMLDivElement>(null)
  const hitAreaRef = useRef<HTMLDivElement>(null)
  const spineARef = useRef<HTMLDivElement>(null)
  const spineBRef = useRef<HTMLDivElement>(null)
  const spineASnowRef = useRef<HTMLDivElement>(null)
  const spineBSnowRef = useRef<HTMLDivElement>(null)
  const edgeARef = useRef<HTMLDivElement>(null)
  const edgeBRef = useRef<HTMLDivElement>(null)
  const lastFrameCacheRef = useRef<{
    boxTransform: string
    filter: string
    opacity: string
    visibility: string
    shadeDisplay: string
    shadeOpacity: string
    glossTransform: string
    hitDisplay: string
    hitTransform: string
  }>({
    boxTransform: '',
    filter: '',
    opacity: '',
    visibility: '',
    shadeDisplay: '',
    shadeOpacity: '',
    glossTransform: '',
    hitDisplay: '',
    hitTransform: '',
  })
  const snowEnabled = useSeasonalSnowEnabled()
  const showLandscapeSnow = orientation === 'landscape' && snowEnabled && !isSnowSuppressed
  const faceSnowClassName = `transition-opacity duration-150 motion-reduce:transition-none ${isSnowSuppressed ? 'opacity-0' : 'opacity-100'}`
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
  const faceShadeOpacity =
    Math.min(0.28, Math.max(0.03, (1 - Math.min(absDist, 4) / 4) * 0.22)) * shadeStrength

  // Edge blur for outer sleeves, quantized to 0.5px steps so layers aren't re-rasterized every frame
  const rawEdgeBlur = absDist > 2.85 ? Math.min(5.5, (absDist - 2.85) * 2.1) * shadeStrength : 0
  const edgeBlur = rawEdgeBlur > 0.2 ? Math.round(rawEdgeBlur * 2) / 2 : 0
  const faceBlurFilter = edgeBlur > 0 ? `blur(${edgeBlur}px)` : undefined

  // Gloss angle shifts gently with axis-locked parallax tilt & scroll position
  const baseGlossAngle = orientation === 'landscape' ? 114 : 148
  const glossAngle =
    baseGlossAngle + (orientation === 'landscape' ? tiltX : tiltY) * 10 + distance * 5
  const glossPosition = 48 + (orientation === 'landscape' ? tiltX : tiltY) * 10
  const glossTransform = `translate3d(${((glossPosition - 48) * 0.45).toFixed(2)}%, 0, 0) rotate(${(glossAngle - baseGlossAngle).toFixed(2)}deg)`

  const halfDepth = depth / 2
  const halfSize = size / 2
  const showSideFaces = depth > 0.1
  const sideFaceOpacity = opacity * Math.min(1, Math.max(0, depth / 2.5))
  const spineLabelOpacity = Math.min(1, Math.max(0, (depth - 4) / 6))
  const edgeClipInset = Math.min(borderRadius, halfSize)
  const verticalEdgeClip =
    borderRadius > 0.05 ? `inset(${edgeClipInset.toFixed(2)}px 0)` : undefined
  const horizontalEdgeClip =
    borderRadius > 0.05 ? `inset(0 ${edgeClipInset.toFixed(2)}px)` : undefined
  const faceVisibility = opacity <= 0.002 ? 'hidden' : undefined
  const sideFaceVisibility = sideFaceOpacity <= 0.002 ? 'hidden' : undefined

  const spineLabel = (
    <div
      className="flex h-full w-full items-center justify-between gap-2 overflow-hidden px-2.5 select-none"
      style={{
        color: textColor,
        fontSize: Math.max(9, Math.round(depth * 0.62)),
        letterSpacing: '-0.01em',
        opacity: spineLabelOpacity,
      }}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          className={`font-album-title truncate leading-none tracking-tight ${
            orientation === 'landscape' ? 'translate-y-[-0.06em]' : 'translate-y-[-0.12em]'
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

  const fallbackCover = <AlbumFallbackCover album={album} artistName={artistName} />

  const shadowRad = (shadowRotateZ * Math.PI) / 180
  const isPlayerShadow = shadowVariant === 'player'
  const shadowOffsetX = isPlayerShadow ? '0' : (24 * Math.sin(shadowRad)).toFixed(2)
  const shadowOffsetY = isPlayerShadow ? '28' : (24 * Math.cos(shadowRad)).toFixed(2)
  const shadowBlur = isPlayerShadow ? 72 : 60
  const shadowAlpha = isPlayerShadow ? 0.32 : 0.28
  const detailShadow =
    shadowStrength > 0.01
      ? `, ${shadowOffsetX}px ${shadowOffsetY}px ${shadowBlur}px rgba(0, 0, 0, ${(shadowAlpha * shadowStrength).toFixed(3)})`
      : ''

  useImperativeHandle(
    imperativeRef,
    () => ({
      updateFrame(frame) {
        const cache = lastFrameCacheRef.current
        const nextAbsDist = Math.abs(frame.distance)
        const nextFaceShadeOpacity =
          Math.min(0.28, Math.max(0.03, (1 - Math.min(nextAbsDist, 4) / 4) * 0.22)) * shadeStrength
        const rawEdgeBlur =
          nextAbsDist > 2.85 ? Math.min(5.5, (nextAbsDist - 2.85) * 2.1) * shadeStrength : 0
        const nextEdgeBlur = rawEdgeBlur > 0.2 ? Math.round(rawEdgeBlur * 2) / 2 : 0
        const nextFaceBlurFilter = nextEdgeBlur > 0 ? `blur(${nextEdgeBlur}px)` : ''
        const baseAngle = orientation === 'landscape' ? 114 : 148
        const nextGlossAngle =
          baseAngle +
          (orientation === 'landscape' ? frame.tiltX : frame.tiltY) * 10 +
          frame.distance * 5
        const nextGlossPos = 48 + (orientation === 'landscape' ? frame.tiltX : frame.tiltY) * 10
        const nextGlossTransform = `translate3d(${((nextGlossPos - 48) * 0.45).toFixed(2)}%, 0, 0) rotate(${(nextGlossAngle - baseAngle).toFixed(2)}deg)`
        const opacityStr = String(frame.opacity)
        const visibilityStr = frame.opacity <= 0.002 ? 'hidden' : ''
        const nextBoxTransform = frame.isHovered
          ? orientation === 'landscape'
            ? 'translate3d(0, -10px, 0)'
            : `translate3d(0, ${frame.distance <= 0 ? -14 : 14}px, 0)`
          : 'translate3d(0, 0, 0)'

        if (boxRef.current && cache.boxTransform !== nextBoxTransform) {
          cache.boxTransform = nextBoxTransform
          boxRef.current.style.transform = nextBoxTransform
        }

        const filterChanged = cache.filter !== nextFaceBlurFilter
        const opacityChanged = cache.opacity !== opacityStr
        const visibilityChanged = cache.visibility !== visibilityStr

        if (filterChanged || opacityChanged || visibilityChanged) {
          cache.filter = nextFaceBlurFilter
          cache.opacity = opacityStr
          cache.visibility = visibilityStr

          if (frontRef.current) {
            if (filterChanged) {
              frontRef.current.style.filter = nextFaceBlurFilter
            }
            if (opacityChanged) {
              frontRef.current.style.opacity = opacityStr
            }
            if (visibilityChanged) {
              frontRef.current.style.visibility = visibilityStr
            }
          }

          if (frontSnowRef.current) {
            if (filterChanged) {
              frontSnowRef.current.style.filter = nextFaceBlurFilter
            }
            if (opacityChanged) {
              frontSnowRef.current.style.opacity = opacityStr
            }
            if (visibilityChanged) {
              frontSnowRef.current.style.visibility = visibilityStr
            }
          }

          if (backRef.current) {
            if (filterChanged) {
              backRef.current.style.filter = nextFaceBlurFilter
                ? `${nextFaceBlurFilter} brightness(0.76)`
                : 'brightness(0.76)'
            }
            if (opacityChanged) {
              backRef.current.style.opacity = opacityStr
            }
            if (visibilityChanged) {
              backRef.current.style.visibility = visibilityStr
            }
          }

          if (spineARef.current) {
            if (filterChanged) {
              spineARef.current.style.filter = nextFaceBlurFilter
            }
            if (opacityChanged) {
              spineARef.current.style.opacity = opacityStr
            }
            if (visibilityChanged) {
              spineARef.current.style.visibility = visibilityStr
            }
          }

          if (spineASnowRef.current) {
            if (filterChanged) {
              spineASnowRef.current.style.filter = nextFaceBlurFilter
            }
            if (opacityChanged) {
              spineASnowRef.current.style.opacity = opacityStr
            }
            if (visibilityChanged) {
              spineASnowRef.current.style.visibility = visibilityStr
            }
          }

          if (spineBRef.current) {
            if (filterChanged) {
              spineBRef.current.style.filter = nextFaceBlurFilter
            }
            if (opacityChanged) {
              spineBRef.current.style.opacity = opacityStr
            }
            if (visibilityChanged) {
              spineBRef.current.style.visibility = visibilityStr
            }
          }

          if (spineBSnowRef.current) {
            if (filterChanged) {
              spineBSnowRef.current.style.filter = nextFaceBlurFilter
            }
            if (opacityChanged) {
              spineBSnowRef.current.style.opacity = opacityStr
            }
            if (visibilityChanged) {
              spineBSnowRef.current.style.visibility = visibilityStr
            }
          }

          if (edgeARef.current) {
            if (opacityChanged) {
              edgeARef.current.style.opacity = opacityStr
            }
            if (visibilityChanged) {
              edgeARef.current.style.visibility = visibilityStr
            }
          }

          if (edgeBRef.current) {
            if (opacityChanged) {
              edgeBRef.current.style.opacity = opacityStr
            }
            if (visibilityChanged) {
              edgeBRef.current.style.visibility = visibilityStr
            }
          }
        }

        if (shadeRef.current) {
          const nextShadeDisplay = nextFaceShadeOpacity > 0.002 ? '' : 'none'
          if (cache.shadeDisplay !== nextShadeDisplay) {
            cache.shadeDisplay = nextShadeDisplay
            shadeRef.current.style.display = nextShadeDisplay
          }
          if (nextShadeDisplay === '') {
            const nextShadeOpacity = nextFaceShadeOpacity.toFixed(3)
            if (cache.shadeOpacity !== nextShadeOpacity) {
              cache.shadeOpacity = nextShadeOpacity
              shadeRef.current.style.opacity = nextShadeOpacity
            }
          }
        }

        if (glossRef.current && cache.glossTransform !== nextGlossTransform) {
          cache.glossTransform = nextGlossTransform
          glossRef.current.style.transform = nextGlossTransform
        }

        if (hitAreaRef.current) {
          const nextHitDisplay = nextAbsDist < 0.35 ? '' : 'none'
          if (cache.hitDisplay !== nextHitDisplay) {
            cache.hitDisplay = nextHitDisplay
            hitAreaRef.current.style.display = nextHitDisplay
          }
          if (nextHitDisplay === '') {
            if (visibilityChanged) {
              hitAreaRef.current.style.visibility = visibilityStr
            }
            const nextHitTransform =
              orientation === 'landscape'
                ? `translateX(${frame.distance <= 0 ? -halfSize : halfSize}px) rotateY(${frame.distance <= 0 ? -90 : 90}deg) translateZ(1px)`
                : `translateY(${frame.distance <= 0 ? -halfSize : halfSize}px) rotateX(${frame.distance <= 0 ? 90 : -90}deg) translateZ(1px)`
            if (cache.hitTransform !== nextHitTransform) {
              cache.hitTransform = nextHitTransform
              hitAreaRef.current.style.transform = nextHitTransform
            }
          }
        }
      },
    }),
    [halfSize, orientation, shadeStrength]
  )

  return (
    <div
      className="relative h-full w-full"
      ref={boxRef}
      style={{
        transformStyle: 'preserve-3d',
        // Landscape lifts upward out of the horizontal crate; portrait pulls outward toward the viewer along the sleeve plane
        transform: isHovered
          ? orientation === 'landscape'
            ? 'translate3d(0, -10px, 0)'
            : `translate3d(0, ${distance <= 0 ? -14 : 14}px, 0)`
          : 'translate3d(0, 0, 0)',
        transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
    >
      {/* Front album cover */}
      <div
        className="absolute inset-0 overflow-hidden"
        ref={frontRef}
        style={{
          transform: `translateZ(${halfDepth}px)`,
          backfaceVisibility: 'hidden',
          WebkitBackfaceVisibility: 'hidden',
          borderRadius: borderRadius > 0.05 ? `${borderRadius.toFixed(2)}px` : undefined,
          boxShadow: `inset 0 0 0 1px rgba(255,255,255,${(0.18 * shadeStrength).toFixed(3)})${detailShadow}`,
          backgroundColor: album.theme.dominant,
          filter: faceBlurFilter,
          opacity,
          visibility: faceVisibility,
        }}
      >
        <div
          className="relative h-full w-full"
          style={{
            transform: orientation === 'portrait' ? 'rotate(90deg)' : undefined,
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
          ref={shadeRef}
          style={{
            display: faceShadeOpacity > 0.002 ? undefined : 'none',
            backgroundColor: '#0a0c10',
            opacity: faceShadeOpacity.toFixed(3),
          }}
        />

        {/* Plastic sleeve diagonal specular sheen (GPU-composited transform on static gradient) */}
        {shadeStrength > 0.01 ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-[-35%] mix-blend-screen"
            ref={glossRef}
            style={{
              opacity: shadeStrength,
              transform: glossTransform,
              background: `linear-gradient(${baseGlossAngle}deg, transparent 24%, rgba(255,255,255,0.24) 48%, rgba(255,255,255,0.06) 60%, transparent 76%)`,
            }}
          />
        ) : null}

        {/* Subtle top frost mist under snow cap (landscape only, pure CSS gradient to keep 3D shelf 60/120fps) */}
        {orientation === 'landscape' ? <SnowFrostOverlay className={faceSnowClassName} /> : null}

        {/* Subtle cardboard edge highlight */}
        {shadeStrength > 0.01 ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              opacity: shadeStrength,
              boxShadow:
                'inset 1px 0 0 rgba(255,255,255,0.2), inset -1px 0 0 rgba(0,0,0,0.16), inset 0 1px 0 rgba(255,255,255,0.16)',
            }}
          />
        ) : null}
      </div>

      {/* Seasonal snow cap sitting just in front of the 3D sleeve front face (landscape only) */}
      {orientation === 'landscape' ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          ref={frontSnowRef}
          style={{
            transform: `translateZ(${halfDepth + 1}px)`,
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
            filter: faceBlurFilter,
            opacity,
            visibility: faceVisibility,
          }}
        >
          <SnowCap className={faceSnowClassName} variant="sleeve-face" />
        </div>
      ) : null}

      {/* Back face (prevents hollow box during 3D rotation & styled for 3D flip) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
        ref={backRef}
        style={{
          transform: `rotateY(180deg) translateZ(${halfDepth}px)`,
          backfaceVisibility: 'hidden',
          WebkitBackfaceVisibility: 'hidden',
          borderRadius: borderRadius > 0.05 ? `${borderRadius.toFixed(2)}px` : undefined,
          background: `radial-gradient(circle at 35% 30%, ${album.theme.accent}, ${album.theme.dominant} 78%)`,
          boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.14)',
          filter: faceBlurFilter ? `${faceBlurFilter} brightness(0.76)` : 'brightness(0.76)',
          opacity,
          visibility: faceVisibility,
        }}
      >
        {orientation === 'landscape' ? (
          <SnowCap className={faceSnowClassName} variant="sleeve-face" />
        ) : null}
        <div
          className="pointer-events-none absolute inset-[14%] rounded-full opacity-20"
          style={{
            background:
              'repeating-radial-gradient(circle, rgba(255,255,255,0.18) 0 1px, transparent 1px 7px)',
            border: '1px solid rgba(255,255,255,0.24)',
          }}
        />
      </div>

      {orientation === 'landscape' ? (
        <>
          {/* Generous invisible hit area over the centered spine so clicking/tapping is effortless */}
          <div
            aria-hidden="true"
            className="absolute top-0 left-1/2"
            ref={hitAreaRef}
            style={{
              display: absDist < 0.35 ? undefined : 'none',
              width: Math.max(depth, 44),
              height: size,
              marginLeft: -Math.max(depth, 44) / 2,
              transform: `translateX(${distance <= 0 ? -halfSize : halfSize}px) rotateY(${distance <= 0 ? -90 : 90}deg) translateZ(1px)`,
              backfaceVisibility: 'hidden',
              WebkitBackfaceVisibility: 'hidden',
              visibility: faceVisibility,
            }}
          />

          {showSideFaces ? (
            <>
              {/* Left spine (visible for sleeves on the left of center) */}
              <div
                aria-hidden="true"
                className="absolute top-0 left-1/2 overflow-hidden"
                ref={spineARef}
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
                  clipPath: verticalEdgeClip,
                  filter: faceBlurFilter,
                  opacity: sideFaceOpacity,
                  visibility: sideFaceVisibility,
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
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-1/2"
                ref={spineASnowRef}
                style={{
                  width: depth,
                  height: size,
                  marginLeft: -halfDepth,
                  transform: `translateX(${-halfSize - 0.5}px) rotateY(-90deg)`,
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  filter: faceBlurFilter,
                  opacity: sideFaceOpacity,
                  visibility: sideFaceVisibility,
                }}
              >
                <SnowCap className={faceSnowClassName} variant="sleeve-spine" />
              </div>

              {/* Right spine (visible for sleeves on the right of center) */}
              <div
                aria-hidden="true"
                className="absolute top-0 left-1/2 overflow-hidden"
                ref={spineBRef}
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
                  clipPath: verticalEdgeClip,
                  filter: faceBlurFilter,
                  opacity: sideFaceOpacity,
                  visibility: sideFaceVisibility,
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
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-1/2"
                ref={spineBSnowRef}
                style={{
                  width: depth,
                  height: size,
                  marginLeft: -halfDepth,
                  transform: `translateX(${halfSize + 0.5}px) rotateY(90deg)`,
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  filter: faceBlurFilter,
                  opacity: sideFaceOpacity,
                  visibility: sideFaceVisibility,
                }}
              >
                <SnowCap className={faceSnowClassName} variant="sleeve-spine" />
              </div>

              {/* Top & bottom cardboard edges */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-0"
                ref={edgeARef}
                style={{
                  width: size,
                  height: depth,
                  marginTop: -halfDepth,
                  transform: `translateY(${-halfSize}px) rotateX(90deg)`,
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  backgroundColor: showLandscapeSnow ? '#ffffff' : album.theme.dominant,
                  backgroundImage: undefined,
                  clipPath: horizontalEdgeClip,
                  filter: showLandscapeSnow ? undefined : 'brightness(1.08)',
                  opacity: sideFaceOpacity,
                  visibility: sideFaceVisibility,
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-0"
                ref={edgeBRef}
                style={{
                  width: size,
                  height: depth,
                  marginTop: -halfDepth,
                  transform: `translateY(${halfSize}px) rotateX(-90deg)`,
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  backgroundColor: album.theme.dominant,
                  clipPath: horizontalEdgeClip,
                  filter: 'brightness(0.68)',
                  opacity: sideFaceOpacity,
                  visibility: sideFaceVisibility,
                }}
              />
            </>
          ) : null}
        </>
      ) : (
        <>
          {/* Generous invisible hit area over the centered portrait spine */}
          <div
            aria-hidden="true"
            className="absolute top-1/2 left-0"
            ref={hitAreaRef}
            style={{
              display: absDist < 0.35 ? undefined : 'none',
              width: size,
              height: Math.max(depth, 44),
              marginTop: -Math.max(depth, 44) / 2,
              transform: `translateY(${distance <= 0 ? -halfSize : halfSize}px) rotateX(${distance <= 0 ? 90 : -90}deg) translateZ(1px)`,
              backfaceVisibility: 'hidden',
              WebkitBackfaceVisibility: 'hidden',
              visibility: faceVisibility,
            }}
          />

          {showSideFaces ? (
            <>
              {/* Top spine (visible for sleeves above center in portrait) */}
              <div
                aria-hidden="true"
                className="absolute top-1/2 left-0 overflow-hidden"
                ref={spineARef}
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
                  clipPath: horizontalEdgeClip,
                  filter: faceBlurFilter,
                  opacity: sideFaceOpacity,
                  visibility: sideFaceVisibility,
                }}
              >
                {spineLabel}
              </div>

              {/* Bottom spine (visible for sleeves below center in portrait) */}
              <div
                aria-hidden="true"
                className="absolute top-1/2 left-0 overflow-hidden"
                ref={spineBRef}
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
                  clipPath: horizontalEdgeClip,
                  filter: faceBlurFilter,
                  opacity: sideFaceOpacity,
                  visibility: sideFaceVisibility,
                }}
              >
                {spineLabel}
              </div>

              {/* Left & right cardboard edges */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-1/2"
                ref={edgeARef}
                style={{
                  width: depth,
                  height: size,
                  marginLeft: -halfDepth,
                  transform: `translateX(${-halfSize}px) rotateY(-90deg)`,
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  backgroundColor: album.theme.dominant,
                  clipPath: verticalEdgeClip,
                  filter: 'brightness(0.88)',
                  opacity: sideFaceOpacity,
                  visibility: sideFaceVisibility,
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-1/2"
                ref={edgeBRef}
                style={{
                  width: depth,
                  height: size,
                  marginLeft: -halfDepth,
                  transform: `translateX(${halfSize}px) rotateY(90deg)`,
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  backgroundColor: album.theme.dominant,
                  clipPath: verticalEdgeClip,
                  filter: 'brightness(0.75)',
                  opacity: sideFaceOpacity,
                  visibility: sideFaceVisibility,
                }}
              />
            </>
          ) : null}
        </>
      )}
    </div>
  )
})

export const VinylSleeve = memo(function VinylSleeve({
  album,
  artistName,
  index,
  size,
  depth,
  orientation,
  initialDistance,
  isHovered,
  isParted,
  initialPartProgress,
  isHiddenForTransition,
  isPriorityImage,
  isSnowSuppressed = false,
  onSelectIndex,
  imperativeRef,
}: VinylSleeveProps) {
  const partedOpacity = isHiddenForTransition
    ? 0
    : isParted
      ? Math.max(0, 1 - initialPartProgress)
      : 1

  return (
    <button
      aria-label={`${album.title} (${album.releaseDate})`}
      className="group relative block cursor-pointer border-0 bg-transparent p-0 text-left focus-visible:outline-2 focus-visible:outline-offset-6 focus-visible:outline-neutral-900"
      onClick={() => onSelectIndex(index)}
      style={{
        width: size,
        height: size,
        transformStyle: 'preserve-3d',
        visibility: isHiddenForTransition ? 'hidden' : undefined,
        pointerEvents: isHiddenForTransition || isParted ? 'none' : undefined,
      }}
      type="button"
    >
      <VinylSleeveBox
        album={album}
        artistName={artistName}
        depth={depth}
        distance={initialDistance}
        imperativeRef={imperativeRef}
        isHovered={isHovered}
        isPriorityImage={isPriorityImage}
        isSnowSuppressed={isSnowSuppressed}
        opacity={partedOpacity}
        orientation={orientation}
        size={size}
        tiltX={0}
        tiltY={0}
      />
    </button>
  )
})
