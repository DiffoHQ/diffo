// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SymbolLookup } from '../../shared/symbols.js'
import type { UsageGroup } from '../usages.js'
import { PREVIEW_LINES, previewOf, SymbolCard } from './SymbolHover.js'

afterEach(cleanup)

const GROUPS: UsageGroup[] = [
  {
    path: 'src/ui/usages.ts',
    usages: [
      {
        path: 'src/ui/usages.ts',
        hunkId: 'h1',
        line: 12,
        text: 'export function load() {',
        col: 16,
      },
      { path: 'src/ui/usages.ts', hunkId: 'h1', line: 40, text: '  return load()', col: 9 },
    ],
  },
  {
    path: 'main.ts',
    usages: [{ path: 'main.ts', hunkId: 'h2', line: 3, text: 'load()', col: 0 }],
  },
]

const LOOKUP: SymbolLookup = {
  word: 'load',
  definitions: [
    {
      path: 'src/lib/loader.ts',
      line: 7,
      col: 16,
      text: 'export function load(x) {',
      kind: 'function',
    },
    { path: 'legacy/load.js', line: 2, col: 9, text: 'function load() {', kind: 'function' },
  ],
  usages: [
    { path: 'src/ui/usages.ts', line: 40, col: 9, text: '  return load()' },
    { path: 'src/far/away.ts', line: 5, col: 2, text: '  load()' },
    { path: 'src/far/away.ts', line: 9, col: 2, text: '  load(2)' },
  ],
  total: 3,
}

type Props = ComponentProps<typeof SymbolCard>

function card(over: Partial<Props> = {}) {
  const props: Props = {
    word: 'load',
    side: 'head',
    groups: GROUPS,
    here: { path: 'src/ui/usages.ts', hunkId: 'h1', line: 12 },
    repo: { status: 'success', data: LOOKUP },
    changed: new Set(['src/ui/usages.ts', 'main.ts']),
    scope: 'change',
    onScope: () => {},
    isInDiff: (path) => path === 'src/ui/usages.ts' || path === 'main.ts',
    onOpen: () => {},
    ...over,
  }
  return render(<SymbolCard {...props} />)
}

const tab = (name: RegExp) => screen.getByRole('tab', { name })

describe('SymbolCard — in this change', () => {
  it('counts the other usages and lists files collapsed, name first', () => {
    card()
    expect(tab(/In this change/).textContent).toContain('2')
    expect(tab(/In this change/).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('usages.ts')).toBeTruthy()
    expect(screen.getByText('src/ui')).toBeTruthy()
    expect(screen.getByText('main.ts')).toBeTruthy()
    expect(screen.queryByText('40')).toBeNull()
    const row = screen.getByText('usages.ts').closest('button')!
    expect(row.textContent).toContain('1 + here')
  })

  it('opens a file to its lines, marks the hovered one, and opens a pick', () => {
    const onOpen = vi.fn()
    card({ onOpen })
    const file = screen.getByText('usages.ts').closest('button')!
    expect(file.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(file)
    expect(file.getAttribute('aria-expanded')).toBe('true')
    const here = screen
      .getAllByRole('button')
      .find((b) => b.getAttribute('aria-current') === 'location')
    expect(here?.textContent).toContain('12')
    fireEvent.click(screen.getByText('40').closest('button')!)
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'src/ui/usages.ts', line: 40 }),
      false,
    )
  })

  it('opens a lone file straight away', () => {
    card({ groups: [GROUPS[0]!], here: null })
    expect(screen.getByText('40')).toBeTruthy()
  })

  it('says so when the name appears nowhere else in the change', () => {
    card({ groups: [GROUPS[1]!], here: { path: 'main.ts', hunkId: 'h2', line: 3 } })
    expect(screen.getByText('Only here in this change.')).toBeTruthy()
    cleanup()
    card({ groups: [], here: null })
    expect(screen.getByText('Nowhere else in this change.')).toBeTruthy()
  })

  it('marks the base side', () => {
    card({ side: 'base' })
    expect(screen.getByText('before')).toBeTruthy()
  })
})

describe('SymbolCard — definition', () => {
  it('shows the one definition, with its kind, and opens its implementation', () => {
    const onOpen = vi.fn()
    card({ onOpen })
    expect(screen.getByText('function')).toBeTruthy()
    const def = screen.getByText('Defined in').closest('button')!
    expect(def.textContent).toContain('loader.ts')
    expect(def.textContent).toContain(':7')
    expect(def.textContent).toContain('Open')
    fireEvent.click(def)
    expect(onOpen).toHaveBeenCalledWith(LOOKUP.definitions[0], true)
    // Only the likeliest: the other candidate is not offered.
    expect(screen.queryByText(/more candidate/)).toBeNull()
  })

  it('jumps instead when the diff shows the definition', () => {
    card({ isInDiff: () => true })
    expect(screen.getByText('Defined in').closest('button')!.textContent).toContain('Jump')
  })

  it('says "defined here" on the definition itself', () => {
    card({ here: { path: 'src/lib/loader.ts', hunkId: 'h9', line: 7 } })
    expect(screen.getByText('Defined here')).toBeTruthy()
    expect(screen.queryByText('Defined in')).toBeNull()
  })

  it('waits, then admits when there is none', () => {
    card({ repo: { status: 'pending', data: undefined } })
    expect(screen.getByText('Finding the definition…')).toBeTruthy()
    expect(tab(/Whole repo/).textContent).toContain('…')
    cleanup()
    card({ repo: { status: 'success', data: { ...LOOKUP, definitions: [] } } })
    expect(screen.getByText('No definition found in the repository.')).toBeTruthy()
  })
})

describe('SymbolCard — whole repo', () => {
  it('counts every mention and switches on request', () => {
    const onScope = vi.fn()
    card({ onScope })
    expect(tab(/Whole repo/).textContent).toContain('5')
    fireEvent.click(tab(/Whole repo/))
    expect(onScope).toHaveBeenCalledWith('repo')
  })

  it('lists files under review first, tagged, and opens a picked line', () => {
    const onOpen = vi.fn()
    card({ scope: 'repo', onOpen })
    const rows = screen.getAllByRole('button').filter((b) => b.classList.contains('sym-card-path'))
    expect(rows.map((r) => r.title)).toEqual([
      'src/ui/usages.ts',
      'legacy/load.js',
      'src/far/away.ts',
      'src/lib/loader.ts',
    ])
    expect(rows[0]!.textContent).toContain('in review')
    expect(rows[2]!.textContent).not.toContain('in review')
    fireEvent.click(rows[2]!)
    fireEvent.click(screen.getByText('9').closest('button')!)
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'src/far/away.ts', line: 9 }),
      false,
    )
  })

  it('says how much it shows when the search was capped', () => {
    card({ scope: 'repo', repo: { status: 'success', data: { ...LOOKUP, total: 900 } } })
    expect(screen.getByText('Showing 5 of 902')).toBeTruthy()
  })

  it('lights the name inside each opened preview', () => {
    card({ scope: 'repo' })
    fireEvent.click(screen.getByTitle('src/far/away.ts'))
    const marks = [...document.querySelectorAll('.sym-card-list mark')]
    expect(marks).toHaveLength(2)
    for (const m of marks) expect(m.textContent).toBe('load')
  })
})

describe('previewOf', () => {
  const file = [
    'class A {',
    '  /** doc */',
    '  load(x: number) {',
    '    const y = x + 1',
    '    return y',
    '  }',
    '}',
  ]

  it('takes the definition line to the end of its body, dedented', () => {
    expect(previewOf(file, 3, 'a.ts')).toEqual({
      from: 3,
      lines: ['load(x: number) {', '  const y = x + 1', '  return y', '}'],
      more: 0,
      dedent: 2,
    })
  })

  it('stops at the cap and counts what is left', () => {
    const long = ['function f() {', ...Array.from({ length: 30 }, (_, i) => `  s${i}()`), '}']
    const p = previewOf(long, 1, 'a.ts')!
    expect(p.lines).toHaveLength(PREVIEW_LINES)
    expect(p.more).toBe(32 - PREVIEW_LINES)
    expect(previewOf(long, 99, 'a.ts')).toBeNull()
  })
})

describe('SymbolCard — implementation preview', () => {
  it('shows the first lines and how many more, and opens on click', () => {
    const onOpen = vi.fn()
    card({
      onOpen,
      preview: {
        from: 7,
        lines: ['export function load(x) {', '  return x', '}'],
        tokens: null,
        more: 4,
      },
    })
    expect(screen.getByText('export function load(x) {')).toBeTruthy()
    expect(screen.getByText('return x', { exact: false })).toBeTruthy()
    expect(screen.getByText(/4 more lines/)).toBeTruthy()
    fireEvent.click(screen.getByText('export function load(x) {'))
    expect(onOpen).toHaveBeenCalledWith(LOOKUP.definitions[0], true)
  })

  it('falls back to the one-line preview until the file is read', () => {
    card({ preview: null })
    expect(document.querySelector('.sym-pv')).toBeNull()
    expect(document.querySelector('.sym-def-code')).not.toBeNull()
  })
})
