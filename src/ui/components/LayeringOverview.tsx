import { useEffect, useMemo, useState } from 'react'
import type { FileChange } from '../../shared/types.js'
import { Icon } from './Icon.js'
import { Menu, MenuItem, MenuSep } from './Menu.js'

/**
 * The reading pane while the agent writes the layers (Settings → Layer a new
 * review). It is a layer page — the same head, summary, controls and file
 * cards, in the same classes — with placeholders where the agent's words go,
 * and the first layer's files arriving card by card, once; then it holds
 * still — a skeleton, not a show. The bar on top says where the agent is and offers the files until the
 * draft lands, which replaces all of this with the real thing.
 *
 * On a pull request the page under the bar is not a skeleton: the Overview is
 * what the reviewer reads while the layers are written, so `bare` leaves the
 * bar alone and the pane draws the Overview beneath it.
 *
 *   queued     the ask waits for the agent's next poll
 *   outlining  the agent has it and is reading the change
 */
export function LayeringOverview({
  files,
  state,
  onStartFiles,
  onTurnOff,
  onAskAgain,
  onStop,
  bare = false,
}: {
  files: readonly FileChange[]
  state: 'queued' | 'outlining'
  /** The bar only, with no skeleton page under it. */
  bare?: boolean
  onStartFiles: () => void
  /** Turn layering at open off for new reviews (Settings → Layer a new
   * review: When I ask), and go to the files; this review's layers still
   * land. Absent when the setting cannot be saved. */
  onTurnOff?: () => void
  /** Send the ask again, for a wait that looks stuck. */
  onAskAgain?: () => void
  /** Stop this review's layers: the wait ends, and a post that comes anyway
   * is refused. */
  onStop?: () => void
}) {
  const pages = useMemo(() => scenePages(files), [files])
  const page = 0
  const shown = pages[page] ?? []
  const count = useArrival(shown.length)
  return (
    <section className="lo" aria-label="Building the layers">
      <div className="lo-bar" data-state={state}>
        {/* Three bars stacking up: the layers being built. Still while the
            ask waits for the agent; building once it is reading. */}
        <span className="lo-stack" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="lo-bar-text" aria-live="polite">
          <span className="lo-bar-title">Building the layers</span>
          <span className="lo-bar-step">
            {state === 'queued' ? 'Waiting for the agent' : 'The agent is reading the change'} ·{' '}
            {files.length} {files.length === 1 ? 'file' : 'files'}
          </span>
        </span>
        <span className="lo-bar-acts">
          {onTurnOff && (
            <button
              type="button"
              className="btn btn-ghost btn-sm lo-bar-off"
              title="Don’t layer new reviews until you ask (Settings → Layer a new review). This one’s layers still arrive; read the files meanwhile."
              onClick={onTurnOff}
            >
              Turn off auto layers
            </button>
          )}
          <button type="button" className="btn btn-sm lo-bar-files" onClick={onStartFiles}>
            Read the files meanwhile
            <Icon name="arrow" size="sm" />
          </button>
          {(onAskAgain || onStop) && (
            <Menu label="More for these layers">
              {(close) => (
                <>
                  {onAskAgain && (
                    <MenuItem
                      title="Send the ask again, if the layers seem stuck"
                      onClick={() => {
                        close()
                        onAskAgain()
                      }}
                    >
                      Ask again
                    </MenuItem>
                  )}
                  {onAskAgain && onStop && <MenuSep />}
                  {onStop && (
                    <MenuItem
                      danger
                      title="No layers for this review; you can still ask for them from the Layers tab"
                      onClick={() => {
                        close()
                        onStop()
                      }}
                    >
                      Stop layering
                    </MenuItem>
                  )}
                </>
              )}
            </Menu>
          )}
        </span>
      </div>
      {!bare && (
        <div className="lo-page" aria-hidden="true">
          <section className="ch-head lo-head" key={page}>
            <div className="ch-head-top">
              <div className="ch-head-kicker">
                Layer {page + 1} of {pages.length}
              </div>
            </div>
            <h2>
              <span
                className="lo-ghost lo-ghost-title"
                style={{ width: `${TITLE_WIDTHS[page % 4]}%` }}
              />
            </h2>
            <div className="ch-head-body">
              <div className="ch-head-about lo-about">
                <span className="lo-ghost" style={{ width: '92%' }} />
                <span className="lo-ghost" style={{ width: '64%' }} />
              </div>
            </div>
            <div className="ch-head-order">
              <span className="lo-ghost lo-ghost-pill" />
              <span className="lo-ghost lo-ghost-pill lo-ghost-pill-short" />
            </div>
          </section>
          {shown.slice(0, count).map((file) => {
            const cut = file.path.lastIndexOf('/')
            const s = fileLines(file)
            return (
              <section key={`${page}:${file.path}`} className="file-section lo-file">
                <div className="file-header">
                  <span className="file-chevron chevron">
                    <Icon name="chev" />
                  </span>
                  <span className="file-path">
                    {cut !== -1 && (
                      <span className="file-dir">
                        <bdi>{file.path.slice(0, cut + 1)}</bdi>
                      </span>
                    )}
                    <span className="file-base">{file.path.slice(cut + 1)}</span>
                  </span>
                  <span className="grow" />
                  <span className="dstat">
                    {s.additions > 0 && <span className="stat-add">+{s.additions}</span>}
                    {s.deletions > 0 && <span className="stat-del">−{s.deletions}</span>}
                  </span>
                </div>
                <div className="lo-file-body">
                  {DIFF_ROWS.map(([key, width, kind]) => (
                    <span key={key} className={`lo-row lo-row-${kind}`}>
                      <span className="lo-ghost" style={{ width: `${width}%` }} />
                    </span>
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}
    </section>
  )
}

/** The placeholder title's width, page by page, in percent. */
const TITLE_WIDTHS = [58, 44, 66, 50]
/** A placeholder diff: key, width in percent, and the kind of line. */
const DIFF_ROWS: readonly [string, number, 'ctx' | 'add' | 'del'][] = [
  ['a', 46, 'ctx'],
  ['b', 62, 'del'],
  ['c', 70, 'add'],
  ['d', 38, 'add'],
  ['e', 52, 'ctx'],
]
/** At most this many files take part; the rest are in the count in the bar. */
const SCENE_FILES = 12
/** Placeholder layers: two to four. */
const MAX_PAGES = 4
/** How long apart the first layer's file cards arrive. */
const STEP_MS = 450

/**
 * The scene's layers: the biggest changes, by folder, so a page reads like a
 * step; with too few folders to fill the pages, the files are dealt evenly.
 * Never an empty page.
 */
export function scenePages(files: readonly FileChange[]): FileChange[][] {
  const picked = [...files].sort((a, b) => size(b) - size(a)).slice(0, SCENE_FILES)
  if (picked.length === 0) return []
  const count = Math.min(MAX_PAGES, Math.max(2, Math.ceil(picked.length / 3)), picked.length)
  const folders = new Map<string, FileChange[]>()
  for (const file of picked) {
    const slash = file.path.lastIndexOf('/')
    const folder = slash === -1 ? '' : file.path.slice(0, slash)
    folders.set(folder, [...(folders.get(folder) ?? []), file])
  }
  if (folders.size >= count) {
    const pages: FileChange[][] = Array.from({ length: count }, () => [])
    ;[...folders.values()].forEach((group, i) => {
      pages[i % count]!.push(...group)
    })
    return pages
  }
  const pages: FileChange[][] = Array.from({ length: count }, () => [])
  picked.forEach((file, i) => {
    pages[i % count]!.push(file)
  })
  return pages
}

/**
 * How many of the first layer's cards have arrived: one a step, once, and
 * then the page holds still — a skeleton, not a show. With reduced motion,
 * they are all there from the start.
 */
function useArrival(total: number): number {
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (reducedMotion()) {
      setCount(total)
      return
    }
    setCount(0)
    let n = 0
    const timer = setInterval(() => {
      n++
      setCount(n)
      if (n >= total) clearInterval(timer)
    }, STEP_MS)
    return () => clearInterval(timer)
  }, [total])
  return count
}

function reducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

function size(file: FileChange): number {
  const s = fileLines(file)
  return s.additions + s.deletions
}

function fileLines(file: FileChange): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind === 'add') additions++
      else if (line.kind === 'del') deletions++
    }
  }
  return { additions, deletions }
}
