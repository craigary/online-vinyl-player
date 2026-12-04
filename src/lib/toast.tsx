import { Glass } from 'glisse'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'

export type ToastTone = 'default' | 'success' | 'error'

export interface ToastAction {
  label: string
  onClick: () => void
}

export interface ShowToastOptions {
  id?: string | number
  duration?: number
  tone?: ToastTone
  action?: ToastAction
}

const DEFAULT_TOAST_DURATION_MS = 2400
const activeToastIds = new Set<string | number>()
const pulseCounts = new Map<string | number, number>()

function ToastToneIcon({ tone }: { tone: ToastTone }) {
  if (tone === 'success') {
    return (
      <svg
        aria-hidden="true"
        className="h-3.5 w-3.5 shrink-0 opacity-85"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
        viewBox="0 0 16 16"
      >
        <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
      </svg>
    )
  }

  if (tone === 'error') {
    return (
      <svg
        aria-hidden="true"
        className="h-3.5 w-3.5 shrink-0 opacity-85"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
        viewBox="0 0 16 16"
      >
        <circle cx="8" cy="8" r="6" />
        <path d="M8 5.2v3.3M8 10.9h.01" />
      </svg>
    )
  }

  return null
}

function ToastPill({
  toastId,
  message,
  tone,
  action,
  pulseCount,
}: {
  toastId: string | number
  message: string
  tone: ToastTone
  action?: ToastAction
  pulseCount: number
}) {
  const hasAction = Boolean(action)
  const pulseWrapRef = useRef<HTMLDivElement>(null)
  const pulseAnimRef = useRef<Animation | null>(null)

  useEffect(() => {
    activeToastIds.add(toastId)
    return () => {
      activeToastIds.delete(toastId)
      pulseCounts.delete(toastId)
    }
  }, [toastId])

  useEffect(() => {
    if (pulseCount <= 0 || typeof window === 'undefined') {
      return
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return
    }
    const el = pulseWrapRef.current
    if (!el || typeof el.animate !== 'function') {
      return
    }
    pulseAnimRef.current?.cancel()
    pulseAnimRef.current = el.animate(
      [
        { transform: 'scale(1)' },
        { transform: 'scale(1.09)', offset: 0.35 },
        { transform: 'scale(0.975)', offset: 0.72 },
        { transform: 'scale(1)' },
      ],
      {
        duration: 340,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      }
    )
  }, [pulseCount])

  return (
    <div className="pointer-events-auto inline-flex" ref={pulseWrapRef}>
      <Glass
        aria-live="polite"
        className={`inline-flex max-w-[calc(100vw-32px)] items-center rounded-full text-xs font-medium tracking-wide select-none ${
          hasAction ? 'h-9 gap-2.5 pr-1.5 pl-3.5' : 'h-8 gap-1.5 px-3.5'
        }`}
        interactive
        role="status"
        style={{ color: 'inherit' }}
        variant="regular"
      >
        <ToastToneIcon tone={tone} />
        <span className="truncate">{message}</span>
        {action ? (
          <button
            className="inline-flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-current/12 px-2.5 text-xs font-medium text-inherit transition-[background-color,transform] duration-150 hover:bg-current/18 active:scale-95"
            onClick={() => {
              action.onClick()
              toast.dismiss(toastId)
            }}
            type="button"
          >
            {action.label}
          </button>
        ) : null}
      </Glass>
    </div>
  )
}

export function showToast(message: string, options: ShowToastOptions = {}): string | number {
  const tone = options.tone ?? 'default'
  const duration = options.duration ?? (options.action ? Infinity : DEFAULT_TOAST_DURATION_MS)
  const isAlreadyActive = options.id !== undefined && activeToastIds.has(options.id)
  const nextPulse =
    options.id !== undefined ? (isAlreadyActive ? (pulseCounts.get(options.id) ?? 0) + 1 : 0) : 0

  if (options.id !== undefined) {
    activeToastIds.add(options.id)
    pulseCounts.set(options.id, nextPulse)
  }

  return toast.custom(
    (id) => (
      <ToastPill
        action={options.action}
        message={message}
        pulseCount={nextPulse}
        toastId={id}
        tone={tone}
      />
    ),
    {
      id: options.id,
      duration,
    }
  )
}

export function isToastActive(id: string | number): boolean {
  return activeToastIds.has(id)
}

export function dismissToast(id?: string | number): void {
  if (id === undefined) {
    activeToastIds.clear()
    pulseCounts.clear()
  } else {
    activeToastIds.delete(id)
    pulseCounts.delete(id)
  }
  toast.dismiss(id)
}
