import { useNavigate, useRouterState } from '@tanstack/react-router'
import { Glass } from 'glisse'
import { useEffect, useRef } from 'react'

import { SnowCap } from '#/components/SeasonalSnow'
import {
  cancelAlbumTransition,
  triggerAlbumOpen,
  triggerAlbumReturn,
  triggerAlbumToPlayer,
  triggerHomeToPlayer,
  triggerNotFoundExitToHome,
  triggerPlayerExitToAlbum,
  triggerPlayerExitToHome,
} from '#/lib/albumTransition'
import { playTrack, togglePlayPause, useAudioPlayerMeta } from '#/lib/audioPlayer'
import {
  getFirstPlayableEntry,
  getMediaUrl,
  getOptimizedCoverUrl,
  isOptimizedCoverUnavailable,
} from '#/lib/catalog'
import { useCatalog } from '#/lib/catalogContext'
import { useColorScheme } from '#/lib/colorScheme'
import { useGyroPermission, useReducedMotion } from '#/lib/gyroPermission'
import { showToast } from '#/lib/toast'

const GYRO_PROMPT_TOAST_ID = 'gyro-permission-prompt'

export function PlayerDock() {
  const { albumMap, albums } = useCatalog()
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const player = useAudioPlayerMeta()
  const { resolvedScheme } = useColorScheme()
  const reducedMotion = useReducedMotion()
  const { needsGyroPermission, requestGyroAccess } = useGyroPermission(reducedMotion)

  const playingAlbum = player.albumSlug ? (albumMap.get(player.albumSlug) ?? null) : null
  const isHome = pathname === '/'
  const isPlayer = pathname === '/player'
  const showGyroPrompt = needsGyroPermission && !reducedMotion && (isHome || isPlayer)
  const albumRouteMatch = pathname.startsWith('/album/') ? pathname.slice('/album/'.length) : null
  const viewedAlbum = albumRouteMatch ? (albumMap.get(albumRouteMatch) ?? null) : null
  const usesShelfTheme = isHome || (!isPlayer && !viewedAlbum)

  const isDarkSurface = isPlayer
    ? playingAlbum
      ? playingAlbum.theme.isDark
      : true
    : Boolean(viewedAlbum?.theme.isDark)
  const dockTheme = usesShelfTheme ? resolvedScheme : isDarkSurface ? 'dark' : 'light'
  const dockColor = usesShelfTheme
    ? 'var(--glass-text)'
    : isDarkSurface
      ? 'rgba(255, 255, 255, 0.94)'
      : 'rgba(18, 18, 22, 0.9)'
  const firstPlayable = getFirstPlayableEntry(albums)
  const firstAlbum = firstPlayable?.album ?? null
  const firstTrack = firstPlayable?.track ?? null
  const canTogglePlay = Boolean(playingAlbum) || (isPlayer && Boolean(firstAlbum && firstTrack))

  const coverUrl = playingAlbum
    ? ((isOptimizedCoverUnavailable() ? null : getOptimizedCoverUrl(playingAlbum.cover.key)) ??
      getMediaUrl(playingAlbum.cover.key))
    : null

  const activePillBg = usesShelfTheme
    ? 'var(--dock-pill-bg)'
    : isDarkSurface
      ? 'rgba(255, 255, 255, 0.2)'
      : 'rgba(18, 18, 22, 0.09)'
  const middleGroupStyle = usesShelfTheme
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
  const hasPromptedGyroRef = useRef(false)

  useEffect(() => {
    if (!showGyroPrompt || hasPromptedGyroRef.current) {
      return
    }
    hasPromptedGyroRef.current = true
    showToast('可开启体感效果', {
      id: GYRO_PROMPT_TOAST_ID,
      action: {
        label: '开启',
        onClick: () => {
          void requestGyroAccess()
        },
      },
    })
  }, [showGyroPrompt, requestGyroAccess])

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
    if (!viewedAlbum && triggerNotFoundExitToHome()) {
      return
    }
    cancelAlbumTransition()
    void navigate({ to: '/' })
  }

  const handleGoPlayer = () => {
    if (isPlayer || !playingAlbum) {
      return
    }
    if (isHome && triggerHomeToPlayer(playingAlbum.slug)) {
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
      <div className="relative">
        <SnowCap className="landscape:hidden" variant="pill" />
        <SnowCap className="hidden landscape:block" variant="icon" />
        <Glass
          aria-label="导航与播放控制"
          className="pointer-events-auto flex flex-row items-center gap-1.5 rounded-full p-1 transition-colors duration-300 landscape:flex-col"
          data-theme={dockTheme}
          interactive
          onPointerDown={(event) => event.stopPropagation()}
          role="navigation"
          style={{ color: dockColor }}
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
              className="h-5 w-5 rotate-90 transition-transform duration-300 landscape:rotate-0"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.5"
              viewBox="0 0 24 24"
            >
              <path d="M12 4.5V19.5" />
              <path d="M9.5 6.8L7.2 5.4C6.8 5.16 6.3 5.45 6.3 5.92V18.08C6.3 18.55 6.8 18.84 7.2 18.6L9.5 17.2" />
              <path d="M5.5 6.3L3.4 5.2C3.03 5.01 2.6 5.28 2.6 5.69V18.31C2.6 18.72 3.03 18.99 3.4 18.8L5.5 17.7" />
              <path d="M14.5 6.8L16.8 5.4C17.2 5.16 17.7 5.45 17.7 5.92V18.08C17.7 18.55 17.2 18.84 16.8 18.6L14.5 17.2" />
              <path d="M18.5 6.3L20.6 5.2C20.97 5.01 21.4 5.28 21.4 5.69V18.31C21.4 18.72 20.97 18.99 20.6 18.8L18.5 17.7" />
            </svg>
          </button>

          {/* 2. Middle combined control: Now Playing cover + Play/Pause */}
          <div
            className="flex flex-row items-center gap-1.5 rounded-full p-1 transition-colors duration-200 landscape:flex-col"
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
                player.error
                  ? '音频加载失败，点击重试'
                  : player.isLoading && player.isPlaying
                    ? '正在缓冲，点击暂停'
                    : player.isPlaying
                      ? '暂停播放'
                      : playingAlbum
                        ? '继续播放'
                        : '放入唱片并开始播放'
              }
              className="relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-inherit transition-all active:scale-95 disabled:cursor-default"
              disabled={!canTogglePlay}
              onClick={handleTogglePlay}
              style={{ opacity: canTogglePlay ? 1 : 0.4 }}
              title={
                player.error
                  ? '音频加载失败，点击重试'
                  : player.isLoading && player.isPlaying
                    ? '正在缓冲…'
                    : player.isPlaying
                      ? '暂停'
                      : '播放'
              }
              type="button"
            >
              {player.isLoading && player.isPlaying ? (
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full animate-spin opacity-60 motion-reduce:animate-none"
                  fill="none"
                  viewBox="0 0 32 32"
                >
                  <circle
                    cx="16"
                    cy="16"
                    r="15.25"
                    stroke="currentColor"
                    strokeDasharray="26 72"
                    strokeLinecap="round"
                    strokeWidth="1.5"
                  />
                </svg>
              ) : null}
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
        </Glass>
      </div>
    </div>
  )
}
