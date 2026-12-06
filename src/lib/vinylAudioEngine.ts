import { getPreferences } from '#/lib/preferences'

let audioCtx: AudioContext | null = null
let crackleNoiseBuffer: AudioBuffer | null = null

let activePauseTimerId: number | null = null
let activeRampToken = 0

function ensureAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') {
    return null
  }
  if (!audioCtx) {
    const AudioCtx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) {
      return null
    }
    try {
      audioCtx = new AudioCtx()
    } catch {
      return null
    }
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {})
  }
  return audioCtx
}

function getCrackleBuffer(ctx: AudioContext): AudioBuffer {
  if (crackleNoiseBuffer && crackleNoiseBuffer.sampleRate === ctx.sampleRate) {
    return crackleNoiseBuffer
  }
  const durationSec = 2.2
  const length = Math.floor(ctx.sampleRate * durationSec)
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)

  // Pink-ish vinyl groove noise + 2 subtle dust micro-ticks in lead-in
  let b0 = 0
  let b1 = 0
  let b2 = 0
  for (let i = 0; i < length; i += 1) {
    const white = Math.random() * 2 - 1
    b0 = 0.99765 * b0 + white * 0.099046
    b1 = 0.963 * b1 + white * 0.2965164
    b2 = 0.57 * b2 + white * 1.0526913
    let sample = (b0 + b1 + b2 + white * 0.1848) * 0.28

    // Sparse, gentle dust grains
    if (Math.random() < 0.00055) {
      sample += (Math.random() > 0.5 ? 1 : -1) * (0.35 + Math.random() * 0.25)
    }
    data[i] = Math.max(-0.85, Math.min(0.85, sample))
  }

  crackleNoiseBuffer = buffer
  return buffer
}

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
  if (!getPreferences().vinylSfx) {
    return
  }
  const ctx = ensureAudioContext()
  if (!ctx) {
    return
  }

  const now = ctx.currentTime

  // 1. Subtle mechanical stylus thud/tick
  const osc = ctx.createOscillator()
  const thudGain = ctx.createGain()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(155, now)
  osc.frequency.exponentialRampToValueAtTime(54, now + 0.042)
  thudGain.gain.setValueAtTime(0.0001, now)
  thudGain.gain.linearRampToValueAtTime(0.11, now + 0.004)
  thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06)
  osc.connect(thudGain)
  thudGain.connect(ctx.destination)
  osc.start(now)
  osc.stop(now + 0.07)

  // 2. Subtle lead-in groove crackle with slow fade-in and 2.0s smooth fade-out
  const noiseSource = ctx.createBufferSource()
  noiseSource.buffer = getCrackleBuffer(ctx)

  const bandpass = ctx.createBiquadFilter()
  bandpass.type = 'bandpass'
  bandpass.frequency.setValueAtTime(1350, now)
  bandpass.Q.setValueAtTime(0.75, now)

  const noiseGain = ctx.createGain()
  noiseGain.gain.setValueAtTime(0.0001, now)
  noiseGain.gain.linearRampToValueAtTime(0.068, now + 0.18)
  noiseGain.gain.setValueAtTime(0.062, now + 0.45)
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.0)

  noiseSource.connect(bandpass)
  bandpass.connect(noiseGain)
  noiseGain.connect(ctx.destination)
  noiseSource.start(now)
  noiseSource.stop(now + 2.05)
}

export function playNeedleLift(): void {
  if (!getPreferences().vinylSfx) {
    return
  }
  const ctx = ensureAudioContext()
  if (!ctx) {
    return
  }

  const now = ctx.currentTime
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(215, now)
  osc.frequency.exponentialRampToValueAtTime(90, now + 0.03)
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.linearRampToValueAtTime(0.075, now + 0.003)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04)
  osc.connect(gain)
  gain.connect(ctx.destination)
  osc.start(now)
  osc.stop(now + 0.045)

  const rustle = ctx.createBufferSource()
  rustle.buffer = getCrackleBuffer(ctx)
  const filter = ctx.createBiquadFilter()
  filter.type = 'highpass'
  filter.frequency.setValueAtTime(1300, now)
  const rustleGain = ctx.createGain()
  rustleGain.gain.setValueAtTime(0.0001, now)
  rustleGain.gain.linearRampToValueAtTime(0.055, now + 0.008)
  rustleGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06)
  rustle.connect(filter)
  filter.connect(rustleGain)
  rustleGain.connect(ctx.destination)
  rustle.start(now, 0.1, 0.065)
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
