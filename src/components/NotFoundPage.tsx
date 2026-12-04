import { Link, useNavigate } from '@tanstack/react-router'
import { type MouseEvent, useCallback, useEffect, useRef, useState } from 'react'

import { LiquidGlassButton } from '#/components/LiquidGlassButton'
import {
  cancelAlbumTransition,
  markExitingPlayer,
  registerNotFoundExitToHomeHandler,
} from '#/lib/albumTransition'
import type { Album } from '#/lib/catalog'
import { useCatalog } from '#/lib/catalogContext'
import { syncHomeThemeColor, useColorScheme } from '#/lib/colorScheme'
import { useReducedMotion } from '#/lib/gyroPermission'

const HANGZHOU_ALBUM_SLUG = 'f'
const HANGZHOU_TRACK_ID = 'f-1-08'
const EXIT_TRANSITION_MS = 180

type ExitMode = 'idle' | 'home' | 'album'

function findHangzhouTarget(
  albums: ReadonlyArray<Album>
): { albumSlug: string; trackId: string } | null {
  const preferredAlbum = albums.find((album) => album.slug === HANGZHOU_ALBUM_SLUG)
  const preferredTrack = preferredAlbum?.tracks.find((track) => track.id === HANGZHOU_TRACK_ID)
  if (preferredAlbum && preferredTrack) {
    return { albumSlug: preferredAlbum.slug, trackId: preferredTrack.id }
  }
  for (const album of albums) {
    const match = album.tracks.find((track) => track.title === '杭州')
    if (match) {
      return { albumSlug: album.slug, trackId: match.id }
    }
  }
  return null
}

export function NotFoundPage() {
  const { albums, catalog } = useCatalog()
  const navigate = useNavigate()
  const { isDark, resolvedScheme } = useColorScheme()
  const reducedMotion = useReducedMotion()
  const [exitMode, setExitMode] = useState<ExitMode>('idle')
  const exitTimerRef = useRef<number | null>(null)
  const siteTitle = `${catalog.artist.name} FM`
  const hangzhouTarget = findHangzhouTarget(albums)
  const isRouteExiting = exitMode !== 'idle'
  const isBackdropFading = exitMode === 'album'

  useEffect(() => {
    syncHomeThemeColor(isDark)
  }, [isDark])

  useEffect(() => {
    if (typeof document === 'undefined') {
      return
    }
    const notFoundTitle = `404 · ${siteTitle}`
    document.title = notFoundTitle
    return () => {
      if (document.title === notFoundTitle) {
        document.title = siteTitle
      }
    }
  }, [siteTitle])

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current)
      }
    }
  }, [])

  const startExitNavigation = useCallback(
    (mode: Exclude<ExitMode, 'idle'>, albumSlug: string | null, performNavigate: () => void) => {
      if (exitTimerRef.current !== null) {
        return
      }
      cancelAlbumTransition()
      if (reducedMotion || typeof window === 'undefined') {
        performNavigate()
        return
      }
      markExitingPlayer({
        albumSlug,
        backgroundColor: null,
      })
      setExitMode(mode)
      exitTimerRef.current = window.setTimeout(() => {
        exitTimerRef.current = null
        performNavigate()
      }, EXIT_TRANSITION_MS)
    },
    [reducedMotion]
  )

  const exitToHome = useCallback(() => {
    startExitNavigation('home', null, () => {
      void navigate({ to: '/' })
    })
  }, [navigate, startExitNavigation])

  const handleHangzhouClick = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      if (
        !hangzhouTarget ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return
      }
      event.preventDefault()
      startExitNavigation('album', hangzhouTarget.albumSlug, () => {
        void navigate({
          to: '/album/$albumSlug',
          params: { albumSlug: hangzhouTarget.albumSlug },
          search: { track: hangzhouTarget.trackId },
        })
      })
    },
    [hangzhouTarget, navigate, startExitNavigation]
  )

  const exitToHomeRef = useRef(exitToHome)
  useEffect(() => {
    exitToHomeRef.current = exitToHome
  }, [exitToHome])

  useEffect(() => {
    return registerNotFoundExitToHomeHandler(() => {
      exitToHomeRef.current()
    })
  }, [])

  return (
    <main
      aria-label={`404 · ${siteTitle}`}
      className="relative flex h-dvh w-full flex-col items-center justify-center overflow-hidden overscroll-none px-6 pb-20 select-none landscape:pr-20 landscape:pb-0"
      data-single-screen="true"
    >
      {/* Full-bleed shelf backdrop matching the home CoverflowStage */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 -top-32 -bottom-32 transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          isBackdropFading ? 'opacity-0' : 'opacity-100'
        }`}
        style={{
          background:
            'radial-gradient(ellipse 84% 70% at 50% 48%, var(--shelf-radial-start) 0%, var(--shelf-radial-mid) 58%, var(--shelf-bg) 100%)',
        }}
      />

      {/* Fine paper / photographic grain texture */}
      <div
        aria-hidden="true"
        className={`vinyl-grain-overlay pointer-events-none absolute inset-x-0 -top-32 -bottom-32 transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          isBackdropFading ? 'opacity-0' : 'opacity-100'
        }`}
      />

      <div
        className={`relative z-10 flex max-w-xl flex-col items-center text-center transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          isRouteExiting ? 'pointer-events-none scale-[0.96] opacity-0' : 'scale-100 opacity-100'
        }`}
      >
        <h1
          className="m-0 bg-clip-text text-[clamp(6.25rem,25vw,11.5rem)] leading-[0.88] font-extrabold tracking-[-0.04em] text-transparent"
          style={
            isDark
              ? {
                  backgroundColor: 'rgba(5, 6, 8, 0.78)',
                  textShadow: '0 1.5px 2px rgba(255, 255, 255, 0.16)',
                }
              : {
                  backgroundColor: 'rgba(18, 18, 22, 0.54)',
                  textShadow: '0 2px 3px rgba(255, 255, 255, 0.72)',
                }
          }
        >
          404
        </h1>

        <blockquote
          className="font-album-title mt-5 flex flex-col items-center gap-2.5 text-[clamp(1.0625rem,3.6vw,1.375rem)] leading-relaxed tracking-[0.01em]"
          style={{ color: 'var(--text-primary)' }}
        >
          <p className="m-0 opacity-88">「让我查一下谷歌地图北仑怎么走」</p>
          <footer className="text-sm tracking-[0.04em] sm:text-[15px]">
            {hangzhouTarget ? (
              <Link
                className="no-underline opacity-55 transition-opacity duration-200 hover:opacity-100 focus-visible:opacity-100"
                onClick={handleHangzhouClick}
                params={{ albumSlug: hangzhouTarget.albumSlug }}
                search={{ track: hangzhouTarget.trackId }}
                to="/album/$albumSlug"
              >
                《杭州》
              </Link>
            ) : (
              <span className="opacity-55">《杭州》</span>
            )}
          </footer>
        </blockquote>

        <div className="mt-9">
          <LiquidGlassButton onClick={exitToHome} size="lg" theme={resolvedScheme}>
            回到首页
          </LiquidGlassButton>
        </div>
      </div>
    </main>
  )
}
