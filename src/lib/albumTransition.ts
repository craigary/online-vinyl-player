import type { Album, ViewportOrientation } from '#/lib/catalog'

export interface Sleeve3DPose {
  centerX: number
  centerY: number
  centerZ: number
  size: number
  depth: number
  rotateX: number
  rotateY: number
  rotateZ: number
  stageTiltX: number
  stageTiltY: number
  borderRadius: number
  shadeStrength: number
  shadowStrength: number
}

export type AlbumTransitionDirection = 'to-album' | 'to-home' | 'to-player-match' | 'to-player-exit'

export interface AlbumTransitionState {
  id: number
  direction: AlbumTransitionDirection
  album: Album
  artistName: string
  orientation: ViewportOrientation
  viewport: { width: number; height: number }
  perspective: number
  distance: number
  coverUrl: string | null
  imageLoaded: boolean
  durationMs?: number
  fadeOut?: boolean
  startPose: Sleeve3DPose
  endPose: Sleeve3DPose | null
  onComplete: (() => void) | null
}

export interface ExitingPlayerPayload {
  albumSlug: string | null
  backgroundColor: string
}

let nextTransitionId = 1
let activeTransition: AlbumTransitionState | null = null
let albumOpenHandler: ((albumSlug: string) => boolean) | null = null
let homeToPlayerHandler: ((playingAlbumSlug: string) => boolean) | null = null
let albumReturnHandler: (() => void) | null = null
let albumToPlayerHandler: ((playingAlbumSlug: string) => void) | null = null
let playerExitToHomeHandler: (() => void) | null = null
let playerExitToAlbumHandler: (() => void) | null = null
let exitingPlayerPayload: ExitingPlayerPayload | null = null
const listeners = new Set<() => void>()

export function registerAlbumOpenHandler(handler: (albumSlug: string) => boolean): () => void {
  albumOpenHandler = handler
  return () => {
    if (albumOpenHandler === handler) {
      albumOpenHandler = null
    }
  }
}

export function triggerAlbumOpen(albumSlug: string): boolean {
  if (!albumOpenHandler) {
    return false
  }
  return albumOpenHandler(albumSlug)
}

export function registerHomeToPlayerHandler(
  handler: (playingAlbumSlug: string) => boolean
): () => void {
  homeToPlayerHandler = handler
  return () => {
    if (homeToPlayerHandler === handler) {
      homeToPlayerHandler = null
    }
  }
}

export function triggerHomeToPlayer(playingAlbumSlug: string): boolean {
  if (!homeToPlayerHandler) {
    return false
  }
  return homeToPlayerHandler(playingAlbumSlug)
}

export function registerAlbumReturnHandler(handler: () => void): () => void {
  albumReturnHandler = handler
  return () => {
    if (albumReturnHandler === handler) {
      albumReturnHandler = null
    }
  }
}

export function triggerAlbumReturn(): boolean {
  if (!albumReturnHandler) {
    return false
  }
  albumReturnHandler()
  return true
}

export function registerAlbumToPlayerHandler(
  handler: (playingAlbumSlug: string) => void
): () => void {
  albumToPlayerHandler = handler
  return () => {
    if (albumToPlayerHandler === handler) {
      albumToPlayerHandler = null
    }
  }
}

export function triggerAlbumToPlayer(playingAlbumSlug: string): boolean {
  if (!albumToPlayerHandler) {
    return false
  }
  albumToPlayerHandler(playingAlbumSlug)
  return true
}

export function registerPlayerExitToHomeHandler(handler: () => void): () => void {
  playerExitToHomeHandler = handler
  return () => {
    if (playerExitToHomeHandler === handler) {
      playerExitToHomeHandler = null
    }
  }
}

export function triggerPlayerExitToHome(): boolean {
  if (!playerExitToHomeHandler) {
    return false
  }
  playerExitToHomeHandler()
  return true
}

export function registerPlayerExitToAlbumHandler(handler: () => void): () => void {
  playerExitToAlbumHandler = handler
  return () => {
    if (playerExitToAlbumHandler === handler) {
      playerExitToAlbumHandler = null
    }
  }
}

export function triggerPlayerExitToAlbum(): boolean {
  if (!playerExitToAlbumHandler) {
    return false
  }
  playerExitToAlbumHandler()
  return true
}

export function markExitingPlayer(payload: ExitingPlayerPayload): void {
  exitingPlayerPayload = payload
}

export function consumeExitingPlayer(): ExitingPlayerPayload | null {
  if (!exitingPlayerPayload) {
    return null
  }
  const payload = exitingPlayerPayload
  exitingPlayerPayload = null
  return payload
}

function emitChange(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function subscribeAlbumTransition(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getActiveAlbumTransition(): AlbumTransitionState | null {
  return activeTransition
}

export function startAlbumTransition(
  config: Omit<AlbumTransitionState, 'id' | 'endPose' | 'onComplete'>
): number {
  const id = nextTransitionId++
  activeTransition = {
    ...config,
    id,
    endPose: null,
    onComplete: null,
  }
  emitChange()
  return id
}

export function completeAlbumTransitionSetup(
  direction: AlbumTransitionDirection,
  albumSlug: string,
  resolveEndPose: (current: AlbumTransitionState) => Sleeve3DPose,
  onComplete: () => void
): boolean {
  if (
    !activeTransition ||
    activeTransition.direction !== direction ||
    activeTransition.album.slug !== albumSlug
  ) {
    return false
  }
  activeTransition = {
    ...activeTransition,
    endPose: resolveEndPose(activeTransition),
    onComplete,
  }
  emitChange()
  return true
}

export function finishAlbumTransition(id: number): void {
  if (!activeTransition || activeTransition.id !== id) {
    return
  }
  const callback = activeTransition.onComplete
  // Reveal destination cover first, then unmount overlay on the next frame so there
  // is never a blank frame or flushSync/useSyncExternalStore ordering conflict.
  activeTransition = {
    ...activeTransition,
    onComplete: null,
  }
  callback?.()
  if (typeof window !== 'undefined') {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (activeTransition?.id === id) {
          activeTransition = null
          emitChange()
        }
      })
    })
  } else {
    activeTransition = null
    emitChange()
  }
}

export function cancelAlbumTransition(): void {
  if (!activeTransition) {
    return
  }
  const callback = activeTransition.onComplete
  activeTransition = null
  emitChange()
  callback?.()
}

export function computeSleeveAngleDeg(distance: number): number {
  const abs = Math.abs(distance)
  // Stay slightly below 90deg so the 3D transform matrix remains invertible
  // for pointer hit-testing on the centered spine in Safari and Chrome.
  if (abs < 0.0001) {
    return 89.2
  }
  // Keep sleeves steeper so adjacent covers have crisp air gaps between them
  const openAmount = 24 * (1 - Math.exp(-abs * 0.65))
  return 89.2 - openAmount
}

export function computeShelfSleevePose(params: {
  distance: number
  orientation: ViewportOrientation
  sleeveSize: number
  sleeveDepth: number
  slotSpacing: number
  partOffsetPx?: number
  stageTiltX?: number
  stageTiltY?: number
}): Sleeve3DPose {
  const {
    distance,
    orientation,
    sleeveSize,
    sleeveDepth,
    slotSpacing,
    partOffsetPx = 0,
    stageTiltX = 0,
    stageTiltY = 0,
  } = params
  const halfSize = sleeveSize / 2
  const angleDeg = computeSleeveAngleDeg(distance)
  const rad = (angleDeg * Math.PI) / 180
  const cosA = Math.cos(rad)
  const sinA = Math.sin(rad)
  const absDist = Math.abs(distance)
  const spineZ = -Math.min(absDist, 5) * 4

  if (orientation === 'landscape') {
    const spineX = distance * slotSpacing + partOffsetPx
    const rotateYDeg = distance <= 0 ? angleDeg : -angleDeg
    const centerX = spineX + (distance <= 0 ? halfSize * cosA : -halfSize * cosA)
    const centerZ = spineZ - halfSize * sinA
    return {
      centerX,
      centerY: 0,
      centerZ,
      size: sleeveSize,
      depth: sleeveDepth,
      rotateX: 0,
      rotateY: rotateYDeg,
      rotateZ: 0,
      stageTiltX,
      stageTiltY,
      borderRadius: 0,
      shadeStrength: 1,
      shadowStrength: 0,
    }
  }

  const spineY = distance * slotSpacing + partOffsetPx
  const rotateXDeg = distance <= 0 ? -angleDeg : angleDeg
  const centerY = spineY + (distance <= 0 ? halfSize * cosA : -halfSize * cosA)
  const centerZ = spineZ - halfSize * sinA
  return {
    centerX: 0,
    centerY,
    centerZ,
    size: sleeveSize,
    depth: sleeveDepth,
    rotateX: rotateXDeg,
    rotateY: 0,
    rotateZ: 0,
    stageTiltX,
    stageTiltY,
    borderRadius: 0,
    shadeStrength: 1,
    shadowStrength: 0,
  }
}

/**
 * Convert a 2D detail-page cover DOMRect into a 3D pose whose front face
 * (`translateZ(+depth / 2)`) lands on the `z = 0` plane at exact pixel parity.
 */
export function rectToDetailSleevePose(params: {
  rect: DOMRect
  viewport: { width: number; height: number }
  depth: number
  size?: number
  rotateX?: number
  rotateY?: number
  rotateZ?: number
}): Sleeve3DPose {
  const { rect, viewport, depth, size = rect.width, rotateX = 0, rotateY = 0, rotateZ = 0 } = params
  return {
    centerX: rect.left + rect.width / 2 - viewport.width / 2,
    centerY: rect.top + rect.height / 2 - viewport.height / 2,
    centerZ: -depth / 2,
    size,
    depth,
    rotateX,
    rotateY,
    rotateZ,
    stageTiltX: 0,
    stageTiltY: 0,
    borderRadius: 6,
    shadeStrength: 0,
    shadowStrength: 1,
  }
}

export interface TargetAngles {
  rotateX: number
  rotateY: number
  rotateZ: number
}

/**
 * Resolve the target flat angle on the detail page along the shortest 3D turn
 * (no 360° flip to the back face) while gliding from any shelf slot.
 */
export function resolveDetailTargetAngles(orientation: ViewportOrientation): TargetAngles {
  if (orientation === 'landscape') {
    return {
      rotateX: 0,
      rotateY: 0,
      rotateZ: 0,
    }
  }
  return {
    rotateX: 0,
    rotateY: 0,
    rotateZ: -90,
  }
}
