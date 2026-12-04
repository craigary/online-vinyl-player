import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/version.json')({
  server: {
    handlers: {
      GET: () =>
        Response.json(
          { buildId: __APP_BUILD_ID__ },
          {
            headers: {
              'cache-control': 'no-store, max-age=0',
            },
          }
        ),
    },
  },
})
