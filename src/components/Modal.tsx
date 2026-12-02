import { type DialogHTMLAttributes, type ReactNode, useEffect, useId, useRef } from 'react'

import { OverlayScrollArea } from '#/components/OverlayScrollArea'
import { dimThemeColorForModal } from '#/lib/colorScheme'

export interface ModalProps {
  open: boolean
  onClose: () => void
  title?: ReactNode
  titleClassName?: string
  subtitle?: ReactNode
  headerExtra?: ReactNode
  scrollResetKey?: string | number
  ariaLabel?: string
  className?: string
  bodyClassName?: string
  children: ReactNode
}

let cachedSupportsDisplayTransition: boolean | undefined

function canTransitionDisplay(): boolean {
  if (cachedSupportsDisplayTransition !== undefined) {
    return cachedSupportsDisplayTransition
  }
  if (
    typeof window === 'undefined' ||
    !window.CSS?.supports?.('transition-behavior', 'allow-discrete') ||
    !document.body
  ) {
    return false
  }
  const probe = document.createElement('div')
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;'
  document.body.insertAdjacentElement('beforeend', probe)
  void getComputedStyle(probe).display
  probe.style.display = 'none'
  cachedSupportsDisplayTransition = getComputedStyle(probe).display === 'block'
  probe.remove()
  return cachedSupportsDisplayTransition
}

function supportsTopLayerExit(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.CSS?.supports?.('overlay', 'auto')) &&
    canTransitionDisplay()
  )
}

function isOutsideDialog(event: PointerEvent, dialog: HTMLDialogElement): boolean {
  const rect = dialog.getBoundingClientRect()
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  )
}

async function closeDialogWithFallback(dialog: HTMLDialogElement): Promise<void> {
  if (!dialog.open) {
    return
  }
  if (!supportsTopLayerExit()) {
    dialog.setAttribute('data-closing', '')
    const animations = dialog.getAnimations({ subtree: true })
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((animation) => animation.finished)),
        new Promise<void>((resolve) => {
          window.setTimeout(resolve, 400)
        }),
      ])
    }
    if (!dialog.hasAttribute('data-closing')) {
      return
    }
    dialog.removeAttribute('data-closing')
  }

  if (dialog.open) {
    dialog.close()
  }
}

export function Modal({
  open,
  onClose,
  title,
  titleClassName = '',
  subtitle,
  headerExtra,
  scrollResetKey,
  ariaLabel,
  className = '',
  bodyClassName = '',
  children,
}: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const removeScrollLockRef = useRef<(() => void) | null>(null)
  const titleId = useId()
  const onCloseRef = useRef(onClose)
  const openRef = useRef(open)

  useEffect(() => {
    onCloseRef.current = onClose
    openRef.current = open
  }, [onClose, open])

  useEffect(() => {
    if (!open || scrollResetKey === undefined) {
      return
    }
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0
    }
  }, [open, scrollResetKey])

  useEffect(() => {
    if (!open) {
      return
    }
    return dimThemeColorForModal()
  }, [open])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) {
      return
    }

    if (open) {
      dialog.removeAttribute('data-closing')
      if (!dialog.open) {
        dialog.showModal()
      }
      if (bodyRef.current) {
        bodyRef.current.scrollTop = 0
      }

      // Safari (macOS & iOS) does not yet honor overscroll-behavior on non-scrollable containers
      // (like ::backdrop or a non-overflowing modal body), so block touchmove/wheel scroll chaining
      // to the underlying document without mutating html/body overflow (which breaks layout and
      // Safari Liquid Glass edge-to-edge).
      if (!removeScrollLockRef.current) {
        let lastTouchY: number | null = null

        const shouldPreventVerticalScroll = (
          target: EventTarget | null,
          scrollingUp: boolean,
          scrollingDown: boolean
        ): boolean => {
          const body = bodyRef.current
          const isInsideBody =
            body !== null &&
            target !== null &&
            'nodeType' in target &&
            body.contains(target as Node)

          if (!isInsideBody) {
            return true
          }

          const maxScroll = body.scrollHeight - body.clientHeight
          if (maxScroll <= 1) {
            return true
          }

          const atTop = body.scrollTop <= 0
          const atBottom = body.scrollTop >= maxScroll - 1
          return (atTop && scrollingUp) || (atBottom && scrollingDown)
        }

        const handleTouchStart = (event: TouchEvent) => {
          lastTouchY = event.touches.length === 1 ? event.touches[0].clientY : null
        }

        const handleTouchMove = (event: TouchEvent) => {
          if (!dialog.open || event.touches.length !== 1) {
            return
          }

          const currentY = event.touches[0].clientY
          const deltaY = currentY - (lastTouchY ?? currentY)
          lastTouchY = currentY

          if (shouldPreventVerticalScroll(event.target, deltaY > 0, deltaY < 0)) {
            event.preventDefault()
          }
        }

        const handleTouchEnd = () => {
          lastTouchY = null
        }

        const handleWheel = (event: WheelEvent) => {
          if (!dialog.open || event.ctrlKey || event.deltaY === 0) {
            return
          }

          if (shouldPreventVerticalScroll(event.target, event.deltaY < 0, event.deltaY > 0)) {
            event.preventDefault()
          }
        }

        document.addEventListener('touchstart', handleTouchStart, { passive: true })
        document.addEventListener('touchmove', handleTouchMove, { passive: false })
        document.addEventListener('touchend', handleTouchEnd, { passive: true })
        document.addEventListener('touchcancel', handleTouchEnd, { passive: true })
        document.addEventListener('wheel', handleWheel, { passive: false })

        removeScrollLockRef.current = () => {
          document.removeEventListener('touchstart', handleTouchStart)
          document.removeEventListener('touchmove', handleTouchMove)
          document.removeEventListener('touchend', handleTouchEnd)
          document.removeEventListener('touchcancel', handleTouchEnd)
          document.removeEventListener('wheel', handleWheel)
          removeScrollLockRef.current = null
        }
      }
    } else if (dialog.open) {
      void closeDialogWithFallback(dialog)
    } else {
      removeScrollLockRef.current?.()
    }
  }, [open])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) {
      return
    }

    const handleCancel = (event: Event) => {
      if (!supportsTopLayerExit()) {
        event.preventDefault()
        if (openRef.current) {
          onCloseRef.current()
        } else {
          void closeDialogWithFallback(dialog)
        }
      }
    }

    const handleClose = () => {
      dialog.returnValue = ''
      dialog.removeAttribute('data-closing')
      removeScrollLockRef.current?.()
      if (openRef.current) {
        onCloseRef.current()
      }
    }

    dialog.addEventListener('cancel', handleCancel)
    dialog.addEventListener('close', handleClose)

    // Fallback light-dismiss for browsers without native <dialog closedby="any">
    let removeLightDismiss: (() => void) | undefined
    if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false
      const handlePointerDown = (event: PointerEvent) => {
        pressedOutside = isOutsideDialog(event, dialog)
      }
      const handlePointerUp = (event: PointerEvent) => {
        if (pressedOutside && isOutsideDialog(event, dialog)) {
          pressedOutside = false
          if (openRef.current) {
            onCloseRef.current()
          } else {
            void closeDialogWithFallback(dialog)
          }
        } else {
          pressedOutside = false
        }
      }
      dialog.addEventListener('pointerdown', handlePointerDown)
      dialog.addEventListener('pointerup', handlePointerUp)
      removeLightDismiss = () => {
        dialog.removeEventListener('pointerdown', handlePointerDown)
        dialog.removeEventListener('pointerup', handlePointerUp)
      }
    }

    return () => {
      dialog.removeEventListener('cancel', handleCancel)
      dialog.removeEventListener('close', handleClose)
      removeLightDismiss?.()
      removeScrollLockRef.current?.()
    }
  }, [])

  const closedByProps = { closedby: 'any' } as DialogHTMLAttributes<HTMLDialogElement>

  return (
    <dialog
      aria-label={title ? undefined : ariaLabel}
      aria-labelledby={title ? titleId : undefined}
      className={`app-modal m-auto max-h-[min(82dvh,720px)] w-[min(calc(100vw-2rem),680px)] max-w-none flex-col overflow-hidden rounded-[20px] border-0 bg-(--modal-bg) p-0 text-(--modal-text) shadow-[0_24px_80px_rgba(0,0,0,0.38)] ${className}`}
      ref={dialogRef}
      {...closedByProps}
    >
      <div className="shrink-0 px-6 pt-5 pb-3 sm:px-8 sm:pt-6">
        <button
          aria-label="关闭"
          className="-ml-1.5 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-(--modal-close) transition-colors hover:bg-(--modal-close-hover-bg) hover:text-(--modal-close-hover-text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--modal-close-outline) active:scale-95"
          onClick={onClose}
          type="button"
        >
          <svg
            aria-hidden="true"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="1.8"
            viewBox="0 0 20 20"
          >
            <path d="M4.5 4.5L15.5 15.5M15.5 4.5L4.5 15.5" />
          </svg>
        </button>

        {title ? (
          <h1
            className={`mt-3 text-xl leading-tight font-medium tracking-tight text-(--modal-text) sm:text-2xl ${titleClassName}`}
            id={titleId}
          >
            {title}
          </h1>
        ) : null}

        {subtitle ? <p className="mt-1 text-sm text-(--modal-subtitle)">{subtitle}</p> : null}

        {headerExtra ? <div className="mt-4">{headerExtra}</div> : null}
      </div>

      <OverlayScrollArea
        trackClassName="right-1"
        viewportClassName={`scroll-fade-y overflow-y-auto overscroll-contain touch-pan-y px-6 pt-2 pb-7 text-[15px] leading-[1.8] text-(--modal-body) sm:px-8 sm:pb-8 ${bodyClassName}`}
        viewportRef={bodyRef}
      >
        {children}
      </OverlayScrollArea>
    </dialog>
  )
}
