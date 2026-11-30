import { useNavigate, useRouterState } from '@tanstack/react-router'

import {
  cancelAlbumTransition,
  triggerAlbumOpen,
  triggerAlbumReturn,
  triggerAlbumToPlayer,
  triggerPlayerExitToAlbum,
  triggerPlayerExitToHome,
} from '#/lib/albumTransition'
import { playTrack, togglePlayPause, useAudioPlayerMeta } from '#/lib/audioPlayer'
import {
  albumMap,
  albums,
  getMediaUrl,
  getOptimizedCoverUrl,
  isOptimizedCoverUnavailable,
} from '#/lib/catalog'
import { useGyroPermission, useReducedMotion } from '#/lib/gyroPermission'

export function PlayerDock() {
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const player = useAudioPlayerMeta()
  const reducedMotion = useReducedMotion()
  const { needsGyroPermission, requestGyroAccess } = useGyroPermission(reducedMotion)

  const playingAlbum = player.albumSlug ? (albumMap.get(player.albumSlug) ?? null) : null
  const isHome = pathname === '/'
  const isPlayer = pathname === '/player'
  const showGyroPrompt = needsGyroPermission && !reducedMotion && (isHome || isPlayer)
  const albumRouteMatch = pathname.startsWith('/album/') ? pathname.slice('/album/'.length) : null
  const viewedAlbum = albumRouteMatch ? (albumMap.get(albumRouteMatch) ?? null) : null

  const isDarkSurface = isPlayer
    ? playingAlbum
      ? playingAlbum.theme.isDark
      : true
    : Boolean(viewedAlbum?.theme.isDark)
  const firstAlbum = albums[0] ?? null
  const firstTrack = firstAlbum?.tracks[0] ?? null
  const canTogglePlay = Boolean(playingAlbum) || (isPlayer && Boolean(firstAlbum && firstTrack))

  const coverUrl = playingAlbum
    ? ((isOptimizedCoverUnavailable() ? null : getOptimizedCoverUrl(playingAlbum.cover.key)) ??
      getMediaUrl(playingAlbum.cover.key))
    : null

  const glassStyle = isHome
    ? {
        background: 'var(--glass-bg)',
        borderColor: 'var(--glass-border)',
        color: 'var(--glass-text)',
        boxShadow: '0 12px 32px var(--glass-shadow)',
      }
    : isDarkSurface
      ? {
          background: 'rgba(255, 255, 255, 0.14)',
          borderColor: 'rgba(255, 255, 255, 0.24)',
          color: 'rgba(255, 255, 255, 0.94)',
          boxShadow: '0 14px 36px rgba(0, 0, 0, 0.24)',
        }
      : {
          background: 'rgba(255, 255, 255, 0.56)',
          borderColor: 'rgba(255, 255, 255, 0.74)',
          color: 'rgba(18, 18, 22, 0.9)',
          boxShadow: '0 12px 32px rgba(0, 0, 0, 0.12)',
        }

  const activePillBg = isHome
    ? 'var(--dock-pill-bg)'
    : isDarkSurface
      ? 'rgba(255, 255, 255, 0.2)'
      : 'rgba(18, 18, 22, 0.09)'
  const middleGroupStyle = isHome
    ? {
        backgroundColor: 'var(--dock-mid-bg)',
        boxShadow: 'inset 0 0 0 1px var(--dock-mid-ring)',
      }
    : isDarkSurface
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
    if (isPlayer && triggerPlayerExitToHome()) {
      return
    }
    cancelAlbumTransition()
    void navigate({ to: '/' })
  }

  const handleGoPlayer = () => {
    if (isPlayer || !playingAlbum) {
      return
    }
    if (viewedAlbum && triggerAlbumToPlayer(playingAlbum.slug)) {
      return
    }
    cancelAlbumTransition()
    void navigate({ to: '/player' })
  }

  const handleTogglePlay = () => {
    if (playingAlbum) {
      togglePlayPause()
      return
    }
    if (isPlayer && firstAlbum && firstTrack) {
      playTrack(firstAlbum, firstTrack)
    }
  }

  const handleGoPlayingAlbum = () => {
    if (!playingAlbum || isViewingPlayingAlbum) {
      return
    }
    if (isHome && triggerAlbumOpen(playingAlbum.slug)) {
      return
    }
    if (isPlayer && triggerPlayerExitToAlbum()) {
      return
    }
    cancelAlbumTransition()
    void navigate({
      to: '/album/$albumSlug',
      params: { albumSlug: playingAlbum.slug },
    })
  }

  return (
    <div className="pointer-events-none fixed bottom-[max(16px,env(safe-area-inset-bottom,0px))] left-1/2 z-30 -translate-x-1/2 landscape:top-1/2 landscape:right-5 landscape:bottom-auto landscape:left-auto landscape:translate-x-0 landscape:-translate-y-1/2">
      {/* Unified iOS 13+ Motion Permission Chip (shown above the dock on gyro-enabled views) */}
      {showGyroPrompt ? (
        <button
          className="pointer-events-auto absolute bottom-full left-1/2 mb-2.5 -translate-x-1/2 cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium whitespace-nowrap backdrop-blur-2xl transition-all duration-300 active:scale-95 landscape:right-0 landscape:left-auto landscape:translate-x-0"
          onClick={() => void requestGyroAccess()}
          onPointerDown={(event) => event.stopPropagation()}
          style={glassStyle}
          type="button"
        >
          开启体感效果
        </button>
      ) : null}

      <aside
        aria-label="导航与播放控制"
        className="pointer-events-auto flex flex-row items-center gap-1.5 rounded-full border px-1.5 py-1 backdrop-blur-2xl transition-colors duration-300 landscape:flex-col landscape:px-1 landscape:py-1.5"
        style={glassStyle}
      >
        {/* 1. Albums / Home */}
        <button
          aria-current={isHome ? 'page' : undefined}
          aria-label="专辑列表"
          className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border-0 text-inherit transition-all active:scale-95"
          onClick={handleGoHome}
          style={{
            backgroundColor: isHome ? activePillBg : 'transparent',
            opacity: isHome ? 1 : 0.78,
          }}
          title="专辑列表"
          type="button"
        >
          <svg
            aria-hidden="true"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="1.5"
            viewBox="0 0 24 24"
          >
            <path d="M16.2127 10.8085L19.0212 9.68508C21.0071 8.89073 22 8.49355 22 8C22 7.50645 21.0071 7.10927 19.0212 6.31492L16.2127 5.19153C14.2268 4.39718 13.2339 4 12 4C10.7661 4 9.77318 4.39718 7.7873 5.19153L4.97883 6.31492C2.99294 7.10927 2 7.50645 2 8C2 8.49355 2.99294 8.89073 4.97883 9.68508L7.7873 10.8085C9.77318 11.6028 10.7661 12 12 12C13.2339 12 14.2268 11.6028 16.2127 10.8085Z" />
            <path d="M5.76613 10L4.97883 10.3149C2.99294 11.1093 2 11.5065 2 12C2 12.4935 2.99294 12.8907 4.97883 13.6851L7.7873 14.8085C9.77318 15.6028 10.7661 16 12 16C13.2339 16 14.2268 15.6028 16.2127 14.8085L19.0212 13.6851C21.0071 12.8907 22 12.4935 22 12C22 11.5065 21.0071 11.1093 19.0212 10.3149L18.2339 10" />
            <path d="M5.76613 14L4.97883 14.3149C2.99294 15.1093 2 15.5065 2 16C2 16.4935 2.99294 16.8907 4.97883 17.6851L7.7873 18.8085C9.77318 19.6028 10.7661 20 12 20C13.2339 20 14.2268 19.6028 16.2127 18.8085L19.0212 17.6851C21.0071 16.8907 22 16.4935 22 16C22 15.5065 21.0071 15.1093 19.0212 14.3149L18.2339 14" />
          </svg>
        </button>

        {/* 2. Middle combined control: Now Playing cover + Play/Pause */}
        <div
          className="flex flex-row items-center gap-1.5 rounded-full px-1.5 py-1 transition-colors duration-200 landscape:flex-col landscape:px-1 landscape:py-1.5"
          style={middleGroupStyle}
        >
          <button
            aria-current={isPlayer ? 'page' : undefined}
            aria-label={
              playingAlbum ? `进入正在播放（${playingAlbum.title}）` : '暂无正在播放的专辑'
            }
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
            aria-label={
              player.isPlaying ? '暂停播放' : playingAlbum ? '继续播放' : '放入唱片并开始播放'
            }
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-inherit transition-all active:scale-95 disabled:cursor-default"
            disabled={!canTogglePlay}
            onClick={handleTogglePlay}
            style={{ opacity: canTogglePlay ? 1 : 0.4 }}
            title={player.isPlaying ? '暂停' : '播放'}
            type="button"
          >
            {player.isPlaying ? (
              <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 16 16">
                <rect height="11" rx="1.2" width="3.5" x="3" y="2.5" />
                <rect height="11" rx="1.2" width="3.5" x="9.5" y="2.5" />
              </svg>
            ) : (
              <svg className="h-4 w-4 translate-x-px" fill="currentColor" viewBox="0 0 16 16">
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
            aria-hidden="true"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="1.5"
            viewBox="0 0 24 24"
          >
            <path d="M15 6L3 6" />
            <path d="M13 10L3 10" />
            <path d="M9 14H3" />
            <path d="M8 18H3" />
            <path d="M17 16.5V12.5V8" />
            <circle cx="14.5" cy="16.5" r="2.5" />
            <path d="M21 12C18.7909 12 17 10.2091 17 8" />
          </svg>
        </button>
      </aside>
    </div>
  )
}
