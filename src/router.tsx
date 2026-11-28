import { createRouter as createTanStackRouter } from '@tanstack/react-router'

import { routeTree } from './routeTree.gen'

let browserListenersAttached = false
let skipNextPopTransition = false

function attachBrowserViewTransitionGuards() {
  if (typeof window === 'undefined' || browserListenersAttached) {
    return
  }
  browserListenersAttached = true

  // Avoid double-animating when Safari / browsers perform a native swipe-back gesture
  window.addEventListener('popstate', () => {
    skipNextPopTransition = true
  })

  if ('navigation' in window) {
    const nav = (
      window as Window & {
        navigation?: {
          addEventListener?: (
            type: string,
            listener: (event: { hasUAVisualTransition?: boolean }) => void
          ) => void
        }
      }
    ).navigation
    nav?.addEventListener?.('navigate', (event) => {
      if (event.hasUAVisualTransition) {
        skipNextPopTransition = true
      }
    })
  }

  // Suppress harmless AbortError when rapid clicks interrupt an in-flight View Transition
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as { name?: string; message?: string } | undefined
    if (reason?.name === 'AbortError' && reason.message?.includes('Transition was skipped')) {
      event.preventDefault()
    }
  })
}

export function getRouter() {
  attachBrowserViewTransitionGuards()

  const router = createTanStackRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    defaultViewTransition: {
      types: () => {
        if (skipNextPopTransition) {
          skipNextPopTransition = false
          return false
        }
        return []
      },
    },
  })

  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
