import { type ReactNode, useEffect, useRef, useState } from 'react'
import { type HunkAnchor, indexOfSideLine } from '../../shared/anchors.js'
import type { PatchViewResult } from '../../shared/patch-view.js'
import type { ReviewThread } from '../../shared/review.js'
import type { FileChange } from '../../shared/types.js'
import {
  EXPAND_STEP,
  fileGaps,
  type Gap,
  type GapExpansion,
  gapRemaining,
  gapSize,
  materializeGap,
  NO_EXPANSION,
} from '../gaps.js'
import { patchCommentCoordinates, relatedSourceLine } from '../patchComments.js'
import { GapBand, type GapControls, HunkCard } from './HunkCard.js'
import { Icon } from './Icon.js'
import type { ReviewComments, ViewMode } from './ReadingPane.js'
import { ThreadList } from './Threads.js'

export function PatchView({
  file,
  jumpTarget,
  onReveal,
  children,
}: {
  file: FileChange
  jumpTarget: string | undefined
  onReveal: () => void
  children: (button: ReactNode, preview: PatchViewResult | undefined) => ReactNode
}) {
  const [result, setResult] = useState<PatchViewResult>()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(false)
  const [previousJump, setPreviousJump] = useState(jumpTarget)
  // A jump to a raw hunk or comment needs the original file diff mounted.
  if (previousJump !== jumpTarget) {
    setPreviousJump(jumpTarget)
    if (jumpTarget) setOpen(false)
  }
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function toggle() {
    if (result) {
      setOpen(!open)
      return
    }
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    try {
      const query = new URLSearchParams({ path: file.path })
      if (file.oldPath?.endsWith('.patch')) query.set('oldPath', file.oldPath)
      if (file.rev) query.set('rev', file.rev)
      const response = await fetch(`/api/patch-view?${query}`, { signal: controller.signal })
      if (!response.ok) {
        const { error } = (await response.json()) as { error?: string }
        throw new Error(error ?? 'Could not resolve the patch source')
      }
      const preview = (await response.json()) as PatchViewResult
      if (!controller.signal.aborted) {
        setResult(preview)
        setOpen(true)
      }
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(failure instanceof Error ? failure.message : 'Could not resolve the patch source')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
      request.current = null
    }
  }

  const tip = error
    ? `Patch View couldn’t open this file. ${error}`
    : open
      ? 'Show the original patch diff'
      : 'Compare the source with each side’s patch applied'
  return children(
    <button
      type="button"
      className="file-preview-btn patch-view-btn"
      aria-pressed={open}
      aria-disabled={error ? true : undefined}
      aria-busy={loading}
      data-tip={tip}
      aria-label={error ? tip : 'Patch View'}
      onClick={(event) => {
        event.stopPropagation()
        if (error || request.current) return
        if (!open) onReveal()
        void toggle()
      }}
    >
      <Icon name={open ? 'fold' : 'unfold'} size="sm" />
      {loading ? 'Loading patch…' : 'Patch View'}
    </button>,
    open ? result : undefined,
  )
}

export function PatchedSource({
  result,
  rawFile,
  viewMode,
  comments,
}: {
  result: PatchViewResult
  rawFile: FileChange
  viewMode: ViewMode
  comments?: ReviewComments
}) {
  const [expanded, setExpanded] = useState<Map<string, GapExpansion>>(() => new Map())
  const { file, headLines } = result
  const gaps = fileGaps(file)
  const tail = gaps.find((gap) => gap.below === null)
  const coordinates = patchCommentCoordinates(rawFile, result.origins)
  const threads = rawFile.hunks.flatMap((hunk) => comments?.partition.byHunk.get(hunk.id) ?? [])
  const relatedThreads = new Set<string>()
  const ranges = threads.flatMap((thread) => {
    if (thread.anchor.kind !== 'hunk') return []
    const range = coordinates.sourceRange(thread.anchor)
    if (range) return [{ thread, range }]
    const { side, line, hunkId } = thread.anchor
    if (thread.anchor.endLine !== undefined) return []
    const hunk = rawFile.hunks.find((hunk) => hunk.id === hunkId)
    const row = hunk?.lines[indexOfSideLine(hunk.lines, side, line)]
    if (!row || !/^(diff --git |index |--- |\+\+\+ |@@ )/.test(row.text)) return []
    const related = relatedSourceLine(file, thread.messages[0]?.text ?? '')
    if (related === undefined) return []
    relatedThreads.add(thread.id)
    return [{ thread, range: { side: 'new' as const, line: related, endLine: undefined } }]
  })
  const threadExpansion = new Map<string, GapExpansion>()
  for (const { range } of ranges) {
    for (const line of [range.line, range.endLine]) {
      if (line === undefined) continue
      const sourceLine = (gap: Gap) => (range.side === 'new' ? line : line + gap.offset)
      const gap = gaps.find(
        (gap) => gap.startNewNo <= sourceLine(gap) && sourceLine(gap) <= gap.endNewNo,
      )
      if (!gap) continue
      const current = threadExpansion.get(gap.key) ?? NO_EXPANSION
      const fromTop = sourceLine(gap) - gap.startNewNo + 1
      const fromBottom = gap.endNewNo - sourceLine(gap) + 1
      threadExpansion.set(
        gap.key,
        gap.below === null || (gap.above !== null && fromTop <= fromBottom)
          ? { ...current, fromTop: Math.max(current.fromTop, fromTop) }
          : { ...current, fromBottom: Math.max(current.fromBottom, fromBottom) },
      )
    }
  }
  const expansionFor = (gap: Gap) =>
    expanded.get(gap.key) ?? threadExpansion.get(gap.key) ?? NO_EXPANSION

  function controls(gap: Gap): GapControls {
    const current = expansionFor(gap)
    const remaining = gapRemaining(gap, current)
    const update = (next: GapExpansion) =>
      setExpanded((previous) => new Map(previous).set(gap.key, next))
    return {
      remaining,
      canUp: gap.below !== null,
      canDown: gap.above !== null,
      expanded: current !== NO_EXPANSION,
      merged: remaining === 0,
      failed: false,
      onUp: () => update({ ...current, fromBottom: current.fromBottom + EXPAND_STEP }),
      onDown: () => update({ ...current, fromTop: current.fromTop + EXPAND_STEP }),
      onAll: () => update({ fromTop: gapSize(gap), fromBottom: 0 }),
      onCollapse: () => update(NO_EXPANSION),
    }
  }

  const hunks = file.hunks.map((hunk, index) => {
    const above = gaps.find((gap) => gap.below === index)
    const below = gaps.find((gap) => gap.above === index)
    const linesAbove = above && materializeGap(headLines, above, expansionFor(above)).bottom
    const linesBelow = below && materializeGap(headLines, below, expansionFor(below)).top
    return {
      hunk,
      above,
      linesAbove,
      linesBelow,
      lines: [...(linesAbove ?? []), ...hunk.lines, ...(linesBelow ?? [])],
      threads: [] as ReviewThread[],
    }
  })
  const placements = new Map<string, HunkAnchor>()
  for (const { thread, range } of ranges) {
    const hunkAt = (line: number | undefined) =>
      line === undefined
        ? undefined
        : hunks.find(({ lines }) => indexOfSideLine(lines, range.side, line) !== -1)
    const startHunk = hunkAt(range.line)
    const endHunk = hunkAt(range.endLine)
    const owner = endHunk ?? startHunk
    if (!owner) continue
    placements.set(thread.id, {
      kind: 'hunk',
      hunkId: owner.hunk.id,
      path: file.path,
      side: range.side,
      line: startHunk === owner ? range.line : range.endLine!,
      endLine: endHunk === startHunk ? range.endLine : undefined,
    })
    owner.threads.push(thread)
  }
  const unmapped = threads.filter((thread) => !placements.has(thread.id))

  return (
    <section className="patch-view-source" aria-label={`Patched source for ${file.path}`}>
      {file.hunks.length === 0 && (
        <div className="file-stub">This patch does not change the resulting source.</div>
      )}
      {hunks.map(({ hunk, above, linesAbove, linesBelow, threads }) => (
        <HunkCard
          key={hunk.id}
          hunk={hunk}
          viewMode={viewMode}
          linesAbove={linesAbove}
          linesBelow={linesBelow}
          gapAbove={above ? controls(above) : null}
          threads={threads}
          relatedThreads={relatedThreads}
          reviewActions={comments?.actions}
          agentConnected={comments?.agentConnected}
          workingOn={comments?.workingOn}
          queuedOn={comments?.queuedOn}
          commentMapping={{
            rangeFor: coordinates.commentRange,
            placements,
          }}
        />
      ))}
      {tail && <GapBand gap={controls(tail)} />}
      {comments && unmapped.length > 0 && (
        <div className="file-threads">
          <div className="file-stub">Threads on the original patch</div>
          <ThreadList
            threads={unmapped}
            actions={comments.actions}
            agentConnected={comments.agentConnected}
            workingOn={comments.workingOn}
            queuedOn={comments.queuedOn}
            showContext
          />
        </div>
      )}
    </section>
  )
}
