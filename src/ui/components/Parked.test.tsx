// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FileChange } from '../../shared/types.js'
import { glideTo } from '../hooks.js'
import { BIG_DIFF_ROWS, estimateBodyHeight, isBigChangeset, Parked } from './Parked.js'

type Entry = { target: Element; isIntersecting: boolean }
let deliver: (entries: Entry[]) => void = () => {}

/** An observer the test drives: `deliver` plays the browser's callback. */
function stubObserver() {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: (entries: Entry[]) => void) {
        deliver = cb
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
}

/** Put `el` at `top` px with `height`, against a 600px-tall pane at 0. */
function place(el: Element, top: number, height: number) {
  el.getBoundingClientRect = () =>
    ({ top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top }) as DOMRect
}

function setup(opts: { top: number; pinned?: boolean }) {
  const pane = document.createElement('div')
  place(pane, 0, 600)
  document.body.appendChild(pane)
  const root = createRef<HTMLElement>()
  ;(root as { current: HTMLElement | null }).current = pane
  const heights = new Map<string, number>()
  const view = (pinned = opts.pinned ?? false) => (
    <Parked root={root} heights={heights} id="a.ts" estimate={321} pinned={pinned}>
      <p className="body">the diff</p>
    </Parked>
  )
  // The slot is placed before its first layout effect reads it.
  const proto = HTMLDivElement.prototype.getBoundingClientRect
  HTMLDivElement.prototype.getBoundingClientRect = () =>
    ({ top: opts.top, bottom: opts.top + 400, height: 400 }) as DOMRect
  const utils = render(view(), { container: pane })
  HTMLDivElement.prototype.getBoundingClientRect = proto
  const slot = pane.firstElementChild!
  place(slot, opts.top, 400)
  return { ...utils, pane, heights, slot, view }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('Parked', () => {
  it('draws everything when nothing can observe', () => {
    const { container } = setup({ top: 90_000 })
    expect(container.querySelector('.body')).toBeTruthy()
  })

  it('draws what is near and parks what is far at its estimate', () => {
    stubObserver()
    expect(setup({ top: 100 }).container.querySelector('.body')).toBeTruthy()
    cleanup()
    const far = setup({ top: 90_000 })
    expect(far.container.querySelector('.body')).toBeNull()
    expect((far.container.querySelector('.parked') as HTMLElement).style.height).toBe('321px')
  })

  it('parks at the height it measured on the way out', () => {
    stubObserver()
    const { container, slot, heights } = setup({ top: 100 })
    place(slot, -9000, 512)
    act(() => deliver([{ target: slot, isIntersecting: false }]))
    expect(container.querySelector('.body')).toBeNull()
    expect(heights.get('a.ts')).toBe(512)
    expect((container.querySelector('.parked') as HTMLElement).style.height).toBe('512px')
    act(() => deliver([{ target: slot, isIntersecting: true }]))
    expect(container.querySelector('.body')).toBeTruthy()
  })

  it('never parks a body the reader touched', () => {
    stubObserver()
    const { container, slot } = setup({ top: 100 })
    fireEvent.pointerDown(container.querySelector('.body')!)
    act(() => deliver([{ target: slot, isIntersecting: false }]))
    expect(container.querySelector('.body')).toBeTruthy()
  })

  it('keeps a pinned body drawn however far away', () => {
    stubObserver()
    expect(setup({ top: 90_000, pinned: true }).container.querySelector('.body')).toBeTruthy()
  })

  it('holds the screen still when a body above it is drawn', () => {
    stubObserver()
    const { slot, pane } = setup({ top: -5000 })
    pane.scrollTop = 1000
    // Drawn, it is taller than the guess it was parked at.
    place(slot, -5000, 900)
    act(() => deliver([{ target: slot, isIntersecting: true }]))
    // 400 (the placed slot while parked) → 900 drawn.
    expect(pane.scrollTop).toBe(1500)
  })

  it('changes nothing while a glide is in flight, and catches up when it lands', () => {
    stubObserver()
    const { container, slot, pane } = setup({ top: 90_000 })
    const target = document.createElement('div')
    target.scrollIntoView = () => {}
    pane.classList.add('reading-pane')
    pane.appendChild(target)
    vi.useFakeTimers()
    act(() => glideTo(target))
    act(() => deliver([{ target: slot, isIntersecting: true }]))
    expect(container.querySelector('.body')).toBeNull()
    act(() => vi.advanceTimersByTime(1500))
    expect(container.querySelector('.body')).toBeTruthy()
    vi.useRealTimers()
  })
})

describe('estimateBodyHeight', () => {
  it('grows with the rows and the hunks', () => {
    const line = { kind: 'context', text: '' } as FileChange['hunks'][number]['lines'][number]
    const hunk = (n: number) => ({ lines: Array(n).fill(line) }) as FileChange['hunks'][number]
    const one = estimateBodyHeight({ hunks: [hunk(10)] } as FileChange)
    const two = estimateBodyHeight({ hunks: [hunk(10), hunk(10)] } as FileChange)
    expect(one).toBeGreaterThan(150)
    expect(Math.abs(two - 2 * one)).toBeLessThanOrEqual(1)
  })
})

describe('isBigChangeset', () => {
  it('turns on at the diff-row threshold, counted across files', () => {
    const line = { kind: 'context', text: '' } as FileChange['hunks'][number]['lines'][number]
    const file = (n: number) =>
      ({ hunks: [{ lines: Array(n).fill(line) }] }) as unknown as FileChange
    const half = BIG_DIFF_ROWS / 2
    expect(isBigChangeset([])).toBe(false)
    expect(isBigChangeset([file(half), file(half - 1)])).toBe(false)
    expect(isBigChangeset([file(half), file(half)])).toBe(true)
  })
})
