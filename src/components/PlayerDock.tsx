import { useNavigate, useRouterState } from '@tanstack/react-router'

import { cancelAlbumTransition, triggerAlbumReturn } from '#/lib/albumTransition'
import { togglePlayPause, useAudioPlayerMeta } from '#/lib/audioPlayer'
import {
  albumMap,
  getMediaUrl,
  getOptimizedCoverUrl,
  isOptimizedCoverUnavailable,
} from '#/lib/catalog'

export function PlayerDock() {
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const player = useAudioPlayerMeta()

  const playingAlbum = player.albumSlug ? (albumMap.get(player.albumSlug) ?? null) : null
  const isHome = pathname === '/'
  const isPlayer = pathname === '/player'
  const albumRouteMatch = pathname.startsWith('/album/') ? pathname.slice('/album/'.length) : null
  const viewedAlbum = albumRouteMatch ? (albumMap.get(albumRouteMatch) ?? null) : null

  const activeThemeAlbum = isPlayer ? playingAlbum : viewedAlbum
  const isDarkSurface = Boolean(activeThemeAlbum?.theme.isDark)

  const coverUrl = playingAlbum
    ? ((isOptimizedCoverUnavailable()
        ? null
        : getOptimizedCoverUrl(playingAlbum.cover.key, { maxSize: 160 })) ??
      getMediaUrl(playingAlbum.cover.key))
    : null

  const glassStyle = isDarkSurface
    ? {
        background: 'rgba(255, 255, 255, 0.14)',
        borderColor: 'rgba(255, 255, 255, 0.24)',
        color: 'rgba(255, 255, 255, 0.94)',
        boxShadow: '0 14px 36px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.24)',
      }
    : {
        background: 'rgba(255, 255, 255, 0.56)',
        borderColor: 'rgba(255, 255, 255, 0.74)',
        color: 'rgba(18, 18, 22, 0.9)',
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
      }

  const activePillBg = isDarkSurface ? 'rgba(255, 255, 255, 0.2)' : 'rgba(18, 18, 22, 0.09)'
  const middleGroupStyle = isDarkSurface
    ? {
        backgroundColor: isPlayer ? 'rgba(255, 255, 255, 0.24)' : 'rgba(255, 255, 255, 0.11)',
        boxShadow: isPlayer
          ? 'inset 0 0 0 1px rgba(255, 255, 255, 0.28)'
          : 'inset 0 0 0 1px rgba(255, 255, 255, 0.14)',
      }
    : {
        backgroundColor: isPlayer ? 'rgba(18, 18, 22, 0.12)' : 'rgba(18, 18, 22, 0.06)',
        boxShadow: isPlayer
          ? 'inset 0 0 0 1px rgba(18, 18, 22, 0.14)'
          : 'inset 0 0 0 1px rgba(18, 18, 22, 0.07)',
      }
  const isViewingPlayingAlbum = Boolean(playingAlbum) && albumRouteMatch === playingAlbum?.slug

  const handleGoHome = () => {
    if (isHome) {
      return
    }
    if (viewedAlbum && triggerAlbumReturn()) {
      return
    }
    cancelAlbumTransition()
    void navigate({ to: '/' })
  }

  const handleGoPlayer = () => {
    if (isPlayer || !playingAlbum) {
      return
    }
    cancelAlbumTransition()
    void navigate({ to: '/player' })
  }

  const handleTogglePlay = () => {
    if (!playingAlbum) {
      return
    }
    togglePlayPause()
  }

  const handleGoPlayingAlbum = () => {
    if (!playingAlbum || isViewingPlayingAlbum) {
      return
    }
    cancelAlbumTransition()
    void navigate({
      to: '/album/$albumSlug',
      params: { albumSlug: playingAlbum.slug },
    })
  }

  return (
    <aside
      aria-label="导航与播放控制"
      className="fixed bottom-[max(16px,env(safe-area-inset-bottom,0px))] left-1/2 z-30 flex -translate-x-1/2 flex-row items-center gap-1.5 rounded-full border p-1.5 backdrop-blur-2xl transition-colors duration-300 landscape:top-1/2 landscape:right-5 landscape:bottom-auto landscape:left-auto landscape:translate-x-0 landscape:-translate-y-1/2 landscape:flex-col"
      style={glassStyle}
    >
      {/* 1. Shelf / Home */}
      <button
        aria-current={isHome ? 'page' : undefined}
        aria-label="首页黑胶书架"
        className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border-0 text-inherit transition-all active:scale-95"
        onClick={handleGoHome}
        style={{
          backgroundColor: isHome ? activePillBg : 'transparent',
          opacity: isHome ? 1 : 0.78,
        }}
        title="首页书架"
        type="button"
      >
        <svg
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          viewBox="0 0 24 24"
        >
          <rect height="14" rx="1.2" width="3.5" x="4" y="5" />
          <path d="M10.5 5.5 14 4.5v15l-3.5-1v-13Z" />
          <rect height="14" rx="1.2" width="3.5" x="16.5" y="5" />
        </svg>
      </button>

      {/* 2. Middle combined control: Now Playing cover + Play/Pause */}
      <div
        className="flex flex-row items-center gap-1.5 rounded-full px-1.5 py-1 transition-colors duration-200 landscape:flex-col landscape:px-1 landscape:py-1.5"
        style={middleGroupStyle}
      >
        <button
          aria-current={isPlayer ? 'page' : undefined}
          aria-label={playingAlbum ? `进入正在播放（${playingAlbum.title}）` : '暂无正在播放的专辑'}
          className="relative flex h-8 w-8 cursor-pointer items-center justify-center overflow-hidden rounded-full border-0 p-0 shadow-sm transition-all active:scale-95 disabled:cursor-default"
          disabled={!playingAlbum}
          onClick={handleGoPlayer}
          style={{
            backgroundColor: playingAlbum?.theme.dominant ?? 'rgba(128, 128, 128, 0.24)',
            opacity: playingAlbum ? 1 : 0.45,
          }}
          title={playingAlbum ? `正在播放：${playingAlbum.title}` : '暂无播放'}
          type="button"
        >
          {coverUrl ? (
            <img
              alt={playingAlbum?.title ?? '当前播放'}
              className="vinyl-spin-layer h-full w-full object-cover"
              draggable={false}
              src={coverUrl}
              style={{ animationPlayState: player.isPlaying ? 'running' : 'paused' }}
            />
          ) : (
            <span className="h-2.5 w-2.5 rounded-full bg-current opacity-55" />
          )}
        </button>

        <button
          aria-label={player.isPlaying ? '暂停播放' : '继续播放'}
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-inherit transition-all active:scale-95 disabled:cursor-default"
          disabled={!playingAlbum}
          onClick={handleTogglePlay}
          style={{ opacity: playingAlbum ? 1 : 0.4 }}
          title={player.isPlaying ? '暂停' : '播放'}
          type="button"
        >
          {player.isPlaying ? (
            <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 16 16">
              <rect height="11" rx="1.2" width="3.5" x="3" y="2.5" />
              <rect height="11" rx="1.2" width="3.5" x="9.5" y="2.5" />
            </svg>
          ) : (
            <svg className="h-4 w-4 translate-x-[1px]" fill="currentColor" viewBox="0 0 16 16">
              <path d="M4 2.75a.75.75 0 0 1 1.14-.64l8.5 5.25a.75.75 0 0 1 0 1.28l-8.5 5.25A.75.75 0 0 1 4 13.25V2.75Z" />
            </svg>
          )}
        </button>
      </div>

      {/* 3. Current Playing Album detail page */}
      <button
        aria-current={isViewingPlayingAlbum ? 'page' : undefined}
        aria-label={
          playingAlbum ? `查看正在播放的专辑《${playingAlbum.title}》` : '暂无正在播放的专辑'
        }
        className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border-0 text-inherit transition-all active:scale-95 disabled:cursor-default"
        disabled={!playingAlbum}
        onClick={handleGoPlayingAlbum}
        style={{
          backgroundColor: isViewingPlayingAlbum ? activePillBg : 'transparent',
          opacity: playingAlbum ? (isViewingPlayingAlbum ? 1 : 0.8) : 0.38,
        }}
        title={playingAlbum ? `专辑详情：${playingAlbum.title}` : '暂无播放专辑'}
        type="button"
      >
        <svg
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.8"
          viewBox="0 0 24 24"
        >
          <path d="M4 7h11M4 12h11M4 17h7" />
          <path d="M18 11v6.5a2 2 0 1 1-1.5-1.94V9.5l3.5-.8V11" />
        </svg>
      </button>
    </aside>
  )
}
