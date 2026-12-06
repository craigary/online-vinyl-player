import { useSyncExternalStore } from 'react'

export interface UserPreferences {
  vinylSfx: boolean
}

const STORAGE_KEY = 'vinyl-player-preferences-v1'

const DEFAULT_PREFERENCES: UserPreferences = {
  vinylSfx: false,
}

let cachedPreferences: UserPreferences | null = null
const listeners = new Set<() => void>()

function readStoredPreferences(): UserPreferences {
  if (typeof window === 'undefined') {
    return DEFAULT_PREFERENCES
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return DEFAULT_PREFERENCES
    }
    const parsed = JSON.parse(raw) as Partial<UserPreferences>
    return {
      vinylSfx:
        typeof parsed.vinylSfx === 'boolean' ? parsed.vinylSfx : DEFAULT_PREFERENCES.vinylSfx,
    }
  } catch {
    return DEFAULT_PREFERENCES
  }
}

export function getPreferences(): UserPreferences {
  if (typeof window === 'undefined') {
    return DEFAULT_PREFERENCES
  }
  if (!cachedPreferences) {
    cachedPreferences = readStoredPreferences()
  }
  return cachedPreferences
}

function getServerPreferences(): UserPreferences {
  return DEFAULT_PREFERENCES
}

function subscribePreferences(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function setPreference<K extends keyof UserPreferences>(
  key: K,
  value: UserPreferences[K]
): void {
  const current = getPreferences()
  if (current[key] === value) {
    return
  }
  const next: UserPreferences = {
    ...current,
    [key]: value,
  }
  cachedPreferences = next
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage quota or private-mode failures
    }
  }
  for (const listener of listeners) {
    listener()
  }
}

export function usePreferences(): UserPreferences {
  return useSyncExternalStore(subscribePreferences, getPreferences, getServerPreferences)
}
