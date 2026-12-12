import { useNavigate, useRouterState } from '@tanstack/react-router'
import { Menu, type MenuEntry } from 'glisse'
import { type CSSProperties, useState } from 'react'
import { encode as encodeQr } from 'uqr'

import { Modal } from '#/components/Modal'
import { SnowCap } from '#/components/SeasonalSnow'
import { openAboutModal } from '#/components/SiteFooterControls'
import { useAudioPlayerMeta } from '#/lib/audioPlayer'
import { useCatalog } from '#/lib/catalogContext'
import { useColorScheme } from '#/lib/colorScheme'
import {
  getInstallGuideKind,
  type InstallGuideKind,
  openInstalledPwa,
  triggerNativePwaInstall,
  usePwaInstallState,
} from '#/lib/pwaInstall'
import { showToast } from '#/lib/toast'

const FEEDBACK_EMAIL = 'i@craigary.net'
const GITHUB_REPO_URL = 'https://github.com/craigary/online-vinyl-player'

interface SharePayload {
  path: string
  title: string
  feedbackSubject: string
}

type WeChatShareMode = 'desktop-qr' | 'mobile-browser' | 'wechat-browser'

interface QrSvgData {
  size: number
  path: string
}

interface WeChatModalState {
  mode: WeChatShareMode
  subtitle: string
  url: string
  qr: QrSvgData | null
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') {
    return false
  }
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function openShareWindow(url: string): void {
  if (typeof window === 'undefined') {
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

/**
 * Glisse Menu fires `onSelect` synchronously inside `pointerup` and immediately
 * sets `pointer-events: none` on the leaving card. Swallow the browser's
 * trailing trusted `click` from that same tap/click so it cannot fall through
 * to interactive elements (like album sleeves) behind the menu.
 */
function swallowTrailingMenuClick(): void {
  if (typeof window === 'undefined') {
    return
  }
  const cleanup = () => {
    window.removeEventListener('click', handleClick, true)
    window.removeEventListener('pointerdown', cleanup, true)
    window.clearTimeout(timerId)
  }
  const handleClick = (event: MouseEvent) => {
    if (!event.isTrusted) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
    cleanup()
  }
  const timerId = window.setTimeout(cleanup, 350)
  window.addEventListener('click', handleClick, true)
  window.addEventListener('pointerdown', cleanup, true)
}

function getWeChatShareMode(): WeChatShareMode {
  if (typeof navigator === 'undefined') {
    return 'desktop-qr'
  }
  const ua = navigator.userAgent
  if (/MicroMessenger/i.test(ua)) {
    return 'wechat-browser'
  }
  const isTouchMobileUa = /Android|iPhone|iPod|Mobile/i.test(ua)
  const isIpad =
    /iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const isCoarsePointer =
    typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
  if (isTouchMobileUa || isIpad || isCoarsePointer) {
    return 'mobile-browser'
  }
  return 'desktop-qr'
}

function buildQrSvgPath(url: string): QrSvgData {
  const { size, data } = encodeQr(url, { border: 2, ecc: 'M' })
  let path = ''
  for (let y = 0; y < size; y += 1) {
    const row = data[y]
    for (let x = 0; x < size; x += 1) {
      if (row[x]) {
        path += `M${x} ${y}h1v1h-1z`
      }
    }
  }
  return { size, path }
}

const moreTriggerIcon = (
  <span className="flex h-4 w-4 items-center justify-center">
    <svg aria-hidden="true" className="h-4 w-4 opacity-90" fill="currentColor" viewBox="0 0 24 24">
      <circle cx="5" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="19" cy="12" r="1.75" />
    </svg>
  </span>
)

const wechatIcon = (
  <svg aria-hidden="true" fill="currentColor" viewBox="-2 -2 28 28">
    <path d="M8.691 2.188C3.891 2.188 0 5.476 0 9.53c0 2.212 1.17 4.203 3.002 5.55a.59.59 0 0 1 .213.665l-.39 1.48c-.019.07-.048.141-.048.213 0 .163.13.295.29.295a.326.326 0 0 0 .167-.054l1.903-1.114a.864.864 0 0 1 .717-.098 10.16 10.16 0 0 0 2.837.403c.276 0 .543-.027.811-.05-.857-2.578.157-4.972 1.932-6.446 1.703-1.415 3.882-1.98 5.853-1.838-.576-3.583-4.196-6.348-8.596-6.348zM5.785 5.991c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178A1.17 1.17 0 0 1 4.623 7.17c0-.651.52-1.18 1.162-1.18zm5.813 0c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178 1.17 1.17 0 0 1-1.162-1.178c0-.651.52-1.18 1.162-1.18zm5.34 2.867c-1.797-.052-3.746.512-5.28 1.786-1.72 1.428-2.687 3.72-1.78 6.22.942 2.453 3.666 4.229 6.884 4.229.826 0 1.622-.12 2.361-.336a.722.722 0 0 1 .598.082l1.584.926a.272.272 0 0 0 .14.047c.134 0 .24-.111.24-.247 0-.06-.023-.12-.038-.177l-.327-1.233a.582.582 0 0 1-.023-.156.49.49 0 0 1 .201-.398C23.024 18.48 24 16.82 24 14.98c0-3.21-2.931-5.837-6.656-6.088V8.89c-.135-.01-.27-.027-.407-.03zm-2.53 3.274c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.97-.982zm4.844 0c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.969-.982z" />
  </svg>
)

const xIcon = (
  <svg aria-hidden="true" fill="currentColor" viewBox="-2 -2 28 28">
    <path d="M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z" />
  </svg>
)

const facebookIcon = (
  <svg aria-hidden="true" fill="currentColor" viewBox="-2 -2 28 28">
    <path d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z" />
  </svg>
)

const weiboIcon = (
  <svg aria-hidden="true" fill="currentColor" viewBox="-2 -2 28 28">
    <path d="M10.098 20.323c-3.977.391-7.414-1.406-7.672-4.02-.259-2.609 2.759-5.047 6.74-5.441 3.979-.394 7.413 1.404 7.671 4.018.259 2.6-2.759 5.049-6.737 5.439l-.002.004zM9.05 17.219c-.384.616-1.208.884-1.829.602-.612-.279-.793-.991-.406-1.593.379-.595 1.176-.861 1.793-.601.622.263.82.972.442 1.592zm1.27-1.627c-.141.237-.449.353-.689.253-.236-.09-.313-.361-.177-.586.138-.227.436-.346.672-.24.239.09.315.36.18.601l.014-.028zm.176-2.719c-1.893-.493-4.033.45-4.857 2.118-.836 1.704-.026 3.591 1.886 4.21 1.983.64 4.318-.341 5.132-2.179.8-1.793-.201-3.642-2.161-4.149zm7.563-1.224c-.346-.105-.57-.18-.405-.615.375-.977.42-1.804 0-2.404-.781-1.112-2.915-1.053-5.364-.03 0 0-.766.331-.571-.271.376-1.217.315-2.224-.27-2.809-1.338-1.337-4.869.045-7.888 3.08C1.309 10.87 0 13.273 0 15.348c0 3.981 5.099 6.395 10.086 6.395 6.536 0 10.888-3.801 10.888-6.82 0-1.822-1.547-2.854-2.915-3.284v.01zm1.908-5.092c-.766-.856-1.908-1.187-2.96-.962-.436.09-.706.511-.616.932.09.42.511.691.932.602.511-.105 1.067.044 1.442.465.376.421.466.977.316 1.473-.136.406.089.856.51.992.405.119.857-.105.992-.512.33-1.021.12-2.178-.646-3.035l.03.045zm2.418-2.195c-1.576-1.757-3.905-2.419-6.054-1.968-.496.104-.812.587-.706 1.081.104.496.586.813 1.082.707 1.532-.331 3.185.15 4.296 1.383 1.112 1.246 1.429 2.943.947 4.416-.165.48.106 1.007.586 1.157.479.165.991-.104 1.157-.586.675-2.088.241-4.478-1.338-6.235l.03.045z" />
  </svg>
)

const linkIcon = (
  <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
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

const installAppIcon = (
  <svg
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="1.5"
    viewBox="0 0 24 24"
  >
    <path d="M12 3v11m0 0-3.5-3.5M12 14l3.5-3.5" />
    <path d="M4 15v2.5A3.5 3.5 0 0 0 7.5 21h9a3.5 3.5 0 0 0 3.5-3.5V15" />
  </svg>
)

const openAppIcon = (
  <svg
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="1.5"
    viewBox="0 0 24 24"
  >
    <path d="M14 4h6m0 0v6m0-6L10 14" />
    <path d="M20 14v3.5A3.5 3.5 0 0 1 16.5 21h-9A3.5 3.5 0 0 1 4 17.5v-9A3.5 3.5 0 0 1 7.5 5H11" />
  </svg>
)

const aboutIcon = (
  <svg
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="1.5"
    viewBox="0 0 24 24"
  >
    <circle cx="12" cy="12" r="9.5" />
    <circle cx="12" cy="8" fill="currentColor" r="1" stroke="none" />
    <path d="M12 11.5v5" />
  </svg>
)

const changelogIcon = (
  <svg
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="1.5"
    viewBox="0 0 24 24"
  >
    <path d="M4 12a8 8 0 1 0 2.34-5.66L4 8.5" />
    <path d="M4 4v4.5h4.5" />
    <path d="M12 8v4l2.5 1.5" />
  </svg>
)

const feedbackIcon = (
  <svg
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="1.5"
    viewBox="0 0 24 24"
  >
    <rect height="16" rx="3" width="20" x="2" y="4" />
    <path d="M2.5 6.5L12 13L21.5 6.5" />
  </svg>
)

const githubIcon = (
  <svg aria-hidden="true" fill="currentColor" viewBox="-2 -2 28 28">
    <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
  </svg>
)

export function ShareButton() {
  const { albumMap, catalog } = useCatalog()
  const siteTitle = `${catalog.artist.name} FM`
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const player = useAudioPlayerMeta()
  const { resolvedScheme } = useColorScheme()
  const { canOpenInstalledApp, isMobile, isStandalone } = usePwaInstallState()
  const [weChatModal, setWeChatModal] = useState<WeChatModalState | null>(null)
  const [installGuideModal, setInstallGuideModal] = useState<InstallGuideKind | null>(null)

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
      title: siteTitle,
      feedbackSubject: `问题反馈 · ${siteTitle}`,
    }
  } else if (viewedAlbum) {
    payload = {
      path: `/album/${viewedAlbum.slug}`,
      title: `${viewedAlbum.title} · ${siteTitle}`,
      feedbackSubject: `问题反馈 · 专辑《${viewedAlbum.title}》`,
    }
  } else if (isPlayer && playingAlbum && playingTrack) {
    payload = {
      path: `/album/${playingAlbum.slug}?track=${encodeURIComponent(playingTrack.id)}`,
      title: `${playingTrack.title} · ${siteTitle}`,
      feedbackSubject: `问题反馈 · 歌曲《${playingTrack.title}》`,
    }
  }

  const isDisabled = payload === null
  const isDarkSurface = isPlayer
    ? playingAlbum
      ? playingAlbum.theme.isDark
      : true
    : Boolean(viewedAlbum?.theme.isDark)
  const buttonTheme = isHome ? resolvedScheme : isDarkSurface ? 'dark' : 'light'

  const getShareUrl = () => {
    if (!payload || typeof window === 'undefined') {
      return null
    }
    return new URL(payload.path, window.location.origin).href
  }

  const handleShareWeChat = async () => {
    const url = getShareUrl()
    if (!payload || !url) {
      return
    }
    const mode = getWeChatShareMode()
    if (mode !== 'desktop-qr' && isPlayer && playingAlbum && playingTrack) {
      await navigate({
        to: '/album/$albumSlug',
        params: { albumSlug: playingAlbum.slug },
        search: { track: playingTrack.id },
      })
    }
    const nextModal: WeChatModalState = {
      mode,
      subtitle: payload.title,
      url,
      qr: mode === 'desktop-qr' ? buildQrSvgPath(url) : null,
    }
    // Defer opening past Glisse Menu's pointerup -> synthetic click cycle so
    // <dialog closedby="any"> does not immediately light-dismiss on the trailing click.
    window.requestAnimationFrame(() => {
      setWeChatModal(nextModal)
    })
  }

  const handleShareX = () => {
    const url = getShareUrl()
    if (!payload || !url) {
      return
    }
    openShareWindow(
      `https://x.com/intent/post?text=${encodeURIComponent(payload.title)}&url=${encodeURIComponent(url)}`
    )
  }

  const handleShareFacebook = () => {
    const url = getShareUrl()
    if (!url) {
      return
    }
    openShareWindow(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`)
  }

  const handleShareWeibo = () => {
    const url = getShareUrl()
    if (!payload || !url) {
      return
    }
    openShareWindow(
      `https://service.weibo.com/share/share.php?url=${encodeURIComponent(url)}&title=${encodeURIComponent(payload.title)}`
    )
  }

  const handleCopyLink = async () => {
    const url = getShareUrl()
    if (!url) {
      return
    }
    const copied = await copyTextToClipboard(url)
    if (copied) {
      showToast('已拷贝链接', { id: 'copy-link', tone: 'success' })
    } else {
      showToast('拷贝失败，请手动拷贝', { id: 'copy-link', tone: 'error' })
    }
  }

  const installLabel = isMobile ? '添加到桌面' : '安装应用'

  const handleInstallApp = async () => {
    // Call native install synchronously from pointerup so transient user activation is preserved.
    const outcome = await triggerNativePwaInstall()
    if (outcome !== 'unavailable' || typeof window === 'undefined') {
      return
    }
    const guideKind = getInstallGuideKind()
    // Defer opening past Glisse Menu's pointerup -> synthetic click cycle so
    // <dialog closedby="any"> does not immediately light-dismiss on the trailing click.
    window.requestAnimationFrame(() => {
      setInstallGuideModal(guideKind)
    })
  }

  const handleFeedback = () => {
    if (typeof window === 'undefined') {
      return
    }
    const subject = payload?.feedbackSubject ?? `问题反馈 · ${siteTitle}`
    const pageUrl = getShareUrl() ?? window.location.href
    const body = `页面链接：${pageUrl}\n\n请描述您遇到的问题：\n`
    window.location.href = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
  }

  const items: Array<MenuEntry> = [
    {
      label: '微信',
      icon: wechatIcon,
      disabled: isDisabled,
      onSelect: () => {
        swallowTrailingMenuClick()
        void handleShareWeChat()
      },
    },
    {
      label: '微博',
      icon: weiboIcon,
      disabled: isDisabled,
      onSelect: () => {
        swallowTrailingMenuClick()
        handleShareWeibo()
      },
    },
    {
      label: 'X',
      icon: xIcon,
      disabled: isDisabled,
      onSelect: () => {
        swallowTrailingMenuClick()
        handleShareX()
      },
    },
    {
      label: 'Facebook',
      icon: facebookIcon,
      disabled: isDisabled,
      onSelect: () => {
        swallowTrailingMenuClick()
        handleShareFacebook()
      },
    },
    {
      label: '拷贝链接',
      icon: linkIcon,
      disabled: isDisabled,
      onSelect: () => {
        swallowTrailingMenuClick()
        void handleCopyLink()
      },
    },
    'separator',
    ...(!isStandalone
      ? [
          canOpenInstalledApp
            ? {
                label: '打开应用',
                icon: openAppIcon,
                onSelect: () => {
                  swallowTrailingMenuClick()
                  openInstalledPwa(payload?.path ?? '/')
                },
              }
            : {
                label: installLabel,
                icon: installAppIcon,
                onSelect: () => {
                  swallowTrailingMenuClick()
                  void handleInstallApp()
                },
              },
        ]
      : []),
    {
      label: '关于',
      icon: aboutIcon,
      onSelect: () => {
        swallowTrailingMenuClick()
        window.requestAnimationFrame(() => {
          openAboutModal('about')
        })
      },
    },
    {
      label: '更新日志',
      icon: changelogIcon,
      onSelect: () => {
        swallowTrailingMenuClick()
        window.requestAnimationFrame(() => {
          openAboutModal('changelog')
        })
      },
    },
    'separator',
    {
      label: '反馈问题',
      icon: feedbackIcon,
      onSelect: () => {
        swallowTrailingMenuClick()
        handleFeedback()
      },
    },
    {
      label: 'GitHub',
      icon: githubIcon,
      onSelect: () => {
        swallowTrailingMenuClick()
        openShareWindow(GITHUB_REPO_URL)
      },
    },
  ]

  const renderInstallGuideContent = (kind: InstallGuideKind) => {
    switch (kind) {
      case 'wechat':
        return (
          <p className="py-1 text-sm leading-relaxed">
            请点击微信右上角 <strong className="font-medium text-(--modal-text)">「⋯」</strong>
            ，选择 <strong className="font-medium text-(--modal-text)">在默认浏览器中打开</strong>
            （或 <strong className="font-medium text-(--modal-text)">在 Safari 中打开</strong>
            ），再添加到桌面。
          </p>
        )
      case 'ios-safari':
        return (
          <ol className="list-decimal space-y-2.5 pl-5 text-sm leading-relaxed">
            <li>
              点击浏览器底部的 <strong className="font-medium text-(--modal-text)">「分享」</strong>{' '}
              按钮
            </li>
            <li>
              向上滑动菜单，选择{' '}
              <strong className="font-medium text-(--modal-text)">「添加到主屏幕」</strong>
            </li>
            <li>
              点击右上角 <strong className="font-medium text-(--modal-text)">「添加」</strong>
              ，即可从桌面像独立应用一样打开 {siteTitle}
            </li>
          </ol>
        )
      case 'ios-other':
        return (
          <ol className="list-decimal space-y-2.5 pl-5 text-sm leading-relaxed">
            <li>
              点击地址栏右侧的 <strong className="font-medium text-(--modal-text)">「分享」</strong>{' '}
              按钮（或改用 Safari 打开本页）
            </li>
            <li>
              选择 <strong className="font-medium text-(--modal-text)">「添加到主屏幕」</strong>
            </li>
            <li>
              点击 <strong className="font-medium text-(--modal-text)">「添加」</strong>
              ，即可从桌面像独立应用一样打开 {siteTitle}
            </li>
          </ol>
        )
      case 'android-browser':
        return (
          <ol className="list-decimal space-y-2.5 pl-5 text-sm leading-relaxed">
            <li>
              点击浏览器右上角或底部的{' '}
              <strong className="font-medium text-(--modal-text)">菜单按钮</strong>
            </li>
            <li>
              选择 <strong className="font-medium text-(--modal-text)">「添加到主屏幕」</strong> 或{' '}
              <strong className="font-medium text-(--modal-text)">「安装应用」</strong>
            </li>
            <li>确认安装后，即可在桌面以独立窗口打开 {siteTitle}</li>
          </ol>
        )
      case 'macos-safari':
        return (
          <ol className="list-decimal space-y-2.5 pl-5 text-sm leading-relaxed">
            <li>
              点击顶部菜单栏{' '}
              <strong className="font-medium text-(--modal-text)">「文件 → 添加到程序坞…」</strong>
              （或点击地址栏右侧的{' '}
              <strong className="font-medium text-(--modal-text)">「分享」</strong>{' '}
              按钮选择「添加到程序坞」）
            </li>
            <li>
              点击 <strong className="font-medium text-(--modal-text)">「添加」</strong>
              ，即可在程序坞中以独立应用窗口打开 {siteTitle}
            </li>
          </ol>
        )
      case 'desktop-firefox':
        return (
          <p className="py-1 text-sm leading-relaxed">
            Firefox 桌面端暂不支持直接安装网页应用。建议使用{' '}
            <strong className="font-medium text-(--modal-text)">
              Chrome、Edge、Brave 或 macOS Safari
            </strong>{' '}
            打开本页，即可将 {siteTitle} 安装为独立应用。
          </p>
        )
      case 'desktop-chromium':
        return (
          <ol className="list-decimal space-y-2.5 pl-5 text-sm leading-relaxed">
            <li>
              若已安装过 {siteTitle}，可直接点击地址栏右侧的{' '}
              <strong className="font-medium text-(--modal-text)">「在应用中打开」</strong>{' '}
              图标切回独立窗口
            </li>
            <li>
              若尚未安装，点击地址栏右侧的{' '}
              <strong className="font-medium text-(--modal-text)">「安装」</strong>{' '}
              图标，或在浏览器右上角菜单中选择{' '}
              <strong className="font-medium text-(--modal-text)">
                「保存并分享 → 安装 {siteTitle}…」
              </strong>
              （部分浏览器显示为「将页面安装为应用」）
            </li>
            <li>如当前处于无痕 / 隐私窗口，请切换至普通窗口后再安装</li>
          </ol>
        )
    }
  }

  return (
    <>
      <div
        className="fixed top-[max(16px,env(safe-area-inset-top,0px))] right-4 z-40 landscape:top-7.5 landscape:right-7.25"
        data-theme={buttonTheme}
        onPointerDown={(event) => event.stopPropagation()}
        style={{ '--lg-control-size': '32px' } as CSSProperties}
      >
        <div className="relative inline-flex">
          <SnowCap variant="icon" />
          <Menu align="end" aria-label="更多" icon={moreTriggerIcon} items={items} />
        </div>
      </div>

      <Modal
        className="max-w-sm!"
        onClose={() => setWeChatModal(null)}
        open={weChatModal !== null}
        subtitle={
          weChatModal?.mode === 'desktop-qr'
            ? '微信扫一扫，打开后点击右上角分享'
            : weChatModal?.subtitle
        }
        title="分享到微信"
      >
        {weChatModal?.mode === 'desktop-qr' && weChatModal.qr ? (
          <div className="flex flex-col items-center gap-4 py-2 text-center">
            <svg
              aria-label="微信分享二维码"
              className="h-48 w-48 rounded-2xl bg-white p-2 shadow-sm ring-1 ring-black/8"
              role="img"
              style={{ shapeRendering: 'crispEdges' }}
              viewBox={`0 0 ${weChatModal.qr.size} ${weChatModal.qr.size}`}
            >
              <rect fill="#ffffff" height={weChatModal.qr.size} width={weChatModal.qr.size} />
              <path d={weChatModal.qr.path} fill="#111111" />
            </svg>
            <p className="text-sm leading-relaxed text-(--modal-subtitle)">
              {weChatModal.subtitle}
            </p>
          </div>
        ) : weChatModal?.mode === 'wechat-browser' ? (
          <p className="py-1 text-sm leading-relaxed">
            请点击微信右上角「⋯」，选择发送给朋友或分享到朋友圈。
          </p>
        ) : weChatModal?.mode === 'mobile-browser' ? (
          <p className="py-1 text-sm leading-relaxed">
            请使用浏览器自带的系统分享功能，选择微信发送给朋友。
          </p>
        ) : null}
      </Modal>
      <Modal
        className="max-w-sm!"
        onClose={() => setInstallGuideModal(null)}
        open={installGuideModal !== null}
        subtitle={`将 ${siteTitle} 添加为独立应用窗口`}
        title={installLabel}
      >
        {installGuideModal ? renderInstallGuideContent(installGuideModal) : null}
      </Modal>
    </>
  )
}
