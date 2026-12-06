import { useEffect, useRef, useSyncExternalStore } from 'react'

export interface PresenceState {
  otherPlaying: number
  sameTrackCount: number
}

interface ClientPresencePayload {
  type: 'state'
  isPlaying: boolean
  trackKey: string | null
}

interface ServerPresencePayload {
  type: 'presence'
  otherPlaying: number
  sameTrackCount?: number
}

const DEFAULT_PRESENCE: PresenceState = {
  otherPlaying: 0,
  sameTrackCount: 0,
}

const BACKGROUND_IDLE_DISCONNECT_MS = 5000
const STATE_SEND_DEBOUNCE_MS = 300
const PING_INTERVAL_MS = 50_000
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 15_000, 30_000] as const

let presenceState: PresenceState = DEFAULT_PRESENCE

const listeners = new Set<() => void>()

function emitChange(): void {
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): PresenceState {
  return presenceState
}

function setPresenceState(next: PresenceState): void {
  if (
    presenceState.otherPlaying === next.otherPlaying &&
    presenceState.sameTrackCount === next.sameTrackCount
  ) {
    return
  }
  presenceState = next
  emitChange()
}

export function setSimulatedPresence(otherPlaying: number): void {
  setPresenceState({
    otherPlaying: Math.max(0, otherPlaying),
    sameTrackCount: 0,
  })
}

export function usePresence(): PresenceState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export type PresenceDisplay = { mode: 'none' } | { mode: 'count'; count: number }

/**
 * Presence visibility rules:
 * - The server computes `otherPlaying` per socket (excluding that socket's own playing state)
 *   so local play/pause transitions never briefly count the current user as another listener.
 * - Show whenever `otherPlaying >= 1`.
 */
export function getPresenceDisplay(otherPlaying: number): PresenceDisplay {
  const otherCount = Math.max(0, Math.floor(otherPlaying))
  if (otherCount >= 1) {
    return { mode: 'count', count: otherCount }
  }
  return { mode: 'none' }
}

function getPresenceWebSocketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}/api/presence`
}

function parseServerMessage(raw: unknown): ServerPresencePayload | null {
  if (typeof raw !== 'string' || raw === 'pong') {
    return null
  }
  try {
    const parsed = JSON.parse(raw) as {
      type?: unknown
      otherPlaying?: unknown
      totalPlaying?: unknown
      sameTrackCount?: unknown
    }
    if (parsed.type !== 'presence') {
      return null
    }
    const rawOtherPlaying =
      typeof parsed.otherPlaying === 'number'
        ? parsed.otherPlaying
        : typeof parsed.totalPlaying === 'number'
          ? parsed.totalPlaying
          : null
    if (rawOtherPlaying === null) {
      return null
    }
    return {
      type: 'presence',
      otherPlaying: Math.max(0, Math.floor(rawOtherPlaying)),
      sameTrackCount:
        typeof parsed.sameTrackCount === 'number'
          ? Math.max(0, Math.floor(parsed.sameTrackCount))
          : 0,
    }
  } catch {
    return null
  }
}

export function usePresenceConnection(isPlaying: boolean, trackKey: string | null): void {
  const desiredStateRef = useRef<{ isPlaying: boolean; trackKey: string | null }>({
    isPlaying,
    trackKey: isPlaying ? trackKey : null,
  })

  const sendLatestStateRef = useRef<(() => void) | null>(null)
  const evaluateConnectionRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }

    let disposed = false
    let ws: WebSocket | null = null
    let lastSent: { isPlaying: boolean; trackKey: string | null } | null = null
    let reconnectAttempt = 0
    let reconnectTimer: number | null = null
    let idleDisconnectTimer: number | null = null
    let sendDebounceTimer: number | null = null
    let pingTimer: number | null = null

    const clearTimer = (timer: number | null) => {
      if (timer !== null) {
        window.clearTimeout(timer)
      }
      return null
    }

    const stopPing = () => {
      if (pingTimer !== null) {
        window.clearInterval(pingTimer)
        pingTimer = null
      }
    }

    const shouldStayConnected = () =>
      document.visibilityState === 'visible' || desiredStateRef.current.isPlaying

    const sendState = () => {
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        return
      }
      const desired = desiredStateRef.current
      if (
        lastSent &&
        lastSent.isPlaying === desired.isPlaying &&
        lastSent.trackKey === desired.trackKey
      ) {
        return
      }
      const payload: ClientPresencePayload = {
        type: 'state',
        isPlaying: desired.isPlaying,
        trackKey: desired.trackKey,
      }
      try {
        ws.send(JSON.stringify(payload))
        lastSent = { ...desired }
      } catch {
        // Ignore send errors on closing sockets.
      }
    }

    const scheduleStateSend = () => {
      sendDebounceTimer = clearTimer(sendDebounceTimer)
      sendDebounceTimer = window.setTimeout(() => {
        sendDebounceTimer = null
        sendState()
      }, STATE_SEND_DEBOUNCE_MS)
    }

    const closeSocket = (resetPresence: boolean) => {
      reconnectTimer = clearTimer(reconnectTimer)
      sendDebounceTimer = clearTimer(sendDebounceTimer)
      stopPing()
      lastSent = null
      if (ws) {
        const current = ws
        ws = null
        current.onopen = null
        current.onmessage = null
        current.onerror = null
        current.onclose = null
        try {
          current.close(1000)
        } catch {
          // Ignore close errors.
        }
      }
      if (resetPresence) {
        setPresenceState(DEFAULT_PRESENCE)
      }
    }

    const scheduleReconnect = () => {
      if (disposed || !shouldStayConnected() || reconnectTimer !== null) {
        return
      }
      const delay = RECONNECT_DELAYS_MS[Math.min(reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)]
      reconnectAttempt += 1
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null
        connect()
      }, delay)
    }

    const connect = () => {
      if (disposed || !shouldStayConnected()) {
        return
      }
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        return
      }

      let socket: WebSocket
      try {
        socket = new WebSocket(getPresenceWebSocketUrl())
      } catch {
        scheduleReconnect()
        return
      }

      ws = socket
      lastSent = null

      socket.onopen = () => {
        if (disposed || ws !== socket) {
          return
        }
        reconnectAttempt = 0
        sendState()
        stopPing()
        pingTimer = window.setInterval(() => {
          if (ws === socket && socket.readyState === WebSocket.OPEN) {
            try {
              socket.send('ping')
            } catch {
              // Ignore ping errors.
            }
          }
        }, PING_INTERVAL_MS)
      }

      socket.onmessage = (event) => {
        if (disposed || ws !== socket) {
          return
        }
        const message = parseServerMessage(event.data)
        if (!message) {
          return
        }
        setPresenceState({
          otherPlaying: message.otherPlaying,
          sameTrackCount: message.sameTrackCount ?? 0,
        })
      }

      socket.onerror = () => {
        // Handled by onclose.
      }

      socket.onclose = () => {
        if (ws !== socket) {
          return
        }
        ws = null
        lastSent = null
        stopPing()
        if (!disposed && shouldStayConnected()) {
          scheduleReconnect()
        }
      }
    }

    const evaluateConnection = () => {
      if (disposed) {
        return
      }
      if (shouldStayConnected()) {
        idleDisconnectTimer = clearTimer(idleDisconnectTimer)
        connect()
        return
      }
      if (idleDisconnectTimer === null && ws !== null) {
        idleDisconnectTimer = window.setTimeout(() => {
          idleDisconnectTimer = null
          if (!disposed && !shouldStayConnected()) {
            closeSocket(true)
          }
        }, BACKGROUND_IDLE_DISCONNECT_MS)
      }
    }

    sendLatestStateRef.current = scheduleStateSend
    evaluateConnectionRef.current = evaluateConnection

    const handleVisibilityChange = () => {
      evaluateConnection()
    }

    const handleOnline = () => {
      reconnectAttempt = 0
      reconnectTimer = clearTimer(reconnectTimer)
      evaluateConnection()
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('online', handleOnline)
    evaluateConnection()

    return () => {
      disposed = true
      sendLatestStateRef.current = null
      evaluateConnectionRef.current = null
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('online', handleOnline)
      idleDisconnectTimer = clearTimer(idleDisconnectTimer)
      closeSocket(true)
    }
  }, [])

  useEffect(() => {
    desiredStateRef.current = {
      isPlaying,
      trackKey: isPlaying ? trackKey : null,
    }
    evaluateConnectionRef.current?.()
    sendLatestStateRef.current?.()
  }, [isPlaying, trackKey])
}
