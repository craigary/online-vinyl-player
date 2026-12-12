import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

interface Snowflake {
  x: number
  y: number
  radius: number
  speedY: number
  driftPhase: number
  driftSpeed: number
  driftAmp: number
  alpha: number
}

const FLAKE_COUNT = 32
const SeasonalSnowContext = createContext(false)

function isSnowEnabledInUrl(): boolean | null {
  if (typeof window === 'undefined') {
    return null
  }
  const param = new URLSearchParams(window.location.search).get('snow')
  if (param === '1' || param === 'true') {
    return true
  }
  if (param === '0' || param === 'false') {
    return false
  }
  return null
}

export function useSeasonalSnowEnabled(): boolean {
  return useContext(SeasonalSnowContext)
}

function createFlake(width: number, height: number, spawnAtTop: boolean): Snowflake {
  return {
    x: Math.random() * width,
    y: spawnAtTop ? -6 - Math.random() * 24 : Math.random() * height,
    radius: 1.1 + Math.random() * 1.5,
    speedY: 18 + Math.random() * 22,
    driftPhase: Math.random() * Math.PI * 2,
    driftSpeed: 0.55 + Math.random() * 0.75,
    driftAmp: 6 + Math.random() * 11,
    alpha: 0.55 + Math.random() * 0.4,
  }
}

function isLightCanvasBackground(): boolean {
  const theme = document.documentElement.dataset.theme
  if (theme === 'light') {
    return true
  }
  if (theme === 'dark') {
    return false
  }
  return !window.matchMedia('(prefers-color-scheme: dark)').matches
}

export function SeasonalSnow({
  enabled: serverEnabled = false,
  children,
}: {
  enabled?: boolean
  children?: ReactNode
}) {
  const [urlOverride, setUrlOverride] = useState<boolean | null>(null)
  const [reducedMotion, setReducedMotion] = useState(false)

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const syncUrl = () => {
      const nextOverride = isSnowEnabledInUrl()
      if (nextOverride !== null) {
        setUrlOverride(nextOverride)
      }
    }
    const syncMedia = () => {
      setReducedMotion(media.matches)
    }

    syncUrl()
    syncMedia()
    media.addEventListener('change', syncMedia)
    window.addEventListener('popstate', syncUrl)
    return () => {
      media.removeEventListener('change', syncMedia)
      window.removeEventListener('popstate', syncUrl)
    }
  }, [])

  const enabled = (urlOverride ?? serverEnabled) && !reducedMotion

  return (
    <SeasonalSnowContext.Provider value={enabled}>
      {children}
      <SeasonalSnowCanvas />
    </SeasonalSnowContext.Provider>
  )
}

function SeasonalSnowCanvas() {
  const enabled = useSeasonalSnowEnabled()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    if (!enabled) {
      return
    }
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return
    }

    let width = window.innerWidth
    let height = window.innerHeight

    const resize = () => {
      width = window.innerWidth
      height = window.innerHeight
      canvas.width = width
      canvas.height = height
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(1, 0, 0, 1, 0, 0)
    }

    resize()

    const flakes: Array<Snowflake> = Array.from({ length: FLAKE_COUNT }, () =>
      createFlake(width, height, false)
    )

    let rafId = 0
    let lastTime = performance.now()

    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000))
      lastTime = now

      ctx.clearRect(0, 0, width, height)
      const lightMode = isLightCanvasBackground()

      for (let i = 0; i < flakes.length; i += 1) {
        const flake = flakes[i]
        flake.driftPhase += flake.driftSpeed * dt
        flake.x += Math.sin(flake.driftPhase) * flake.driftAmp * dt
        flake.y += flake.speedY * dt

        if (flake.x < -8) {
          flake.x = width + 8
        } else if (flake.x > width + 8) {
          flake.x = -8
        }

        if (flake.y > height + 8) {
          flakes[i] = createFlake(width, height, true)
          continue
        }

        ctx.beginPath()
        ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2)
        if (lightMode) {
          ctx.strokeStyle = `rgba(148, 163, 184, ${(flake.alpha * 0.28).toFixed(3)})`
          ctx.lineWidth = 1
          ctx.stroke()
        }
        ctx.fillStyle = `rgba(255, 255, 255, ${flake.alpha.toFixed(3)})`
        ctx.fill()
      }

      rafId = window.requestAnimationFrame(step)
    }

    const startLoop = () => {
      if (rafId || document.hidden) {
        return
      }
      lastTime = performance.now()
      rafId = window.requestAnimationFrame(step)
    }

    const stopLoop = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
    }

    const handleVisibility = () => {
      if (document.hidden) {
        stopLoop()
      } else {
        startLoop()
      }
    }

    window.addEventListener('resize', resize, { passive: true })
    document.addEventListener('visibilitychange', handleVisibility)
    startLoop()

    return () => {
      stopLoop()
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [enabled])

  if (!enabled) {
    return null
  }

  return (
    <canvas aria-hidden="true" className="pointer-events-none fixed inset-0 z-35" ref={canvasRef} />
  )
}

interface SnowFrostOverlayProps {
  className?: string
  'data-snow-settled'?: string
}

export function SnowFrostOverlay({
  className = '',
  'data-snow-settled': dataSnowSettled,
}: SnowFrostOverlayProps) {
  const enabled = useSeasonalSnowEnabled()
  if (!enabled) {
    return null
  }

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 z-10 overflow-hidden ${className}`}
      data-snow-settled={dataSnowSettled}
      style={{
        background:
          'linear-gradient(to bottom, rgba(242, 248, 255, 0.36) 0%, rgba(235, 244, 252, 0.16) 26%, rgba(235, 244, 252, 0.04) 48%, transparent 68%)',
      }}
    />
  )
}

interface SnowCapProps {
  className?: string
  'data-snow-settled'?: string
  variant?: 'card' | 'pill' | 'icon' | 'sleeve-face' | 'sleeve-spine'
}

export function SnowCap({
  className = '',
  'data-snow-settled': dataSnowSettled,
  variant = 'sleeve-face',
}: SnowCapProps) {
  const enabled = useSeasonalSnowEnabled()

  if (!enabled) {
    return null
  }

  if (variant === 'sleeve-spine') {
    return (
      <svg
        aria-hidden="true"
        className={`pointer-events-none absolute -top-1.75 -right-px -left-px z-20 h-6.75 w-[calc(100%+2px)] ${className}`}
        data-snow-settled={dataSnowSettled}
        preserveAspectRatio="none"
        viewBox="0 0 40 32"
      >
        {/* Cool ice-blue shadow & hanging drips */}
        <path
          d="M0,10 C1,4.5 6,2.2 13,2.6 C19,3 23,4.2 29,2.5 C34,1.2 39,3.8 40,9.5 C40,14 38,16 36.5,16 C35,16 34.5,18 33.5,24 C32.2,24 31.8,17.5 29,16.5 C26,15.5 24,19.5 22.5,19.5 C21,19.5 20.5,15.5 17.5,16.5 C15,17.5 14.5,26 12.8,26 C11.2,26 11,17.5 8.5,16.5 C6,15.5 5,20.5 3.5,20.5 C2,20.5 0,15 0,10 Z"
          fill="#cfe2f6"
        />
        {/* Main snow body */}
        <path
          d="M0,8.5 C1,3.5 6,1.6 13,2 C19,2.4 23,3.5 29,2 C34,0.8 39,3 40,8 C40,12 38,13.5 36.5,13.5 C35,13.5 34.5,15 33.5,20.5 C32.3,20.5 31.8,15 29,14 C26,13 24,16.5 22.5,16.5 C21,16.5 20.5,13 17.5,14 C15,15 14.3,22.2 12.8,22.2 C11.4,22.2 11,15 8.5,14 C6,13 5,17.2 3.5,17.2 C2,17.2 0,12.5 0,8.5 Z"
          fill="#eff6fd"
        />
        {/* Crisp white top highlight */}
        <path
          d="M2,6.5 C3.8,3.2 8,2 13,2.3 C19,2.6 23,3.4 29,2.2 C33.5,1.3 37.5,2.8 39,6.2 C33,5 26,5.8 19.5,5.5 C13,5.2 7,5.8 2,6.5 Z"
          fill="#ffffff"
        />
      </svg>
    )
  }

  if (variant === 'icon') {
    return (
      <svg
        aria-hidden="true"
        className={`pointer-events-none absolute -top-0.75 right-0.5 left-0.5 z-20 h-3.25 w-[calc(100%-4px)] drop-shadow-[0_1.5px_2px_rgba(15,23,42,0.18)] ${className}`}
        data-snow-settled={dataSnowSettled}
        preserveAspectRatio="none"
        viewBox="0 0 40 18"
      >
        {/* Cool ice-blue shadow & hanging drips */}
        <path
          d="M0,7.5 C1.5,3 6.5,1.2 12,1.6 C16.5,2 19,2.8 23.5,1.6 C29.5,0.4 37.5,2 40,7.5 C40,10.5 37.5,11.5 35.5,10 C33.5,8.8 32.5,14.5 30.8,14.5 C29.2,14.5 29,9.2 25.5,9.5 C22.5,9.8 21,12.5 19,12.5 C17,12.5 16.5,9 13.5,9.5 C10.5,10 9.5,15.5 7.8,15.5 C6.2,15.5 6,10 3.5,9.5 C1.5,9.2 0,9.5 0,7.5 Z"
          fill="#cfe2f6"
        />
        {/* Main snow body */}
        <path
          d="M0,6.5 C1.5,2.5 6.5,1 12,1.3 C16.5,1.6 19,2.4 23.5,1.3 C29.5,0.2 37.5,1.8 40,6.5 C40,9 37.5,9.8 35.5,8.5 C33.8,7.4 32.2,12 30.8,12 C29.4,12 29,7.6 25.5,8 C22.5,8.2 21,10.2 19,10.2 C17,10.2 16.5,7.4 13.5,8 C10.5,8.4 9.2,13 7.8,13 C6.4,13 6,8.4 3.5,8 C1.5,7.6 0,8 0,6.5 Z"
          fill="#eff6fd"
        />
        {/* Top billowing highlight */}
        <path
          d="M2.5,5.2 C4.5,2.4 8,1.5 12,1.8 C16.5,2 19,2.6 23.5,1.8 C28.5,1 34.5,2 37.5,5 C32,3.8 26,4.5 20,4.8 C13.5,5.2 7.5,4 2.5,5.2 Z"
          fill="#ffffff"
        />
      </svg>
    )
  }

  if (variant === 'pill') {
    return (
      <svg
        aria-hidden="true"
        className={`pointer-events-none absolute -top-1 right-1.5 left-1.5 z-20 h-4.5 w-[calc(100%-12px)] drop-shadow-[0_2px_3px_rgba(15,23,42,0.18)] ${className}`}
        data-snow-settled={dataSnowSettled}
        preserveAspectRatio="none"
        viewBox="0 0 120 22"
      >
        {/* Cool ice-blue shadow & hanging drips */}
        <path
          d="M0,8.5 C2,3.5 9,1.8 18,2.2 C28,2.6 38,4.2 50,2.2 C64,0.4 78,2.8 92,1.8 C103,1 115,3 120,8.5 C120,12 116,13 113,11 C110.5,9.5 109.5,16.5 107.5,16.5 C105.5,16.5 105,10.5 100,10.8 C95,11 93,14.5 90.5,14.5 C88,14.5 87.5,10.5 82,11 C77,11.5 75.5,19 73.2,19 C71,19 70.5,11.5 65,11.5 C59.5,11.5 57.5,15.5 55,15.5 C52.5,15.5 52,11 46,11.2 C40,11.5 38.5,18 36.2,18 C34,18 33.5,11.5 28,11.5 C22.5,11.5 20.5,15 18,15 C15.5,15 15,10.8 10.5,11 C6.5,11.2 5,16 3.2,16 C1.5,16 0,11.5 0,8.5 Z"
          fill="#cfe2f6"
        />
        {/* Main snow body */}
        <path
          d="M0,7.2 C2,2.8 9,1.4 18,1.8 C28,2.2 38,3.6 50,1.8 C64,0.2 78,2.4 92,1.4 C103,0.8 115,2.6 120,7.2 C120,10 116,11 113,9.2 C110.5,7.8 109.2,13.5 107.5,13.5 C105.8,13.5 105,8.8 100,9 C95,9.2 93,12 90.5,12 C88,12 87.5,8.8 82,9.2 C77,9.6 75.2,15.8 73.2,15.8 C71.2,15.8 70.5,9.6 65,9.6 C59.5,9.6 57.5,12.8 55,12.8 C52.5,12.8 52,9.2 46,9.4 C40,9.6 38.2,14.8 36.2,14.8 C34.2,14.8 33.5,9.6 28,9.6 C22.5,9.6 20.5,12.4 18,12.4 C15.5,12.4 15,9 10.5,9.2 C6.5,9.4 4.8,13.2 3.2,13.2 C1.6,13.2 0,9.6 0,7.2 Z"
          fill="#eff6fd"
        />
        {/* Top billowing highlight */}
        <path
          d="M4,5.5 C7.5,2.6 12.5,1.8 18,2 C28,2.4 38,3.4 50,2 C64,0.6 78,2.4 92,1.6 C101,1 111,2.5 116,5.4 C104,4 91,4.8 77,4.4 C63,4 49,5.2 35,4.5 C21,3.8 11,4.8 4,5.5 Z"
          fill="#ffffff"
        />
        <circle cx="73.2" cy="20.6" fill="#eff6fd" r="1.1" />
        <circle cx="36.2" cy="19.6" fill="#cfe2f6" r="0.9" />
      </svg>
    )
  }

  // Illustrated snow cap with billowing mounds, varied melting drips, and 3-tone ice-blue shading
  return (
    <svg
      aria-hidden="true"
      className={`pointer-events-none absolute -top-1.75 -right-1 -left-1 z-20 h-7.5 w-[calc(100%+8px)] ${className}`}
      data-snow-settled={dataSnowSettled}
      preserveAspectRatio="none"
      viewBox="0 0 400 36"
    >
      {/* Cool ice-blue shadow & hanging drips */}
      <path
        d="M0,12 C1.5,5.5 8,3 19,3.5 C31,4 42,6 56,3.5 C70,1.2 86,4.2 102,2.5 C118,0.8 134,3.8 150,2.5 C166,1.2 182,4.2 198,2 C214,0.4 230,3.8 246,2.5 C262,1.2 278,4.2 294,2.5 C310,0.8 326,3.8 342,2.5 C358,1.2 372,4.2 384,3 C393,2.2 399,4.8 400,11.5 C400.5,16 397,18 394,16 C391,14 390,23.5 387.5,23.5 C385,23.5 384.5,15.5 378,15.5 C371.5,15.5 369,20 365,20 C361,20 360,14.5 352,15 C344,15.5 342,28 339,28 C336,28 335,16 327,15.5 C319,15 316,21 311.5,21 C307,21 306,14.5 298,15 C290,15.5 288,24 285,24 C282,24 281,15.5 273,15.5 C265,15.5 262,19.5 257.5,19.5 C253,19.5 252,14.5 243,15.5 C235,16.5 233,30 229.5,30 C226,30 225,16 216,15.5 C207,15 204,21.5 199,21.5 C194,21.5 193,14.5 184,15 C175,15.5 173,25 169.8,25 C166.5,25 165.5,15.5 157,15.5 C148.5,15.5 145,20.5 140,20.5 C135,20.5 134,14.5 125,15.5 C117,16.5 115,28.5 111.5,28.5 C108,28.5 107,16 98,15.5 C89,15 86,21 81,21 C76,21 75,14.5 66,15.5 C58,16.5 56,24.5 52.8,24.5 C49.5,24.5 48.5,15.5 40,15.5 C32,15.5 29,19.5 24.5,19.5 C20,19.5 19,14.5 12,16 C8,17 6.5,23 4.5,23 C2.5,23 0,15.5 0,12 Z"
        fill="#cfe2f6"
      />
      {/* Main snow body */}
      <path
        d="M0,10.2 C1.5,4.5 8,2.4 19,2.8 C31,3.2 42,5 56,2.8 C70,0.8 86,3.4 102,2 C118,0.6 134,3.2 150,2 C166,0.8 182,3.4 198,1.5 C214,0.2 230,3.2 246,2 C262,0.8 278,3.4 294,2 C310,0.6 326,3.2 342,2 C358,0.8 372,3.4 384,2.4 C393,1.8 399,4 400,9.8 C400.5,13.5 397,15 394,13.5 C391,12 389.8,19.8 387.5,19.8 C385.2,19.8 384.5,13 378,13 C371.5,13 369,16.8 365,16.8 C361,16.8 360,12.2 352,12.6 C344,13 341.8,23.5 339,23.5 C336.2,23.5 335,13.5 327,13 C319,12.5 316,17.5 311.5,17.5 C307,17.5 306,12.2 298,12.6 C290,13 287.8,20.2 285,20.2 C282.2,20.2 281,13 273,13 C265,13 262,16.2 257.5,16.2 C253,16.2 252,12.2 243,13 C235,13.8 232.5,25.5 229.5,25.5 C226.5,25.5 225,13.5 216,13 C207,12.5 204,18 199,18 C194,18 193,12.2 184,12.6 C175,13 172.8,21 169.8,21 C166.8,21 165.5,13 157,13 C148.5,13 145,17.2 140,17.2 C135,17.2 134,12.2 125,13 C117,13.8 114.5,24 111.5,24 C108.5,24 107,13.5 98,13 C89,12.5 86,17.5 81,17.5 C76,17.5 75,12.2 66,13 C58,13.8 55.8,20.5 52.8,20.5 C49.8,20.5 48.5,13 40,13 C32,13 29,16.2 24.5,16.2 C20,16.2 19,12.2 12,13.5 C8,14.2 6.5,19.2 4.5,19.2 C2.5,19.2 0,13 0,10.2 Z"
        fill="#eff6fd"
      />
      {/* Pure white top highlight puffs */}
      <path
        d="M6,7.5 C9.5,4 14,2.8 19,3 C31,3.4 42,4.6 56,3 C70,1.4 86,3.4 102,2.2 C118,1 134,3.2 150,2.2 C166,1.2 182,3.4 198,1.8 C214,0.6 230,3.2 246,2.2 C262,1.2 278,3.4 294,2.2 C310,1 326,3.2 342,2.2 C358,1.2 372,3.4 384,2.6 C390,2.2 395,3.6 397,6.8 C372,5.2 344,6.4 314,5.8 C280,5 244,6.6 206,5.8 C168,5 132,6.6 96,5.8 C62,5 32,6.4 6,7.5 Z"
        fill="#ffffff"
      />
      {/* Tiny detached snow droplets */}
      <circle cx="111.5" cy="31.5" fill="#eff6fd" r="1.5" />
      <circle cx="229.5" cy="33" fill="#eff6fd" r="1.6" />
      <circle cx="339" cy="31" fill="#cfe2f6" r="1.4" />
    </svg>
  )
}
