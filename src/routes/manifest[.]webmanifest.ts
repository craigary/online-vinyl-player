import { createFileRoute } from '@tanstack/react-router'

function getRequestOrigin(request: Request): string {
  const url = new URL(request.url)
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  if (forwardedProto && forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`
  }
  return url.origin
}

export const Route = createFileRoute('/manifest.webmanifest')({
  server: {
    handlers: {
      GET: ({ request }) => {
        const origin = getRequestOrigin(request)
        return Response.json(
          {
            id: '/',
            name: '李志 FM',
            short_name: '李志 FM',
            description: '李志 FM 黑胶在线播放器',
            lang: 'zh-CN',
            start_url: '/',
            scope: '/',
            display: 'standalone',
            launch_handler: {
              client_mode: ['focus-existing', 'auto'],
            },
            related_applications: [
              {
                platform: 'webapp',
                url: `${origin}/manifest.webmanifest`,
                id: `${origin}/`,
              },
            ],
            protocol_handlers: [
              {
                protocol: 'web+lizhifm',
                url: '/?launch=%s',
              },
            ],
            background_color: '#e4e5e9',
            theme_color: '#e4e5e9',
            icons: [
              {
                src: '/icon-192.png',
                sizes: '192x192',
                type: 'image/png',
                purpose: 'any',
              },
              {
                src: '/icon-512.png',
                sizes: '512x512',
                type: 'image/png',
                purpose: 'any',
              },
              {
                src: '/icon-maskable-192.png',
                sizes: '192x192',
                type: 'image/png',
                purpose: 'maskable',
              },
              {
                src: '/icon-maskable-512.png',
                sizes: '512x512',
                type: 'image/png',
                purpose: 'maskable',
              },
            ],
            screenshots: [
              {
                src: '/screenshots/desktop-1.jpg',
                sizes: '1280x720',
                type: 'image/jpeg',
                form_factor: 'wide',
                label: '李志 FM 桌面端唱片架首页',
              },
              {
                src: '/screenshots/desktop-2.jpg',
                sizes: '1280x720',
                type: 'image/jpeg',
                form_factor: 'wide',
                label: '李志 FM 桌面端黑胶唱片播放界面',
              },
              {
                src: '/screenshots/mobile-1.jpg',
                sizes: '1080x1920',
                type: 'image/jpeg',
                form_factor: 'narrow',
                label: '李志 FM 移动端唱片架首页',
              },
              {
                src: '/screenshots/mobile-2.jpg',
                sizes: '1080x1920',
                type: 'image/jpeg',
                form_factor: 'narrow',
                label: '李志 FM 移动端黑胶唱片播放界面',
              },
            ],
          },
          {
            headers: {
              'cache-control': 'public, max-age=0, must-revalidate',
              'content-type': 'application/manifest+json; charset=utf-8',
            },
          }
        )
      },
    },
  },
})
