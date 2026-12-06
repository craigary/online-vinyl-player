import handler, { createServerEntry } from '@tanstack/react-start/server-entry'
import { env } from 'cloudflare:workers'

export { PresenceRoom } from './server/presenceRoom'

export default createServerEntry({
  fetch(request, opts) {
    const url = new URL(request.url)
    if (
      url.pathname === '/api/presence' &&
      request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
    ) {
      const id = env.PRESENCE_ROOM.idFromName('global')
      return env.PRESENCE_ROOM.get(id).fetch(request)
    }

    return handler.fetch(request, opts)
  },
})
