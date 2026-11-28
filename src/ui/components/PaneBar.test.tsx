// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PaneBar } from './PaneBar.js'

afterEach(cleanup)

function bar(over: Partial<Parameters<typeof PaneBar>[0]> = {}) {
  return (
    <PaneBar
      left={3}
      total={9}
      hideReviewed={false}
      onHideReviewed={() => {}}
      hideTests={false}
      onHideTests={() => {}}
      testCount={0}
      onlyChanged={false}
      onOnlyChanged={() => {}}
      changedCount={0}
      viewMode="unified"
      onSetViewMode={() => {}}
      allCollapsed={false}
      onToggleCollapseAll={() => {}}
      {...over}
    />
  )
}

describe('the file-list toggle', () => {
  it('is the bar’s first control — it sits at the edge of the panel it opens', () => {
    const { container } = render(bar({ navHidden: false, onToggleNav: () => {} }))
    expect(container.querySelector('.pane-bar')?.firstElementChild?.className).toContain('pane-nav')
  })

  it('says what the click will do, not what the state is', () => {
    const onToggleNav = vi.fn()
    const { rerender } = render(bar({ navHidden: false, onToggleNav }))
    fireEvent.click(screen.getByLabelText('Hide the file list'))
    expect(onToggleNav).toHaveBeenCalled()

    rerender(bar({ navHidden: true, onToggleNav }))
    expect(screen.getByLabelText('Show the file list')).toBeTruthy()
  })

  it('reports the panel’s state to a screen reader', () => {
    const { rerender } = render(bar({ navHidden: false, onToggleNav: () => {} }))
    expect(screen.getByLabelText('Hide the file list').getAttribute('aria-pressed')).toBe('true')
    rerender(bar({ navHidden: true, onToggleNav: () => {} }))
    expect(screen.getByLabelText('Show the file list').getAttribute('aria-pressed')).toBe('false')
  })

  it('stays out of the bar entirely when there is no panel to toggle', () => {
    const { container } = render(bar())
    expect(container.querySelector('.pane-nav')).toBeNull()
    expect(container.querySelector('.pane-bar')?.firstElementChild?.className).toContain(
      'prog-track',
    )
  })
})

describe('the typed-filter chip', () => {
  it('echoes the rail’s word, and the whole chip is its own clear', () => {
    const onClearQuery = vi.fn()
    render(bar({ query: 'auth', onClearQuery }))
    const chip = screen.getByLabelText('Clear the file filter “auth”')
    expect(chip.textContent).toContain('auth')
    fireEvent.click(chip)
    expect(onClearQuery).toHaveBeenCalled()
  })

  it('is not there with nothing typed — whitespace included', () => {
    const { container, rerender } = render(bar({ query: '', onClearQuery: () => {} }))
    expect(container.querySelector('.pane-q')).toBeNull()
    rerender(bar({ query: '   ', onClearQuery: () => {} }))
    expect(container.querySelector('.pane-q')).toBeNull()
  })
})

describe('docked in two parts', () => {
  it('progress is everything but the View menu; view is the View menu alone', () => {
    const { container, unmount } = render(bar({ docked: 'progress' }))
    expect(container.querySelector('.pane-left')).toBeTruthy()
    expect(container.querySelector('.prog-track')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'View options' })).toBeNull()
    unmount()
    const { container: c2 } = render(bar({ docked: 'view' }))
    expect(screen.getByRole('button', { name: 'View options' })).toBeTruthy()
    expect(c2.querySelector('.pane-left')).toBeNull()
    expect(c2.querySelector('.prog-track')).toBeNull()
  })
})

describe('the layer pager', () => {
  const layer = (over: Partial<NonNullable<Parameters<typeof PaneBar>[0]['layer']>> = {}) => ({
    text: 'layer 3 / 6 · 3 files · 2 left',
    title: '1 of 3 files in this layer marked reviewed',
    progress: 0.4,
    prev: { title: 'Callers adapted', onGo: vi.fn() },
    next: { title: 'Relative phrases', onGo: vi.fn() },
    ...over,
  })

  it('the burndown reads the layer, not the review', () => {
    const { container } = render(bar({ layer: layer() }))
    expect(container.querySelector('.pane-left')?.textContent).toBe(
      'layer 3 / 6 · 3 files · 2 left',
    )
    expect(container.querySelector<HTMLElement>('.prog-track i')?.style.width).toBe('40%')
  })

  it('the size is the layer’s, not the changeset’s; the Overview shows none', () => {
    const stats = { additions: 1200, deletions: 300 }
    const { container, unmount } = render(
      bar({ stats, layer: layer({ stats: { additions: 243, deletions: 5 } }) }),
    )
    const size = container.querySelector('.pane-size')!
    expect(size.textContent).toBe('+243−5')
    expect(size.getAttribute('title')).toBe('lines added and removed in this layer')
    unmount()
    const { container: c2 } = render(
      bar({ stats, layer: layer({ text: 'overview · the guide', progress: null, prev: null }) }),
    )
    expect(c2.querySelector('.pane-size')).toBeNull()
  })

  it('prev and next sit on the bar with their titles and the ] hint, and go where they say', () => {
    const l = layer()
    render(bar({ layer: l }))
    fireEvent.click(screen.getByLabelText('Previous layer: Callers adapted'))
    expect(l.prev!.onGo).toHaveBeenCalled()
    const next = screen.getByLabelText('Next layer: Relative phrases')
    expect(next.querySelector('.kbd')?.textContent).toBe(']')
    fireEvent.click(next)
    expect(l.next!.onGo).toHaveBeenCalled()
  })

  it('docked in the top bar, the layer line and the pager are left out; the track stays', () => {
    const { container } = render(bar({ layer: layer(), docked: true }))
    expect(container.querySelector('.pane-left')).toBeNull()
    const track = container.querySelector<HTMLElement>('.prog-track')!
    expect(track.querySelector('i')?.style.width).toBe('40%')
    expect(track.getAttribute('title')).toBe('1 of 3 files in this layer marked reviewed')
    expect(screen.queryByLabelText(/Previous layer/)).toBeNull()
    expect(screen.queryByLabelText(/Next layer/)).toBeNull()
    expect(container.querySelector('.ch-pager')).toBeNull()
  })

  it('the ends of the outline drop the button that has nowhere to go', () => {
    const { container, unmount } = render(bar({ layer: layer({ prev: null }) }))
    expect(screen.queryByLabelText(/Previous layer/)).toBeNull()
    expect(screen.getByLabelText(/Next layer/)).toBeTruthy()
    unmount()
    render(bar({ layer: layer({ next: null }) }))
    expect(screen.queryByLabelText(/Next layer/)).toBeNull()
    expect(container).toBeTruthy()
  })

  it('says exactly the line the app composed', () => {
    const { container } = render(
      bar({ layer: layer({ text: 'since your review · 1 file · read', progress: 1 }) }),
    )
    expect(container.querySelector('.pane-left')?.textContent).toBe(
      'since your review · 1 file · read',
    )
    expect(container.querySelector<HTMLElement>('.prog-track i')?.style.width).toBe('100%')
  })

  it('the Overview has nothing to read through, so it draws no bar', () => {
    const { container } = render(
      bar({ layer: layer({ text: 'overview · the guide', progress: null, prev: null }) }),
    )
    expect(container.querySelector('.pane-left')?.textContent).toBe('overview · the guide')
    expect(container.querySelector('.prog-track')).toBeNull()
  })

  it('docked in the top bar, the Overview says nothing: the page is the Overview', () => {
    const { container } = render(
      bar({
        docked: true,
        layer: layer({ text: 'overview · the guide', progress: null, prev: null }),
      }),
    )
    expect(container.querySelector('.pane-left')).toBeNull()
    expect(container.querySelector('.prog-track')).toBeNull()
    expect(screen.getByRole('button', { name: /view/i })).toBeTruthy()
  })

  it('an unstarted layer keeps its empty track — the words beside it say why', () => {
    const { container } = render(bar({ layer: layer({ progress: 0 }) }))
    expect(container.querySelector<HTMLElement>('.prog-track i')?.style.width).toBe('0%')
  })

  it('the narrowing filters step aside in layer mode; Hide tests stays', () => {
    const { container, unmount } = render(
      bar({
        testCount: 3,
        changedCount: 2,
        query: 'x',
        onClearQuery: () => {},
      }),
    )
    expect(container.querySelectorAll('[role="switch"]')).toHaveLength(3)
    expect(container.querySelector('.pane-q')).toBeTruthy()
    unmount()
    const onHideTests = vi.fn()
    const { container: c2 } = render(
      bar({
        layer: layer(),
        testCount: 3,
        changedCount: 2,
        onHideTests,
        query: 'x',
        onClearQuery: () => {},
      }),
    )
    const switches = [...c2.querySelectorAll('[role="switch"]')]
    expect(switches.map((s) => s.textContent)).toEqual(['Hide 3 test files'])
    fireEvent.click(switches[0]!)
    expect(onHideTests).toHaveBeenCalledWith(true)
    expect(c2.querySelector('.pane-q')).toBeNull()
  })

  it('in layer mode too, Hide tests is hidden with nothing to say, and shown once on', () => {
    const { container, unmount } = render(bar({ layer: layer(), testCount: 0 }))
    expect(container.querySelectorAll('[role="switch"]')).toHaveLength(0)
    unmount()
    const { container: c2 } = render(bar({ layer: layer(), testCount: 0, hideTests: true }))
    expect(c2.querySelectorAll('[role="switch"]')).toHaveLength(1)
  })
})

describe('coverage and the cursor', () => {
  it('counts files in words, and fills the bar by hunks when they are known', () => {
    const { container } = render(bar({ hunksRead: 12, hunksTotal: 40 }))
    expect(screen.getByText('6 of 9 files')).toBeTruthy()
    expect((container.querySelector('.prog-track i') as HTMLElement).style.width).toBe('30%')
  })

  it('fills by files without hunk numbers, and says so when everything is read', () => {
    const { container } = render(bar())
    expect(screen.getByText('6 of 9 files')).toBeTruthy()
    expect((container.querySelector('.prog-track i') as HTMLElement).style.width).toBe('67%')
    cleanup()
    render(bar({ left: 0, hunksRead: 40, hunksTotal: 40 }))
    expect(screen.getByText('all reviewed')).toBeTruthy()
  })

  it('names the selected hunk’s place, and nothing when none is selected', () => {
    render(bar({ hunkAt: 3, hunkCount: 40 }))
    expect(screen.getByText('hunk 3 / 40')).toBeTruthy()
    cleanup()
    render(bar({ hunkAt: 0, hunkCount: 40 }))
    expect(screen.queryByText(/^hunk /)).toBeNull()
  })
})
