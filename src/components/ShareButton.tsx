import { useRouterState } from '@tanstack/react-router'
import { useSyncExternalStore } from 'react'

import { LiquidGlassButton } from '#/components/LiquidGlassButton'
import { useAudioPlayerMeta } from '#/lib/audioPlayer'
import { albumMap, catalog } from '#/lib/catalog'
import { useColorScheme } from '#/lib/colorScheme'

const SITE_TITLE = `${catalog.artist.name} FM`

interface SharePayload {
  path: string
  title: string
  shareLabel: string
  copyLabel: string
}

const subscribeNoop = () => () => {}

function getCanNativeShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function'
}

function getServerCanNativeShare(): boolean {
  return true
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') {
    return
  }
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    // Ignore clipboard failures in restricted environments
  }
}

export function ShareButton() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const player = useAudioPlayerMeta()
  const { resolvedScheme } = useColorScheme()
  const canNativeShare = useSyncExternalStore(
    subscribeNoop,
    getCanNativeShare,
    getServerCanNativeShare
  )

  const isHome = pathname === '/'
  const isPlayer = pathname === '/player'
  const rawAlbumSlug = pathname.startsWith('/album/') ? pathname.slice('/album/'.length) : null
  const albumSlug = rawAlbumSlug ? rawAlbumSlug.replace(/\/+$/, '') : null
  const viewedAlbum = albumSlug ? (albumMap.get(albumSlug) ?? null) : null
  const playingAlbum = player.albumSlug ? (albumMap.get(player.albumSlug) ?? null) : null
  const playingTrack =
    playingAlbum && player.trackId
      ? (playingAlbum.tracks.find((track) => track.id === player.trackId) ?? null)
      : null

  // Only show on the three primary routes (avoid showing on 404/unknown album routes)
  if (!isHome && !isPlayer && !viewedAlbum) {
    return null
  }

  let payload: SharePayload | null = null
  if (isHome) {
    payload = {
      path: '/',
      title: SITE_TITLE,
      shareLabel: `分享 ${SITE_TITLE}`,
      copyLabel: `拷贝 ${SITE_TITLE} 链接`,
    }
  } else if (viewedAlbum) {
    payload = {
      path: `/album/${viewedAlbum.slug}`,
      title: `${viewedAlbum.title} · ${SITE_TITLE}`,
      shareLabel: `分享专辑《${viewedAlbum.title}》`,
      copyLabel: `拷贝专辑《${viewedAlbum.title}》链接`,
    }
  } else if (isPlayer && playingAlbum && playingTrack) {
    payload = {
      path: `/album/${playingAlbum.slug}?track=${encodeURIComponent(playingTrack.id)}`,
      title: `${playingTrack.title} · ${playingAlbum.title} · ${SITE_TITLE}`,
      shareLabel: `分享歌曲《${playingTrack.title}》`,
      copyLabel: `拷贝歌曲《${playingTrack.title}》链接`,
    }
  }

  const isDisabled = payload === null
  const actionLabel = payload
    ? canNativeShare
      ? payload.shareLabel
      : payload.copyLabel
    : canNativeShare
      ? '暂无可分享的歌曲'
      : '暂无可拷贝链接的歌曲'
  const isDarkSurface = isPlayer
    ? playingAlbum
      ? playingAlbum.theme.isDark
      : true
    : Boolean(viewedAlbum?.theme.isDark)
  const buttonTheme = isHome ? resolvedScheme : isDarkSurface ? 'dark' : 'light'

  const handleShare = async () => {
    if (!payload || typeof window === 'undefined') {
      return
    }
    const url = new URL(payload.path, window.location.origin).href
    if (canNativeShare) {
      try {
        await navigator.share({
          title: payload.title,
          url,
        })
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return
        }
      }
    }
    await copyTextToClipboard(url)
  }

  return (
    <LiquidGlassButton
      aria-label={actionLabel}
      containerClassName="fixed top-[max(16px,env(safe-area-inset-top,0px))] right-4 z-30 landscape:top-[30px] landscape:right-[29px]"
      disabled={isDisabled}
      icon={
        canNativeShare ? (
          <svg
            aria-hidden="true"
            className="h-4 w-4 opacity-90"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            viewBox="0 0 24 24"
          >
            <path
              d="M22 13.9979C21.9711 17.4119 21.7815 19.294 20.5404 20.5352C19.0755 22 16.7179 22 12.0026 22C7.28733 22 4.9297 22 3.46485 20.5352C2 19.0703 2 16.7127 2 11.9974C2 7.28212 2 4.92448 3.46485 3.45963C4.70599 2.21848 6.58807 2.02895 10.0021 2"
              strokeLinecap="round"
            />
            <path
              d="M22 7H14C12.1824 7 11.0867 7.89202 10.6804 8.30029L10.4908 8.49082L10.3003 8.68042C9.89202 9.08671 9 10.1824 9 12V15M17 12L22 7L17 2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : (
          <svg
            aria-hidden="true"
            className="h-4 w-4 opacity-90"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            viewBox="0 0 24 24"
          >
            <path
              d="M14.1625 18.4876L13.4417 19.2085C11.053 21.5972 7.18019 21.5972 4.79151 19.2085C2.40283 16.8198 2.40283 12.947 4.79151 10.5583L5.51236 9.83746"
              strokeLinecap="round"
            />
            <path d="M9.83789 14.1625L14.163 9.8374" strokeLinecap="round" />
            <path
              d="M9.83789 5.51236L10.5587 4.79151C12.9474 2.40283 16.8202 2.40283 19.2089 4.79151C21.5976 7.18019 21.5976 11.053 19.2089 13.4417L18.4881 14.1625"
              strokeLinecap="round"
            />
          </svg>
        )
      }
      onClick={() => void handleShare()}
      onPointerDown={(event) => event.stopPropagation()}
      size="md"
      theme={buttonTheme}
      title={actionLabel}
    />
  )
}
