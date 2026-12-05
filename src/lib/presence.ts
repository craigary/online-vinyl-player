import { useSyncExternalStore } from 'react'

export interface PresenceState {
  totalPlaying: number
}

let presenceState: PresenceState = {
  totalPlaying: 0,
}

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

export function setSimulatedPresence(totalPlaying: number): void {
  presenceState = {
    totalPlaying: Math.max(0, totalPlaying),
  }
  emitChange()
}

export function usePresence(): PresenceState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export type PresenceDisplay = { mode: 'none' } | { mode: 'count'; count: number }

/**
 * Presence visibility rules:
 * - Compute the number of *other* listeners besides the current user:
 *   `otherCount = Math.max(0, totalPlaying - (isSelfPlaying ? 1 : 0))`
 * - Show whenever `otherCount >= 1`:
 *   - If you + 1 other person are listening (totalPlaying = 2, isSelfPlaying = true), shows 1 ("还有 1 人在听").
 *   - If you are idle and 1 other person is listening (totalPlaying = 1, isSelfPlaying = false), shows 1.
 *   - If only you are playing (totalPlaying = 1, isSelfPlaying = true), shows nothing (0).
 */
export function getPresenceDisplay(totalPlaying: number, isSelfPlaying: boolean): PresenceDisplay {
  const otherCount = getVisibleListenerCount(totalPlaying, isSelfPlaying)
  if (otherCount >= 1) {
    return { mode: 'count', count: otherCount }
  }
  return { mode: 'none' }
}

/**
 * Number of other listeners currently playing (>= 1 to display, else 0).
 */
export function getVisibleListenerCount(totalPlaying: number, isSelfPlaying: boolean): number {
  return Math.max(0, totalPlaying - (isSelfPlaying ? 1 : 0))
}
