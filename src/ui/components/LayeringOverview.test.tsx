// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DiffLine, FileChange, LineKind } from '../../shared/types.js'
import { LayeringOverview, scenePages } from './LayeringOverview.js'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const line = (kind: LineKind): DiffLine => ({ kind, oldNo: 1, newNo: 1, text: 'x' })

function file(path: string, add: number, del = 0): FileChange {
  return {
    path,
    oldPath: null,
    status: 'modified',
    kind: 'text',
    staged: false,
    hunks: [
      {
        id: `${path}:h`,
        path,
        oldStart: 1,
        newStart: 1,
        lines: [
          ...Array.from({ length: add }, () => line('add')),
          ...Array.from({ length: del }, () => line('del')),
        ],
      },
    ],
  }
}

const FILES = [
  file('src/server/index.ts', 40, 5),
  file('src/server/index.test.ts', 30),
  file('src/ui/components/Header.tsx', 10, 2),
  file('README.md', 1, 1),
]

describe('the scene', () => {
  it('deals the biggest files into two to four layers, by folder, none empty', () => {
    const pages = scenePages(FILES).map((page) => page.map((f) => f.path))
    expect(pages).toEqual([
      ['src/server/index.ts', 'src/server/index.test.ts', 'README.md'],
      ['src/ui/components/Header.tsx'],
    ])
    // One folder: dealt evenly instead.
    const flat = Array.from({ length: 7 }, (_, i) => file(`lib/f${i}.ts`, 10 - i))
    expect(scenePages(flat).map((p) => p.length)).toEqual([3, 2, 2])
    expect(scenePages([])).toEqual([])
  })
})

describe('LayeringOverview', () => {
  it('says where the agent is, with no clock, and offers the files from the top', () => {
    const onStartFiles = vi.fn()
    render(<LayeringOverview files={FILES} state="outlining" onStartFiles={onStartFiles} />)
    const bar = document.querySelector('.lo-bar')!
    expect(bar.textContent).toContain('Building the layers')
    expect(bar.textContent).toContain('The agent is reading the change')
    expect(bar.textContent).toContain('4 files')
    expect(bar.textContent).not.toMatch(/\d:\d\d/)
    fireEvent.click(screen.getByRole('button', { name: 'Read the files meanwhile' }))
    expect(onStartFiles).toHaveBeenCalled()
  })

  it('bare: the bar alone, for a pull request whose Overview fills the pane under it', () => {
    const onStartFiles = vi.fn()
    render(<LayeringOverview files={FILES} state="outlining" onStartFiles={onStartFiles} bare />)
    expect(document.querySelector('.lo-bar')!.textContent).toContain('Building the layers')
    expect(document.querySelector('.lo-page')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Read the files meanwhile/ }))
    expect(onStartFiles).toHaveBeenCalled()
  })

  it('offers to turn auto layers off, only when it can', () => {
    const onTurnOff = vi.fn()
    const { unmount } = render(
      <LayeringOverview
        files={FILES}
        state="outlining"
        onStartFiles={() => {}}
        onTurnOff={onTurnOff}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Turn off auto layers' }))
    expect(onTurnOff).toHaveBeenCalled()
    unmount()
    render(<LayeringOverview files={FILES} state="outlining" onStartFiles={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Turn off auto layers' })).toBeNull()
  })

  it('its menu asks again or stops the layers', () => {
    const onAskAgain = vi.fn()
    const onStop = vi.fn()
    render(
      <LayeringOverview
        files={FILES}
        state="outlining"
        onStartFiles={() => {}}
        onAskAgain={onAskAgain}
        onStop={onStop}
      />,
    )
    const open = () =>
      fireEvent.click(screen.getByRole('button', { name: 'More for these layers' }))
    open()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ask again' }))
    expect(onAskAgain).toHaveBeenCalled()
    open()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Stop layering' }))
    expect(onStop).toHaveBeenCalled()
  })

  it('queued: waiting for the agent', () => {
    render(<LayeringOverview files={FILES} state="queued" onStartFiles={() => {}} />)
    expect(document.querySelector('.lo-bar')?.textContent).toContain('Waiting for the agent')
  })

  it('is a layer page: the first layer’s cards arrive one by one, once, then it holds', () => {
    vi.useFakeTimers()
    render(<LayeringOverview files={FILES} state="outlining" onStartFiles={() => {}} />)
    const kicker = () => document.querySelector('.ch-head-kicker')?.textContent
    const cards = () =>
      [...document.querySelectorAll('.lo-file .file-base')].map((n) => n.textContent)
    expect(kicker()).toBe('Layer 1 of 2')
    expect(cards()).toEqual([])
    act(() => vi.advanceTimersByTime(450))
    expect(cards()).toEqual(['index.ts'])
    act(() => vi.advanceTimersByTime(450 * 2))
    expect(cards()).toEqual(['index.ts', 'index.test.ts', 'README.md'])
    // No page turn, no loop: the skeleton stays as it is.
    act(() => vi.advanceTimersByTime(10_000))
    expect(kicker()).toBe('Layer 1 of 2')
    expect(cards()).toEqual(['index.ts', 'index.test.ts', 'README.md'])
  })
})
