import { describe, expect, it } from 'vitest'
import type { ReviewThread } from '../shared/review.js'
import type { DiffLine, FileChange, Hunk } from '../shared/types.js'
import {
  anchorForHunk,
  anchorForLine,
  anchorForRange,
  commitLineOwners,
  lineIndexForAnchor,
  partitionForCommit,
  partitionThreads,
  placementIndexForAnchor,
  rangedRows,
  rangeStartRows,
  threadsByLine,
} from './reviewPlacement.js'

const ctx = (oldNo: number, newNo: number): DiffLine => ({
  kind: 'context',
  oldNo,
  newNo,
  text: 'ctx',
})
const add = (newNo: number): DiffLine => ({ kind: 'add', oldNo: null, newNo, text: 'added' })
const del = (oldNo: number): DiffLine => ({ kind: 'del', oldNo, newNo: null, text: 'removed' })

const hunk = (id: string, path: string, lines: DiffLine[]): Hunk => ({
  id,
  path,
  oldStart: 1,
  newStart: 1,
  lines,
})

const file = (path: string, hunks: Hunk[]): FileChange => ({
  path,
  oldPath: null,
  status: 'modified',
  kind: 'text',
  staged: false,
  hunks,
})

const thread = (id: string, anchor: ReviewThread['anchor']): ReviewThread => ({
  id,
  anchor,
  state: 'open',
  codeContext: null,
  codeChanged: false,
  messages: [],
  createdAt: '',
  updatedAt: '',
})

describe('partitionThreads', () => {
  const files = [file('a.ts', [hunk('h1', 'a.ts', [add(1)])])]

  it('routes live hunk threads to their hunk', () => {
    const p = partitionThreads(files, [
      thread('t1', { kind: 'hunk', hunkId: 'h1', path: 'a.ts', side: 'new', line: 1 }),
    ])
    expect(p.byHunk.get('h1')!.map((t) => t.id)).toEqual(['t1'])
  })

  it('an edited hunk re-homes its thread onto whichever hunk holds the line now', () => {
    const p = partitionThreads(files, [
      thread('edited', { kind: 'hunk', hunkId: 'dead', path: 'a.ts', side: 'new', line: 1 }),
    ])
    expect(p.byHunk.get('h1')!.map((t) => t.id)).toEqual(['edited'])
    expect(p.byFile.has('a.ts')).toBe(false)
  })

  it('orphaned hunk threads fall back to their file, then to changeset', () => {
    const p = partitionThreads(files, [
      // Line 9 is nowhere in a.ts's diff, so there is no line to sit on.
      thread('gone-hunk', { kind: 'hunk', hunkId: 'dead', path: 'a.ts', side: 'new', line: 9 }),
      thread('gone-file', { kind: 'hunk', hunkId: 'dead2', path: 'z.ts', side: 'new', line: 1 }),
    ])
    expect(p.byFile.get('a.ts')!.map((t) => t.id)).toEqual(['gone-hunk'])
    expect(p.changeset.map((t) => t.id)).toEqual(['gone-file'])
  })

  it('re-homing keeps to the anchored side', () => {
    const two = [
      file('b.ts', [hunk('old-side', 'b.ts', [del(4)]), hunk('new-side', 'b.ts', [add(4)])]),
    ]
    const p = partitionThreads(two, [
      thread('d', { kind: 'hunk', hunkId: 'dead', path: 'b.ts', side: 'old', line: 4 }),
      thread('a', { kind: 'hunk', hunkId: 'dead', path: 'b.ts', side: 'new', line: 4 }),
    ])
    expect(p.byHunk.get('old-side')!.map((t) => t.id)).toEqual(['d'])
    expect(p.byHunk.get('new-side')!.map((t) => t.id)).toEqual(['a'])
  })

  it('file and changeset threads route directly', () => {
    const p = partitionThreads(files, [
      thread('f', { kind: 'file', path: 'a.ts' }),
      thread('f-gone', { kind: 'file', path: 'z.ts' }),
      thread('c', { kind: 'changeset' }),
    ])
    expect(p.byFile.get('a.ts')!.map((t) => t.id)).toEqual(['f'])
    expect(p.changeset.map((t) => t.id)).toEqual(['f-gone', 'c'])
  })

  it('layer threads group under their layer id, never under a file', () => {
    const p = partitionThreads(files, [
      thread('l1', { kind: 'layer', layerId: 'L1', title: 'Contract' }),
      thread('l2', { kind: 'layer', layerId: 'L1', title: 'Contract' }),
      thread('l3', { kind: 'layer', layerId: 'L2', title: 'Callers' }),
    ])
    expect(p.byLayer.get('L1')!.map((t) => t.id)).toEqual(['l1', 'l2'])
    expect(p.byLayer.get('L2')!.map((t) => t.id)).toEqual(['l3'])
    expect(p.byFile.size).toBe(0)
    expect(p.changeset).toEqual([])
  })

  it('commit-message threads group under their sha, in any commit’s partition', () => {
    const sha = 'a'.repeat(40)
    const onMessage = thread('m', { kind: 'commit', sha, subject: 'shout two' })
    expect(partitionThreads(files, [onMessage]).byCommit.get(sha)).toEqual([onMessage])
    expect(
      partitionForCommit([], sha, [onMessage], new Map(), new Set([sha])).byCommit.get(sha),
    ).toEqual([onMessage])
  })
})

describe('anchorForLine / anchorForHunk', () => {
  it('deleted lines anchor to the old side, everything else to the new', () => {
    expect(anchorForLine('h', 'a.ts', del(7))).toEqual({
      kind: 'hunk',
      hunkId: 'h',
      path: 'a.ts',
      side: 'old',
      line: 7,
    })
    expect(anchorForLine('h', 'a.ts', add(3))).toEqual({
      kind: 'hunk',
      hunkId: 'h',
      path: 'a.ts',
      side: 'new',
      line: 3,
    })
    expect(anchorForLine('h', 'a.ts', ctx(4, 5))).toMatchObject({ side: 'new', line: 5 })
  })

  it('hunk anchor lands on the first changed line', () => {
    const h = hunk('h', 'a.ts', [ctx(1, 1), del(2), add(2)])
    expect(anchorForHunk(h)).toMatchObject({ side: 'old', line: 2 })
  })
})

describe('anchorForRange', () => {
  const lines = [ctx(1, 1), del(2), add(2), add(3), ctx(3, 4)]

  it('the first line in the run picks the side; the last line on that side ends it', () => {
    expect(anchorForRange('h', 'a.ts', lines, 0, 4)).toEqual({
      kind: 'hunk',
      hunkId: 'h',
      path: 'a.ts',
      side: 'new',
      line: 1,
      endLine: 4,
    })
    // Starting on the deletion makes it old-side — and the adds inside the run
    // can't be its endpoint, so it clamps inward to the last old-numbered line.
    expect(anchorForRange('h', 'a.ts', lines, 1, 3)).toEqual({
      kind: 'hunk',
      hunkId: 'h',
      path: 'a.ts',
      side: 'old',
      line: 2,
    })
    expect(anchorForRange('h', 'a.ts', lines, 1, 4)).toMatchObject({
      side: 'old',
      line: 2,
      endLine: 3,
    })
  })

  it('a one-line run is a plain single-line anchor, endpoints in either order', () => {
    expect(anchorForRange('h', 'a.ts', lines, 2, 2)).toEqual(anchorForLine('h', 'a.ts', add(2)))
    expect(anchorForRange('h', 'a.ts', lines, 3, 0)).toEqual(
      anchorForRange('h', 'a.ts', lines, 0, 3),
    )
  })

  it('endpoints outside the window clamp instead of bailing', () => {
    expect(anchorForRange('h', 'a.ts', lines, -3, 99)).toMatchObject({ line: 1, endLine: 4 })
  })
})

describe('lineIndexForAnchor / threadsByLine', () => {
  const lines = [ctx(1, 1), del(2), add(2), add(3)]

  it('matches by side-aware line number', () => {
    expect(
      lineIndexForAnchor(lines, { kind: 'hunk', hunkId: 'h', path: 'a', side: 'old', line: 2 }),
    ).toBe(1)
    expect(
      lineIndexForAnchor(lines, { kind: 'hunk', hunkId: 'h', path: 'a', side: 'new', line: 3 }),
    ).toBe(3)
    expect(
      lineIndexForAnchor(lines, { kind: 'hunk', hunkId: 'h', path: 'a', side: 'new', line: 99 }),
    ).toBe(-1)
  })

  it('indices shift with expanded context lines', () => {
    const expanded = [ctx(0, 0), ...lines]
    expect(
      lineIndexForAnchor(expanded, { kind: 'hunk', hunkId: 'h', path: 'a', side: 'old', line: 2 }),
    ).toBe(2)
  })

  it('groups threads per line, strays under -1', () => {
    const map = threadsByLine(lines, [
      thread('a', { kind: 'hunk', hunkId: 'h', path: 'p', side: 'new', line: 2 }),
      thread('b', { kind: 'hunk', hunkId: 'h', path: 'p', side: 'new', line: 2 }),
      thread('c', { kind: 'hunk', hunkId: 'h', path: 'p', side: 'new', line: 99 }),
    ])
    expect(map.get(2)!.map((t) => t.id)).toEqual(['a', 'b'])
    expect(map.get(-1)!.map((t) => t.id)).toEqual(['c'])
  })

  it('a range thread renders under its last line, not its first', () => {
    const map = threadsByLine(lines, [
      thread('r', { kind: 'hunk', hunkId: 'h', path: 'p', side: 'new', line: 2, endLine: 3 }),
    ])
    expect(map.get(3)!.map((t) => t.id)).toEqual(['r'])
  })

  it('a range whose end was edited away falls back to its start line', () => {
    const anchor = {
      kind: 'hunk',
      hunkId: 'h',
      path: 'p',
      side: 'new',
      line: 2,
      endLine: 99,
    } as const
    expect(placementIndexForAnchor(lines, anchor)).toBe(2)
    const map = threadsByLine(lines, [thread('r', anchor)])
    expect(map.get(2)!.map((t) => t.id)).toEqual(['r'])
  })
})

describe('rangedRows', () => {
  const lines = [ctx(1, 1), del(2), add(2), add(3), ctx(3, 4)]

  it('marks every rendered row a range spans, and nothing for single lines', () => {
    const rows = rangedRows(lines, [
      thread('r', { kind: 'hunk', hunkId: 'h', path: 'p', side: 'new', line: 1, endLine: 3 }),
      thread('s', { kind: 'hunk', hunkId: 'h', path: 'p', side: 'new', line: 4 }),
    ])
    expect([...rows].sort()).toEqual([0, 1, 2, 3])
  })

  it('says nothing when either endpoint left the window', () => {
    const rows = rangedRows(lines, [
      thread('r', { kind: 'hunk', hunkId: 'h', path: 'p', side: 'new', line: 90, endLine: 99 }),
    ])
    expect(rows.size).toBe(0)
  })

  it('rangeStartRows marks only each range’s first row — the glyph’s seat', () => {
    const rows = rangeStartRows(lines, [
      thread('r', { kind: 'hunk', hunkId: 'h', path: 'p', side: 'new', line: 1, endLine: 3 }),
      thread('s', { kind: 'hunk', hunkId: 'h', path: 'p', side: 'new', line: 4 }),
    ])
    expect([...rows]).toEqual([0])
  })
})

describe('partitionForCommit', () => {
  const thread = (anchor: ReviewThread['anchor'], id = 't'): ReviewThread =>
    ({ id, anchor, messages: [] }) as unknown as ReviewThread
  const line = (kind: DiffLine['kind'], oldNo: number | null, newNo: number | null, text: string) =>
    ({ kind, oldNo, newNo, text }) as DiffLine
  const first = 'a'.repeat(40)
  const second = 'b'.repeat(40)
  const listed = new Set([first, second])
  const c1 = file('a.ts', [
    hunk('c1', 'a.ts', [line('add', null, 1, 'one'), line('add', null, 2, 'two')]),
  ])
  const c2 = file('a.ts', [
    hunk('c2', 'a.ts', [
      line('context', 1, 1, 'one'),
      line('context', 2, 2, 'two'),
      line('add', null, 3, 'three'),
    ]),
  ])
  const full = file('a.ts', [
    hunk('full', 'a.ts', [
      line('add', null, 1, 'one'),
      line('add', null, 2, 'two'),
      line('add', null, 3, 'three'),
    ]),
  ])
  const commits = [
    { sha: first, files: [c1] },
    { sha: second, files: [c2] },
  ]
  const place = (threads: ReviewThread[], sha: string, files: FileChange[]) =>
    partitionForCommit(files, sha, threads, commitLineOwners(threads, [full], commits), listed)

  it('shows a line thread only in the commit that changed the line, on that commit’s line', () => {
    const t = thread({ kind: 'hunk', hunkId: 'full', path: 'a.ts', side: 'new', line: 2 })
    const inFirst = place([t], first, [c1])
    expect(inFirst.byHunk.get('c1')?.[0]?.anchor).toMatchObject({ hunkId: 'c1', line: 2 })
    const inSecond = place([t], second, [c2])
    expect(inSecond.byHunk.size).toBe(0)
    expect(inSecond.byFile.size).toBe(0)
  })

  it('keeps a comment made in a commit in that commit', () => {
    const t = thread({
      kind: 'hunk',
      hunkId: 'full',
      path: 'a.ts',
      side: 'new',
      line: 1,
      fromCommit: second,
    })
    expect(place([t], first, [c1]).byHunk.size).toBe(0)
    expect(place([t], second, [c2]).byHunk.get('c2')?.[0]?.anchor).toMatchObject({ line: 1 })
  })

  it('puts a line no commit changed on its file, in each commit that changed the file', () => {
    const t = thread({ kind: 'hunk', hunkId: 'gone', path: 'a.ts', side: 'new', line: 2 })
    expect(
      place([t], first, [c1])
        .byFile.get('a.ts')
        ?.map((x) => x.id),
    ).toEqual(['t'])
    expect(
      place([t], second, [c2])
        .byFile.get('a.ts')
        ?.map((x) => x.id),
    ).toEqual(['t'])
  })

  it('puts an outdated commit-numbered anchor on its file in the commit it was matched to only', () => {
    const t = thread({
      kind: 'hunk',
      hunkId: 'old',
      path: 'a.ts',
      side: 'new',
      line: 1,
      commit: 'c'.repeat(40),
      fromCommit: second,
    })
    expect(place([t], first, [c1]).byFile.size).toBe(0)
    expect(
      place([t], second, [c2])
        .byFile.get('a.ts')
        ?.map((x) => x.id),
    ).toEqual(['t'])
    const lost = thread({ ...t.anchor, fromCommit: 'd'.repeat(40) } as ReviewThread['anchor'])
    expect(place([lost], first, [c1]).byFile.get('a.ts')?.length).toBe(1)
  })

  it('keeps a commit-numbered anchor in its own commit only', () => {
    const t = thread({
      kind: 'hunk',
      hunkId: 'c1',
      path: 'a.ts',
      side: 'new',
      line: 1,
      commit: first,
    })
    expect(place([t], first, [c1]).byHunk.get('c1')?.length).toBe(1)
    expect(place([t], second, [c2]).byHunk.size).toBe(0)
    expect(place([t], second, [c2]).byFile.size).toBe(0)
  })

  it('keeps changeset threads, drops threads on files the commit did not touch', () => {
    const p = place(
      [
        thread({ kind: 'changeset' }, 'c'),
        thread({ kind: 'file', path: 'b.ts' }, 'b'),
        thread({ kind: 'file', path: 'a.ts' }, 'a'),
      ],
      first,
      [c1],
    )
    expect(p.changeset.map((t) => t.id)).toEqual(['c'])
    expect(p.byFile.get('a.ts')?.map((t) => t.id)).toEqual(['a'])
    expect(p.byFile.has('b.ts')).toBe(false)
  })

  it('does not re-home a commit-numbered anchor by line outside its commit', () => {
    const t = thread({
      kind: 'hunk',
      hunkId: 'gone',
      path: 'a.ts',
      side: 'new',
      line: 3,
      commit: first,
    })
    const p = partitionThreads([full], [t])
    expect(p.byHunk.size).toBe(0)
    expect(p.byFile.get('a.ts')?.length).toBe(1)
  })
})
