let activePauseTimerId: number | null = null
let activeRampToken = 0

export function connectAudioElement(_el: HTMLAudioElement): void {
  // Keep HTMLAudioElement native (do not hijack via createMediaElementSource)
  // so iOS/macOS Safari Now Playing, Lock Screen scrubbing, AirPlay, and background playback stay intact.
}

export function cancelSpinRamp(el?: HTMLAudioElement | null): void {
  activeRampToken += 1
  if (activePauseTimerId !== null && typeof window !== 'undefined') {
    window.clearTimeout(activePauseTimerId)
    activePauseTimerId = null
  }
  if (el) {
    el.volume = 1
  }
}

export function playNeedleDrop(): void {
  // Disabled until turntable SFX are redesigned.
}

export function playNeedleLift(): void {
  // Disabled until turntable SFX are redesigned.
}

export function rampSpinUp(el: HTMLAudioElement): void {
  cancelSpinRamp(el)
  el.volume = 1
}

export function rampSpinDownAndPause(el: HTMLAudioElement, onPaused?: () => void): void {
  cancelSpinRamp(el)
  el.pause()
  el.volume = 1
  onPaused?.()
}
