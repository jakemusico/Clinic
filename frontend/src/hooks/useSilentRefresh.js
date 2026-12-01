import { useEffect, useRef } from 'react'
import { poll } from '../utils/polling'

/**
 * Silent background refresh for list/dashboard pages.
 *
 * Calls `fn(true)` (the page's "silent" mode — no loading spinner) every
 * `intervalMs` while the tab is visible, immediately when the tab becomes
 * visible again, and on window `focus`. Hidden tabs make zero requests
 * (handled by poll()). The first call is delayed by one interval so it never
 * duplicates the page's own initial mount fetch.
 *
 * `fn` is always the latest render's closure, so callers do not need to
 * memoise it or list its dependencies.
 *
 * @param {(silent: boolean) => Promise<void>|void} fn
 * @param {number} [intervalMs]
 */
export function useSilentRefresh(fn, intervalMs = 6000) {
  const latest = useRef(fn)
  latest.current = fn

  useEffect(() => {
    const run = () => latest.current(true)
    const stop = poll(run, intervalMs, { immediate: false })
    const onFocus = () => { if (!document.hidden) run() }
    window.addEventListener('focus', onFocus)
    return () => {
      stop()
      window.removeEventListener('focus', onFocus)
    }
  }, [intervalMs])
}

export default useSilentRefresh
