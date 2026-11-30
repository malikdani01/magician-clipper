import { useEffect, useRef } from 'react'

/**
 * Interval that only ticks while the tab is visible. A hidden tab
 * never needs live counts — polling it wastes server requests and
 * keeps Render Free awake for nobody. When the tab becomes visible
 * again the callback fires once immediately, so the page catches
 * up without waiting for the next tick. Pass `active` false to stop
 * entirely (e.g. a job reaching a terminal state).
 */
export function useVisibleInterval(callback: () => void, ms: number, active = true): void {
  const cbRef = useRef(callback)
  cbRef.current = callback
  useEffect(() => {
    if (!active) return
    const tick = () => {
      if (!document.hidden) cbRef.current()
    }
    const onVisible = () => {
      if (!document.hidden) cbRef.current()
    }
    const timer = setInterval(tick, ms)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [ms, active])
}
