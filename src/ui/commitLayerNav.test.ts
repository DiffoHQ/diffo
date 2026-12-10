import { describe, expect, it } from 'vitest'
import type { Layers } from '../shared/review.js'
import type { FileChange, Hunk } from '../shared/types.js'
import { commitLayerFor, nextUnreadStop, stepCommitStop } from './commitLayerNav.js'
import { fileMarks } from './fileMarks.js'
import { entryMarks, layerKey, type ResolvedLayer, resolveLayers } from './layers.js'

const hunk = (path: string, n: number): Hunk => ({
  id: `${path}#${n}`,
  path,
  oldStart: 1,
  newStart: 1,
  lines: [],
})

function file(path: string, hunks = 1): FileChange {
  return {
    path,
    oldPath: null,
    status: 'modified',
    kind: 'text',
    staged: false,
    hunks: Array.from({ length: hunks }, (_, i) => hunk(path, i + 1)),
  }
}

const layers = (items: Layers['items']): Layers => ({ items, postedAt: '2026-12-01T00:00:00Z' })

const A_FILES = [file('parse.ts'), file('parse.test.ts')]
const B_FILES = [file('weekday.ts'), file('weekday.test.ts')]
const C_FILES = [file('docs.md')]

const A_LAYERS = resolveLayers(
  layers([
    { id: 'a1', title: 'Parser', files: ['parse.ts'] },
    { id: 'a2', title: 'Its test', files: ['parse.test.ts'] },
  ]),
  A_FILES,
)
const B_LAYERS = resolveLayers(
  layers([
    { id: 'b1', title: 'Weekdays', files: ['weekday.ts'] },
    { id: 'b2', title: 'Weekday test', files: ['weekday.test.ts'] },
  ]),
  B_FILES,
)

const COMMITS = [
  { sha: 'a', subject: 'Parse the date', files: A_FILES },
  { sha: 'b', subject: 'Resolve weekdays', files: B_FILES },
  { sha: 'c', subject: 'Write the docs', files: C_FILES },
]
const BY_SHA = new Map<string, readonly ResolvedLayer[]>([
  ['a', A_LAYERS],
  ['b', B_LAYERS],
])

const read = (...ls: ResolvedLayer[]) =>
  new Set(ls.flatMap((l) => l.files.flatMap((e) => entryMarks(e))))

describe('commitLayerFor', () => {
  it('stays in the current layer when it holds the file', () => {
    expect(commitLayerFor(A_LAYERS, 'a1', 'parse.ts')).toBe('a1')
  })

  it('switches to the layer that holds the file', () => {
    expect(commitLayerFor(A_LAYERS, 'a1', 'parse.test.ts')).toBe('a2')
    expect(commitLayerFor(A_LAYERS, null, 'parse.test.ts')).toBe('a2')
  })

  it('stays in the current layer when an earlier layer also holds the file', () => {
    const twice = resolveLayers(
      layers([
        { id: 'x', title: 'First look', files: ['parse.ts'] },
        { id: 'y', title: 'Second look', files: ['parse.ts', 'parse.test.ts'] },
      ]),
      A_FILES,
    )
    expect(commitLayerFor(twice, 'y', 'parse.ts')).toBe('y')
  })

  it('keeps the current layer for a file no layer holds, and for a commit with no layers', () => {
    expect(commitLayerFor(A_LAYERS, 'a2', 'nowhere.ts')).toBe('a2')
    expect(commitLayerFor([], null, 'parse.ts')).toBeNull()
  })
})

describe('stepCommitStop', () => {
  it('walks the layers of a commit, then goes on to the next commit’s first layer', () => {
    expect(stepCommitStop(COMMITS, 0, BY_SHA, 0, 1)).toEqual({
      sha: 'a',
      layer: 'a2',
      title: 'Its test',
    })
    expect(stepCommitStop(COMMITS, 0, BY_SHA, 1, 1)).toEqual({
      sha: 'b',
      layer: 'b1',
      title: 'Weekdays',
    })
  })

  it('goes back into the previous commit’s last layer', () => {
    expect(stepCommitStop(COMMITS, 1, BY_SHA, 0, -1)).toEqual({
      sha: 'a',
      layer: layerKey(A_LAYERS.at(-1)!),
      title: 'Its test',
    })
  })

  it('steps by commit where a commit has no layers', () => {
    expect(stepCommitStop(COMMITS, 1, BY_SHA, 1, 1)).toEqual({
      sha: 'c',
      layer: null,
      title: 'Write the docs',
    })
    expect(stepCommitStop(COMMITS, 2, BY_SHA, -1, -1)).toEqual({
      sha: 'b',
      layer: 'b2',
      title: 'Weekday test',
    })
    expect(stepCommitStop(COMMITS, 2, BY_SHA, -1, 1)).toBeNull()
  })
})

describe('nextUnreadStop', () => {
  it('finds an unread file in a later layer of the same commit', () => {
    const stop = nextUnreadStop(COMMITS, 0, BY_SHA, 0, read(A_LAYERS[0]!), 'order')
    expect(stop).toMatchObject({ sha: 'a', layer: 'a2' })
    expect(stop?.file.path).toBe('parse.test.ts')
  })

  it('starts in the current layer, not the first one', () => {
    const stop = nextUnreadStop(COMMITS, 0, BY_SHA, 1, new Set(), 'order')
    expect(stop).toMatchObject({ sha: 'a', layer: 'a2' })
  })

  it('wraps to an earlier layer of the commit before it leaves the commit', () => {
    const stop = nextUnreadStop(COMMITS, 0, BY_SHA, 1, read(A_LAYERS[1]!), 'order')
    expect(stop).toMatchObject({ sha: 'a', layer: 'a1' })
  })

  it('lands in the layer of the next commit that holds its first unread file', () => {
    const viewed = read(...A_LAYERS, B_LAYERS[0]!)
    const stop = nextUnreadStop(COMMITS, 0, BY_SHA, 0, viewed, 'order')
    expect(stop).toMatchObject({ sha: 'b', layer: 'b2' })
    expect(stop?.file.path).toBe('weekday.test.ts')
  })

  it('reads a commit with no layers file by file', () => {
    const viewed = read(...A_LAYERS, ...B_LAYERS)
    const stop = nextUnreadStop(COMMITS, 0, BY_SHA, 1, viewed, 'order')
    expect(stop).toMatchObject({ sha: 'c', layer: null })
    const all = new Set([...viewed, ...C_FILES.flatMap((f) => fileMarks(f))])
    expect(nextUnreadStop(COMMITS, 0, BY_SHA, 1, all, 'order')).toBeNull()
  })
})
