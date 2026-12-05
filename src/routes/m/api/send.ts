import { createFileRoute } from '@tanstack/react-router'

import { UMAMI_COLLECT_UPSTREAM_URL, UMAMI_WEBSITE_ID } from '#/lib/umami'

const MAX_PAYLOAD_BYTES = 64 * 1024

const FORWARDED_REQUEST_HEADERS = [
  'accept-language',
  'user-agent',
  'x-umami-cache',
  'x-umami-hostname',
  'x-umami-website-id',
] as const

export const Route = createFileRoute('/m/api/send')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const websiteIdHeader = request.headers.get('x-umami-website-id')
        if (!UMAMI_WEBSITE_ID || (websiteIdHeader && websiteIdHeader !== UMAMI_WEBSITE_ID)) {
          return new Response(null, { status: 403 })
        }

        const body = await request.text()
        if (body.length > MAX_PAYLOAD_BYTES) {
          return new Response(null, { status: 413 })
        }

        const headers = new Headers({
          'content-type': request.headers.get('content-type') ?? 'application/json',
        })

        for (const name of FORWARDED_REQUEST_HEADERS) {
          const value = request.headers.get(name)
          if (value) {
            headers.set(name, value)
          }
        }

        const clientIp =
          request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for')
        if (clientIp) {
          headers.set('x-forwarded-for', clientIp)
        }

        try {
          const upstream = await fetch(UMAMI_COLLECT_UPSTREAM_URL, {
            body,
            headers,
            method: 'POST',
          })

          return new Response(upstream.body, {
            headers: {
              'cache-control': 'no-store',
              'content-type': upstream.headers.get('content-type') ?? 'application/json',
            },
            status: upstream.status,
          })
        } catch {
          return new Response(null, {
            headers: { 'cache-control': 'no-store' },
            status: 502,
          })
        }
      },
    },
  },
})
