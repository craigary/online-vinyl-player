import { useRouterState } from '@tanstack/react-router'

import { useAudioPlayerMeta } from '#/lib/audioPlayer'
import { useCatalog } from '#/lib/catalogContext'
import { getPresenceDisplay, usePresence, usePresenceConnection } from '#/lib/presence'

export function PresenceBadge() {
  const { albumMap } = useCatalog()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const player = useAudioPlayerMeta()
  const trackKey =
    player.albumSlug && player.trackId ? `${player.albumSlug}/${player.trackId}` : null
  usePresenceConnection(player.isPlaying, trackKey)
  const { totalPlaying } = usePresence()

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

  const presence = getPresenceDisplay(totalPlaying, player.isPlaying)
  if (presence.mode === 'none') {
    return null
  }

  const textColor = usesShelfTheme
    ? 'var(--text-primary)'
    : isDarkSurface
      ? 'rgba(255, 255, 255, 0.84)'
      : 'rgba(18, 18, 22, 0.78)'

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed top-6 left-[86px] z-30 hidden h-11 items-center gap-1.5 px-2.5 text-xs font-medium tracking-wide opacity-65 transition-[color,opacity] duration-300 select-none landscape:inline-flex"
      style={{ color: textColor }}
    >
      <span aria-hidden="true" className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
      </span>
      <span className="inline-flex items-center gap-1">
        <span>还有</span>
        <span className="presence-count-enter inline-block tabular-nums" key={presence.count}>
          {presence.count}
        </span>
        <span>人在听</span>
      </span>
    </div>
  )
}
