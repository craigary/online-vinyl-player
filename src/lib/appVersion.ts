import { flushPersistedPlayback } from '#/lib/audioPlayer'
import { isToastActive, showToast } from '#/lib/toast'

const VERSION_ENDPOINT = '/version.json'
const STARTUP_CHECK_DELAY_MS = 1000
const CHECK_INTERVAL_MS = 15 * 60 * 1000
const APP_UPDATE_TOAST_ID = 'app-update'

let lastCheckedAt = 0
let inFlightCheck: Promise<void> | null = null

function clearServiceWorkerHtmlCache(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve()
  }
  const controller = navigator.serviceWorker.controller
  if (!controller) {
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => {
    const channel = new MessageChannel()
    const timeoutId = window.setTimeout(resolve, 150)
    channel.port1.onmessage = () => {
      window.clearTimeout(timeoutId)
      resolve()
    }
    controller.postMessage({ type: 'CLEAR_HTML_CACHE' }, [channel.port2])
  })
}

interface VersionPayload {
  buildId?: unknown
}

export function checkForAppUpdate(options?: { force?: boolean }): Promise<void> {
  if (typeof window === 'undefined' || import.meta.env.DEV) {
    return Promise.resolve()
  }

  const force = options?.force ?? false
  const now = Date.now()
  if (!force && now - lastCheckedAt < CHECK_INTERVAL_MS) {
    return Promise.resolve()
  }

  if (inFlightCheck) {
    return inFlightCheck
  }

  lastCheckedAt = now
  inFlightCheck = (async () => {
    try {
      const response = await fetch(VERSION_ENDPOINT, {
        cache: 'no-store',
        headers: {
          accept: 'application/json',
        },
      })
      if (!response.ok) {
        return
      }
      const payload = (await response.json()) as VersionPayload
      if (
        typeof payload.buildId !== 'string' ||
        payload.buildId.length === 0 ||
        payload.buildId === __APP_BUILD_ID__
      ) {
        return
      }
      if (isToastActive(APP_UPDATE_TOAST_ID)) {
        return
      }
      showToast('发现新版本', {
        id: APP_UPDATE_TOAST_ID,
        action: {
          label: '刷新',
          onClick: () => {
            flushPersistedPlayback()
            void clearServiceWorkerHtmlCache().finally(() => {
              window.location.reload()
            })
          },
        },
      })
    } catch {
      // Ignore transient offline / network errors during background version checks
    } finally {
      inFlightCheck = null
    }
  })()

  return inFlightCheck
}

function handleResume(): void {
  if (document.visibilityState === 'visible') {
    void checkForAppUpdate()
  }
}

function handlePageShow(event: PageTransitionEvent): void {
  if (event.persisted && document.visibilityState === 'visible') {
    void checkForAppUpdate({ force: true })
  }
}

function handlePreloadError(): void {
  void checkForAppUpdate({ force: true })
}

export function registerAppUpdateChecker(): () => void {
  if (typeof window === 'undefined' || import.meta.env.DEV) {
    return () => {}
  }

  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignore unsupported or restricted service worker environments
    })
  }

  const startupTimerId = window.setTimeout(handleResume, STARTUP_CHECK_DELAY_MS)
  const intervalId = window.setInterval(handleResume, CHECK_INTERVAL_MS)

  document.addEventListener('visibilitychange', handleResume)
  window.addEventListener('focus', handleResume)
  window.addEventListener('pageshow', handlePageShow)
  window.addEventListener('vite:preloadError', handlePreloadError)

  return () => {
    window.clearTimeout(startupTimerId)
    window.clearInterval(intervalId)
    document.removeEventListener('visibilitychange', handleResume)
    window.removeEventListener('focus', handleResume)
    window.removeEventListener('pageshow', handlePageShow)
    window.removeEventListener('vite:preloadError', handlePreloadError)
  }
}
