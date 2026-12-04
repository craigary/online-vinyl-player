import { useSyncExternalStore } from 'react'

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: Array<string>
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed'
    platform: string
  }>
  prompt: () => Promise<void>
}

interface RelatedApplication {
  readonly id?: string
  readonly platform?: string
  readonly url?: string
}

interface ExtendedNavigator extends Navigator {
  standalone?: boolean
  getInstalledRelatedApps?: () => Promise<Array<RelatedApplication>>
}

interface LaunchParams {
  readonly targetURL?: string
}

interface LaunchQueue {
  setConsumer: (consumer: (launchParams: LaunchParams) => void) => void
}

interface ExtendedWindow extends Window {
  launchQueue?: LaunchQueue
}

export type InstallGuideKind =
  | 'wechat'
  | 'ios-safari'
  | 'ios-other'
  | 'android-browser'
  | 'macos-safari'
  | 'desktop-firefox'
  | 'desktop-chromium'

export interface PwaInstallState {
  isStandalone: boolean
  canOpenInstalledApp: boolean
  isMobile: boolean
  canPromptNative: boolean
}

const STANDALONE_QUERIES = [
  '(display-mode: standalone)',
  '(display-mode: window-controls-overlay)',
  '(display-mode: fullscreen)',
] as const

const PWA_PROTOCOL_PREFIX = 'web+lizhifm://'

const SERVER_SNAPSHOT: PwaInstallState = {
  isStandalone: false,
  canOpenInstalledApp: false,
  isMobile: false,
  canPromptNative: false,
}

let deferredPrompt: BeforeInstallPromptEvent | null = null
let installedInSession = false
let installedOnDesktopChromium = false
let installedCheckInFlight = false
let initialized = false
let cachedSnapshot: PwaInstallState = SERVER_SNAPSHOT
const listeners = new Set<() => void>()

function detectStandalone(): boolean {
  if (typeof window === 'undefined') {
    return false
  }
  if (STANDALONE_QUERIES.some((query) => window.matchMedia(query).matches)) {
    return true
  }
  return (window.navigator as ExtendedNavigator).standalone === true
}

function detectMobileDevice(): boolean {
  if (typeof navigator === 'undefined') {
    return false
  }
  const ua = navigator.userAgent
  const isTouchMobileUa = /Android|iPhone|iPod|Mobile/i.test(ua)
  const isIpad =
    /iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const isCoarsePointer =
    typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches
  return isTouchMobileUa || isIpad || isCoarsePointer
}

function isDesktopChromium(): boolean {
  return !detectMobileDevice() && getInstallGuideKind() === 'desktop-chromium'
}

function refreshDesktopInstalledState(): void {
  if (typeof window === 'undefined' || !isDesktopChromium()) {
    return
  }
  const nav = window.navigator as ExtendedNavigator
  if (typeof nav.getInstalledRelatedApps !== 'function' || installedCheckInFlight) {
    return
  }

  installedCheckInFlight = true
  void nav
    .getInstalledRelatedApps()
    .then((apps) => {
      const nextInstalled = apps.some((app) => app.platform === 'webapp')
      if (installedOnDesktopChromium !== nextInstalled) {
        installedOnDesktopChromium = nextInstalled
        emitChange()
      }
    })
    .catch(() => {
      // Ignore failures in restricted contexts (e.g. non-secure context or iframe)
    })
    .finally(() => {
      installedCheckInFlight = false
    })
}

function computeSnapshot(): PwaInstallState {
  const desktopChromium = isDesktopChromium()
  const isStandalone = detectStandalone() || (installedInSession && !desktopChromium)
  const canOpenInstalledApp =
    !isStandalone && (installedOnDesktopChromium || (installedInSession && desktopChromium))
  const isMobile = detectMobileDevice()
  const canPromptNative =
    !isStandalone && !installedInSession && !installedOnDesktopChromium && deferredPrompt !== null

  if (
    cachedSnapshot.isStandalone === isStandalone &&
    cachedSnapshot.canOpenInstalledApp === canOpenInstalledApp &&
    cachedSnapshot.isMobile === isMobile &&
    cachedSnapshot.canPromptNative === canPromptNative
  ) {
    return cachedSnapshot
  }

  cachedSnapshot = {
    isStandalone,
    canOpenInstalledApp,
    isMobile,
    canPromptNative,
  }
  return cachedSnapshot
}

function emitChange(): void {
  computeSnapshot()
  for (const listener of listeners) {
    listener()
  }
}

function ensureInitialized(): void {
  if (initialized || typeof window === 'undefined') {
    return
  }
  initialized = true

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    deferredPrompt = event as BeforeInstallPromptEvent
    installedOnDesktopChromium = false
    emitChange()
  })

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null
    installedInSession = true
    emitChange()
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      refreshDesktopInstalledState()
    }
  })
  window.addEventListener('focus', refreshDesktopInstalledState)

  for (const query of STANDALONE_QUERIES) {
    window.matchMedia(query).addEventListener('change', emitChange)
  }
  window.matchMedia('(pointer: coarse)').addEventListener('change', emitChange)

  refreshDesktopInstalledState()
  computeSnapshot()
}

if (typeof window !== 'undefined') {
  ensureInitialized()
}

function subscribe(onStoreChange: () => void): () => void {
  ensureInitialized()
  listeners.add(onStoreChange)
  return () => {
    listeners.delete(onStoreChange)
  }
}

function getSnapshot(): PwaInstallState {
  ensureInitialized()
  return computeSnapshot()
}

function getServerSnapshot(): PwaInstallState {
  return SERVER_SNAPSHOT
}

export function usePwaInstallState(): PwaInstallState {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}

export type NativeInstallOutcome = 'accepted' | 'dismissed' | 'unavailable'

/**
 * Attempt native PWA installation directly from a user activation handler.
 * Returns `'unavailable'` when the browser provides no native install trigger
 * (so the caller can fall back to manual instructions).
 */
export async function triggerNativePwaInstall(): Promise<NativeInstallOutcome> {
  if (typeof window === 'undefined' || !deferredPrompt) {
    return 'unavailable'
  }

  // Save and clear the single-use event before awaiting the user's choice.
  const promptEvent = deferredPrompt
  deferredPrompt = null
  emitChange()
  try {
    await promptEvent.prompt()
    const { outcome } = await promptEvent.userChoice
    return outcome
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return 'dismissed'
    }
    return 'unavailable'
  }
}

export function getInstallGuideKind(): InstallGuideKind {
  if (typeof navigator === 'undefined') {
    return 'desktop-chromium'
  }

  const ua = navigator.userAgent
  if (/MicroMessenger/i.test(ua)) {
    return 'wechat'
  }

  const isIos =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  if (isIos) {
    const isIosSafari =
      /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|QQBrowser|UCBrowser/i.test(ua)
    return isIosSafari ? 'ios-safari' : 'ios-other'
  }

  if (/Android/i.test(ua) || detectMobileDevice()) {
    return 'android-browser'
  }

  if (/Firefox/i.test(ua)) {
    return 'desktop-firefox'
  }

  const isMacSafari =
    /Macintosh/i.test(ua) &&
    /Safari/i.test(ua) &&
    !/Chrome|Chromium|Edg|OPR|Brave|Arc|Vivaldi/i.test(ua)
  if (isMacSafari) {
    return 'macos-safari'
  }

  return 'desktop-chromium'
}

export function openInstalledPwa(path = '/'): void {
  if (typeof window === 'undefined') {
    return
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  window.location.href = `${PWA_PROTOCOL_PREFIX}open?path=${encodeURIComponent(normalizedPath)}`
}

function parseProtocolLaunchHref(rawLaunch: string): string {
  if (!rawLaunch.startsWith('web+lizhifm:')) {
    return '/'
  }
  try {
    const protocolUrl = new URL(rawLaunch)
    const rawPath = protocolUrl.searchParams.get('path')
    if (!rawPath) {
      return '/'
    }
    const targetUrl = new URL(rawPath, window.location.origin)
    if (targetUrl.origin !== window.location.origin) {
      return '/'
    }
    if (targetUrl.searchParams.has('geo')) {
      targetUrl.searchParams.delete('geo')
    }
    return `${targetUrl.pathname}${targetUrl.search}${targetUrl.hash}`
  } catch {
    return '/'
  }
}

function resolveLaunchHref(targetUrl: URL): string {
  const rawLaunch = targetUrl.searchParams.get('launch')
  if (rawLaunch !== null) {
    return parseProtocolLaunchHref(rawLaunch)
  }

  if (targetUrl.searchParams.has('geo')) {
    targetUrl.searchParams.delete('geo')
  }

  return `${targetUrl.pathname}${targetUrl.search}${targetUrl.hash}`
}

/**
 * Consume PWA `launchQueue` launches (for `launch_handler.client_mode: "focus-existing"`),
 * forwarding same-origin URLs and `web+lizhifm://` protocol launches to the SPA router.
 */
export function registerPwaLaunchConsumer(
  onNavigate: (href: string, options?: { replace?: boolean }) => void
): void {
  if (typeof window === 'undefined') {
    return
  }

  let handledInitialLaunchHref: string | null = null
  const initialUrl = new URL(window.location.href)
  if (initialUrl.searchParams.has('launch')) {
    handledInitialLaunchHref = initialUrl.href
    const nextHref = resolveLaunchHref(initialUrl)
    onNavigate(nextHref, { replace: true })
  }

  const { launchQueue } = window as ExtendedWindow
  if (!launchQueue || typeof launchQueue.setConsumer !== 'function') {
    return
  }

  launchQueue.setConsumer((launchParams) => {
    if (!launchParams.targetURL) {
      return
    }

    let targetUrl: URL
    try {
      targetUrl = new URL(launchParams.targetURL, window.location.origin)
    } catch {
      return
    }

    if (targetUrl.origin !== window.location.origin) {
      return
    }

    if (handledInitialLaunchHref !== null && targetUrl.href === handledInitialLaunchHref) {
      handledInitialLaunchHref = null
      return
    }
    handledInitialLaunchHref = null

    const nextHref = resolveLaunchHref(targetUrl)
    const currentHref = `${window.location.pathname}${window.location.search}${window.location.hash}`
    if (nextHref === currentHref) {
      return
    }

    onNavigate(nextHref)
  })
}
