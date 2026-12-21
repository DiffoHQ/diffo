import { useEffect, useState, useSyncExternalStore } from 'react'

/** Is the page dark *right now*? An explicit `data-theme` on <html> wins; otherwise
 * the OS decides. Syntax tokens are inline styles, outside the CSS variables' reach,
 * so this hook has to answer the same question the stylesheet does. */
const isDark = () => {
  const explicit = document.documentElement.getAttribute('data-theme')
  if (explicit === 'dark') return true
  if (explicit === 'light') return false
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
}

export function useDarkMode(): boolean {
  const [dark, setDark] = useState(() => typeof window !== 'undefined' && isDark())
  useEffect(() => {
    const update = () => setDark(isDark())
    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    media?.addEventListener('change', update)
    // The theme menu writes data-theme on <html>; there's no event for an attribute.
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, { attributeFilter: ['data-theme'] })
    return () => {
      media?.removeEventListener('change', update)
      observer.disconnect()
    }
  }, [])
  return dark
}

export function fileAnchor(path: string): string {
  return `file-${path.replace(/[^a-zA-Z0-9_-]/g, '_')}`
}

/** Glides in flight. While one runs it owns the scroll position: it re-aims
 * as the page grows under it, and a correction from anywhere else would cut
 * the smooth scroll short and strand it. */
let glides = 0
const glideWatchers = new Set<() => void>()
export const gliding = (): boolean => glides > 0
function glideCount(delta: number): void {
  const was = glides > 0
  glides += delta
  if (was !== glides > 0) for (const watch of glideWatchers) watch()
}
/** Whether a glide is in flight, as React state. */
export function useGliding(): boolean {
  return useSyncExternalStore((watch) => {
    glideWatchers.add(watch)
    return () => glideWatchers.delete(watch)
  }, gliding)
}

/** Screens past which a jump cuts instead of gliding. */
const FAR_JUMP_SCREENS = 3

/** A glide across many screens shows nothing but a blur, and on a big
 * changeset it drags every body it passes into the page. Past a few screens
 * the cut orients the reader just as well. */
function isFarJump(pane: Element, node: Element): boolean {
  const screen = pane.clientHeight
  if (screen <= 0) return false
  const gap = node.getBoundingClientRect().top - pane.getBoundingClientRect().top
  return Math.abs(gap) > FAR_JUMP_SCREENS * screen
}

/**
 * Take the reader to something in the reading pane — a file card, a thread — and
 * run `arrived` once they are there.
 *
 * An instant scroll across a long changeset reads as a page reload: nothing moved,
 * the screen simply became different. Gliding keeps the reader oriented — they see
 * which way they went and roughly how far. Reduced motion still gets the cut.
 */
export function glideTo(
  node: Element,
  arrived?: (node: Element) => void,
  block: ScrollLogicalPosition = 'start',
): void {
  const pane = node.closest('.reading-pane')
  const still =
    (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false) ||
    (pane !== null && isFarJump(pane, node))
  const from = pane?.scrollTop
  const aim = () => node.scrollIntoView({ behavior: still ? 'instant' : 'smooth', block })
  aim()
  if (still) {
    arrived?.(node)
    return
  }
  /*
   * Keep aiming while the page settles under the target.
   *
   * The browser locks a scroll destination in at the moment it is asked, but the
   * jump itself is often what makes the page grow: it widens the render window, and
   * landing near the sentinel pulls in the next batch of files — all of it above the
   * target, all of it pushing the target down after the destination was fixed. A
   * diagram finishing its render does the same. Native scroll anchoring would absorb
   * this, but the pane opts out of it on purpose (it does its own sweep arithmetic),
   * so nothing corrects it and the file you asked for lands mid-screen.
   *
   * Re-aiming retargets the animation in flight rather than restarting it, so this
   * is invisible: the glide simply ends where the reader was promised.
   */
  const column = pane?.querySelector('.reading-col')
  let top = (node as HTMLElement).offsetTop
  let settling: ResizeObserver | null = null
  if (column && typeof ResizeObserver === 'function') {
    settling = new ResizeObserver(() => {
      const now = (node as HTMLElement).offsetTop
      if (now === top) return
      top = now
      aim()
    })
    settling.observe(column)
  }
  // The reader taking the scroll back mid-glide — wheel, touch, a key — is the
  // one thing the landing below must respect.
  let theyMoved = false
  const tookOver = () => {
    theyMoved = true
  }
  const takeovers = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const
  for (const type of takeovers) pane?.addEventListener(type, tookOver, { passive: true })
  let done = false
  glideCount(1)
  const arrive = () => {
    if (done) return
    done = true
    settling?.disconnect()
    for (const type of takeovers) pane?.removeEventListener(type, tookOver)
    // Land exactly where the reader was promised. A smooth scroll that never ran
    // (a throttled tab), or one the page outgrew mid-flight, ends short of the
    // target; an instant aim finishes it and is a no-op when the glide got
    // there. Only a reader who took the scroll back is left alone.
    if (pane && (!theyMoved || pane.scrollTop === from)) {
      node.scrollIntoView({ behavior: 'instant', block })
    }
    // Only now, on the final position, may the bodies around the landing draw.
    glideCount(-1)
    arrived?.(node)
  }
  // scrollend is the honest signal; the timer covers browsers without it, and is
  // long enough that a scroll still in flight is never cut short.
  pane?.addEventListener('scrollend', arrive, { once: true })
  setTimeout(arrive, 1200)
}
