import { useCallback, useEffect, useSyncExternalStore } from 'react'

import { showToast } from '#/lib/toast'

export type GyroPermissionState = 'auto' | 'granted' | 'dismissed'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

let gyroPermissionState: GyroPermissionState = 'auto'
const gyroListeners = new Set<() => void>()

function emitGyroChange(): void {
  for (const listener of gyroListeners) {
    listener()
  }
}

function subscribeGyroPermission(onStoreChange: () => void): () => void {
  gyroListeners.add(onStoreChange)
  return () => {
    gyroListeners.delete(onStoreChange)
  }
}

function getGyroPermissionSnapshot(): GyroPermissionState {
  return gyroPermissionState
}

function setGyroPermission(next: GyroPermissionState): void {
  if (gyroPermissionState === next) {
    return
  }
  gyroPermissionState = next
  emitGyroChange()
}

function subscribeReducedMotion(onStoreChange: () => void): () => void {
  const query = window.matchMedia(REDUCED_MOTION_QUERY)
  query.addEventListener('change', onStoreChange)
  return () => query.removeEventListener('change', onStoreChange)
}

function getReducedMotionSnapshot(): boolean {
  return window.matchMedia(REDUCED_MOTION_QUERY).matches
}

function getReducedMotionServerSnapshot(): boolean {
  return false
}

function subscribeClientMount(): () => void {
  return () => {}
}

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') {
    return false
  }
  return window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0
}

export function getRequestGyroPermissionFn(): (() => Promise<'granted' | 'denied'>) | null {
  if (typeof window === 'undefined' || !isTouchDevice() || !('DeviceOrientationEvent' in window)) {
    return null
  }
  const ctor = window.DeviceOrientationEvent
  if ('requestPermission' in ctor && typeof ctor.requestPermission === 'function') {
    return ctor.requestPermission as () => Promise<'granted' | 'denied'>
  }
  return null
}

export function getScreenOrientationAngle(): number {
  if (typeof window === 'undefined') {
    return 0
  }
  const legacyOrientation = (window as Window & { orientation?: number }).orientation
  const rawAngle =
    typeof window.screen?.orientation?.angle === 'number'
      ? window.screen.orientation.angle
      : typeof legacyOrientation === 'number'
        ? legacyOrientation
        : 0
  return (((Math.round(rawAngle / 90) * 90) % 360) + 360) % 360
}

export function mapGyroDeltaToScreenTilt(deltaBeta: number, deltaGamma: number, angle: number) {
  switch (angle) {
    case 90:
      return { tiltX: deltaBeta, tiltY: -deltaGamma }
    case 180:
      return { tiltX: -deltaGamma, tiltY: -deltaBeta }
    case 270:
      return { tiltX: -deltaBeta, tiltY: deltaGamma }
    default:
      return { tiltX: deltaGamma, tiltY: deltaBeta }
  }
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot
  )
}

export function useGyroPermission(reducedMotion: boolean) {
  const isMounted = useSyncExternalStore(
    subscribeClientMount,
    () => true,
    () => false
  )
  const permissionState = useSyncExternalStore(
    subscribeGyroPermission,
    getGyroPermissionSnapshot,
    () => 'auto' as GyroPermissionState
  )

  const touchDevice = isMounted && isTouchDevice()
  const hasPermissionGate = touchDevice && getRequestGyroPermissionFn() !== null
  const needsGyroPermission = hasPermissionGate && permissionState === 'auto'
  const gyroEnabled =
    touchDevice &&
    (!hasPermissionGate || permissionState === 'granted') &&
    'DeviceOrientationEvent' in window

  // Passively detect if iOS Safari already granted DeviceOrientation permission in this session
  useEffect(() => {
    if (!needsGyroPermission || reducedMotion) {
      return
    }
    const handleProbe = (event: DeviceOrientationEvent) => {
      if (event.beta === null || event.gamma === null) {
        return
      }
      setGyroPermission('granted')
    }
    window.addEventListener('deviceorientation', handleProbe, { passive: true })
    return () => window.removeEventListener('deviceorientation', handleProbe)
  }, [needsGyroPermission, reducedMotion])

  const requestGyroAccess = useCallback(async () => {
    const requestPermission = getRequestGyroPermissionFn()
    if (!requestPermission) {
      setGyroPermission('granted')
      return
    }
    try {
      const result = await requestPermission()
      if (result === 'granted') {
        setGyroPermission('granted')
      } else {
        setGyroPermission('dismissed')
        showToast('未获得体感权限', { id: 'gyro-permission', tone: 'error' })
      }
    } catch {
      setGyroPermission('dismissed')
      showToast('未获得体感权限', { id: 'gyro-permission', tone: 'error' })
    }
  }, [])

  return {
    gyroEnabled,
    needsGyroPermission,
    requestGyroAccess,
  }
}
