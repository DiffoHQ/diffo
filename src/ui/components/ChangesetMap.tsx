import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isTestFile } from '../../shared/fileKinds.js'
import type { ReviewThread } from '../../shared/review.js'
import type { FileChange } from '../../shared/types.js'
import {
  type ChangeTone,
  changeTone,
  folderShares,
  layoutMap,
  lineCounts,
  type MapSize,
  stepByPath,
  stepHue,
} from '../changesetMap.js'
import { isFileViewed } from '../fileMarks.js'
import { fileAnchor } from '../hooks.js'
import type { ResolvedLayer } from '../layers.js'
import { type MapData, useMapData } from '../mapContext.js'
import type { MapColor } from '../mapPref.js'
import type { ThreadItem } from '../threads.js'
import { Icon } from './Icon.js'

const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const fmt = (n: number) => Math.round(n).toLocaleString('en-US')
const pct = (share: number) => {
  const p = share * 100
  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`
}

const TONE_WORD: Record<ChangeTone, string> = {
  added: 'new code',
  grown: 'mostly added',
  reworked: 'reworked',
  shrunk: 'mostly removed',
  removed: 'removed',
  none: 'no line changes',
}

/** How many folder rows the list shows before it folds the rest into one line. */
const FOLDER_ROWS = 8

/** The width the map gets, followed as the rail or the dialog resizes. */
function useWidth(mounted: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const node = ref.current
    if (!mounted || !node) return
    setWidth(node.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => setWidth(node.clientWidth))
    watch.observe(node)
    return () => watch.disconnect()
  }, [mounted])
  return [ref, width] as const
}

/**
 * The file under the reading line of the pane, followed as it scrolls — so the
 * map outlines what you are reading, not only what you last picked. The line
 * sits a little below the pane's top, where the eye is, not at the edge.
 */
function usePaneFile(paths: readonly string[]): string | null {
  const [path, setPath] = useState<string | null>(null)
  useEffect(() => {
    const pane = document.querySelector<HTMLElement>('.reading-pane')
    if (!pane) return
    let frame = 0
    const check = () => {
      frame = 0
      const box = pane.getBoundingClientRect()
      const line = box.top + Math.min(160, box.height * 0.3)
      let hit: string | null = null
      for (const p of paths) {
        const node = document.getElementById(fileAnchor(p))
        if (!node) continue
        const r = node.getBoundingClientRect()
        if (r.top <= line && r.bottom > line) {
          hit = p
          break
        }
      }
      setPath(hit)
    }
    // Cancel-and-reschedule, as the pane's own sweep does: a skipped frame in a
    // background tab must not latch the follower off.
    const onScroll = () => {
      if (frame !== 0) cancelAnimationFrame(frame)
      frame = requestAnimationFrame(check)
    }
    check()
    pane.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      pane.removeEventListener('scroll', onScroll)
      if (frame !== 0) cancelAnimationFrame(frame)
    }
  }, [paths])
  return path
}

export function ChangesetMap({
  files,
  viewed,
  selectedPath,
  changed,
  threads,
  attention,
  layers = [],
  color,
  onColor,
  size,
  onSize,
  onPickFile,
  onPickStep,
  variant = 'large',
}: {
  /** What the map draws: the whole changeset. Read files stay, dimmed — the
   * map is where progress shows. */
  files: FileChange[]
  viewed: ReadonlySet<string>
  /** The file the keyboard is on. The map outlines the file under the pane's
   * reading line as you scroll, and falls back to this one. */
  selectedPath?: string | null
  /** Files the agent moved since your last review. */
  changed: ReadonlySet<string>
  threads?: Map<string, ReviewThread[]>
  attention?: Map<string, ThreadItem[]>
  /** The agent's layers, resolved; empty when it posted none. */
  layers?: readonly ResolvedLayer[]
  color: MapColor
  onColor: (color: MapColor) => void
  size: MapSize
  onSize: (size: MapSize) => void
  onPickFile: (path: string) => void
  /** Open a step in the Layers tab, by its index in `layers`. */
  onPickStep?: (index: number) => void
  /** `card`: the picture alone, in a comment — its color is the card's, and
   * the switches and folders wait behind Open; steps keep their key. `large`: all of it. */
  variant?: 'card' | 'large'
}) {
  const [canvasRef, width] = useWidth(files.length > 0)
  const [hoverStep, setHoverStep] = useState<ResolvedLayer | null>(null)
  const paths = useMemo(() => files.map((f) => f.path), [files])
  const reading = usePaneFile(paths) ?? selectedPath ?? null
  const hasSteps = layers.some((l) => !l.derived)
  const shownColor: MapColor = color === 'steps' && !hasSteps ? 'change' : color

  const card = variant === 'card'
  const height = Math.round(
    card ? Math.min(300, Math.max(150, width * 0.42)) : Math.min(640, Math.max(320, width * 0.56)),
  )
  const layout = useMemo(
    () => (width > 0 ? layoutMap(files, size, width, height) : null),
    [files, size, width, height],
  )
  const shares = useMemo(() => folderShares(files, size), [files, size])
  const steps = useMemo(() => stepByPath(layers), [layers])

  const totals = useMemo(() => {
    let additions = 0
    let deletions = 0
    let tests = 0
    let all = 0
    for (const file of files) {
      const c = lineCounts(file)
      additions += c.additions
      deletions += c.deletions
      all += c.additions + c.deletions
      if (isTestFile(file.path)) tests += c.additions + c.deletions
    }
    return { additions, deletions, tests, all }
  }, [files])

  if (files.length === 0) {
    return <div className="rail-empty">no files to map</div>
  }

  const stepOf = (path: string) => steps.get(path)
  const needsYou = (path: string) =>
    (attention?.get(path) ?? []).filter((i) => i.turn === 'yours').length

  const tileClass = (file: FileChange) => {
    const read = isFileViewed(file, viewed)
    const cls = ['cmap-tile']
    if (shownColor === 'change') cls.push(`cmap-tone-${changeTone(file)}`)
    else if (shownColor === 'review') {
      cls.push(
        needsYou(file.path) > 0
          ? 'cmap-rv-you'
          : changed.has(file.path)
            ? 'cmap-rv-since'
            : read
              ? 'cmap-rv-read'
              : 'cmap-rv-unread',
      )
    } else {
      const hue = stepHue(stepOf(file.path))
      cls.push(hue === null ? 'cmap-step-none' : `cmap-step-${hue}`)
    }
    if (read && shownColor !== 'review') cls.push('cmap-read')
    if (isTestFile(file.path)) cls.push('cmap-test')
    if (hoverStep && stepOf(file.path) !== hoverStep) cls.push('cmap-faded')
    return cls.join(' ')
  }

  const tipFor = (file: FileChange, weight: number) => {
    const c = lineCounts(file)
    const bits = [file.path]
    const counts = [
      c.additions > 0 ? `+${c.additions}` : '',
      c.deletions > 0 ? `−${c.deletions}` : '',
    ]
      .filter(Boolean)
      .join(' ')
    if (counts) bits.push(counts)
    if (layout && layout.total > 0) bits.push(`${pct(weight / layout.total)} of the change`)
    bits.push(file.status === 'added' ? 'new file' : TONE_WORD[changeTone(file)])
    const step = stepOf(file.path)
    if (step && step.number !== null) bits.push(`step ${step.number}: ${step.title}`)
    const n = threads?.get(file.path)?.length ?? 0
    if (n > 0) bits.push(`${n} thread${n === 1 ? '' : 's'}`)
    if (changed.has(file.path)) bits.push('changed since your review')
    if (isFileViewed(file, viewed)) bits.push('read')
    return bits.join(' · ')
  }

  const top = shares[0]
  const second = shares[1]
  const folderName = (path: string) => (path === '' ? 'the top level' : `${path}/`)

  // The step a folder is mostly about, for its row on the list.
  const folderStep = (group: (typeof shares)[number]) => {
    const tally = new Map<ResolvedLayer, number>()
    for (const file of group.files) {
      const step = stepOf(file.path)
      if (step && step.number !== null) tally.set(step, (tally.get(step) ?? 0) + 1)
    }
    let best: ResolvedLayer | undefined
    let most = 0
    for (const [step, n] of tally) {
      if (n > most) {
        best = step
        most = n
      }
    }
    return best
  }

  const pickFolder = (group: (typeof shares)[number]) => {
    const unread = group.files.find((f) => !isFileViewed(f, viewed))
    onPickFile((unread ?? group.files[0]!).path)
  }

  const colorChoices: { id: MapColor; label: string; tip: string }[] = [
    {
      id: 'change',
      label: 'Change',
      tip: 'Color by how each file changed: new, reworked or removed',
    },
    {
      id: 'review',
      label: 'Review',
      tip: 'Color by where you are: read, changed since your review, waiting on you',
    },
    ...(hasSteps
      ? [
          {
            id: 'steps' as const,
            label: 'Steps',
            tip: 'Color by the agent’s layers: which step each file reads in',
          },
        ]
      : []),
  ]

  const seg = <T extends string>(
    label: string,
    value: T,
    choices: readonly { id: T; label: string; tip: string }[],
    onPick: (id: T) => void,
  ) => (
    <span className="cmap-ctl">
      {label}
      <span className="src-seg src-seg-rail cmap-seg" role="radiogroup" aria-label={label}>
        {choices.map((c) => (
          // biome-ignore lint/a11y/useSemanticElements: styled chips; a native radio cannot carry this treatment
          <button
            key={c.id}
            type="button"
            role="radio"
            className="src-chip"
            aria-checked={value === c.id}
            data-tip={c.tip}
            onClick={() => onPick(c.id)}
          >
            {c.label}
          </button>
        ))}
      </span>
    </span>
  )

  return (
    <div className={`cmap${card ? ' cmap-in-card' : ' cmap-large'}`}>
      <div className="cmap-head">
        {top && (
          <p className="cmap-sum">
            <b>{pct(top.share)}</b> of the change is in{' '}
            <span className="cmap-path">{folderName(top.path)}</span>
            {second && (
              <>
                , then <span className="cmap-path">{folderName(second.path)}</span> (
                {pct(second.share)})
              </>
            )}
            .
            {totals.all > 0 && totals.tests > 0 && (
              <> Tests are {pct(totals.tests / totals.all)} of the lines.</>
            )}
          </p>
        )}
      </div>

      <div ref={canvasRef} className="cmap-canvas" style={{ height }}>
        {layout?.folders.map((folder) => (
          <div
            key={`d:${folder.path}`}
            className={`cmap-folder${folder.depth % 2 === 1 ? ' cmap-folder-odd' : ''}`}
            style={boxStyle(folder.rect)}
            title={`${folder.path}/ · ${pct(folder.weight / layout.total)} of the change`}
          >
            {folder.labelled && (
              <span className="cmap-folder-name">
                <Icon name="folder" size="xs" />
                <span className="cmap-folder-path">{folder.name}/</span>
                <span className="cmap-folder-n">{pct(folder.weight / layout.total)}</span>
              </span>
            )}
          </div>
        ))}
        {layout?.tiles.map(({ file, rect, weight }) => {
          const named = rect.w >= 40 && rect.h >= 18
          // Too narrow to name across, tall enough to name down its side.
          const upright = !named && rect.w >= 14 && rect.h >= 48
          const counted = rect.w >= 64 && rect.h >= 34
          const c = counted ? lineCounts(file) : null
          const n = threads?.get(file.path)?.length ?? 0
          const you = needsYou(file.path)
          const tip = tipFor(file, weight)
          return (
            <button
              key={file.path}
              type="button"
              className={`${tileClass(file)}${upright ? ' cmap-tile-upright' : ''}`}
              style={boxStyle(rect)}
              aria-current={reading === file.path ? 'true' : undefined}
              aria-label={tip}
              data-tip={tip}
              data-path={file.path}
              onClick={() => onPickFile(file.path)}
            >
              {(named || upright) && <span className="cmap-name">{basename(file.path)}</span>}
              {c && (
                <span className="cmap-cnt">
                  {c.additions > 0 && <span className="cmap-add">+{fmt(c.additions)}</span>}
                  {c.deletions > 0 && <span className="cmap-del">−{fmt(c.deletions)}</span>}
                </span>
              )}
              {changed.has(file.path) && rect.w >= 12 && rect.h >= 12 && (
                <span className="cmap-since" aria-hidden="true" />
              )}
              {n > 0 && rect.w >= 34 && rect.h >= 30 && (
                <span className={`cmap-threads${you > 0 ? ' cmap-threads-you' : ''}`}>
                  <Icon name="chat" size="xs" />
                  {n}
                </span>
              )}
            </button>
          )
        })}
      </div>

      <div className="cmap-legend">
        {shownColor === 'change' && (
          <span className="cmap-key">
            new
            <span className="cmap-ramp" aria-hidden="true">
              <i className="cmap-tone-added" />
              <i className="cmap-tone-grown" />
              <i className="cmap-tone-reworked" />
              <i className="cmap-tone-shrunk" />
              <i className="cmap-tone-removed" />
            </span>
            removed
          </span>
        )}
        {shownColor === 'review' && (
          <>
            <span className="cmap-key">
              <i className="cmap-sw cmap-rv-unread" />
              unread
            </span>
            <span className="cmap-key">
              <i className="cmap-sw cmap-rv-read" />
              read
            </span>
            <span className="cmap-key">
              <i className="cmap-sw cmap-rv-since" />
              changed since review
            </span>
            <span className="cmap-key">
              <i className="cmap-sw cmap-rv-you" />
              needs you
            </span>
          </>
        )}
        {totals.tests > 0 && (
          <span className="cmap-key">
            <i className="cmap-sw cmap-test" />
            test
          </span>
        )}
      </div>

      {!card && (
        <div className="cmap-controls">
          {seg('Color', shownColor, colorChoices, onColor)}
          {seg('Size', size, SIZE_CHOICES, onSize)}
        </div>
      )}

      {shownColor === 'steps' && (
        <div className="cmap-steps">
          {layers.map((layer, i) =>
            layer.derived || layer.files.length === 0 ? null : (
              <button
                key={layer.id ?? `step-${i}`}
                type="button"
                className="cmap-step"
                onMouseEnter={() => setHoverStep(layer)}
                onMouseLeave={() => setHoverStep(null)}
                onFocus={() => setHoverStep(layer)}
                onBlur={() => setHoverStep(null)}
                onClick={() => onPickStep?.(i)}
                data-tip="Open this step"
              >
                <i className={`cmap-sw cmap-step-${stepHue(layer) ?? 'none'}`} />
                <span className="cmap-step-n">{layer.number}</span>
                <span className="cmap-step-title">{layer.title}</span>
              </button>
            ),
          )}
        </div>
      )}

      {!card && (
        <div className="cmap-folders">
          <div className="cmap-folders-head">
            <span>By folder</span>
            <span className="cmap-totals">
              {totals.additions > 0 && <span className="cmap-add">+{fmt(totals.additions)}</span>}
              {totals.deletions > 0 && <span className="cmap-del">−{fmt(totals.deletions)}</span>}
            </span>
          </div>
          {shares.slice(0, FOLDER_ROWS).map((group) => {
            const read = group.files.filter((f) => isFileViewed(f, viewed)).length
            const step = shownColor === 'steps' ? folderStep(group) : undefined
            const max = shares[0]!.share
            return (
              <button
                key={group.path}
                type="button"
                className="cmap-frow"
                onClick={() => pickFolder(group)}
                title={`${folderName(group.path)} · ${group.files.length} file${group.files.length === 1 ? '' : 's'} · ${read} read`}
              >
                <span className="cmap-frow-path">
                  {step && <i className={`cmap-sw cmap-step-${stepHue(step) ?? 'none'}`} />}
                  {group.path === '' ? '(top level)' : `${group.path}/`}
                </span>
                <span className="cmap-frow-pct">{pct(group.share)}</span>
                <span className="cmap-bar" aria-hidden="true">
                  <span
                    className="cmap-bar-fill"
                    style={{ width: `${(group.share / max) * 100}%` }}
                  >
                    <span
                      className="cmap-bar-read"
                      style={{ width: `${(read / group.files.length) * 100}%` }}
                    />
                  </span>
                </span>
              </button>
            )
          })}
          {shares.length > FOLDER_ROWS && (
            <div className="cmap-more">
              {shares.length - FOLDER_ROWS} more folder
              {shares.length - FOLDER_ROWS === 1 ? '' : 's'}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const SIZE_CHOICES: readonly { id: MapSize; label: string; tip: string }[] = [
  { id: 'lines', label: 'Lines', tip: 'Every changed line counts' },
  {
    id: 'code',
    label: 'Code',
    tip: 'Logic counts most: blank lines drop out, styles, docs and data count a quarter, lockfiles almost nothing',
  },
]

/**
 * A ```changeset-map fence, drawn: the map as a card in a comment, in the same
 * chrome an artifact card wears, with Open to the large map. Diffo draws it
 * from the live review, so the agent writes one line and the picture is never
 * stale. Outside a review it draws nothing, and the fence stays code.
 */
export function MapCard({ color, data }: { color?: MapColor | undefined; data?: MapData }) {
  const context = useMapData()
  const map = data ?? context
  if (!map || map.files.length === 0) return null
  const open = () => map.onOpen(color)
  return (
    <div className="artifact-card cmap-card">
      <div className="artifact-head">
        <span className="artifact-title">Changeset map</span>
        <span className="artifact-tag">drawn by Diffo</span>
        <button
          type="button"
          className="artifact-open"
          aria-label="Open the changeset map large"
          onClick={open}
        >
          <Icon name="expand" size="sm" />
          <span>Open</span>
        </button>
      </div>
      <div className="cmap-card-body">
        <ChangesetMap
          files={map.files}
          viewed={map.viewed}
          selectedPath={map.selectedPath}
          changed={map.changed}
          threads={map.threads}
          attention={map.attention}
          layers={map.layers}
          color={color ?? map.color}
          onColor={map.onColor}
          size={map.size}
          onSize={map.onSize}
          onPickFile={map.onPickFile}
          onPickStep={map.onPickStep}
          variant="card"
        />
      </div>
    </div>
  )
}

function boxStyle(r: { x: number; y: number; w: number; h: number }): CSSProperties {
  // Whole pixels, edge by edge, so neighbours meet without a hairline seam.
  const left = Math.round(r.x)
  const top = Math.round(r.y)
  return {
    left,
    top,
    width: Math.max(0, Math.round(r.x + r.w) - left),
    height: Math.max(0, Math.round(r.y + r.h) - top),
  }
}
