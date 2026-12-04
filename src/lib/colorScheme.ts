import { useCallback, useSyncExternalStore } from 'react'

export type ColorSchemePreference = 'system' | 'dark' | 'light'
export type ResolvedColorScheme = 'light' | 'dark'

export const COLOR_SCHEME_STORAGE_KEY = 'color-scheme'
export const SHELF_BG_LIGHT = '#e4e5e9'
export const SHELF_BG_DARK = '#16171b'

const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)'

/**
 * Tiny synchronous FOUC-prevention script placed immediately after
 * <meta name="color-scheme" content="light dark"> and <meta name="theme-color"> in <head>.
 */
export const COLOR_SCHEME_INIT_SCRIPT =
  "try{var s=localStorage.getItem('color-scheme');var c=s==='dark'||s==='light'?s:'light dark';var r=document.documentElement;if(s==='dark'||s==='light'){r.dataset.colorScheme=s;}else{delete r.dataset.colorScheme;}var m=document.querySelector('meta[name=\"color-scheme\"]');if(m)m.content=c;var t=document.querySelector('meta[name=\"theme-color\"]');if(t){if(location.pathname==='/player'){t.content='#26282d';}else if(!location.pathname.startsWith('/album/')){var d=c==='dark'||(c==='light dark'&&matchMedia('(prefers-color-scheme: dark)').matches);t.content=d?'#16171b':'#e4e5e9';}}}catch{}"

function parsePreference(value: string | null): ColorSchemePreference {
  if (value === 'dark' || value === 'light') {
    return value
  }
  return 'system'
}

function readStoredPreference(): ColorSchemePreference {
  if (typeof window === 'undefined') {
    return 'system'
  }
  try {
    return parsePreference(window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY))
  } catch {
    return 'system'
  }
}

function applyColorSchemeMeta(preference: ColorSchemePreference): void {
  if (typeof document === 'undefined') {
    return
  }
  const root = document.documentElement
  if (preference === 'dark' || preference === 'light') {
    root.dataset.colorScheme = preference
  } else {
    delete root.dataset.colorScheme
  }
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')
  if (meta) {
    meta.content = preference === 'system' ? 'light dark' : preference
  }
}

let currentPreference: ColorSchemePreference | null = null
const preferenceListeners = new Set<() => void>()

function getPreferenceSnapshot(): ColorSchemePreference {
  if (currentPreference === null) {
    currentPreference = readStoredPreference()
  }
  return currentPreference
}

function getPreferenceServerSnapshot(): ColorSchemePreference {
  return 'system'
}

function emitPreferenceChange(): void {
  for (const listener of preferenceListeners) {
    listener()
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key !== null && event.key !== COLOR_SCHEME_STORAGE_KEY) {
    return
  }
  const next = parsePreference(event.newValue)
  if (next !== currentPreference) {
    currentPreference = next
    applyColorSchemeMeta(next)
    emitPreferenceChange()
  }
}

function subscribePreference(onStoreChange: () => void): () => void {
  if (preferenceListeners.size === 0) {
    window.addEventListener('storage', handleStorageEvent)
  }
  preferenceListeners.add(onStoreChange)
  return () => {
    preferenceListeners.delete(onStoreChange)
    if (preferenceListeners.size === 0) {
      window.removeEventListener('storage', handleStorageEvent)
    }
  }
}

function subscribeSystemScheme(onStoreChange: () => void): () => void {
  const query = window.matchMedia(DARK_MEDIA_QUERY)
  query.addEventListener('change', onStoreChange)
  return () => query.removeEventListener('change', onStoreChange)
}

function getSystemSchemeSnapshot(): ResolvedColorScheme {
  return window.matchMedia(DARK_MEDIA_QUERY).matches ? 'dark' : 'light'
}

function getSystemSchemeServerSnapshot(): ResolvedColorScheme {
  return 'light'
}

export function setColorSchemePreference(next: ColorSchemePreference): void {
  currentPreference = next
  applyColorSchemeMeta(next)
  try {
    if (next === 'system') {
      window.localStorage.removeItem(COLOR_SCHEME_STORAGE_KEY)
    } else {
      window.localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, next)
    }
  } catch {
    // Still apply the theme in-memory even if storage is blocked
  }
  emitPreferenceChange()
}

export function getNextColorSchemePreference(
  current: ColorSchemePreference
): ColorSchemePreference {
  if (current === 'system') {
    return 'dark'
  }
  if (current === 'dark') {
    return 'light'
  }
  return 'system'
}

const MODAL_BACKDROP_ALPHA = 0.56

let baseThemeColor: string | null = null
let modalThemeDimCount = 0

function parseRgbChannels(color: string): [number, number, number] | null {
  const trimmed = color.trim()
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed)
  if (hexMatch) {
    const hex = hexMatch[1]
    if (hex.length === 3) {
      return [
        Number.parseInt(hex[0] + hex[0], 16),
        Number.parseInt(hex[1] + hex[1], 16),
        Number.parseInt(hex[2] + hex[2], 16),
      ]
    }
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ]
  }

  const rgbMatch = /^rgb\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*\)$/i.exec(trimmed)
  if (rgbMatch) {
    return [
      Math.min(255, Number(rgbMatch[1])),
      Math.min(255, Number(rgbMatch[2])),
      Math.min(255, Number(rgbMatch[3])),
    ]
  }

  return null
}

function blendColorWithBlack(color: string, alpha: number): string {
  const channels = parseRgbChannels(color)
  if (!channels) {
    return color
  }
  const factor = 1 - alpha
  const toHex = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value * factor)))
      .toString(16)
      .padStart(2, '0')
  return `#${toHex(channels[0])}${toHex(channels[1])}${toHex(channels[2])}`
}

function readMetaThemeColor(): string | null {
  if (typeof document === 'undefined') {
    return null
  }
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  return meta?.content || null
}

function writeMetaThemeColor(color: string): void {
  if (typeof document === 'undefined') {
    return
  }
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
  for (const meta of metas) {
    if (meta.content !== color) {
      meta.content = color
    }
  }
}

function syncEffectiveThemeColor(): void {
  const base = baseThemeColor ?? readMetaThemeColor()
  if (!base) {
    return
  }
  const effective = modalThemeDimCount > 0 ? blendColorWithBlack(base, MODAL_BACKDROP_ALPHA) : base
  writeMetaThemeColor(effective)
}

export function setThemeColor(color: string): void {
  baseThemeColor = color
  syncEffectiveThemeColor()
}

export function dimThemeColorForModal(): () => void {
  if (typeof document === 'undefined') {
    return () => {}
  }
  if (baseThemeColor === null) {
    baseThemeColor = readMetaThemeColor()
  }
  modalThemeDimCount += 1
  syncEffectiveThemeColor()

  let released = false
  return () => {
    if (released) {
      return
    }
    released = true
    modalThemeDimCount = Math.max(0, modalThemeDimCount - 1)
    syncEffectiveThemeColor()
  }
}

export function syncHomeThemeColor(isDark: boolean): void {
  setThemeColor(isDark ? SHELF_BG_DARK : SHELF_BG_LIGHT)
}

let backgroundClaimToken = 0

/**
 * Claim the document's `html`/`body` background color and `theme-color` meta.
 * Deferring the reset to a microtask lets the incoming route claim its color
 * first during route transitions so `html`/`body` never flash back to `--shelf-bg`.
 */
export function claimDocumentBackground(
  color: string,
  options?: { immediate?: boolean }
): () => void {
  if (typeof document === 'undefined') {
    return () => {}
  }

  const token = ++backgroundClaimToken
  const html = document.documentElement
  const body = document.body

  if (options?.immediate) {
    const prevHtmlTransition = html.style.transition
    const prevBodyTransition = body.style.transition
    html.style.transition = 'none'
    body.style.transition = 'none'
    html.style.backgroundColor = color
    body.style.backgroundColor = color
    void html.offsetHeight
    html.style.transition = prevHtmlTransition
    body.style.transition = prevBodyTransition
  } else {
    html.style.backgroundColor = color
    body.style.backgroundColor = color
  }

  setThemeColor(color)

  return () => {
    queueMicrotask(() => {
      if (backgroundClaimToken !== token) {
        return
      }
      html.style.backgroundColor = ''
      body.style.backgroundColor = ''
    })
  }
}

export function useColorScheme() {
  const preference = useSyncExternalStore(
    subscribePreference,
    getPreferenceSnapshot,
    getPreferenceServerSnapshot
  )
  const systemScheme = useSyncExternalStore(
    subscribeSystemScheme,
    getSystemSchemeSnapshot,
    getSystemSchemeServerSnapshot
  )

  const resolvedScheme: ResolvedColorScheme = preference === 'system' ? systemScheme : preference
  const isDark = resolvedScheme === 'dark'

  const cyclePreference = useCallback(() => {
    const next = getNextColorSchemePreference(getPreferenceSnapshot())
    setColorSchemePreference(next)
  }, [])

  return {
    preference,
    systemScheme,
    resolvedScheme,
    isDark,
    setPreference: setColorSchemePreference,
    cyclePreference,
  }
}
