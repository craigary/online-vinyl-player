import { useRouterState } from '@tanstack/react-router'
import { type KeyboardEvent as ReactKeyboardEvent, useId, useRef, useState } from 'react'

import { LiquidGlassButton } from '#/components/LiquidGlassButton'
import { Modal } from '#/components/Modal'
import { CHANGELOG_ENTRIES } from '#/data/changelog'
import { clearAudioCache, formatCacheBytes, useAudioCacheStats } from '#/lib/audioCache'
import { useAudioPlayerMeta } from '#/lib/audioPlayer'
import { useCatalog } from '#/lib/catalogContext'
import { useColorScheme, type ColorSchemePreference } from '#/lib/colorScheme'

const CURRENT_YEAR = new Date().getFullYear()
const ABOUT_TABS = [
  { id: 'about', label: '关于' },
  { id: 'changelog', label: '更新日志' },
] as const

type AboutTabId = (typeof ABOUT_TABS)[number]['id']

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
  const { albumMap, catalog } = useCatalog()
  const siteTitle = `${catalog.artist.name} FM`
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const player = useAudioPlayerMeta()
  const { preference, systemScheme, resolvedScheme, cyclePreference } = useColorScheme()
  const [isAboutModalOpen, setIsAboutModalOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<AboutTabId>('about')
  const [isClearingCache, setIsClearingCache] = useState(false)
  const [cacheClearedNotice, setCacheClearedNotice] = useState(false)
  const tabIdPrefix = useId()
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const cacheStats = useAudioCacheStats(isAboutModalOpen)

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
  const buttonTheme = isHome ? resolvedScheme : isDarkSurface ? 'dark' : 'light'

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

  const handleCloseAboutModal = () => {
    setIsAboutModalOpen(false)
    setCacheClearedNotice(false)
  }

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % ABOUT_TABS.length
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + ABOUT_TABS.length) % ABOUT_TABS.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = ABOUT_TABS.length - 1
    }
    if (nextIndex === null) {
      return
    }
    event.preventDefault()
    const nextTab = ABOUT_TABS[nextIndex]
    setActiveTab(nextTab.id)
    tabRefs.current[nextIndex]?.focus()
  }

  const handleClearAudioCache = async () => {
    if (isClearingCache || cacheStats.trackCount === 0) {
      return
    }
    setIsClearingCache(true)
    setCacheClearedNotice(false)
    try {
      await clearAudioCache()
      setCacheClearedNotice(true)
    } finally {
      setIsClearingCache(false)
    }
  }

  const aboutModalTabs = (
    <div aria-label="关于与更新日志" className="modal-tablist" role="tablist">
      {ABOUT_TABS.map((tab, index) => {
        const isSelected = activeTab === tab.id
        return (
          <button
            aria-selected={isSelected}
            className="modal-tab focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--modal-close-outline)"
            id={`${tabIdPrefix}-${tab.id}`}
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            onKeyDown={(event) => handleTabKeyDown(event, index)}
            ref={(el) => {
              tabRefs.current[index] = el
            }}
            role="tab"
            tabIndex={isSelected ? 0 : -1}
            type="button"
          >
            {tab.label}
          </button>
        )
      })}
    </div>
  )

  return (
    <>
      {/* Bottom-left colophon (desktop text) */}
      <button
        aria-label="关于与致谢"
        className="group fixed bottom-5 left-7.25 z-30 hidden h-8 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-xs tracking-wide opacity-45 transition-[color,opacity] duration-560 ease-[cubic-bezier(0.22,1,0.36,1)] hover:opacity-85 focus-visible:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 active:opacity-65 motion-reduce:transition-none landscape:inline-flex"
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
      <LiquidGlassButton
        aria-label="关于、致谢与免责声明"
        containerClassName="fixed bottom-[calc(max(16px,env(safe-area-inset-bottom,0px))+9px)] left-4 z-30 landscape:hidden"
        icon={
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
        }
        onClick={() => setIsAboutModalOpen(true)}
        onPointerDown={(event) => event.stopPropagation()}
        size="md"
        theme={buttonTheme}
        title="关于、致谢与免责声明"
      />

      {/* Bottom-right color-scheme cycle button (home only): system -> dark -> light */}
      {isHome ? (
        <LiquidGlassButton
          aria-label={colorSchemeLabel}
          containerClassName="fixed right-4 bottom-[calc(max(16px,env(safe-area-inset-bottom,0px))+9px)] z-30 landscape:right-[29px] landscape:bottom-5"
          icon={
            preference === 'system' ? (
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
            )
          }
          onClick={cyclePreference}
          onPointerDown={(event) => event.stopPropagation()}
          size="md"
          theme={buttonTheme}
          title={colorSchemeLabel}
        />
      ) : null}

      <Modal
        headerExtra={aboutModalTabs}
        onClose={handleCloseAboutModal}
        open={isAboutModalOpen}
        scrollResetKey={activeTab}
        subtitle={`© ${CURRENT_YEAR}`}
        title={siteTitle}
        titleClassName="font-album-title"
      >
        <div
          aria-labelledby={`${tabIdPrefix}-about`}
          hidden={activeTab !== 'about'}
          role="tabpanel"
        >
          <div className="space-y-6 select-text">
            <section className="space-y-2.5">
              <h2 className="text-xs font-medium tracking-wider text-(--modal-subtitle) uppercase">
                致谢 · Credits
              </h2>
              <p>
                本站的唱片陈列、黑胶唱盘与交互质感，核心灵感来自非常优秀的黑胶播放器应用
                <strong className="font-medium text-(--modal-text)">
                  「谜底黑胶（MD Vinyl）」
                </strong>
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

            <section className="space-y-2.5 rounded-2xl border border-[color-mix(in_srgb,var(--modal-text)_10%,transparent)] bg-[color-mix(in_srgb,var(--modal-text)_3.5%,transparent)] p-4 sm:p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-xs font-medium tracking-wider text-(--modal-subtitle) uppercase">
                  音频缓存 · Audio Cache
                </h2>
                {cacheStats.supported ? (
                  <button
                    className="cursor-pointer rounded-full border border-[color-mix(in_srgb,var(--modal-text)_16%,transparent)] bg-transparent px-3 py-1 text-xs font-medium text-(--modal-text) transition-[opacity,background-color] hover:bg-(--modal-close-hover-bg) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--modal-close-outline) disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
                    disabled={
                      isClearingCache || cacheStats.isLoading || cacheStats.trackCount === 0
                    }
                    onClick={() => void handleClearAudioCache()}
                    type="button"
                  >
                    {isClearingCache ? '清理中…' : '清除缓存'}
                  </button>
                ) : null}
              </div>
              <p className="text-sm leading-relaxed">
                已播放的歌曲与歌词会自动缓存至本地浏览器（上限{' '}
                <span className="tabular-nums">{formatCacheBytes(cacheStats.maxBytes)}</span>
                ），再次收听时可更快起播并减少流量消耗。
              </p>
              <p className="text-xs text-(--modal-subtitle) tabular-nums">
                {cacheStats.isLoading
                  ? '正在读取缓存状态…'
                  : !cacheStats.supported
                    ? '当前浏览器环境不支持本地缓存'
                    : cacheClearedNotice && cacheStats.trackCount === 0
                      ? '已清除本地音频缓存'
                      : `当前已缓存 ${cacheStats.trackCount} 首 · ${formatCacheBytes(cacheStats.totalBytes)} / ${formatCacheBytes(cacheStats.maxBytes)}`}
              </p>
            </section>
          </div>
        </div>

        <div
          aria-labelledby={`${tabIdPrefix}-changelog`}
          hidden={activeTab !== 'changelog'}
          role="tabpanel"
          tabIndex={activeTab === 'changelog' ? 0 : undefined}
        >
          <div className="space-y-6 select-text">
            {CHANGELOG_ENTRIES.map((entry) => (
              <section className="space-y-2.5" key={entry.date}>
                <h2 className="text-xs font-medium tracking-wider text-(--modal-subtitle) tabular-nums">
                  {entry.date}
                </h2>
                <ul className="m-0 list-disc space-y-2 pl-4.5">
                  {entry.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      </Modal>
    </>
  )
}
