import 'sonner/dist/styles.css'
import { useRouterState } from '@tanstack/react-router'
import { Toaster as SonnerToaster } from 'sonner'

import { useAudioPlayerMeta } from '#/lib/audioPlayer'
import { useCatalog } from '#/lib/catalogContext'
import { useColorScheme } from '#/lib/colorScheme'

export function Toaster() {
  const { albumMap } = useCatalog()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const player = useAudioPlayerMeta()
  const { resolvedScheme } = useColorScheme()

  const isHome = pathname === '/'
  const isPlayer = pathname === '/player'
  const rawAlbumSlug = pathname.startsWith('/album/') ? pathname.slice('/album/'.length) : null
  const albumSlug = rawAlbumSlug ? rawAlbumSlug.replace(/\/+$/, '') : null
  const viewedAlbum = albumSlug ? (albumMap.get(albumSlug) ?? null) : null
  const playingAlbum = player.albumSlug ? (albumMap.get(player.albumSlug) ?? null) : null
  const usesShelfTheme = isHome || (!isPlayer && !viewedAlbum)

  const isDarkSurface = isPlayer
    ? playingAlbum
      ? playingAlbum.theme.isDark
      : true
    : Boolean(viewedAlbum?.theme.isDark)
  const toastTheme = usesShelfTheme ? resolvedScheme : isDarkSurface ? 'dark' : 'light'
  const toastColor = usesShelfTheme
    ? 'var(--glass-text)'
    : isDarkSurface
      ? 'rgba(255, 255, 255, 0.94)'
      : 'rgba(18, 18, 22, 0.9)'

  return (
    <div data-theme={toastTheme} style={{ color: toastColor }}>
      <SonnerToaster
        className="vinyl-toaster"
        expand={false}
        gap={8}
        mobileOffset={{
          top: 'calc(max(16px, env(safe-area-inset-top, 0px)) + 44px)',
          left: 16,
          right: 16,
        }}
        offset={{ top: 'max(24px, env(safe-area-inset-top, 0px))' }}
        position="top-center"
        swipeDirections={['top']}
        theme={toastTheme}
        toastOptions={{
          className: 'vinyl-toast',
        }}
        visibleToasts={2}
      />
    </div>
  )
}
