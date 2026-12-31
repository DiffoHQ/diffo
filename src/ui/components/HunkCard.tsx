import { Fragment, type ReactNode, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { HunkAnchor } from '../../shared/anchors.js'
import { highlightedRows } from '../../shared/layers.js'
import type { LineRange, ReviewThread } from '../../shared/review.js'
import { anchorSpan, type ThreadIntent } from '../../shared/review.js'
import type { DiffLine, Hunk } from '../../shared/types.js'
import { EXPAND_STEP } from '../gaps.js'
import { type LineTokens, patchLineKind, symbolRuns, tokenizeLines } from '../highlight.js'
import { useDarkMode } from '../hooks.js'
import { intralineRanges, type Range, splitByRanges } from '../intraline.js'
import { useIsPhone } from '../phone.js'
import { anchorForRange, rangedRows, rangeStartRows, threadsByLine } from '../reviewPlacement.js'
import { type SplitRow, toSplitRows } from '../splitRows.js'
import { Icon } from './Icon.js'
import type { ViewMode } from './ReadingPane.js'
import { CommentBox, type ReviewActions, ThreadList } from './Threads.js'

/** A run of rendered line indices, inclusive, in either order. */
interface LineSpan {
  start: number
  end: number
}

/**
 * The open composer's range, anchor-model: `at` is the row the composer was
 * opened on and never moves; `edge` is the other endpoint, free to walk up or
 * down — through `at` and out the far side. The rendered range is always
 * [min, max] of the two, and the composer card sits under the max.
 */
interface ComposeRange {
  at: number
  edge: number
}

/**
 * One hidden region's controls, owned by the file (a gap is shared between the two
 * hunks around it). `up` reveals lines glued to the hunk below the band, `down`
 * lines glued to the hunk above it — GitHub's expander semantics.
 */
export interface GapControls {
  /** Hidden lines not yet shown. */
  remaining: number
  canUp: boolean
  canDown: boolean
  /** Anything already revealed (shows the re-fold control). */
  expanded: boolean
  /** Fully open — the band collapses to a hairline. */
  merged: boolean
  failed: boolean
  onUp: () => void
  onDown: () => void
  onAll: () => void
  onCollapse: () => void
}

/** GitHub-style expander cluster: one unfold-all button when what's left fits a
 * step, otherwise a stacked pair (down over up, matching the regions they reveal). */
export function GapExpanders({ gap }: { gap: GapControls }) {
  if (gap.remaining <= 0) return null
  const act = (e: React.MouseEvent, fn: () => void) => {
    e.stopPropagation()
    fn()
  }
  if (gap.remaining <= EXPAND_STEP) {
    return (
      <span className="gap-x">
        <button
          type="button"
          className="gap-btn"
          data-tip={`expand all (${gap.remaining} hidden ${gap.remaining === 1 ? 'line' : 'lines'})`}
          aria-label={`expand all ${gap.remaining} hidden lines`}
          onClick={(e) => act(e, gap.onAll)}
        >
          <Icon name="unfold" size="sm" />
        </button>
      </span>
    )
  }
  const both = gap.canUp && gap.canDown
  return (
    <span className={`gap-x${both ? ' gap-x-2' : ''}`}>
      {gap.canDown && (
        <button
          type="button"
          className="gap-btn"
          data-tip={`expand down (${EXPAND_STEP} lines)`}
          aria-label="expand down"
          onClick={(e) => act(e, gap.onDown)}
        >
          <Icon name="down" size={both ? 'xs' : 'sm'} />
        </button>
      )}
      {gap.canUp && (
        <button
          type="button"
          className="gap-btn"
          data-tip={`expand up (${EXPAND_STEP} lines)`}
          aria-label="expand up"
          onClick={(e) => act(e, gap.onUp)}
        >
          <Icon name="up" size={both ? 'xs' : 'sm'} />
        </button>
      )}
    </span>
  )
}

function FoldButton({ onCollapse }: { onCollapse: () => void }) {
  return (
    <button
      type="button"
      className="gap-fold"
      data-tip="hide expanded lines"
      aria-label="hide expanded lines"
      onClick={(e) => {
        e.stopPropagation()
        onCollapse()
      }}
    >
      <Icon name="fold" size="sm" />
    </button>
  )
}

const EXPAND_FAILED = "couldn't read more context; the file may have changed since"

/** A gap with no hunk below it — the file tail — gets its own band after the last
 * card, since there is no hunk boundary to host the controls. */
export function GapBand({ gap }: { gap: GapControls }) {
  return (
    <div className="gap-band">
      <table className="hunk-lines">
        <tbody>
          <tr className={`hunk-boundary${gap.merged ? ' hunk-boundary-merged' : ''}`}>
            <td colSpan={4}>
              <span className="hunk-boundary-bar">
                {!gap.merged && <GapExpanders gap={gap} />}
                {(gap.merged || gap.expanded) && <FoldButton onCollapse={gap.onCollapse} />}
                {gap.failed && (
                  <span className="hunk-expand-failed" role="status">
                    {EXPAND_FAILED}
                  </span>
                )}
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

function useLineTokens(lines: DiffLine[], path: string): (LineTokens | null)[] {
  const dark = useDarkMode()
  const [tokens, setTokens] = useState<(LineTokens | null)[]>([])

  useEffect(() => {
    let cancelled = false
    const oldLines = lines.filter((l) => l.kind !== 'add')
    const newLines = lines.filter((l) => l.kind !== 'del')
    Promise.all([
      tokenizeLines(
        oldLines.map((l) => l.text),
        path,
        dark,
      ),
      tokenizeLines(
        newLines.map((l) => l.text),
        path,
        dark,
      ),
    ])
      .then(([oldTokens, newTokens]) => {
        if (cancelled) return
        let oldIdx = 0
        let newIdx = 0
        setTokens(
          lines.map((line) => {
            if (line.kind === 'add') return newTokens?.[newIdx++] ?? null
            if (line.kind === 'del') return oldTokens?.[oldIdx++] ?? null
            newIdx++
            return oldTokens?.[oldIdx++] ?? null
          }),
        )
      })
      .catch(() => {
        // A Shiki grammar failed to load — the lines render plain.
      })
    return () => {
      cancelled = true
    }
  }, [lines, path, dark])

  return tokens
}

function CodeText({
  line,
  tokens,
  ranges,
}: {
  line: DiffLine
  tokens: LineTokens | null
  ranges?: Range[] | null
}) {
  if (!tokens) {
    return (
      <>
        {splitByRanges(line.text, 0, ranges ?? null).map((piece, i) =>
          piece.changed ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: pieces of one line — position is the identity
            <span key={i} className="word-changed">
              {piece.text}
            </span>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: pieces of one line — position is the identity
            <span key={i}>{piece.text}</span>
          ),
        )}
      </>
    )
  }
  let offset = 0
  const patchKind = patchLineKind(tokens)
  const Wrap = patchKind ? 'span' : Fragment
  return (
    <Wrap {...(patchKind && { className: `patch-line patch-line-${patchKind}` })}>
      {tokens.map((t, i) => {
        const style = t.color ? { color: t.color } : undefined
        // Comments, strings and syntax opt out of the usages hover (SymbolHover.tsx);
        // a token mixing them with a name is cut so only the name stays in.
        return symbolRuns(t).map((run, j) => {
          const at = offset
          offset += run.content.length
          const cls = run.sym ? undefined : 'nosym'
          const pieces = splitByRanges(run.content, at, ranges ?? null)
          if (pieces.length === 1 && !pieces[0]!.changed) {
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: runs of one line — position is the identity
              <span key={`${i}:${j}`} style={style} className={cls}>
                {run.content}
              </span>
            )
          }
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: runs of one line — position is the identity
            <span key={`${i}:${j}`} style={style} className={cls}>
              {pieces.map((piece, k) =>
                piece.changed ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: pieces of one run — position is the identity
                  <span key={k} className="word-changed">
                    {piece.text}
                  </span>
                ) : (
                  // biome-ignore lint/suspicious/noArrayIndexKey: pieces of one run — position is the identity
                  <span key={k}>{piece.text}</span>
                ),
              )}
            </span>
          )
        })
      })}
    </Wrap>
  )
}

const MARKER: Record<DiffLine['kind'], string> = { add: '+', del: '−', context: ' ' }

/**
 * What a code cell says about itself to the usages hover layer, which listens on
 * the document rather than on every row: which version the text belongs to and
 * its line numbers there. A unified context line is head-side code that also
 * exists in base, so it carries both numbers; a split half carries its own.
 */
function cellAttrs(line: DiffLine, side: 'base' | 'head') {
  return {
    'data-side': side,
    'data-old': line.oldNo ?? undefined,
    'data-new': line.newNo ?? undefined,
  }
}

interface LineExtras {
  extraFor?: (lineIdx: number) => ReactNode
  /** Extra classes for the thread-row hosting extraFor's card(s) — carries the
   * range bracket's spine through the card row. */
  extraClass?: (lineIdx: number) => string
  onComment?: (lineIdx: number) => void
  canComment?: (lineIdx: number) => boolean
  /** A click anywhere on a line makes it the focused line — the one `c` comments
   * on. Clearing is the card's job, when the hunk stops being selected. */
  onRowClick?: (lineIdx: number) => void
  focusRow?: number | null
  /** Mousedown in a line-number gutter — where a range drag (or a shift-click
   * extension of the open composer) begins. */
  onGutterDown?: (lineIdx: number, shiftKey: boolean) => void
  /** The pointer crossed onto this line mid-drag. */
  onLineEnter?: (lineIdx: number) => void
  selRows?: ReadonlySet<number>
  rangeRows?: ReadonlySet<number>
  /** First row of each range thread — hosts the gutter glyph. */
  rangeStarts?: ReadonlySet<number>
  ranges?: (Range[] | null)[]
  /** The rows the layer's lines light (the card's "lines" view); absent when
   * nothing lights, so nothing dims. */
  litRows?: ReadonlySet<number>
  /** The rows to render; the rest fold into a band per run. Absent shows all. */
  shownRows?: ReadonlySet<number>
  /** Shows a folded run, by its line indices. */
  onUnfold?: (idxs: number[]) => void
  /** The phone's gutter: a tap picks a line, a second tap stretches the pick
   * to it. There is no hover and no drag on glass — the gutter is a button. */
  onGutterTap?: (lineIdx: number) => void
}

/** The at-rest shape saying "a range conversation starts on this line" — a glyph
 * survives every row tint where a colored bar drowns. Hidden while the row is
 * hovered so it never fights the comment button that appears in the same spot. */
function RangeGlyph() {
  return (
    <span className="line-range-glyph" aria-hidden="true">
      <Icon name="chat" size="sm" />
    </span>
  )
}

/** The selection / commented-range classes for a rendered row (split rows answer
 * for both halves). Leading space so it appends straight onto the base class. */
function rowClass(
  selRows: ReadonlySet<number> | undefined,
  rangeRows: ReadonlySet<number> | undefined,
  focusRow: number | null | undefined,
  ...idxs: (number | undefined)[]
): string {
  const has = (set: ReadonlySet<number> | undefined) =>
    set !== undefined && idxs.some((i) => i !== undefined && set.has(i))
  const focused = focusRow != null && idxs.includes(focusRow)
  return `${has(selRows) ? ' line-sel' : ''}${has(rangeRows) ? ' line-ranged' : ''}${focused ? ' line-focus' : ''}`
}

function isLit(litRows: ReadonlySet<number>, ...idxs: (number | undefined)[]): boolean {
  return idxs.some((i) => i !== undefined && litRows.has(i))
}

function litClass(litRows: ReadonlySet<number> | undefined, ...idxs: (number | undefined)[]) {
  if (!litRows) return ''
  return isLit(litRows, ...idxs) ? ' line-lit' : ' line-unlit'
}

/** Left-button gutter presses start a drag; preventDefault keeps the browser from
 * beginning a text selection that would then smear across the code cells. */
function gutterDown(
  onGutterDown: ((lineIdx: number, shiftKey: boolean) => void) | undefined,
  idx: number,
): ((e: React.MouseEvent) => void) | undefined {
  if (!onGutterDown) return undefined
  return (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    onGutterDown(idx, e.shiftKey)
  }
}

function CommentButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="line-comment-btn"
      data-tip="comment on this line; drag down to take more lines"
      aria-label="comment on this line, or drag down to comment on a range"
      onClick={(e) => {
        e.stopPropagation()
        // A shift-click is a range extension, handled on mousedown by the gutter —
        // re-opening a single-line composer here would throw that range away.
        if (!e.shiftKey) onClick()
      }}
    >
      <Icon name="plus" size="sm" />
    </button>
  )
}

/** Unlit lines kept beside the lit ones under the "lines" view, for context. */
export const LIT_CONTEXT = 3

/**
 * The rows the "lines" view shows: the lit ones and `LIT_CONTEXT` lines either
 * side, plus every row in `keep` (expanded context, threads, the open composer,
 * a region the reviewer unfolded). Undefined when nothing lights, so the hunk
 * shows whole. A lone unlit line is never folded: its fold row would be no
 * shorter than the line.
 */
export function litShownRows(
  count: number,
  litRows: ReadonlySet<number> | undefined,
  keep: Iterable<number>,
): Set<number> | undefined {
  if (!litRows || litRows.size === 0) return undefined
  const shown = new Set<number>(keep)
  for (const r of litRows) {
    for (let i = Math.max(0, r - LIT_CONTEXT); i <= Math.min(count - 1, r + LIT_CONTEXT); i++) {
      shown.add(i)
    }
  }
  for (let i = 0; i < count; i++) {
    const lone = (i === 0 || shown.has(i - 1)) && (i === count - 1 || shown.has(i + 1))
    if (!shown.has(i) && lone) shown.add(i)
  }
  return shown.size >= count ? undefined : shown
}

/** The band standing in for a run of folded lines; a click shows them. */
function FoldRow({ lines, onUnfold }: { lines: number; onUnfold?: () => void }) {
  return (
    <tr className="hunk-fold">
      <td colSpan={4}>
        <button
          type="button"
          className="hunk-fold-btn"
          aria-label={`show ${lines} lines outside this layer's highlight`}
          onClick={(e) => {
            e.stopPropagation()
            onUnfold?.()
          }}
        >
          <Icon name="unfold" size="sm" />
          {lines} {lines === 1 ? 'line' : 'lines'} outside this layer
        </button>
      </td>
    </tr>
  )
}

function UnifiedLines({
  lines,
  tokens,
  ranges,
  extraFor,
  extraClass,
  onComment,
  canComment,
  onRowClick,
  focusRow,
  onGutterDown,
  onLineEnter,
  selRows,
  rangeRows,
  rangeStarts,
  litRows,
  shownRows,
  onUnfold,
  boundary,
  onGutterTap,
}: { lines: DiffLine[]; tokens: (LineTokens | null)[]; boundary?: ReactNode } & LineExtras) {
  return (
    <table className={`hunk-lines${onGutterTap ? ' hunk-lines-phone' : ''}`}>
      <tbody>
        {boundary}
        {lines.map((line, i) => {
          if (shownRows && !shownRows.has(i)) {
            if (i > 0 && !shownRows.has(i - 1)) return null
            const run: number[] = []
            for (let j = i; j < lines.length && !shownRows.has(j); j++) run.push(j)
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: the hunk is keyed by content, so its rows never reorder
              <FoldRow key={`fold-${i}`} lines={run.length} onUnfold={() => onUnfold?.(run)} />
            )
          }
          const extra = extraFor?.(i)
          const commentable = !canComment || canComment(i)
          const down = commentable ? gutterDown(onGutterDown, i) : undefined
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the hunk is keyed by content, so its rows never reorder
            <Fragment key={i}>
              <tr
                className={`line line-${line.kind}${rowClass(selRows, rangeRows, focusRow, i)}${litClass(litRows, i)}`}
                onMouseEnter={onLineEnter ? () => onLineEnter(i) : undefined}
                onClick={onRowClick ? () => onRowClick(i) : undefined}
              >
                {onGutterTap ? (
                  // A single gutter leaves the same code column on every phone row.
                  <td className="line-no line-no-one">
                    {commentable ? (
                      <button
                        type="button"
                        className="line-tap"
                        aria-label={`select line ${line.newNo ?? line.oldNo ?? ''} to comment`}
                        onClick={(e) => {
                          e.stopPropagation()
                          onGutterTap(i)
                        }}
                      >
                        {rangeStarts?.has(i) && <RangeGlyph />}
                        {line.newNo ?? line.oldNo ?? ''}
                      </button>
                    ) : (
                      (line.newNo ?? line.oldNo ?? '')
                    )}
                  </td>
                ) : (
                  <>
                    <td className="line-no" onMouseDown={down}>
                      {rangeStarts?.has(i) && <RangeGlyph />}
                      {onComment && commentable && <CommentButton onClick={() => onComment(i)} />}
                      {line.oldNo ?? ''}
                    </td>
                    <td className="line-no" onMouseDown={down}>
                      {line.newNo ?? ''}
                    </td>
                    <td className="line-marker">{MARKER[line.kind]}</td>
                  </>
                )}
                <td
                  className="line-code"
                  {...cellAttrs(line, line.kind === 'del' ? 'base' : 'head')}
                >
                  <CodeText line={line} tokens={tokens[i] ?? null} ranges={ranges?.[i]} />
                </td>
              </tr>
              {extra && (
                <tr className={`thread-row${extraClass?.(i) ?? ''}`}>
                  <td colSpan={4}>{extra}</td>
                </tr>
              )}
            </Fragment>
          )
        })}
      </tbody>
    </table>
  )
}

function SplitLines({
  lines,
  tokens,
  ranges,
  extraFor,
  extraClass,
  onComment,
  canComment,
  onRowClick,
  focusRow,
  onGutterDown,
  onLineEnter,
  selRows,
  rangeRows,
  rangeStarts,
  litRows,
  shownRows,
  onUnfold,
  boundary,
}: { lines: DiffLine[]; tokens: (LineTokens | null)[]; boundary?: ReactNode } & LineExtras) {
  const rows = toSplitRows(lines)
  const rowShown = (row: SplitRow | undefined) =>
    !shownRows ||
    (row?.left != null && shownRows.has(row.left.idx)) ||
    (row?.right != null && shownRows.has(row.right.idx))
  // Each half is its own line, so a click focuses the half it landed on.
  const click = (idx: number | undefined) =>
    onRowClick && idx !== undefined ? () => onRowClick(idx) : undefined
  // Each half of a split row is its own line, so the drag handlers ride the cells
  // rather than the row — crossing onto either half extends to that half's line.
  const enter = (idx: number | undefined) =>
    onLineEnter && idx !== undefined ? () => onLineEnter(idx) : undefined
  const commentable = (idx: number | undefined): idx is number =>
    idx !== undefined && (!canComment || canComment(idx))
  const down = (idx: number | undefined) =>
    commentable(idx) ? gutterDown(onGutterDown, idx) : undefined
  const commentButton = (idx: number | undefined) =>
    onComment && commentable(idx) && <CommentButton onClick={() => onComment(idx)} />
  return (
    <table className="hunk-lines hunk-lines-split">
      {/* table-layout: fixed sizes columns from the first row, and that row is the
       * boundary's colSpan cell — which says nothing, leaving four equal quarters.
       * cols are consulted first, so they carry the real widths. */}
      <colgroup>
        <col className="split-col-no" />
        <col />
        <col className="split-col-no" />
        <col />
      </colgroup>
      <tbody>
        {boundary}
        {rows.map((row, i) => {
          if (!rowShown(row)) {
            if (i > 0 && !rowShown(rows[i - 1])) return null
            const run = new Set<number>()
            for (let j = i; j < rows.length && !rowShown(rows[j]); j++) {
              if (rows[j]!.left) run.add(rows[j]!.left!.idx)
              if (rows[j]!.right) run.add(rows[j]!.right!.idx)
            }
            const idxs = [...run]
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: the hunk is keyed by content, so its rows never reorder
              <FoldRow key={`fold-${i}`} lines={idxs.length} onUnfold={() => onUnfold?.(idxs)} />
            )
          }
          const leftExtra = row.left ? extraFor?.(row.left.idx) : null
          const rightExtra =
            row.right && row.right.idx !== row.left?.idx ? extraFor?.(row.right.idx) : null
          const threadRow = (leftExtra || rightExtra) && (
            <tr
              className={`thread-row${
                (leftExtra && row.left && extraClass?.(row.left.idx)) ||
                (rightExtra && row.right && extraClass?.(row.right.idx)) ||
                ''
              }`}
            >
              <td colSpan={4}>
                {leftExtra}
                {rightExtra}
              </td>
            </tr>
          )
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the hunk is keyed by content, so its rows never reorder
            <Fragment key={i}>
              <tr
                className={`line${rowClass(selRows, rangeRows, focusRow, row.left?.idx, row.right?.idx)}${litClass(litRows, row.left?.idx, row.right?.idx)}`}
              >
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: a click only focuses the line; the keyboard path is j/k + c */}
                <td
                  className="line-no"
                  onMouseDown={down(row.left?.idx)}
                  onMouseEnter={enter(row.left?.idx)}
                  onClick={click(row.left?.idx)}
                >
                  {row.left && rangeStarts?.has(row.left.idx) && <RangeGlyph />}
                  {commentButton(row.left?.idx)}
                  {row.left?.line.oldNo ?? ''}
                </td>
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: a click only focuses the line; the keyboard path is j/k + c */}
                <td
                  className={`line-half line-half-${row.left?.line.kind ?? 'empty'}`}
                  {...(row.left && cellAttrs(row.left.line, 'base'))}
                  onMouseEnter={enter(row.left?.idx)}
                  onClick={click(row.left?.idx)}
                >
                  {row.left && (
                    <CodeText
                      line={row.left.line}
                      tokens={tokens[row.left.idx] ?? null}
                      ranges={ranges?.[row.left.idx]}
                    />
                  )}
                </td>
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: a click only focuses the line; the keyboard path is j/k + c */}
                <td
                  className="line-no"
                  onMouseDown={down(row.right?.idx)}
                  onMouseEnter={enter(row.right?.idx)}
                  onClick={click(row.right?.idx)}
                >
                  {row.right && rangeStarts?.has(row.right.idx) && <RangeGlyph />}
                  {commentButton(row.right?.idx)}
                  {row.right?.line.newNo ?? ''}
                </td>
                {/* biome-ignore lint/a11y/useKeyWithClickEvents: a click only focuses the line; the keyboard path is j/k + c */}
                <td
                  className={`line-half line-half-${row.right?.line.kind ?? 'empty'}`}
                  {...(row.right && cellAttrs(row.right.line, 'head'))}
                  onMouseEnter={enter(row.right?.idx)}
                  onClick={click(row.right?.idx)}
                >
                  {row.right && (
                    <CodeText
                      line={row.right.line}
                      tokens={tokens[row.right.idx] ?? null}
                      ranges={ranges?.[row.right.idx]}
                    />
                  )}
                </td>
              </tr>
              {threadRow}
            </Fragment>
          )
        })}
      </tbody>
    </table>
  )
}

/** Said when a hunk takes the phone's pick, so the hunk that held it lets go. */
const PICK_EVENT = 'diffo:phone-pick'

/** The picked lines' numbers, as the composer's chip will say them. */
function pickLabel(lines: DiffLine[], pick: LineSpan): string {
  const lo = lines[Math.min(pick.start, pick.end)]
  const hi = lines[Math.max(pick.start, pick.end)]
  const no = (l: DiffLine | undefined) => l?.newNo ?? l?.oldNo ?? '?'
  return lo === hi ? `${no(lo)}` : `${no(lo)}–${no(hi)}`
}

/**
 * The action bar over a phone's pick: how much is picked, and what to do with
 * it. It floats over the bottom bar, where the thumb is, rather than beside
 * the lines, where a finger would cover them.
 */
function PickBar({
  label,
  count,
  onClear,
  onComment,
}: {
  label: string
  count: number
  onClear: () => void
  onComment: () => void
}) {
  return (
    <div className="pick-bar" role="toolbar" aria-label="Picked lines">
      <span className="pick-bar-what">
        <b>
          {count} {count === 1 ? 'line' : 'lines'}
        </b>
        <span>{count === 1 ? `${label} · tap another line for more` : label}</span>
      </span>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onClear}>
        Clear
      </button>
      <button type="button" className="btn btn-primary btn-sm" onClick={onComment}>
        Comment
      </button>
    </div>
  )
}

/** Most of a quote the phone composer shows: enough to recognise the lines
 * with the keyboard up, never so much that it pushes the words off screen. */
const QUOTE_MAX = 4

/** The lines a phone comment is about, pinned above its words: on a phone the
 * composer covers the code, so it brings the code along. */
function QuotedLines({
  lines,
  tokens,
  from,
  to,
}: {
  lines: DiffLine[]
  tokens: (LineTokens | null)[]
  from: number
  to: number
}) {
  const shown = lines.slice(from, Math.min(to, from + QUOTE_MAX - 1) + 1)
  const more = to - from + 1 - shown.length
  return (
    <div className="cbox-quote hunk-lines">
      {shown.map((line, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed slice of the hunk; position is the identity
        <div key={i} className={`cbox-quote-line line-${line.kind}`}>
          <span className="cbox-quote-no">{line.newNo ?? line.oldNo ?? ''}</span>
          <span className="cbox-quote-code">
            <CodeText line={line} tokens={tokens[from + i] ?? null} />
          </span>
        </div>
      ))}
      {more > 0 && (
        <div className="cbox-quote-more">
          and {more} more {more === 1 ? 'line' : 'lines'}
        </div>
      )}
    </div>
  )
}

export function HunkCard({
  hunk,
  fresh = false,
  changedSinceReview = false,
  changedSinceViewed = false,
  viewed = false,
  selected = false,
  onSelect,
  viewMode = 'unified',
  linesAbove,
  linesBelow,
  gapAbove = null,
  threads = [],
  reviewActions,
  agentConnected,
  workingOn,
  queuedOn,
  composeRequested = false,
  onComposeHandled,
  highlight,
  commentMapping,
  relatedThreads,
}: {
  hunk: Hunk
  fresh?: boolean
  changedSinceReview?: boolean
  changedSinceViewed?: boolean
  /** Whether the whole *file* is read — the dim is a file-level verdict, so a ticked
   * hunk stays at full strength while any sibling is still unread. */
  viewed?: boolean
  selected?: boolean
  onSelect?: (hunkId: string) => void
  viewMode?: ViewMode
  /** Expanded context glued above / below the hunk — owned by the file, since a
   * gap's lines are shared with the neighbouring hunk. */
  linesAbove?: DiffLine[]
  linesBelow?: DiffLine[]
  /** Controls for the hidden region above this hunk; null when there is none. */
  gapAbove?: GapControls | null
  threads?: ReviewThread[]
  reviewActions?: ReviewActions
  agentConnected?: boolean
  workingOn?: ReadonlySet<string>
  queuedOn?: ReadonlyMap<string, number>
  composeRequested?: boolean
  onComposeHandled?: () => void
  /** The head-side lines this layer is about: lit, and the rest dimmed. */
  highlight?: readonly LineRange[]
  relatedThreads?: ReadonlySet<string>
  /** The displayed diff is derived from another file, whose anchors are persisted. */
  commentMapping?: {
    rangeFor: (
      lines: DiffLine[],
      from: number,
      to: number,
    ) => { anchor: HunkAnchor; firstIndex: number; lastIndex: number } | null
    placements: ReadonlyMap<string, HunkAnchor>
  }
}) {
  // The open composer's range (anchor + free edge) and a drag still in flight.
  // The drag's press-point becomes the anchor, so the steppers and shift-click
  // keep adjusting relative to the line the reviewer actually chose.
  const [compose, setCompose] = useState<ComposeRange | null>(null)
  const [drag, setDrag] = useState<LineSpan | null>(null)
  // The phone's selection: lines picked by tapping their numbers, waiting for
  // Comment. It plays the drag's part — the drag is a mouse gesture, and a
  // finger moving over code is a scroll. One hunk holds a pick at a time.
  const phone = useIsPhone()
  const [pick, setPick] = useState<LineSpan | null>(null)
  useEffect(() => {
    if (!pick) return
    window.dispatchEvent(new CustomEvent(PICK_EVENT, { detail: hunk.id }))
    const other = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== hunk.id) setPick(null)
    }
    window.addEventListener(PICK_EVENT, other)
    return () => window.removeEventListener(PICK_EVENT, other)
  }, [pick, hunk.id])
  // The line the reviewer last clicked — what `c` comments on. It belongs to
  // the selected hunk only: once `j`/`k` or a click moves the selection away,
  // a ring left behind here would say the wrong line is next.
  const [focusLine, setFocusLine] = useState<number | null>(null)
  useEffect(() => {
    if (!selected) setFocusLine(null)
  }, [selected])

  // Memoized so `lines` keeps a stable identity across renders: once expanded, an
  // unmemoized `[...linesAbove, ...hunk.lines]` was a fresh array every render, which
  // retriggered the tokenizer effect → setTokens → render → forever.
  const lines = useMemo(() => {
    if ((linesAbove?.length ?? 0) === 0 && (linesBelow?.length ?? 0) === 0) return hunk.lines
    return [...(linesAbove ?? []), ...hunk.lines, ...(linesBelow ?? [])]
  }, [linesAbove, linesBelow, hunk.lines])
  const canComment = (idx: number) => !commentMapping || !!commentMapping.rangeFor(lines, idx, idx)
  const placements = commentMapping?.placements
  const positionedThreads = useMemo(
    () =>
      placements
        ? threads.map((thread) => ({
            ...thread,
            anchor: placements.get(thread.id) ?? thread.anchor,
          }))
        : threads,
    [threads, placements],
  )
  // Thread actions persist the raw anchor. Only row placement uses the mapped anchor.
  const originals = placements && new Map(threads.map((thread) => [thread.id, thread]))
  const originalThreads = (items: ReviewThread[]) =>
    originals ? items.map((item) => originals.get(item.id)!) : items
  const tokens = useLineTokens(lines, hunk.path)
  const ranges = useMemo(() => intralineRanges(lines), [lines])
  const litRows = useMemo(
    () => (highlight && highlight.length > 0 ? highlightedRows(lines, highlight) : undefined),
    [lines, highlight],
  )

  // `c` lands on the clicked line when there is one; otherwise on the hunk's
  // first changed line, which is the best guess for "this hunk".
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new request may reopen it
  useEffect(() => {
    if (!composeRequested) return
    const idx = focusLine ?? lines.findIndex((l) => l.kind !== 'context')
    const at = idx === -1 ? 0 : idx
    setCompose({ at, edge: at })
    onComposeHandled?.()
  }, [composeRequested])

  // The composer's words live up here, not in the CommentBox: growing the range
  // downward moves the composer's row, which re-mounts the box — a draft it owned
  // would be eaten mid-sentence.
  const [draft, setDraft] = useState('')
  const [draftIntent, setDraftIntent] = useState<ThreadIntent | undefined>(undefined)
  const closeComposer = () => {
    setCompose(null)
    setDraft('')
    setDraftIntent(undefined)
  }

  // The drag lives until the button comes back up anywhere on the page — the
  // pointer routinely leaves the table mid-drag, so the listener is global.
  useEffect(() => {
    if (!drag) return
    const up = () => {
      setDrag(null)
      setCompose({ at: drag.start, edge: drag.end })
    }
    window.addEventListener('mouseup', up)
    return () => window.removeEventListener('mouseup', up)
  }, [drag])

  const onGutterDown = reviewActions
    ? (idx: number, shiftKey: boolean) => {
        // Shift-click puts the range's free edge on the clicked line — the anchor
        // (where the composer was opened) stays put, exactly like extending a text
        // selection from its origin. Fully reversible, so no line is ever lost.
        if (shiftKey && compose) {
          setCompose({ at: compose.at, edge: idx })
          return
        }
        setDrag({ start: idx, end: idx })
      }
    : undefined
  const onLineEnter = drag
    ? (idx: number) => {
        if (canComment(idx)) {
          setDrag((d) => (d && d.end !== idx ? { ...d, end: idx } : d))
        }
      }
    : undefined
  // A tap on a number: the first picks the line, the next stretches the pick
  // to the tapped line, and tapping a lone picked line again lets it go. With
  // the composer open, a tap moves the range's free edge — the shift-click.
  const onGutterTap =
    phone && reviewActions
      ? (idx: number) => {
          if (!canComment(idx)) return
          if (compose) {
            setCompose({ at: compose.at, edge: idx })
            return
          }
          if (!pick) setPick({ start: idx, end: idx })
          else if (pick.start === pick.end && pick.start === idx) setPick(null)
          else setPick({ start: pick.start, end: idx })
        }
      : undefined

  const lineThreads = threadsByLine(lines, positionedThreads)
  // Under the "lines" view only the lit lines and a little context show; the
  // rest fold into bands. Unfolded runs are kept hunk-relative, so expanding
  // context above (which shifts every index) does not refold them.
  const above = linesAbove?.length ?? 0
  const [unfolded, setUnfolded] = useState<ReadonlySet<number>>(() => new Set())
  const onUnfold = (idxs: number[]) =>
    setUnfolded((prev) => new Set([...prev, ...idxs.map((i) => i - above)]))
  const strayThreads = lineThreads.get(-1) ?? []
  const rangeRows = useMemo(() => rangedRows(lines, positionedThreads), [lines, positionedThreads])
  const rangeStarts = useMemo(
    () => rangeStartRows(lines, positionedThreads),
    [lines, positionedThreads],
  )
  // Hovering a range thread's card lights the rows it spans — the card sits under
  // the range's last line, and this is what ties it back to the rest of them. The
  // idx names which thread-row is hovered, so its own spine can light up too.
  const [hover, setHover] = useState<{ idx: number; rows: ReadonlySet<number> } | null>(null)
  const selRows = useMemo(() => {
    const span = drag ?? pick ?? (compose ? { start: compose.at, end: compose.edge } : null)
    const rows = new Set<number>(hover?.rows ?? [])
    if (span) {
      for (let i = Math.min(span.start, span.end); i <= Math.max(span.start, span.end); i++) {
        rows.add(i)
      }
    }
    return rows
  }, [drag, pick, compose, hover])

  const shownRows = useMemo(() => {
    const keep: number[] = [...selRows, ...[...lineThreads.keys()].filter((i) => i >= 0)]
    for (let i = 0; i < above; i++) keep.push(i)
    for (let i = above + hunk.lines.length; i < lines.length; i++) keep.push(i)
    for (const i of unfolded) keep.push(i + above)
    if (focusLine !== null) keep.push(focusLine)
    return litShownRows(lines.length, litRows, keep)
  }, [lines, litRows, selRows, lineThreads, above, hunk.lines.length, unfolded, focusLine])

  const composerFor = (span: ComposeRange): ReactNode => {
    if (!reviewActions) return null
    const mapped = commentMapping?.rangeFor(lines, span.at, span.edge)
    if (commentMapping && !mapped) return null
    const first = mapped?.firstIndex ?? Math.min(span.at, span.edge)
    const last = mapped?.lastIndex ?? Math.max(span.at, span.edge)
    const displayAnchor = anchorForRange(hunk.id, hunk.path, lines, first, last)
    const anchor = mapped?.anchor ?? displayAnchor
    if (!anchor || !displayAnchor) return null
    const base = hunk.path.slice(hunk.path.lastIndexOf('/') + 1)
    const label = `${base}:${anchorSpan(displayAnchor)}`
    const anchorFor = (wide: boolean) => (wide ? ({ kind: 'changeset' } as const) : anchor)
    return (
      <CommentBox
        {...(phone
          ? {
              quote: <QuotedLines lines={lines} tokens={tokens} from={first} to={last} />,
            }
          : {})}
        title={`Comment on ${label}`}
        placeholder="Leave a comment…"
        scope={{
          label,
          canWiden: true,
          adjust: {
            up:
              span.edge > 0 && canComment(span.edge - 1)
                ? () => setCompose({ at: span.at, edge: span.edge - 1 })
                : undefined,
            down:
              span.edge < lines.length - 1 && canComment(span.edge + 1)
                ? () => setCompose({ at: span.at, edge: span.edge + 1 })
                : undefined,
          },
        }}
        agentConnected={agentConnected}
        draft={draft}
        onDraft={setDraft}
        draftIntent={draftIntent}
        onDraftIntent={setDraftIntent}
        onSubmit={(text, wide, intent, audience) => {
          void (audience
            ? reviewActions.create(anchorFor(wide), text, intent, { audience })
            : reviewActions.create(anchorFor(wide), text, intent))
          closeComposer()
        }}
        onSend={(text, wide, intent) => {
          void reviewActions
            .create(anchorFor(wide), text, intent)
            .then((t) => reviewActions.send(t.id))
          closeComposer()
        }}
        onCancel={closeComposer}
      />
    )
  }

  // The bracket's spine continues through the card's own row — muted at rest,
  // blue while that card is hovered (its spanned lines light up in step).
  const extraClass = (idx: number): string => {
    const items = lineThreads.get(idx)
    if (!items || rangedRows(lines, items).size === 0) return ''
    return ` thread-row-ranged${hover?.idx === idx ? ' thread-row-lit' : ''}`
  }

  const extraFor = (idx: number): ReactNode => {
    const items = lineThreads.get(idx)
    const composer =
      compose !== null && Math.max(compose.at, compose.edge) === idx ? composerFor(compose) : null
    if (!items && !composer) return null
    const spanned = items ? rangedRows(lines, items) : new Set<number>()
    return (
      <>
        {items && reviewActions && (
          // biome-ignore lint/a11y/noStaticElementInteractions: hover-only affordance — the lit range duplicates what the card's head already says in words
          <div
            className="thread-anchor-scope"
            onMouseEnter={spanned.size > 0 ? () => setHover({ idx, rows: spanned }) : undefined}
            onMouseLeave={spanned.size > 0 ? () => setHover(null) : undefined}
          >
            <ThreadList
              threads={originalThreads(items)}
              relatedThreads={relatedThreads}
              actions={reviewActions}
              agentConnected={agentConnected}
              workingOn={workingOn}
              queuedOn={queuedOn}
            />
          </div>
        )}
        {composer}
      </>
    )
  }

  const sinceReview = changedSinceReview && !viewed
  const classes = ['hunk']
  if (sinceReview) classes.push('hunk-since-review')
  if (fresh) classes.push('hunk-fresh')
  if (viewed) classes.push('hunk-viewed')
  if (selected) classes.push('hunk-selected')

  const oldCount = hunk.lines.filter((l) => l.kind !== 'add').length
  const newCount = hunk.lines.filter((l) => l.kind !== 'del').length
  const merged = gapAbove?.merged ?? false
  // Since-review says nothing per hunk — the words live once in the file header;
  // here it is only the bar, named on hover.
  const badges = !sinceReview && changedSinceViewed && (
    <span className="hunk-badge">changed since you read it</span>
  )
  // A fully opened gap reads as continuous code: the band gives up its background,
  // borders and `@@` header, leaving a hairline with just the re-fold control.
  const boundary = (
    <tr
      className={`hunk-boundary${merged ? ' hunk-boundary-merged' : ''}`}
      title={sinceReview ? 'the agent changed this since your last review' : undefined}
    >
      <td colSpan={4}>
        <span className="hunk-boundary-bar">
          {gapAbove && !merged && <GapExpanders gap={gapAbove} />}
          {gapAbove && (merged || gapAbove.expanded) && (
            <FoldButton onCollapse={gapAbove.onCollapse} />
          )}
          {!merged && (
            <span className="hunk-at" title="hunk position in the file">
              @@ −{hunk.oldStart},{oldCount} +{hunk.newStart},{newCount} @@
              {hunk.context !== undefined && <span className="hunk-at-scope"> {hunk.context}</span>}
            </span>
          )}
          {gapAbove?.failed && (
            <span className="hunk-expand-failed" role="status">
              {EXPAND_FAILED}
            </span>
          )}
          {badges}
        </span>
      </td>
    </tr>
  )

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: selecting a hunk is also `J`/`K`
    // biome-ignore lint/a11y/useKeyWithClickEvents: selecting a hunk is also `J`/`K`
    <div className={classes.join(' ')} data-hunk-id={hunk.id} onClick={() => onSelect?.(hunk.id)}>
      {viewMode === 'split' ? (
        <SplitLines
          lines={lines}
          tokens={tokens}
          ranges={ranges}
          extraFor={extraFor}
          extraClass={extraClass}
          onComment={reviewActions ? (idx) => setCompose({ at: idx, edge: idx }) : undefined}
          onRowClick={reviewActions ? setFocusLine : undefined}
          focusRow={focusLine}
          canComment={canComment}
          onGutterDown={onGutterDown}
          onLineEnter={onLineEnter}
          selRows={selRows}
          rangeRows={rangeRows}
          rangeStarts={rangeStarts}
          litRows={litRows}
          shownRows={shownRows}
          onUnfold={onUnfold}
          boundary={boundary}
        />
      ) : (
        <UnifiedLines
          lines={lines}
          tokens={tokens}
          ranges={ranges}
          extraFor={extraFor}
          extraClass={extraClass}
          onComment={reviewActions ? (idx) => setCompose({ at: idx, edge: idx }) : undefined}
          // On a phone the whole line is the target: a tap anywhere on it
          // picks it, as a tap on its number does.
          onRowClick={onGutterTap ?? (reviewActions ? setFocusLine : undefined)}
          focusRow={focusLine}
          canComment={canComment}
          onGutterDown={onGutterDown}
          onLineEnter={onLineEnter}
          selRows={selRows}
          rangeRows={rangeRows}
          rangeStarts={rangeStarts}
          litRows={litRows}
          shownRows={shownRows}
          onUnfold={onUnfold}
          boundary={boundary}
          onGutterTap={onGutterTap}
        />
      )}
      {pick &&
        reviewActions &&
        createPortal(
          <PickBar
            label={`${hunk.path.slice(hunk.path.lastIndexOf('/') + 1)}:${pickLabel(lines, pick)}`}
            count={Math.abs(pick.end - pick.start) + 1}
            onClear={() => setPick(null)}
            onComment={() => {
              setCompose({ at: pick.start, edge: pick.end })
              setPick(null)
            }}
          />,
          document.body,
        )}
      {strayThreads.length > 0 && reviewActions && (
        <ThreadList
          threads={originalThreads(strayThreads)}
          actions={reviewActions}
          agentConnected={agentConnected}
          workingOn={workingOn}
          queuedOn={queuedOn}
        />
      )}
    </div>
  )
}
