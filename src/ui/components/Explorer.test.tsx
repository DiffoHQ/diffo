// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReviewThread } from '../../shared/review.js'
import type { FileChange } from '../../shared/types.js'
import { EMPTY_EXPLORER, type ExploreTarget, openTarget, tabKey } from '../explorer.js'
import { Explorer } from './Explorer.js'
import type { ReviewActions } from './Threads.js'

vi.mock('../highlight.js', () => ({
  tokenizeLines: async () => null,
  tokenizeInSlices: async () => {},
  langForPath: () => null,
  patchLineKind: () => null,
  symbolRuns: (t: { content: string }) => [{ content: t.content, sym: true }],
}))

const UTIL = [
  '// helpers', // 1
  'export function pad(s: string) {', // 2
  "  return ' ' + s", // 3
  '}', // 4
  '', // 5
  "export const x = pad('a')", // 6
].join('\n')

const APP = [
  'import { pad } from "./lib/util"',
  'export const y = pad("b")',
  'export const z = 1',
].join('\n')

const REPO = ['README.md', 'src/app.ts', 'src/lib/util.ts']

/** The change: one line of src/app.ts. */
const FILES: FileChange[] = [
  {
    path: 'src/app.ts',
    oldPath: null,
    status: 'modified',
    kind: 'text',
    staged: false,
    hunks: [
      {
        id: 'h1',
        path: 'src/app.ts',
        oldStart: 1,
        newStart: 1,
        lines: [
          { kind: 'context', oldNo: 1, newNo: 1, text: 'import { pad } from "./lib/util"' },
          { kind: 'add', oldNo: null, newNo: 2, text: 'export const y = pad("b")' },
        ],
      },
    ],
  },
]

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(input, 'http://x')
      if (url.pathname === '/api/files') return Response.json({ files: REPO, total: REPO.length })
      if (url.pathname === '/api/file') {
        const path = url.searchParams.get('path')
        const text = path === 'src/lib/util.ts' ? UTIL : path === 'src/app.ts' ? APP : '# readme'
        return new Response(text, { headers: { 'content-type': 'text/plain' } })
      }
      return new Response(null, { status: 404 })
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const at = (
  path: string,
  line: number | null = null,
  definition: string | null = null,
): ExploreTarget => ({ path, side: 'head', rev: null, line, definition })

function actions(): ReviewActions {
  return {
    create: vi.fn(async () => ({ id: 'new' }) as unknown as ReviewThread),
    reply: vi.fn(async () => {}),
    send: vi.fn(async () => ({ delivered: true })),
    resolve: vi.fn(async () => {}),
    reopen: vi.fn(async () => {}),
  }
}

type Props = ComponentProps<typeof Explorer>

function show(over: Partial<Props> = {}) {
  const props: Props = {
    files: FILES,
    state: openTarget(null, at('src/lib/util.ts', 2, 'pad')),
    searching: false,
    onSearching: vi.fn(),
    onOpen: vi.fn(),
    onBack: vi.fn(),
    onForward: vi.fn(),
    onCloseTab: vi.fn(),
    onClose: vi.fn(),
    onOpenInDiff: vi.fn(),
    comments: { threads: [], actions: actions() },
    ...over,
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <Explorer {...props} />
    </QueryClientProvider>,
  )
  return { ...view, props }
}

const row = (n: number) => document.querySelector<HTMLElement>(`.ex-code tr[data-ln="${n}"]`)
/** A row of the project tree (tabs carry a file's path as their title too). */
const treeRow = (title: string) =>
  document.querySelector<HTMLElement>(`.ex-tree-list [title="${title}"]`)

describe('Explorer — opening on a definition', () => {
  it('lights the whole implementation and names it', async () => {
    show()
    await waitFor(() => expect(row(6)).not.toBeNull())
    const lit = [...document.querySelectorAll('.ex-impl')].map((r) => (r as HTMLElement).dataset.ln)
    expect(lit).toEqual(['1', '2', '3', '4'])
    expect(row(2)!.classList.contains('ex-cur')).toBe(true)
    expect(screen.getByText('pad · lines 1–4')).toBeTruthy()
    // The breadcrumb ends on the symbol; the status bar says what this is.
    expect(document.querySelector('.ex-crumb-symbol')?.textContent).toContain('pad')
    expect(document.querySelector('.ex-status')?.textContent).toContain('unchanged')
    expect(document.querySelector('.ex-status')?.textContent).toContain('Read-only')
  })

  it('takes focus, and closes on Escape', async () => {
    const { props } = show()
    expect(document.activeElement?.classList.contains('ex')).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(props.onClose).toHaveBeenCalled()
  })
})

describe('Explorer — tabs and the way back', () => {
  it('switches and closes tabs', async () => {
    let state = openTarget(null, at('src/app.ts'))
    state = openTarget(state, at('src/lib/util.ts', 2, 'pad'))
    const { props } = show({ state })
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(['TSapp.ts', 'TSutil.ts'])
    expect(tabs[1]!.getAttribute('aria-selected')).toBe('true')
    fireEvent.click(tabs[0]!)
    expect(props.onOpen).toHaveBeenCalledWith(state.tabs[0], 'switch')
    fireEvent.click(screen.getByLabelText('Close util.ts'))
    expect(props.onCloseTab).toHaveBeenCalledWith(tabKey(state.tabs[1]!))
  })

  it('says where Back goes, and has nowhere to go without a jump', () => {
    show({ state: openTarget(null, at('src/app.ts')) })
    expect((screen.getByLabelText('Back') as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    const state = openTarget(openTarget(null, at('src/app.ts', 2)), at('src/lib/util.ts', 2, 'pad'))
    const { props } = show({ state })
    const back = screen.getByLabelText('Back to app.ts:2') as HTMLButtonElement
    expect(back.disabled).toBe(false)
    fireEvent.click(back)
    expect(props.onBack).toHaveBeenCalled()
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft', altKey: true })
    expect(props.onBack).toHaveBeenCalledTimes(2)
  })
})

describe('Explorer — the project tree', () => {
  it('opens down to the file shown, marks changed files, and opens a picked one', async () => {
    const { props } = show()
    await waitFor(() => expect(treeRow('src/lib/util.ts')).not.toBeNull())
    const current = treeRow('src/lib/util.ts')!
    expect(current.getAttribute('aria-current')).toBe('true')
    const changed = treeRow('src/app.ts — in this review')!
    expect(changed.classList.contains('ex-tree-changed')).toBe(true)
    fireEvent.click(changed)
    expect(props.onOpen).toHaveBeenCalledWith(
      { path: 'src/app.ts', side: 'head', rev: null, line: null, definition: null },
      'switch',
    )
  })

  it('a breadcrumb folder opens and lights that folder in the tree', async () => {
    show({ state: openTarget(null, at('src/lib/util.ts')) })
    await waitFor(() => expect(treeRow('src')).not.toBeNull())
    // Fold `src` shut, then ask the breadcrumb for it.
    fireEvent.click(treeRow('src')!)
    expect(treeRow('src')!.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(screen.getByTitle('Show src in the project tree'))
    await waitFor(() => expect(treeRow('src')!.getAttribute('aria-expanded')).toBe('true'))
    expect(treeRow('src')!.classList.contains('ex-tree-lit')).toBe(true)
  })
})

describe('Explorer — Go to file', () => {
  it('finds a file by name and opens it as a jump', async () => {
    const onSearching = vi.fn()
    const { props } = show({ searching: true, onSearching })
    const input = screen.getByPlaceholderText(/Go to file/)
    await waitFor(() => expect(document.querySelector('.ex-tree-list button')).not.toBeNull())
    fireEvent.change(input, { target: { value: 'util' } })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['TSutil.tssrc/lib'])
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSearching).toHaveBeenCalledWith(false)
    expect(props.onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'src/lib/util.ts' }),
      'jump',
    )
  })

  it('Escape closes Go to file, not the explorer', () => {
    const onSearching = vi.fn()
    const { props } = show({ searching: true, onSearching })
    fireEvent.keyDown(screen.getByPlaceholderText(/Go to file/), { key: 'Escape' })
    expect(onSearching).toHaveBeenCalledWith(false)
    expect(props.onClose).not.toHaveBeenCalled()
  })

  it('⌘P opens it', () => {
    const onSearching = vi.fn()
    show({ onSearching })
    fireEvent.keyDown(document.activeElement!, { key: 'p', metaKey: true })
    expect(onSearching).toHaveBeenCalledWith(true)
  })
})

describe('Explorer — comments on code outside the change', () => {
  it('offers + only off the diff', async () => {
    show({ state: openTarget(null, at('src/app.ts')) })
    await waitFor(() => expect(row(3)).not.toBeNull())
    // Lines 1–2 of src/app.ts are rows of the diff (context and an add):
    // comment on them there. Line 3 is outside the hunk.
    expect(row(1)!.querySelector('.ex-add')).toBeNull()
    expect(row(2)!.querySelector('.ex-add')).toBeNull()
    expect(row(3)!.querySelector('.ex-add')).not.toBeNull()
  })

  it('keeps the words while the range grows, and sends a line anchor', async () => {
    const acts = actions()
    show({ comments: { threads: [], actions: acts } })
    await waitFor(() => expect(row(3)).not.toBeNull())
    fireEvent.click(row(3)!.querySelector('.ex-add')!)
    const box = document.querySelector<HTMLTextAreaElement>('.ex-threads textarea')!
    fireEvent.change(box, { target: { value: 'reuse pad() here' } })
    fireEvent.click(screen.getByLabelText('range edge one line down'))
    // The composer moved under line 4, and kept what was typed.
    expect(
      document.querySelector('.ex-thread-row')?.previousElementSibling?.getAttribute('data-ln'),
    ).toBe('4')
    const moved = document.querySelector<HTMLTextAreaElement>('.ex-threads textarea')!
    expect(moved.value).toBe('reuse pad() here')
    await act(async () => {
      fireEvent.keyDown(moved, { key: 'Enter', metaKey: true })
    })
    expect(acts.create).toHaveBeenCalledWith(
      { kind: 'line', path: 'src/lib/util.ts', line: 3, endLine: 4 },
      'reuse pad() here',
      undefined,
    )
  })

  it('draws a conversation under the line it is about', async () => {
    const thread = {
      id: 't1',
      anchor: { kind: 'line', path: 'src/lib/util.ts', line: 3 },
      state: 'open',
      createdAt: new Date(0).toISOString(),
      codeContext: "   return ' ' + s",
      messages: [
        { id: 'm1', author: 'reviewer', text: 'this helper exists', at: new Date(0).toISOString() },
      ],
    } as unknown as ReviewThread
    show({ comments: { threads: [thread], actions: actions() } })
    await waitFor(() => expect(screen.getByText('this helper exists')).toBeTruthy())
    expect(
      document.querySelector('.ex-thread-row')?.previousElementSibling?.getAttribute('data-ln'),
    ).toBe('3')
    expect(row(3)!.classList.contains('ex-commented')).toBe(true)
  })
})

describe('Explorer — bare', () => {
  it('opened with nothing picked, invites a pick', () => {
    show({ state: EMPTY_EXPLORER })
    expect(screen.getByText(/Pick a file to read it/)).toBeTruthy()
  })
})
