import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react'
import type { FileChange } from '../../shared/types.js'
import { gliding, useGliding } from '../hooks.js'

/**
 * How far past the visible pane a file's body stays mounted. A few screens: a
 * glide or a fast wheel lands on bodies that are already there.
 */
export const PARK_MARGIN_PX = 2500

/**
 * When parking switches on. Below these a review draws everything, exactly as
 * before: parking only pays for itself on changesets big enough to choke the
 * page, and the cost driver is diff lines drawn, not files.
 */
export const BIG_DIFF_ROWS = 5000
export const BIG_TREE_FILES = 300

/** Is this changeset big enough to park file bodies? */
export function isBigChangeset(files: readonly FileChange[]): boolean {
  let rows = 0
  for (const file of files) {
    for (const hunk of file.hunks) rows += hunk.lines.length
    if (rows >= BIG_DIFF_ROWS) return true
  }
  return false
}

/** What a parked body measures before it was ever drawn: a diff row and a
 * hunk's own chrome, close enough that the scrollbar does not lie. The first
 * real render corrects it, and `ParkedBody` keeps the screen still while it does. */
const ROW_PX = 20.15
const HUNK_PX = 34

export function estimateBodyHeight(file: FileChange): number {
  let rows = 0
  for (const hunk of file.hunks) rows += hunk.lines.length
  return Math.round(rows * ROW_PX + file.hunks.length * HUNK_PX)
}

type Watch = (near: boolean) => void

/** One observer per pane, however many files it holds. */
const observers = new WeakMap<
  Element,
  { observer: IntersectionObserver; watches: Map<Element, Watch> }
>()

function watchNear(root: Element, node: Element, watch: Watch): () => void {
  let entry = observers.get(root)
  if (!entry) {
    const watches = new Map<Element, Watch>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) watches.get(e.target)?.(e.isIntersecting)
      },
      { root, rootMargin: `${PARK_MARGIN_PX}px 0px` },
    )
    entry = { observer, watches }
    observers.set(root, entry)
  }
  const { observer, watches } = entry
  watches.set(node, watch)
  observer.observe(node)
  return () => {
    observer.unobserve(node)
    watches.delete(node)
  }
}

/** The element that scrolls `node`: what "near the screen" is measured against.
 * The observer has to use it as its root — the viewport would see a row
 * scrolled out of a side rail as still on screen. */
function scrollParent(node: Element): Element | null {
  for (let el = node.parentElement; el; el = el.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) return el
  }
  return null
}

/**
 * Content mounted only while it is near the screen: a file's body in the
 * reading pane, a run of rows in the file tree.
 *
 * Everything ever scrolled past used to stay in the page: an upstream-rebase
 * PR read a hundred files deep held ~700k nodes, and every click, scroll and
 * collection paid for all of them. Content far off-screen is swapped for an
 * empty block of its own height, so nothing around it moves.
 *
 * Content the reader has touched — a click or a keystroke inside it — is never
 * parked again: it holds what they did there (opened gaps, a half-typed
 * comment) and that must outlive scrolling away. `pinned` keeps it mounted for
 * the parent's reasons: it has threads, or navigation is landing in it.
 */
export function Parked({
  root: rootRef,
  heights,
  id,
  estimate,
  pinned = false,
  className,
  children,
}: {
  /** The scrolling element; found from the DOM when not given. */
  root?: RefObject<HTMLElement | null>
  /** Last measured height per id, so content parks at exactly its size. */
  heights: Map<string, number>
  id: string
  estimate: number
  pinned?: boolean
  className?: string
  children: ReactNode
}) {
  const slot = useRef<HTMLDivElement>(null)
  const root = useRef<Element | null>(null)
  // No IntersectionObserver (jsdom, old browsers): nothing can say content is
  // far away, so everything stays mounted, as before.
  const canWatch = typeof IntersectionObserver !== 'undefined'
  const [near, setNear] = useState(!canWatch)
  const [touched, setTouched] = useState(false)
  // A glide freezes what is drawn: bodies it passes stay parked, so nothing
  // above its target changes height mid-flight and it lands where it aimed.
  // When it ends, what is near the landing is drawn, and the scroll held still.
  const glide = useGliding()
  const wasLive = useRef(!canWatch)
  const live = pinned || touched || (glide ? wasLive.current : near)
  wasLive.current = live

  useLayoutEffect(() => {
    const node = slot.current
    if (!canWatch || !node) return
    const scroller = rootRef?.current ?? scrollParent(node)
    root.current = scroller
    if (!scroller) {
      setNear(true)
      return
    }
    // The first answer now, before paint: content you land on never flashes
    // blank waiting for the observer's first callback.
    const r = scroller.getBoundingClientRect()
    const n = node.getBoundingClientRect()
    setNear(n.bottom > r.top - PARK_MARGIN_PX && n.top < r.bottom + PARK_MARGIN_PX)
    return watchNear(scroller, node, (isNear) => {
      // Leaving: measure while the content is still there, so it parks at its size.
      if (!isNear && slot.current) heights.set(id, slot.current.getBoundingClientRect().height)
      setNear(isNear)
    })
  }, [rootRef, heights, id, canWatch])

  // Content that comes back above the screen changes height from the guess to
  // the real thing; the pane opts out of scroll anchoring, so do its job here
  // and keep what the reader is looking at exactly where it was.
  const shown = useRef<number | null>(null)
  useLayoutEffect(() => {
    const node = slot.current
    const scroller = root.current
    if (!node || !scroller) return
    const before = shown.current
    const now = node.getBoundingClientRect().height
    shown.current = now
    if (live) heights.set(id, now)
    // A glide re-aims at its target as the page grows; correcting the scroll
    // under it would end the smooth scroll and strand it short of the target.
    if (before === null || before === now || gliding()) return
    if (node.getBoundingClientRect().top < scroller.getBoundingClientRect().top) {
      scroller.scrollTop += now - before
    }
  }, [live, heights, id])

  const touch = () => {
    if (!touched) setTouched(true)
  }
  return (
    <div ref={slot} className={className} onPointerDownCapture={touch} onFocusCapture={touch}>
      {live ? children : <div className="parked" style={{ height: heights.get(id) ?? estimate }} />}
    </div>
  )
}
