// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { FileChange } from '../../shared/types.js'
import type { ResolvedLayer } from '../layers.js'
import { MapContext, type MapData } from '../mapContext.js'
import { ChangesetMap, MapCard } from './ChangesetMap.js'
import { Markdown } from './Markdown.js'

afterEach(cleanup)

// jsdom lays nothing out: give the canvas a width, as the rail would.
const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 300,
  })
})
afterAll(() => {
  if (width) Object.defineProperty(HTMLElement.prototype, 'clientWidth', width)
})

let n = 0
const file = (path: string, add: number, del = 0): FileChange => {
  const id = (++n).toString(16).padStart(16, '0')
  return {
    path,
    oldPath: null,
    status: 'modified',
    kind: 'text',
    staged: false,
    hunks: [
      {
        id,
        path,
        oldStart: 1,
        newStart: 1,
        lines: [
          ...Array.from({ length: del }, (_, i) => ({
            kind: 'del' as const,
            oldNo: i + 1,
            newNo: null,
            text: 'x',
          })),
          ...Array.from({ length: add }, (_, i) => ({
            kind: 'add' as const,
            oldNo: null,
            newNo: i + 1,
            text: 'x',
          })),
        ],
      },
    ],
  }
}

const files = [
  file('src/server/git.ts', 169, 4),
  file('src/server/parse.ts', 47, 30),
  file('src/ui/ReadingPane.tsx', 3, 1),
  file('src/server/git.test.ts', 120),
  file('CHANGELOG.md', 15),
]

const step = (number: number, title: string, of: FileChange[]): ResolvedLayer => ({
  id: `L${number}`,
  number,
  title,
  files: of.map((f) => ({ file: f, hunks: f.hunks, partial: false })),
  missing: [],
  derived: false,
})

const map = (over: Partial<Parameters<typeof ChangesetMap>[0]> = {}) => {
  const props = {
    files,
    viewed: new Set<string>(),
    changed: new Set<string>(),
    color: 'change' as const,
    onColor: vi.fn(),
    size: 'lines' as const,
    onSize: vi.fn(),
    onPickFile: vi.fn(),
    ...over,
  }
  render(<ChangesetMap {...props} />)
  return props
}

const tile = (path: string) =>
  document.querySelector<HTMLElement>(`.cmap-tile[data-path="${path}"]`)!

describe('ChangesetMap', () => {
  it('draws a box per file and says where the change lands', () => {
    map()
    expect(document.querySelectorAll('.cmap-tile')).toHaveLength(files.length)
    expect(document.querySelector('.cmap-sum')?.textContent).toMatch(
      /of the change is in src\/server\//,
    )
    expect(document.querySelector('.cmap-sum')?.textContent).toMatch(/Tests are \d+% of the lines/)
  })

  it('opens the file a box stands for, and outlines the one the pane is on', () => {
    const props = map({ selectedPath: 'src/server/parse.ts' })
    fireEvent.click(tile('src/server/git.ts'))
    expect(props.onPickFile).toHaveBeenCalledWith('src/server/git.ts')
    expect(tile('src/server/parse.ts').getAttribute('aria-current')).toBe('true')
    expect(tile('src/server/git.ts').getAttribute('aria-current')).toBeNull()
  })

  it('dims what you have read, hatches tests, and dots what moved since your review', () => {
    const read = files[2]!
    map({ viewed: new Set(read.hunks.map((h) => h.id)), changed: new Set(['src/server/parse.ts']) })
    expect(tile(read.path).classList.contains('cmap-read')).toBe(true)
    expect(tile('src/server/git.test.ts').classList.contains('cmap-test')).toBe(true)
    expect(tile('src/server/parse.ts').querySelector('.cmap-since')).toBeTruthy()
  })

  it('offers Steps only when the agent posted layers, and opens a step from its legend', () => {
    map()
    expect(screen.queryByRole('radio', { name: 'Steps' })).toBeNull()
    cleanup()
    const props = map({
      color: 'steps',
      layers: [step(1, 'Read the diff', [files[0]!]), step(2, 'Parse it', [files[1]!])],
      onPickStep: vi.fn(),
    })
    expect(screen.getByRole('radio', { name: 'Steps' }).getAttribute('aria-checked')).toBe('true')
    expect(tile('src/server/git.ts').classList.contains('cmap-step-1')).toBe(true)
    expect(tile('src/server/parse.ts').classList.contains('cmap-step-2')).toBe(true)
    expect(tile('CHANGELOG.md').classList.contains('cmap-step-none')).toBe(true)
    fireEvent.mouseEnter(screen.getByText('Parse it').closest('button')!)
    expect(tile('src/server/git.ts').classList.contains('cmap-faded')).toBe(true)
    fireEvent.click(screen.getByText('Parse it'))
    expect(props.onPickStep).toHaveBeenCalledWith(1)
  })

  it('falls back to Change when Steps is chosen but there are no layers', () => {
    map({ color: 'steps' })
    expect(screen.getByRole('radio', { name: 'Change' }).getAttribute('aria-checked')).toBe('true')
  })

  it('reports the color and size switches', () => {
    const props = map()
    fireEvent.click(screen.getByRole('radio', { name: 'Review' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Code' }))
    expect(props.onColor).toHaveBeenCalledWith('review')
    expect(props.onSize).toHaveBeenCalledWith('code')
  })

  it('opens a folder on its first unread file', () => {
    const git = files[0]!
    const props = map({ viewed: new Set(git.hunks.map((h) => h.id)) })
    fireEvent.click(document.querySelector<HTMLElement>('.cmap-frow[title^="src/server/"]')!)
    expect(props.onPickFile).toHaveBeenCalledWith('src/server/parse.ts')
  })

  it('as a card, draws the picture alone: no switches, steps or folders', () => {
    map({ variant: 'card' })
    expect(document.querySelectorAll('.cmap-tile')).toHaveLength(files.length)
    expect(screen.queryByRole('radio', { name: 'Change' })).toBeNull()
    expect(document.querySelector('.cmap-folders')).toBeNull()
  })
})

const data = (over: Partial<MapData> = {}): MapData => ({
  files,
  viewed: new Set(),
  selectedPath: null,
  changed: new Set(),
  threads: new Map(),
  attention: new Map(),
  layers: [],
  color: 'change',
  onColor: vi.fn(),
  size: 'lines',
  onSize: vi.fn(),
  onPickFile: vi.fn(),
  onPickStep: vi.fn(),
  onOpen: vi.fn(),
  ...over,
})

describe('MapCard', () => {
  it('opens the large map in the color the card asked for', () => {
    const d = data()
    render(<MapCard color="review" data={d} />)
    expect(tile('src/server/git.ts').classList.contains('cmap-rv-unread')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Open the changeset map large' }))
    expect(d.onOpen).toHaveBeenCalledWith('review')
  })

  it('draws nothing outside a review', () => {
    render(<MapCard />)
    expect(document.querySelector('.cmap-card')).toBeNull()
  })
})

describe('a ```changeset-map fence', () => {
  const text = 'Where it lands:\n\n```changeset-map\ncolor: review\n```\n'

  it('becomes the live map card in a comment', async () => {
    const d = data()
    render(
      <MapContext.Provider value={d}>
        <Markdown className="markdown" text={text} />
      </MapContext.Provider>,
    )
    await waitFor(() => expect(document.querySelector('.cmap-card')).toBeTruthy())
    expect(document.querySelector('pre')).toBeNull()
    expect(tile('src/server/git.ts').classList.contains('cmap-rv-unread')).toBe(true)
    fireEvent.click(tile('src/server/parse.ts'))
    expect(d.onPickFile).toHaveBeenCalledWith('src/server/parse.ts')
  })

  it('stays code outside a review, and in a repo file preview', async () => {
    render(<Markdown className="markdown" text={text} />)
    render(
      <MapContext.Provider value={data()}>
        <Markdown className="markdown" text={text} docPath="README.md" />
      </MapContext.Provider>,
    )
    await new Promise((r) => setTimeout(r, 0))
    expect(document.querySelector('.cmap-card')).toBeNull()
    expect(document.querySelectorAll('pre')).toHaveLength(2)
  })
})
