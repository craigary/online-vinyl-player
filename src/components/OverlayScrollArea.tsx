import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react'

const MIN_THUMB_HEIGHT = 28
const HIDE_DELAY_MS = 800

export interface OverlayScrollAreaProps {
  children: ReactNode
  className?: string
  viewportClassName?: string
  trackClassName?: string
  style?: CSSProperties
  viewportRef?: Ref<HTMLDivElement>
}

export function OverlayScrollArea({
  children,
  className = '',
  viewportClassName = '',
  trackClassName = '',
  style,
  viewportRef,
}: OverlayScrollAreaProps) {
  const internalViewportRef = useRef<HTMLDivElement | null>(null)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const thumbRef = useRef<HTMLDivElement | null>(null)

  const hideTimerRef = useRef<number | null>(null)
  const isHoveringRef = useRef(false)
  const isDraggingRef = useRef(false)
  const isVisibleRef = useRef(false)
  const lastScrollTopRef = useRef(0)
  const thumbHeightRef = useRef(MIN_THUMB_HEIGHT)
  const dragStateRef = useRef<{
    pointerId: number
    startY: number
    startScrollTop: number
  } | null>(null)

  useImperativeHandle(viewportRef, () => internalViewportRef.current as HTMLDivElement, [])

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
  }, [])

  const setTrackVisible = useCallback((visible: boolean) => {
    isVisibleRef.current = visible
    const track = trackRef.current
    if (!track) {
      return
    }
    if (visible) {
      track.setAttribute('data-visible', 'true')
    } else {
      track.removeAttribute('data-visible')
    }
  }, [])

  const scheduleHide = useCallback(() => {
    clearHideTimer()
    if (isDraggingRef.current || isHoveringRef.current) {
      return
    }
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null
      if (!isDraggingRef.current && !isHoveringRef.current) {
        setTrackVisible(false)
      }
    }, HIDE_DELAY_MS)
  }, [clearHideTimer, setTrackVisible])

  const updateThumb = useCallback(() => {
    const viewport = internalViewportRef.current
    const track = trackRef.current
    const thumb = thumbRef.current
    if (!viewport || !track || !thumb) {
      return false
    }

    const { scrollTop, scrollHeight, clientHeight } = viewport
    const maxScroll = scrollHeight - clientHeight

    if (maxScroll <= 1 || clientHeight <= 0) {
      track.removeAttribute('data-scrollable')
      setTrackVisible(false)
      clearHideTimer()
      return false
    }

    track.setAttribute('data-scrollable', 'true')

    const trackHeight = track.clientHeight
    if (trackHeight <= 0) {
      return true
    }

    const rawThumbHeight = (clientHeight / scrollHeight) * trackHeight
    const thumbHeight = Math.min(trackHeight, Math.max(MIN_THUMB_HEIGHT, rawThumbHeight))
    const maxThumbTop = Math.max(0, trackHeight - thumbHeight)
    const scrollRatio = Math.min(1, Math.max(0, scrollTop / maxScroll))
    const thumbTop = scrollRatio * maxThumbTop

    thumbHeightRef.current = thumbHeight
    thumb.style.height = `${thumbHeight}px`
    thumb.style.transform = `translate3d(0, ${thumbTop}px, 0)`
    return true
  }, [clearHideTimer, setTrackVisible])

  useEffect(() => {
    const viewport = internalViewportRef.current
    if (!viewport) {
      return
    }

    lastScrollTopRef.current = viewport.scrollTop
    updateThumb()

    const handleScroll = () => {
      const scrollable = updateThumb()
      const currentTop = viewport.scrollTop
      const didScroll = Math.abs(currentTop - lastScrollTopRef.current) > 0.5
      lastScrollTopRef.current = currentTop

      if (scrollable && didScroll) {
        setTrackVisible(true)
        scheduleHide()
      }
    }

    viewport.addEventListener('scroll', handleScroll, { passive: true })

    const resizeObserver = new ResizeObserver(() => {
      updateThumb()
    })
    resizeObserver.observe(viewport)
    if (trackRef.current) {
      resizeObserver.observe(trackRef.current)
    }

    return () => {
      viewport.removeEventListener('scroll', handleScroll)
      resizeObserver.disconnect()
      clearHideTimer()
    }
  }, [clearHideTimer, scheduleHide, setTrackVisible, updateThumb])

  const handleTrackPointerEnter = useCallback(() => {
    if (!isVisibleRef.current) {
      return
    }
    isHoveringRef.current = true
    clearHideTimer()
  }, [clearHideTimer])

  const handleTrackPointerLeave = useCallback(() => {
    isHoveringRef.current = false
    if (isVisibleRef.current && !isDraggingRef.current) {
      scheduleHide()
    }
  }, [scheduleHide])

  const handleTrackPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || !isVisibleRef.current) {
        return
      }
      const viewport = internalViewportRef.current
      const track = trackRef.current
      const thumb = thumbRef.current
      if (!viewport || !track || !thumb) {
        return
      }

      const maxScroll = viewport.scrollHeight - viewport.clientHeight
      if (maxScroll <= 1) {
        return
      }

      event.preventDefault()
      event.stopPropagation()

      const trackRect = track.getBoundingClientRect()
      const thumbHeight = thumbHeightRef.current
      const maxThumbTop = Math.max(1, trackRect.height - thumbHeight)

      // Clicking outside the thumb jumps the thumb center to the pointer before dragging
      if (event.target !== thumb) {
        const clickOffsetY = event.clientY - trackRect.top - thumbHeight / 2
        const ratio = Math.min(1, Math.max(0, clickOffsetY / maxThumbTop))
        viewport.scrollTop = ratio * maxScroll
        lastScrollTopRef.current = viewport.scrollTop
        updateThumb()
      }

      isDraggingRef.current = true
      dragStateRef.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        startScrollTop: viewport.scrollTop,
      }
      clearHideTimer()
      track.setAttribute('data-dragging', 'true')
      setTrackVisible(true)
      track.setPointerCapture(event.pointerId)
    },
    [clearHideTimer, setTrackVisible, updateThumb]
  )

  const handleTrackPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current
      const viewport = internalViewportRef.current
      const track = trackRef.current
      if (!drag || drag.pointerId !== event.pointerId || !viewport || !track) {
        return
      }

      const maxScroll = viewport.scrollHeight - viewport.clientHeight
      if (maxScroll <= 1) {
        return
      }

      const maxThumbTop = Math.max(1, track.clientHeight - thumbHeightRef.current)
      const deltaY = event.clientY - drag.startY
      const nextScrollTop = Math.min(
        maxScroll,
        Math.max(0, drag.startScrollTop + (deltaY / maxThumbTop) * maxScroll)
      )

      viewport.scrollTop = nextScrollTop
      lastScrollTopRef.current = viewport.scrollTop
      updateThumb()
    },
    [updateThumb]
  )

  const finishDrag = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current
      const track = trackRef.current
      if (!drag || drag.pointerId !== event.pointerId) {
        return
      }
      dragStateRef.current = null
      isDraggingRef.current = false
      if (track) {
        track.removeAttribute('data-dragging')
        if (track.hasPointerCapture(event.pointerId)) {
          track.releasePointerCapture(event.pointerId)
        }
      }
      scheduleHide()
    },
    [scheduleHide]
  )

  return (
    <div className={`relative flex min-h-0 flex-1 flex-col ${className}`} style={style}>
      <div
        className={`scrollbar-none min-h-0 flex-1 ${viewportClassName}`}
        ref={internalViewportRef}
      >
        {children}
      </div>

      <div
        aria-hidden="true"
        className={`overlay-scrollbar-track ${trackClassName}`}
        onPointerCancel={finishDrag}
        onPointerDown={handleTrackPointerDown}
        onPointerEnter={handleTrackPointerEnter}
        onPointerLeave={handleTrackPointerLeave}
        onPointerMove={handleTrackPointerMove}
        onPointerUp={finishDrag}
        ref={trackRef}
      >
        <div className="overlay-scrollbar-thumb" ref={thumbRef} />
      </div>
    </div>
  )
}
