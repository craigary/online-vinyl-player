import { useNavigate } from '@tanstack/react-router'

import { requestOpenPlayerOnAlbum, togglePlayPause, useAudioPlayer } from '#/lib/audioPlayer'
import {
  albumMap,
  getMediaUrl,
  getOptimizedCoverUrl,
  isOptimizedCoverUnavailable,
} from '#/lib/catalog'

export interface PlayerDockProps {
  /** Which surface is currently active. */
  surface: 'shelf' | 'detail' | 'player'
  /** Optional handler when clicking the shelf icon (e.g. album detail's 3D return). */
  onGoShelf?: () => void
  /** Optional handler to toggle between album tracklist and vinyl turntable. */
  onTogglePlayerView?: () => void
  /** Theme polarity for glass contrast. */
  isDarkSurface?: boolean
}

export function PlayerDock({
  surface,
  onGoShelf,
  onTogglePlayerView,
  isDarkSurface = false,
}: PlayerDockProps) {
  const navigate = useNavigate()
  const player = useAudioPlayer()
  const playingAlbum = player.albumSlug ? (albumMap.get(player.albumSlug) ?? null) : null

  // On the 3D shelf, only show the floating mini-dock once something has been played
  if (surface === 'shelf' && !playingAlbum) {
    return null
  }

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
        background: 'rgba(255, 255, 255, 0.54)',
        borderColor: 'rgba(255, 255, 255, 0.72)',
        color: 'rgba(18, 18, 22, 0.9)',
        boxShadow: '0 12px 32px rgba(0, 0, 0, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
      }

  const activePillBg = isDarkSurface ? 'rgba(255, 255, 255, 0.18)' : 'rgba(18, 18, 22, 0.09)'

  const handleGoShelf = () => {
    if (onGoShelf) {
      onGoShelf()
    } else {
      void navigate({ to: '/' })
    }
  }

  const handleOpenPlayingAlbum = () => {
    if (surface === 'detail' && onTogglePlayerView) {
      onTogglePlayerView()
      return
    }
    if (playingAlbum) {
      requestOpenPlayerOnAlbum(playingAlbum.slug)
      void navigate({
        to: '/album/$albumSlug',
        params: { albumSlug: playingAlbum.slug },
      })
    }
  }

  // On shelf: compact floating pill in bottom-right (landscape) / bottom-center (portrait)
  if (surface === 'shelf' && playingAlbum) {
    const activeTrack = playingAlbum.tracks.find((t) => t.id === player.trackId)
    return (
      <div
        className="fixed right-5 bottom-[max(20px,env(safe-area-inset-bottom))] z-30 flex items-center gap-2.5 rounded-full border p-1.5 pr-3 backdrop-blur-xl"
        style={glassStyle}
      >
        <button
          aria-label={`打开正在播放的《${playingAlbum.title}》`}
          className="flex cursor-pointer items-center gap-2.5 border-0 bg-transparent p-0 text-left text-inherit"
          onClick={handleOpenPlayingAlbum}
          type="button"
        >
          <span
            className="vinyl-spin-layer relative block h-9 w-9 shrink-0 overflow-hidden rounded-full shadow-sm"
            style={{
              animationPlayState: player.isPlaying ? 'running' : 'paused',
              backgroundColor: playingAlbum.theme.dominant,
            }}
          >
            {coverUrl ? (
              <img
                alt={playingAlbum.title}
                className="h-full w-full object-cover"
                draggable={false}
                src={coverUrl}
              />
            ) : null}
          </span>
          <span className="max-w-36 min-w-0">
            <span className="block truncate text-xs font-semibold">
              {activeTrack?.title ?? playingAlbum.title}
            </span>
            <span className="block truncate text-[11px] opacity-65">{playingAlbum.title}</span>
          </span>
        </button>

        <button
          aria-label={player.isPlaying ? '暂停' : '播放'}
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 text-inherit transition-transform active:scale-95"
          onClick={() => togglePlayPause()}
          style={{ backgroundColor: activePillBg }}
          type="button"
        >
          {player.isPlaying ? (
            <svg className="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 16 16">
              <rect height="11" rx="1.2" width="3.5" x="3" y="2.5" />
              <rect height="11" rx="1.2" width="3.5" x="9.5" y="2.5" />
            </svg>
          ) : (
            <svg
              className="h-3.5 w-3.5 translate-x-[0.5px]"
              fill="currentColor"
              viewBox="0 0 16 16"
            >
              <path d="M4 2.75a.75.75 0 0 1 1.14-.64l8.5 5.25a.75.75 0 0 1 0 1.28l-8.5 5.25A.75.75 0 0 1 4 13.25V2.75Z" />
            </svg>
          )}
        </button>
      </div>
    )
  }

  // On album detail / player: landscape right-side vertical Liquid Glass capsule (MD Vinyl style)
  return (
    <aside
      aria-label="视图与播放控制"
      className="fixed top-1/2 right-5 z-30 hidden -translate-y-1/2 flex-col items-center gap-1.5 rounded-full border p-1.5 backdrop-blur-2xl landscape:flex"
      style={glassStyle}
    >
      {/* 1. Return directly to 3D Shelf */}
      <button
        aria-label="返回黑胶书架"
        className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-inherit transition-opacity hover:opacity-100 active:scale-95"
        onClick={handleGoShelf}
        style={{ opacity: 0.8 }}
        title="返回书架"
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

      {/* 2. Center mini vinyl + Play/Pause capsule */}
      <div
        className="flex flex-col items-center gap-2 rounded-full px-1 py-1.5"
        style={{
          backgroundColor: surface === 'player' ? activePillBg : 'transparent',
        }}
      >
        <button
          aria-label="切换到唱机视图"
          className="relative flex h-8 w-8 cursor-pointer items-center justify-center overflow-hidden rounded-full border-0 p-0 shadow-sm transition-transform active:scale-95"
          onClick={() => {
            if (surface === 'detail' && onTogglePlayerView) {
              onTogglePlayerView()
            } else if (playingAlbum) {
              handleOpenPlayingAlbum()
            }
          }}
          style={{
            backgroundColor: playingAlbum?.theme.dominant ?? 'rgba(128,128,128,0.28)',
          }}
          title="黑胶唱机"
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
            <span className="h-2.5 w-2.5 rounded-full bg-current opacity-60" />
          )}
        </button>

        <button
          aria-label={player.isPlaying ? '暂停播放' : '开始播放'}
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-inherit transition-transform active:scale-95"
          onClick={() => {
            if (playingAlbum) {
              togglePlayPause()
            } else if (onTogglePlayerView) {
              onTogglePlayerView()
            }
          }}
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

      {/* 3. Toggle Tracklist / Detail view */}
      <button
        aria-label={surface === 'player' ? '查看曲目列表' : '切换到唱机视图'}
        className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border-0 text-inherit transition-opacity active:scale-95"
        onClick={onTogglePlayerView}
        style={{
          backgroundColor: surface === 'detail' ? activePillBg : 'transparent',
          opacity: surface === 'detail' ? 1 : 0.8,
        }}
        title="曲目列表"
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
