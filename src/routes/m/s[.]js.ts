import { createFileRoute } from '@tanstack/react-router'

import { UMAMI_SCRIPT_UPSTREAM_URL } from '#/lib/umami'

const SCRIPT_CACHE_CONTROL = 'public, max-age=3600, stale-while-revalidate=86400'

export const Route = createFileRoute('/m/s.js')({
  server: {
    handlers: {
      GET: async () => {
        try {
          const upstream = await fetch(UMAMI_SCRIPT_UPSTREAM_URL, {
            cf: {
              cacheEverything: true,
              cacheTtlByStatus: {
                '200-299': 3600,
                '400-599': 0,
              },
            },
          })

          if (!upstream.ok) {
            return new Response('', {
              headers: {
                'cache-control': 'no-store',
                'content-type': 'application/javascript; charset=utf-8',
              },
              status: 502,
            })
          }

          return new Response(upstream.body, {
            headers: {
              'cache-control': SCRIPT_CACHE_CONTROL,
              'content-type': 'application/javascript; charset=utf-8',
            },
            status: 200,
          })
        } catch {
          return new Response('', {
            headers: {
              'cache-control': 'no-store',
              'content-type': 'application/javascript; charset=utf-8',
            },
            status: 502,
          })
        }
      },
    },
  },
})
