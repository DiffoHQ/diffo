// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { HunkAnchor } from '../../shared/anchors.js'
import type { PatchViewResult } from '../../shared/patch-view.js'
import type { ReviewThread } from '../../shared/review.js'
import type { FileChange } from '../../shared/types.js'
import { partitionThreads } from '../reviewPlacement.js'
import { PatchedSource } from './PatchView.js'
import type { ReviewActions } from './Threads.js'

vi.mock('../highlight.js', () => ({
  tokenizeLines: async () => null,
  langForPath: () => null,
  patchLineKind: () => null,
}))

afterEach(cleanup)

const rawFile: FileChange = {
  path: 'file.patch',
  oldPath: null,
  status: 'added',
  kind: 'text',
  staged: false,
  hunks: [
    {
      id: 'raw',
      path: 'file.patch',
      oldStart: 0,
      newStart: 1,
      lines: [
        'diff --git a/file.txt b/file.txt',
        '-old text',
        '+void encodePayload(',
        '+another line',
        '+last line',
      ].map((text, index) => ({
        kind: 'add',
        text,
        oldNo: null,
        newNo: index + 1,
      })),
    },
  ],
}
const preview: PatchViewResult = {
  file: {
    ...rawFile,
    path: 'file.txt',
    hunks: [
      {
        id: 'source',
        path: 'file.txt',
        oldStart: 1,
        newStart: 1,
        lines: [
          { kind: 'del', text: 'old text', oldNo: 1, newNo: null },
          { kind: 'add', text: 'void encodePayload(', oldNo: null, newNo: 1 },
          { kind: 'add', text: 'another line', oldNo: null, newNo: 2 },
          { kind: 'context', text: 'unmapped context', oldNo: 2, newNo: 3 },
          { kind: 'add', text: 'last line', oldNo: null, newNo: 4 },
        ],
      },
    ],
  },
  headLines: ['void encodePayload(', 'another line', 'unmapped context', 'last line'],
  origins: [
    { patchSide: 'new', patchLine: 2, sourceSide: 'old', sourceLine: 1 },
    { patchSide: 'new', patchLine: 3, sourceSide: 'new', sourceLine: 1 },
    { patchSide: 'new', patchLine: 4, sourceSide: 'new', sourceLine: 2 },
    { patchSide: 'new', patchLine: 5, sourceSide: 'new', sourceLine: 4 },
  ],
}

function rawAnchor(line: number): HunkAnchor {
  return { kind: 'hunk', path: rawFile.path, hunkId: 'raw', side: 'new', line }
}

function renderSource(threads: ReviewThread[] = []) {
  const actions: ReviewActions = {
    create: vi.fn().mockResolvedValue({ id: 'created' }),
    reply: vi.fn(),
    send: vi.fn(),
    resolve: vi.fn(),
    reopen: vi.fn(),
  }
  const view = render(
    <PatchedSource
      result={preview}
      rawFile={rawFile}
      viewMode="unified"
      comments={{ actions, partition: partitionThreads([rawFile], threads) }}
    />,
  )
  return { ...view, actions }
}

function thread(id: string, line: number): ReviewThread {
  return {
    id,
    state: 'open',
    anchor: rawAnchor(line),
    codeContext: null,
    codeChanged: false,
    createdAt: '2026-12-31T12:00:00Z',
    updatedAt: '2026-12-31T12:00:00Z',
    messages: [{ id, author: 'reviewer', text: id, at: '2026-12-31T12:00:00Z' }],
  }
}

it('places the existing raw patch thread under its reconstructed row and keeps metadata threads readable', () => {
  const { container } = renderSource([thread('source thread', 2), thread('metadata thread', 1)])
  const card = screen.getByText('source thread').closest('tr')
  expect(card?.previousElementSibling?.textContent).toContain('old text')
  expect(container.querySelector('.file-threads')?.textContent).toContain('metadata thread')
})

it.each([2, 4])('labels and saves the mapped inline range when dragging to row index %i', (end) => {
  const { container, actions } = renderSource()
  const rows = container.querySelectorAll('tr.line')
  expect(rows[3]?.querySelector('button')).toBeNull()
  fireEvent.mouseDown(rows[1]!.querySelector('.line-no')!, { button: 0 })
  fireEvent.mouseEnter(rows[end]!)
  fireEvent.mouseUp(document)
  expect(screen.getByText('file.txt:1-2')).toBeTruthy()
  fireEvent.change(screen.getByPlaceholderText('Leave a comment…'), {
    target: { value: 'normal inline comment' },
  })
  fireEvent.click(screen.getByText('Add comment'))
  expect(actions.create).toHaveBeenCalledWith(
    { ...rawAnchor(3), endLine: 4 },
    'normal inline comment',
    undefined,
  )
})

it('shows a patch-header thread beside a unique referenced declaration', () => {
  const discussion = thread('Check `encodePayload`', 1)
  renderSource([discussion])
  const card = screen.getByText('Related source').closest('tr')
  expect(card?.previousElementSibling?.textContent).toContain('void encodePayload(')
  expect(discussion.anchor).toEqual(rawAnchor(1))
})
