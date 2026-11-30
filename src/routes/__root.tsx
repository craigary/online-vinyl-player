import { TanStackDevtools } from '@tanstack/react-devtools'
import { HeadContent, Scripts, createRootRoute } from '@tanstack/react-router'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'
import { useEffect } from 'react'

import { AlbumTransitionOverlay } from '#/components/AlbumTransitionOverlay'
import { PlayerDock } from '#/components/PlayerDock'
import { ShareButton } from '#/components/ShareButton'
import { SiteFooterControls } from '#/components/SiteFooterControls'
import { SiteLogo } from '#/components/SiteLogo'
import { catalog } from '#/lib/catalog'
import { COLOR_SCHEME_INIT_SCRIPT } from '#/lib/colorScheme'

import appCss from '../styles.css?url'

const SITE_TITLE = `${catalog.artist.name} FM`
const SITE_URL = (import.meta.env.VITE_SITE_URL ?? '').replace(/\/+$/, '')
const OG_IMAGE_URL = SITE_URL ? `${SITE_URL}/og.png` : '/og.png'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf8' },
      {
        name: 'viewport',
        content:
          'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover',
      },
      { title: SITE_TITLE },
      { property: 'og:type', content: 'website' },
      { property: 'og:site_name', content: SITE_TITLE },
      { property: 'og:title', content: SITE_TITLE },
      { property: 'og:image', content: OG_IMAGE_URL },
      { property: 'og:image:type', content: 'image/png' },
      { property: 'og:image:width', content: '1200' },
      { property: 'og:image:height', content: '630' },
      { name: 'twitter:card', content: 'summary_large_image' },
    ],
    links: [
      {
        rel: 'icon',
        href: '/favicon.ico',
        sizes: '32x32',
      },
      {
        rel: 'icon',
        href: '/icon.svg',
        type: 'image/svg+xml',
      },
      {
        rel: 'icon',
        href: '/icon-96.png',
        type: 'image/png',
        sizes: '96x96',
      },
      {
        rel: 'apple-touch-icon',
        href: '/apple-touch-icon.png',
        sizes: '180x180',
      },
      {
        rel: 'manifest',
        href: '/manifest.webmanifest',
      },
      {
        rel: 'stylesheet',
        href: '/fonts/chill-jinshu-song/result.css',
      },
      {
        rel: 'stylesheet',
        href: '/fonts/honor-sans-cn-regular/result.css',
      },
      {
        rel: 'stylesheet',
        href: '/fonts/honor-sans-cn-medium/result.css',
      },
      {
        rel: 'stylesheet',
        href: appCss,
      },
    ],
  }),
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const preventGestureZoom = (event: Event) => {
      event.preventDefault()
    }
    document.addEventListener('gesturestart', preventGestureZoom, { passive: false })
    document.addEventListener('gesturechange', preventGestureZoom, { passive: false })
    return () => {
      document.removeEventListener('gesturestart', preventGestureZoom)
      document.removeEventListener('gesturechange', preventGestureZoom)
    }
  }, [])

  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <HeadContent />
        <meta content="light dark" name="color-scheme" />
        <meta content="#e4e5e9" data-app-theme-color="true" name="theme-color" />
        <script dangerouslySetInnerHTML={{ __html: COLOR_SCHEME_INIT_SCRIPT }} />
      </head>
      <body>
        {children}
        <SiteLogo />
        <ShareButton />
        <SiteFooterControls />
        <PlayerDock />
        <AlbumTransitionOverlay />
        <TanStackDevtools
          config={{
            position: 'bottom-right',
          }}
          plugins={[
            {
              name: 'Tanstack Router',
              render: <TanStackRouterDevtoolsPanel />,
            },
          ]}
        />
        <Scripts />
      </body>
    </html>
  )
}
