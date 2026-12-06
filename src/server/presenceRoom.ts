import { DurableObject } from 'cloudflare:workers'

interface ListenerState {
  isPlaying: boolean
  trackKey: string | null
}

export interface PresenceServerMessage {
  type: 'presence'
  totalPlaying: number
  otherPlaying: number
  sameTrackCount: number
  trackKey: string | null
}

const DEFAULT_STATE: ListenerState = {
  isPlaying: false,
  trackKey: null,
}

function parseClientState(raw: unknown): ListenerState | null {
  if (typeof raw !== 'string') {
    return null
  }
  try {
    const parsed = JSON.parse(raw) as {
      type?: unknown
      isPlaying?: unknown
      trackKey?: unknown
    }
    if (parsed.type !== 'state') {
      return null
    }
    const isPlaying = parsed.isPlaying === true
    const trackKey =
      typeof parsed.trackKey === 'string' &&
      parsed.trackKey.length > 0 &&
      parsed.trackKey.length <= 200
        ? parsed.trackKey
        : null
    return {
      isPlaying,
      trackKey: isPlaying ? trackKey : null,
    }
  } catch {
    return null
  }
}

function getSocketState(ws: WebSocket): ListenerState {
  const attachment = ws.deserializeAttachment() as Partial<ListenerState> | null
  if (!attachment) {
    return DEFAULT_STATE
  }
  return {
    isPlaying: attachment.isPlaying === true,
    trackKey: typeof attachment.trackKey === 'string' ? attachment.trackKey : null,
  }
}

export class PresenceRoom extends DurableObject<Cloudflare.Env> {
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env)
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  override fetch(request: Request): Response {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 })
    }

    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)

    this.ctx.acceptWebSocket(server)
    server.serializeAttachment(DEFAULT_STATE)

    // Send immediate snapshot to the newly connected client.
    const { totalPlaying } = this.collectCounts()
    this.sendToSocket(server, {
      type: 'presence',
      totalPlaying,
      otherPlaying: totalPlaying,
      sameTrackCount: 0,
      trackKey: null,
    })

    return new Response(null, { status: 101, webSocket: client })
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    const nextState = parseClientState(message)
    if (!nextState) {
      return
    }

    const prevState = getSocketState(ws)
    if (prevState.isPlaying === nextState.isPlaying && prevState.trackKey === nextState.trackKey) {
      return
    }

    ws.serializeAttachment(nextState)
    this.broadcastPresence()
  }

  override webSocketClose(ws: WebSocket): void {
    this.broadcastPresence(ws)
  }

  override webSocketError(ws: WebSocket): void {
    this.broadcastPresence(ws)
  }

  private collectCounts(exclude?: WebSocket) {
    let totalPlaying = 0
    const trackCounts = new Map<string, number>()
    const sockets: Array<{ ws: WebSocket; state: ListenerState }> = []

    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude) {
        continue
      }
      const state = getSocketState(ws)
      sockets.push({ ws, state })
      if (state.isPlaying) {
        totalPlaying += 1
        if (state.trackKey) {
          trackCounts.set(state.trackKey, (trackCounts.get(state.trackKey) ?? 0) + 1)
        }
      }
    }

    return { totalPlaying, trackCounts, sockets }
  }

  private broadcastPresence(exclude?: WebSocket): void {
    const { totalPlaying, trackCounts, sockets } = this.collectCounts(exclude)

    for (const { ws, state } of sockets) {
      const otherPlaying = Math.max(0, totalPlaying - (state.isPlaying ? 1 : 0))
      const sameTrackCount =
        state.isPlaying && state.trackKey
          ? Math.max(0, (trackCounts.get(state.trackKey) ?? 0) - 1)
          : 0
      this.sendToSocket(ws, {
        type: 'presence',
        totalPlaying,
        otherPlaying,
        sameTrackCount,
        trackKey: state.trackKey,
      })
    }
  }

  private sendToSocket(ws: WebSocket, payload: PresenceServerMessage): void {
    try {
      ws.send(JSON.stringify(payload))
    } catch {
      // Ignore sockets that are already closing.
    }
  }
}
