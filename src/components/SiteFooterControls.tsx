import { useRouterState } from '@tanstack/react-router'
import { useState } from 'react'

import { Modal } from '#/components/Modal'
import { useAudioPlayerMeta } from '#/lib/audioPlayer'
import { albumMap, catalog } from '#/lib/catalog'
import { useColorScheme, type ColorSchemePreference } from '#/lib/colorScheme'

const SITE_TITLE = `${catalog.artist.name} FM`
const CURRENT_YEAR = new Date().getFullYear()

function getColorSchemeLabel(
  preference: ColorSchemePreference,
  systemScheme: 'light' | 'dark'
): string {
  if (preference === 'system') {
    const resolvedLabel = systemScheme === 'dark' ? '深色' : '浅色'
    return `外观：跟随系统（当前${resolvedLabel}），点击切换为深色`
  }
  if (preference === 'dark') {
    return '外观：深色，点击切换为浅色'
  }
  return '外观：浅色，点击切换为跟随系统'
}

export function SiteFooterControls() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const player = useAudioPlayerMeta()
  const { preference, systemScheme, cyclePreference } = useColorScheme()
  const [isAboutModalOpen, setIsAboutModalOpen] = useState(false)

  const isHome = pathname === '/'
  const isPlayer = pathname === '/player'
  const rawAlbumSlug = pathname.startsWith('/album/') ? pathname.slice('/album/'.length) : null
  const albumSlug = rawAlbumSlug ? rawAlbumSlug.replace(/\/+$/, '') : null
  const viewedAlbum = albumSlug ? (albumMap.get(albumSlug) ?? null) : null
  const playingAlbum = player.albumSlug ? (albumMap.get(player.albumSlug) ?? null) : null

  // Match ShareButton and SiteLogo visibility: only show on the three primary routes
  if (!isHome && !isPlayer && !viewedAlbum) {
    return null
  }

  const isDarkSurface = isPlayer
    ? playingAlbum
      ? playingAlbum.theme.isDark
      : true
    : Boolean(viewedAlbum?.theme.isDark)

  const glassStyle = isHome
    ? {
        background: 'var(--glass-bg)',
        borderColor: 'var(--glass-border)',
        color: 'var(--glass-text)',
        boxShadow: '0 8px 24px var(--glass-shadow)',
        outlineColor: 'var(--glass-text)',
      }
    : isDarkSurface
      ? {
          background: 'rgba(255, 255, 255, 0.14)',
          borderColor: 'rgba(255, 255, 255, 0.24)',
          color: 'rgba(255, 255, 255, 0.94)',
          boxShadow: '0 10px 28px rgba(0, 0, 0, 0.24)',
          outlineColor: 'rgba(255, 255, 255, 0.94)',
        }
      : {
          background: 'rgba(255, 255, 255, 0.56)',
          borderColor: 'rgba(255, 255, 255, 0.74)',
          color: 'rgba(18, 18, 22, 0.9)',
          boxShadow: '0 8px 24px rgba(0, 0, 0, 0.12)',
          outlineColor: 'rgba(18, 18, 22, 0.9)',
        }

  const colophonStyle = isHome
    ? {
        color: 'var(--text-primary)',
        outlineColor: 'var(--text-primary)',
      }
    : isDarkSurface
      ? {
          color: 'rgba(255, 255, 255, 0.94)',
          outlineColor: 'rgba(255, 255, 255, 0.94)',
        }
      : {
          color: 'rgba(18, 18, 22, 0.92)',
          outlineColor: 'rgba(18, 18, 22, 0.92)',
        }

  const colorSchemeLabel = getColorSchemeLabel(preference, systemScheme)

  return (
    <>
      {/* Bottom-left colophon (desktop text) */}
      <button
        aria-label="关于与致谢"
        className="group fixed bottom-5 left-[29px] z-30 hidden h-8 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-xs tracking-wide opacity-45 transition-[color,opacity] duration-560 ease-[cubic-bezier(0.22,1,0.36,1)] hover:opacity-85 focus-visible:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 active:opacity-65 motion-reduce:transition-none landscape:inline-flex"
        onClick={() => setIsAboutModalOpen(true)}
        onPointerDown={(event) => event.stopPropagation()}
        style={colophonStyle}
        title="关于、致谢与免责声明"
        type="button"
      >
        <span className="tabular-nums" suppressHydrationWarning>
          © {CURRENT_YEAR}
        </span>
        <span aria-hidden="true" className="opacity-60">
          ·
        </span>
        <span>
          灵感来自「
          <span className="underline decoration-current/35 underline-offset-3 transition-[text-decoration-color] duration-200 group-hover:decoration-current/80">
            谜底黑胶
          </span>
          」
        </span>
      </button>

      {/* Bottom-left info glass button (mobile portrait) */}
      <button
        aria-label="关于、致谢与免责声明"
        className="fixed bottom-[calc(max(16px,env(safe-area-inset-bottom,0px))+9px)] left-4 z-30 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border backdrop-blur-2xl transition-all duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-95 landscape:hidden"
        onClick={() => setIsAboutModalOpen(true)}
        onPointerDown={(event) => event.stopPropagation()}
        style={glassStyle}
        title="关于、致谢与免责声明"
        type="button"
      >
        <svg
          aria-hidden="true"
          className="h-4 w-4"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.7"
          viewBox="0 0 24 24"
        >
          <circle cx="12" cy="7.5" fill="currentColor" r="1.15" stroke="none" />
          <path d="M12 11.5v5.5" />
        </svg>
      </button>

      {/* Bottom-right color-scheme cycle button (home only): system -> dark -> light */}
      {isHome ? (
        <button
          aria-label={colorSchemeLabel}
          className="fixed right-4 bottom-[calc(max(16px,env(safe-area-inset-bottom,0px))+9px)] z-30 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border backdrop-blur-2xl transition-all duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-95 landscape:right-[29px] landscape:bottom-5"
          onClick={cyclePreference}
          onPointerDown={(event) => event.stopPropagation()}
          style={glassStyle}
          title={colorSchemeLabel}
          type="button"
        >
          {preference === 'system' ? (
            <svg
              aria-hidden="true"
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.6"
              viewBox="0 0 24 24"
            >
              <rect height="13" rx="2" width="18" x="3" y="4" />
              <path d="M8 20h8M12 17v3" />
            </svg>
          ) : preference === 'dark' ? (
            <svg
              aria-hidden="true"
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.6"
              viewBox="0 0 24 24"
            >
              <path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11Z" />
            </svg>
          ) : (
            <svg
              aria-hidden="true"
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.6"
              viewBox="0 0 24 24"
            >
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2.5v2.2M12 19.3v2.2M4.93 4.93l1.56 1.56M17.51 17.51l1.56 1.56M2.5 12h2.2M19.3 12h2.2M4.93 19.07l1.56-1.56M17.51 6.49l1.56-1.56" />
            </svg>
          )}
        </button>
      ) : null}

      <Modal
        onClose={() => setIsAboutModalOpen(false)}
        open={isAboutModalOpen}
        subtitle={`© ${CURRENT_YEAR}`}
        title={SITE_TITLE}
        titleClassName="font-album-title"
      >
        <div className="space-y-6 select-text">
          <section className="space-y-2.5">
            <h2 className="text-xs font-medium tracking-wider text-(--modal-subtitle) uppercase">
              致谢 · Credits
            </h2>
            <p>
              本站的唱片陈列、黑胶唱盘与交互质感，核心灵感来自非常优秀的黑胶播放器应用
              <strong className="font-medium text-(--modal-text)">「谜底黑胶（MD Vinyl）」</strong>
              （来自谜底科技 MD Studio）。如果你喜欢这种数字黑胶的聆听体验，欢迎支持正版应用：
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-sm">
              <a
                className="font-medium text-(--modal-text) underline decoration-current/35 underline-offset-4 transition-[text-decoration-color] hover:decoration-current"
                href="https://apps.apple.com/app/id1606306441"
                rel="noopener noreferrer"
                target="_blank"
              >
                App Store↗
              </a>
            </div>
            <p className="pt-1">
              项目构想受到{' '}
              <a
                className="font-medium text-(--modal-text) underline decoration-current/35 underline-offset-4 transition-[text-decoration-color] hover:decoration-current"
                href="https://ventuss.xyz/blog/ilovenanjing/zh/"
                rel="noopener noreferrer"
                target="_blank"
              >
                ventuss 的博客文章 ↗
              </a>{' '}
              启发，站内曲库整理自{' '}
              <a
                className="font-medium text-(--modal-text) underline decoration-current/35 underline-offset-4 transition-[text-decoration-color] hover:decoration-current"
                href="https://huggingface.co/datasets/ventuss/nanjing-lizhi"
                rel="noopener noreferrer"
                target="_blank"
              >
                ventuss/nanjing-lizhi ↗
              </a>
              。
            </p>
          </section>

          <section className="space-y-2.5">
            <h2 className="text-xs font-medium tracking-wider text-(--modal-subtitle) uppercase">
              免责声明 · Disclaimer
            </h2>
            <p>本站为非官方、非商业性质的乐迷个人项目，不包含任何广告、付费或盈利行为。</p>
            <p>
              站内展示的所有音频、歌词、专辑封面与相关资料，其著作权及相关权益均归原音乐人李志及相关合法版权方所有，仅供个人学习、交流与欣赏之用。如涉及任何版权异议，请通过下方邮箱联系告知，本站第一时间配合移除。
            </p>
          </section>

          <section className="space-y-2.5">
            <h2 className="text-xs font-medium tracking-wider text-(--modal-subtitle) uppercase">
              作者与联系 · Contact
            </h2>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm">
              <a
                className="font-medium text-(--modal-text) underline decoration-current/35 underline-offset-4 transition-[text-decoration-color] hover:decoration-current"
                href="https://craigary.net"
                rel="noopener noreferrer"
                target="_blank"
              >
                个人主页 ↗
              </a>
              <a
                className="font-medium text-(--modal-text) underline decoration-current/35 underline-offset-4 transition-[text-decoration-color] hover:decoration-current"
                href="https://x.com/craigaryhart"
                rel="noopener noreferrer"
                target="_blank"
              >
                X.com ↗
              </a>
              <a
                className="font-medium text-(--modal-text) underline decoration-current/35 underline-offset-4 transition-[text-decoration-color] hover:decoration-current"
                href="mailto:i@craigary.net"
              >
                发邮件
              </a>
            </div>
          </section>
        </div>
      </Modal>
    </>
  )
}
