import { TanStackDevtools } from '@tanstack/react-devtools'
import { HeadContent, Scripts, createRootRoute, useRouter } from '@tanstack/react-router'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'
import { createServerFn } from '@tanstack/react-start'
import { useEffect } from 'react'

import { AlbumTransitionOverlay } from '#/components/AlbumTransitionOverlay'
import { PlayerDock } from '#/components/PlayerDock'
import { PresenceBadge } from '#/components/PresenceBadge'
import { SeasonalSnow } from '#/components/SeasonalSnow'
import { ShareButton } from '#/components/ShareButton'
import { SiteFooterControls } from '#/components/SiteFooterControls'
import { SiteLogo } from '#/components/SiteLogo'
import { Toaster } from '#/components/Toaster'
import { registerAppUpdateChecker } from '#/lib/appVersion'
import {
  DEFAULT_ARTIST_NAME,
  getAbsoluteSiteUrl,
  getMediaOrigin,
  getSiteUrl,
  syncClientCatalog,
} from '#/lib/catalog'
import { CatalogProvider, loadInitialCatalog } from '#/lib/catalogContext'
import { COLOR_SCHEME_INIT_SCRIPT } from '#/lib/colorScheme'
import { registerPwaLaunchConsumer } from '#/lib/pwaInstall'
import {
  UMAMI_ENABLED,
  UMAMI_PROXY_HOST_URL,
  UMAMI_PROXY_SCRIPT_PATH,
  UMAMI_WEBSITE_ID,
} from '#/lib/umami'

import appCss from '../styles.css?url'

const OG_IMAGE_URL = getSiteUrl('/og.jpg')
const HOME_URL = getAbsoluteSiteUrl('/')
const MEDIA_ORIGIN = getMediaOrigin()

const getFeatureFlagsFn = createServerFn({ method: 'GET' }).handler(async () => {
  const { getFeatureFlagsForRequest } = await import('#/lib/featureFlags.server')
  return getFeatureFlagsForRequest()
})

export const Route = createRootRoute({
  staleTime: Infinity,
  loader: async () => {
    const [catalog, featureFlags] = await Promise.all([loadInitialCatalog(), getFeatureFlagsFn()])
    return { catalog, featureFlags }
  },
  head: ({ loaderData }) => {
    const artistName = loaderData?.catalog.artist.name ?? DEFAULT_ARTIST_NAME
    const siteTitle = `${artistName} FM`
    const siteDescription = `${artistName} 黑胶在线播放器`
    return {
      meta: [
        { charSet: 'utf8' },
        {
          name: 'viewport',
          content:
            'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover',
        },
        { title: siteTitle },
        { name: 'description', content: siteDescription },
        { name: 'apple-mobile-web-app-title', content: siteTitle },
        // { name: 'google', content: 'notranslate' },
        { name: 'googlebot', content: 'notranslate' },
        { property: 'og:type', content: 'website' },
        { property: 'og:site_name', content: siteTitle },
        ...(HOME_URL ? [{ property: 'og:url', content: HOME_URL }] : []),
        { property: 'og:title', content: siteTitle },
        { property: 'og:description', content: siteDescription },
        { property: 'og:image', content: OG_IMAGE_URL },
        { property: 'og:image:type', content: 'image/jpeg' },
        { property: 'og:image:width', content: '1800' },
        { property: 'og:image:height', content: '945' },
        { property: 'og:image:alt', content: siteTitle },
        { name: 'twitter:card', content: 'summary_large_image' },
      ],
      links: [
        ...(MEDIA_ORIGIN
          ? [
              {
                rel: 'preconnect',
                href: MEDIA_ORIGIN,
              },
            ]
          : []),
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
          href: appCss,
        },
      ],
    }
  },
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  const { catalog, featureFlags } = Route.useLoaderData()
  const router = useRouter()
  syncClientCatalog(catalog)

  useEffect(() => {
    registerPwaLaunchConsumer((href, options) => {
      void router.navigate({ href, replace: options?.replace })
    })
  }, [router])

  useEffect(() => registerAppUpdateChecker(), [])

  useEffect(() => {
    const url = new URL(window.location.href)
    if (url.searchParams.has('geo')) {
      url.searchParams.delete('geo')
      window.history.replaceState(
        window.history.state,
        '',
        `${url.pathname}${url.search}${url.hash}`
      )
    }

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
        <link
          data-async-style="true"
          href="/fonts/chill-jinshu-song/result.css"
          media="print"
          rel="stylesheet"
          suppressHydrationWarning
        />
        <link
          data-async-style="true"
          href="/fonts/honor-sans-cn-regular/result.css"
          media="print"
          rel="stylesheet"
          suppressHydrationWarning
        />
        <link
          data-async-style="true"
          href="/fonts/honor-sans-cn-medium/result.css"
          media="print"
          rel="stylesheet"
          suppressHydrationWarning
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `document.querySelectorAll('link[data-async-style]').forEach(function(l){if(l.sheet){l.media='all'}else{l.addEventListener('load',function(){l.media='all'},{once:true})}})`,
          }}
        />
        {UMAMI_ENABLED ? (
          <script
            data-host-url={UMAMI_PROXY_HOST_URL}
            data-website-id={UMAMI_WEBSITE_ID}
            defer
            src={UMAMI_PROXY_SCRIPT_PATH}
          />
        ) : null}
      </head>
      <body>
        <CatalogProvider catalog={catalog}>
          <SeasonalSnow enabled={featureFlags.seasonalSnow}>
            {children}
            <SiteLogo />
            <PresenceBadge />
            <ShareButton />
            <SiteFooterControls />
            <PlayerDock />
            <AlbumTransitionOverlay />
            <Toaster />
          </SeasonalSnow>
        </CatalogProvider>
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
