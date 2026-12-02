import { useSyncExternalStore } from 'react'

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: Array<string>
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed'
    platform: string
  }>
  prompt: () => Promise<void>
}

interface ExtendedNavigator extends Navigator {
  standalone?: boolean
  install?: () => Promise<void>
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
  isMobile: boolean
  canPromptNative: boolean
}

const STANDALONE_QUERIES = [
  '(display-mode: standalone)',
  '(display-mode: window-controls-overlay)',
  '(display-mode: fullscreen)',
] as const

const SERVER_SNAPSHOT: PwaInstallState = {
  isStandalone: false,
  isMobile: false,
  canPromptNative: false,
}

let deferredPrompt: BeforeInstallPromptEvent | null = null
let installedInSession = false
let initialized = false
let cachedSnapshot: PwaInstallState = SERVER_SNAPSHOT
const listeners = new Set<() => void>()

function supportsWebInstallApi(): boolean {
  if (typeof Navigator === 'undefined') {
    return false
  }
  return typeof (Navigator.prototype as ExtendedNavigator).install === 'function'
}

function detectStandalone(): boolean {
  if (installedInSession) {
    return true
  }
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

function computeSnapshot(): PwaInstallState {
  const isStandalone = detectStandalone()
  const isMobile = detectMobileDevice()
  const canPromptNative = !isStandalone && (supportsWebInstallApi() || deferredPrompt !== null)

  if (
    cachedSnapshot.isStandalone === isStandalone &&
    cachedSnapshot.isMobile === isMobile &&
    cachedSnapshot.canPromptNative === canPromptNative
  ) {
    return cachedSnapshot
  }

  cachedSnapshot = {
    isStandalone,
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
    emitChange()
  })

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null
    installedInSession = true
    emitChange()
  })

  for (const query of STANDALONE_QUERIES) {
    window.matchMedia(query).addEventListener('change', emitChange)
  }
  window.matchMedia('(pointer: coarse)').addEventListener('change', emitChange)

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
  if (typeof window === 'undefined') {
    return 'unavailable'
  }

  const nav = window.navigator as ExtendedNavigator
  if (supportsWebInstallApi() && typeof nav.install === 'function') {
    try {
      await nav.install()
      return 'accepted'
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return 'dismissed'
      }
      return 'unavailable'
    }
  }

  if (deferredPrompt) {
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

  return 'unavailable'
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

/**
 * Consume PWA `launchQueue` launches (for `launch_handler.client_mode: "focus-existing"`),
 * forwarding same-origin URLs that differ from the current location to the SPA router.
 */
export function registerPwaLaunchConsumer(onNavigate: (href: string) => void): void {
  if (typeof window === 'undefined') {
    return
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

    if (targetUrl.searchParams.has('geo')) {
      targetUrl.searchParams.delete('geo')
    }

    const nextHref = `${targetUrl.pathname}${targetUrl.search}${targetUrl.hash}`
    const currentHref = `${window.location.pathname}${window.location.search}${window.location.hash}`
    if (nextHref === currentHref) {
      return
    }

    onNavigate(nextHref)
  })
}
