import {
  type CSSProperties,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { anchorSpan, type ReviewThread, type ThreadIntent } from '../../shared/review.js'
import type { FileChange } from '../../shared/types.js'
import { blockRange, type LineRange } from '../blockRange.js'
import {
  ancestors,
  buildTree,
  changedDirs,
  currentOf,
  type ExplorerState,
  type ExploreTarget,
  filterPaths,
  placeLabel,
  type TreeDir,
  tabKey,
} from '../explorer.js'
import { languageName } from '../fileIcons.js'
import { type LineTokens, symbolRuns, tokenizeInSlices } from '../highlight.js'
import { useDarkMode } from '../hooks.js'
import { isTypingTarget } from '../keyboard.js'
import { inDiff, splitPath, useRepoFile, useRepoFiles } from '../symbols.js'
import { CommentBox } from './CommentBox.js'
import { FileIcon } from './FileIcon.js'
import { Icon } from './Icon.js'
import { holdEscape } from './Modal.js'
import type { JumpTarget } from './SymbolHover.js'
import { type ReviewActions, ThreadList } from './Threads.js'

/** What the explorer needs to hold conversations: the threads on code outside
 * the change, and the review's thread actions. */
export interface ExplorerComments {
  threads: readonly ReviewThread[]
  actions: ReviewActions
  agentConnected?: boolean
  workingOn?: ReadonlySet<string>
  queuedOn?: ReadonlyMap<string, number>
}

/** Past this many lines a file is shown plain. Below it the file is coloured a
 * slice at a time, so even a long one never holds the page. */
const HIGHLIGHT_LINES = 50_000
/** …or past this many characters in all, or in one line. */
const HIGHLIGHT_CHARS = 4_000_000
const HIGHLIGHT_LINE_CHARS = 2_000
/** Rows Go to file lists. */
const GOTO_LIMIT = 60

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
const MOD = isMac ? '⌘' : 'Ctrl+'

/**
 * The file explorer: the whole repository, read-only, over the review — laid out
 * the way an IDE is, because that is where a reviewer's hands already know their
 * way: the project tree, the open files as tabs, a breadcrumb of where you are,
 * the code with its gutter and indent guides, a status bar, and Go to file (⌘P).
 *
 * It opens wherever it was sent — a definition (its whole implementation lit), a
 * usage, a link — or bare from the header. A name in it is a link: click it and
 * the explorer goes to its definition, so a call can be followed down three
 * files; Back (⌥←) returns the way the reviewer came.
 */
export function Explorer({
  files,
  state,
  searching,
  onSearching,
  onOpen,
  onBack,
  onForward,
  onCloseTab,
  onClose,
  onOpenInDiff,
  comments,
}: {
  files: readonly FileChange[]
  state: ExplorerState
  /** Go to file is open over it. */
  searching: boolean
  onSearching: (open: boolean) => void
  /** Show a place: a `jump` is remembered for Back, a `switch` is not. */
  onOpen: (target: ExploreTarget, how: 'jump' | 'switch') => void
  onBack: () => void
  onForward: () => void
  onCloseTab: (key: string) => void
  onClose: () => void
  /** Leave for the diff, at a line it shows. */
  onOpenInDiff: (target: JumpTarget) => void
  /** Absent: the explorer only reads (no review to comment into). */
  comments?: ExplorerComments
}) {
  const { tabs } = state
  const current = currentOf(state)
  const changed = useMemo(() => new Set(files.map((f) => f.path)), [files])
  const repo = useRepoFiles(true)
  const setSearching = onSearching
  /** A folder or file the breadcrumb asked the tree to show. */
  const [reveal, setReveal] = useState<{ path: string; n: number } | null>(null)

  const panel = useRef<HTMLDivElement>(null)
  const downOnScrim = useRef(false)
  // Focus moves into the explorer, so keys typed now are the explorer's — not a
  // hidden comment box's behind it — and goes back where it was on close.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null
    panel.current?.focus({ preventScroll: true })
    return () => before?.focus({ preventScroll: true })
  }, [])
  const keys = useRef({
    onClose,
    onBack,
    onForward,
    search: () => setSearching(true),
    unsearch: () => setSearching(false),
  })
  keys.current = {
    onClose,
    onBack,
    onForward,
    search: () => setSearching(true),
    unsearch: () => setSearching(false),
  }
  const searchingNow = useRef(searching)
  searchingNow.current = searching
  useEffect(() => {
    const layer = holdEscape('explorer')
    const onKey = (e: KeyboardEvent) => {
      if (!layer.isTop()) return
      const mod = e.metaKey || e.ctrlKey
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        e.stopPropagation()
        keys.current.search()
        return
      }
      if (e.key === 'Escape') {
        // One layer per Escape: Go to file first — it can open together with
        // the explorer (⌘P from the review), so it cannot hold its own place on
        // the Escape stack — then the explorer. A comment being written takes
        // its own Escape.
        if (searchingNow.current) {
          e.stopPropagation()
          keys.current.unsearch()
          return
        }
        if (isTypingTarget(e.target)) return
        e.stopPropagation()
        keys.current.onClose()
        return
      }
      if (!e.altKey || mod || isTypingTarget(e.target)) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'ArrowLeft') keys.current.onBack()
        else keys.current.onForward()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      layer.release()
    }
  }, [])

  const canJump =
    current !== null &&
    current.line !== null &&
    inDiff(files, current.path, current.side, current.line)
  const backTo = state.back.at(-1)
  const forwardTo = state.forward.at(-1)
  const openPath = (path: string, how: 'jump' | 'switch') =>
    onOpen(
      tabs.find((t) => t.path === path && t.side === 'head' && t.rev === null) ?? {
        path,
        side: 'head',
        rev: null,
        line: null,
        definition: null,
      },
      how,
    )

  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: the scrim; Escape is the keyboard way out
    // biome-ignore lint/a11y/useKeyWithClickEvents: the scrim; Escape is the keyboard way out
    <div
      className="ex-scrim"
      // Only a press that starts on the scrim closes: a text selection dragged
      // out of the code and released there must not throw the explorer away.
      onMouseDown={(e) => {
        downOnScrim.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (downOnScrim.current && e.target === e.currentTarget) onClose()
      }}
    >
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: only stops the scrim's click */}
      <div
        ref={panel}
        className="ex"
        role="dialog"
        aria-modal="true"
        aria-label="File explorer"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ex-toolbar">
          <button
            type="button"
            className="ex-icon-btn"
            aria-label={backTo ? `Back to ${placeLabel(backTo)}` : 'Back'}
            data-tip={backTo ? `Back to ${placeLabel(backTo)} (⌥←)` : 'Nothing to go back to'}
            disabled={!backTo}
            onClick={onBack}
          >
            <Icon name="arrow" size="sm" className="ex-flip" />
          </button>
          <button
            type="button"
            className="ex-icon-btn"
            aria-label={forwardTo ? `Forward to ${placeLabel(forwardTo)}` : 'Forward'}
            data-tip={
              forwardTo ? `Forward to ${placeLabel(forwardTo)} (⌥→)` : 'Nothing to go forward to'
            }
            disabled={!forwardTo}
            onClick={onForward}
          >
            <Icon name="arrow" size="sm" />
          </button>
          <span className="ex-toolbar-sep" />
          <Icon name="folder" size="sm" className="ex-title-icon" />
          <span className="ex-title">File explorer</span>
          <span className="ex-spacer" />
          <button type="button" className="ex-search-btn" onClick={() => setSearching(true)}>
            <Icon name="search" size="sm" />
            <span>Go to file</span>
            <span className="kbd">{MOD}P</span>
          </button>
          <span className="ex-spacer" />
          {canJump && current?.line != null && (
            <button
              type="button"
              className="ex-jump"
              onClick={() =>
                onOpenInDiff({ path: current.path, side: current.side, line: current.line! })
              }
            >
              Open in diff
              <Icon name="arrow" size="xs" />
            </button>
          )}
          <button
            type="button"
            className="ex-icon-btn"
            aria-label="Close"
            data-tip="Close (esc)"
            onClick={onClose}
          >
            <Icon name="x" size="sm" />
          </button>
        </div>
        <div className="ex-body">
          <aside className="ex-project" aria-label="Project">
            <div className="ex-pane-title">Project</div>
            <RepoTree
              paths={repo.data?.files ?? null}
              failed={repo.status === 'error'}
              current={current?.path ?? null}
              changed={changed}
              reveal={reveal}
              onOpen={(path) => openPath(path, 'switch')}
            />
          </aside>
          <div className="ex-editor">
            {tabs.length > 0 && (
              <Tabs
                tabs={tabs}
                current={current}
                changed={changed}
                onOpen={(t) => onOpen(t, 'switch')}
                onClose={onCloseTab}
              />
            )}
            {current ? (
              <FileView
                key={tabKey(current)}
                target={current}
                changed={changed.has(current.path)}
                onReveal={(path) => setReveal((r) => ({ path, n: (r?.n ?? 0) + 1 }))}
                comments={comments}
                inDiffLine={(n) =>
                  current.side === 'head' &&
                  current.rev === null &&
                  inDiff(files, current.path, 'head', n)
                }
              />
            ) : (
              <div className="ex-empty">
                <Icon name="folder" size="lg" />
                <p>Pick a file to read it — any file in the repository, changed or not.</p>
                <p className="ex-empty-tip">
                  <span className="kbd">{MOD}P</span> finds a file by name. In the diff, hover a
                  name and open its definition, or <span className="kbd">⌘</span>-click it.
                </p>
              </div>
            )}
          </div>
        </div>
        {searching && (
          <GoToFile
            paths={repo.data?.files ?? null}
            recent={tabs.map((t) => t.path)}
            changed={changed}
            onPick={(path) => {
              setSearching(false)
              openPath(path, 'jump')
            }}
            onClose={() => setSearching(false)}
          />
        )}
      </div>
    </div>,
    document.body,
  )
}

/* ---------- go to file ---------- */

/**
 * Find any file by a few letters of its name or path — an IDE's Go to File.
 * With nothing typed it offers the files already open, then the ones under review.
 */
function GoToFile({
  paths,
  recent,
  changed,
  onPick,
  onClose,
}: {
  paths: readonly string[] | null
  recent: readonly string[]
  changed: ReadonlySet<string>
  onPick: (path: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const shown = useMemo(() => {
    if (query.trim()) return paths ? filterPaths(paths, query, GOTO_LIMIT) : []
    const seen = new Set<string>()
    const out: string[] = []
    for (const p of [...recent].reverse().concat([...changed])) {
      if (!seen.has(p)) {
        seen.add(p)
        out.push(p)
      }
    }
    return out.slice(0, GOTO_LIMIT)
  }, [paths, query, recent, changed])
  const active = Math.min(at, Math.max(shown.length - 1, 0))

  // Its Escape is the explorer's to route (see the explorer's key handler).
  useEffect(() => {
    list.current?.querySelector(`#goto-${active}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [active])

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a click outside the box closes it; Escape is the keyboard way
    // biome-ignore lint/a11y/useKeyWithClickEvents: a click outside the box closes it; Escape is the keyboard way
    <div className="ex-goto-scrim" onClick={onClose}>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: only stops the scrim's click */}
      <div
        className="ex-goto"
        role="dialog"
        aria-label="Go to file"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ex-goto-field">
          <Icon name="search" size="md" />
          <input
            // biome-ignore lint/a11y/noAutofocus: Go to file exists to be typed into the moment it opens
            autoFocus
            className="ex-goto-input"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="goto-list"
            aria-activedescendant={shown[active] ? `goto-${active}` : undefined}
            placeholder="Go to file — type part of its name or path"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setAt(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setAt(Math.min(active + 1, shown.length - 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setAt(Math.max(active - 1, 0))
              } else if (e.key === 'Enter' && shown[active]) {
                e.preventDefault()
                onPick(shown[active]!)
              }
            }}
          />
          <span className="kbd">esc</span>
        </div>
        <div className="ex-goto-list" id="goto-list" role="listbox" ref={list}>
          {!query.trim() && shown.length > 0 && (
            <div className="ex-goto-group">Open and changed files</div>
          )}
          {query.trim() && !paths && <div className="ex-goto-none">Listing files…</div>}
          {query.trim() && paths && shown.length === 0 && (
            <div className="ex-goto-none">No file matches “{query}”.</div>
          )}
          {shown.map((path, i) => {
            const { name, dir } = splitPath(path)
            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the input holds focus and handles the keys
              <div
                key={path}
                id={`goto-${i}`}
                role="option"
                tabIndex={-1}
                aria-selected={i === active}
                className={`ex-goto-row${changed.has(path) ? ' ex-goto-changed' : ''}`}
                onMouseMove={() => setAt(i)}
                onClick={() => onPick(path)}
              >
                <FileIcon path={path} />
                <span className="ex-goto-name">{name}</span>
                {dir && <span className="ex-goto-dir">{dir}</span>}
                {changed.has(path) && <span className="ex-goto-tag">in review</span>}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/* ---------- tabs ---------- */

function Tabs({
  tabs,
  current,
  changed,
  onOpen,
  onClose,
}: {
  tabs: readonly ExploreTarget[]
  current: ExploreTarget | null
  changed: ReadonlySet<string>
  onOpen: (target: ExploreTarget) => void
  onClose: (key: string) => void
}) {
  const strip = useRef<HTMLDivElement>(null)
  const active = current ? tabKey(current) : null
  // The active tab is always in view, however many are open.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the active tab moving is what scrolls the strip
  useLayoutEffect(() => {
    strip.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [active])
  return (
    <div className="ex-tabs" role="tablist" aria-label="Open files" ref={strip}>
      {tabs.map((tab) => {
        const key = tabKey(tab)
        const on = key === active
        const { name } = splitPath(tab.path)
        return (
          <div key={key} className={`ex-tab${on ? ' ex-tab-on' : ''}`}>
            <button
              type="button"
              role="tab"
              aria-selected={on}
              className="ex-tab-main"
              title={tab.path}
              onClick={() => onOpen(tab)}
              onAuxClick={(e) => {
                if (e.button === 1) onClose(key)
              }}
            >
              <FileIcon path={tab.path} />
              <span className={changed.has(tab.path) ? 'ex-tab-changed' : undefined}>{name}</span>
              {tab.side === 'base' && <span className="ex-tab-side">before</span>}
            </button>
            <button
              type="button"
              className="ex-tab-close"
              aria-label={`Close ${name}`}
              onClick={() => onClose(key)}
            >
              <Icon name="x" size="xs" />
            </button>
          </div>
        )
      })}
    </div>
  )
}

/* ---------- the project tree ---------- */

function RepoTree({
  paths,
  failed,
  current,
  changed,
  reveal,
  onOpen,
}: {
  paths: readonly string[] | null
  failed: boolean
  current: string | null
  changed: ReadonlySet<string>
  /** A folder or file to open up to and bring into view. */
  reveal: { path: string; n: number } | null
  onOpen: (path: string) => void
}) {
  const tree = useMemo(() => (paths ? buildTree(paths) : null), [paths])
  const dirsWithChanges = useMemo(() => changedDirs(changed), [changed])
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () => new Set(current ? ancestors(current) : []),
  )
  const [lit, setLit] = useState<string | null>(null)
  // The file shown is always in view: every folder above it opens.
  useEffect(() => {
    if (!current) return
    setOpen((prev) => {
      const need = ancestors(current).filter((d) => !prev.has(d))
      return need.length === 0 ? prev : new Set([...prev, ...need])
    })
  }, [current])
  // A breadcrumb click: open down to the folder (and the folder itself), light it.
  useEffect(() => {
    if (!reveal) return
    const isDir = !paths?.includes(reveal.path)
    setOpen(
      (prev) => new Set([...prev, ...ancestors(reveal.path), ...(isDir ? [reveal.path] : [])]),
    )
    setLit(reveal.path)
    const timer = setTimeout(() => setLit(null), 1400)
    return () => clearTimeout(timer)
  }, [reveal, paths])

  // The row standing for the revealed path: itself, or the folded row
  // (`skills/diffo`) that holds it.
  const litRow = useMemo(() => (lit && tree ? rowFor(tree, lit) : null), [lit, tree])

  const pane = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the shown file, the tree and the open folders all move its row
  useLayoutEffect(() => {
    const box = pane.current
    if (!box) return
    const row =
      (litRow &&
        [...box.querySelectorAll<HTMLElement>('[data-path]')].find(
          (r) => r.dataset.path === litRow,
        )) ||
      box.querySelector<HTMLElement>('[aria-current="true"]')
    if (!row) return
    const top = row.offsetTop
    if (top < box.scrollTop || top + row.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = top - box.clientHeight / 3
    }
  }, [current, tree, open, litRow])

  const toggle = (dir: string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (!next.delete(dir)) next.add(dir)
      return next
    })

  const rows: React.JSX.Element[] = []
  const walk = (dir: TreeDir, depth: number) => {
    for (const node of dir.children) {
      if (node.kind === 'dir') {
        const expanded = open.has(node.path)
        rows.push(
          <button
            key={`d:${node.path}`}
            type="button"
            className={`ex-tree-row ex-tree-dir${node.path === litRow ? ' ex-tree-lit' : ''}`}
            style={{ paddingLeft: `${6 + depth * 16}px` }}
            aria-expanded={expanded}
            title={node.path}
            data-path={node.path}
            onClick={() => toggle(node.path)}
          >
            <Icon name="chev" size="xs" className="ex-tree-chev" />
            <Icon name="folder" size="sm" className="ex-tree-folder" />
            <span className="ex-tree-name">{node.name}</span>
            {dirsWithChanges.has(node.path) && <span className="ex-tree-dot" title="has changes" />}
          </button>,
        )
        if (expanded) walk(node, depth + 1)
      } else {
        rows.push(
          <button
            key={`f:${node.path}`}
            type="button"
            className={`ex-tree-row ex-tree-file${changed.has(node.path) ? ' ex-tree-changed' : ''}${node.path === litRow ? ' ex-tree-lit' : ''}`}
            style={{ paddingLeft: `${22 + depth * 16}px` }}
            aria-current={node.path === current ? 'true' : undefined}
            title={changed.has(node.path) ? `${node.path} — in this review` : node.path}
            data-path={node.path}
            onClick={() => onOpen(node.path)}
          >
            <FileIcon path={node.path} />
            <span className="ex-tree-name">{node.name}</span>
            {changed.has(node.path) && <span className="ex-tree-dot" />}
          </button>,
        )
      }
    }
  }
  if (tree) walk(tree, 0)

  return (
    <div className="ex-tree-list" ref={pane}>
      {failed ? (
        <div className="ex-tree-note">Couldn’t list the repository.</div>
      ) : !tree ? (
        <div className="ex-tree-note">Listing files…</div>
      ) : (
        rows
      )}
    </div>
  )
}

/** The tree row that stands for `path`: its own, or the folded folder row that
 * swallowed it. */
function rowFor(dir: TreeDir, path: string): string | null {
  for (const node of dir.children) {
    if (node.path === path) return node.path
    if (node.kind !== 'dir') continue
    if (node.path.startsWith(`${path}/`) && node.name.includes('/')) {
      const foldedFrom = node.path.slice(0, node.path.length - node.name.length)
      if (path.length >= foldedFrom.length) return node.path
    }
    if (path.startsWith(`${node.path}/`)) return rowFor(node, path)
  }
  return null
}

/* ---------- the editor ---------- */

/** The indent step a file uses, for its guides: the smallest indentation any of
 * its lines has, kept to something sane. */
function indentUnit(lines: readonly string[]): number {
  let unit = 0
  for (const line of lines.slice(0, 2000)) {
    const n = leadingColumns(line)
    if (n > 0 && n < line.length && (unit === 0 || n < unit)) unit = n
    if (unit === 2) break
  }
  return unit >= 2 && unit <= 8 ? unit : 4
}

function leadingColumns(line: string): number {
  let n = 0
  for (const c of line) {
    if (c === ' ') n++
    else if (c === '\t') n += 4
    else break
  }
  return n
}

function FileView({
  target,
  changed,
  onReveal,
  comments,
  inDiffLine,
}: {
  target: ExploreTarget
  changed: boolean
  /** Show a folder (or this file) in the project tree. */
  onReveal: (path: string) => void
  comments?: ExplorerComments
  /** Whether a line of this file is a row of the diff — commented there, not here. */
  inDiffLine: (n: number) => boolean
}) {
  const { path, side, rev, line, definition } = target
  // Comments are on the working tree, the code as it is: not on the base side,
  // not on one commit's version.
  const canComment = comments !== undefined && side === 'head' && rev === null
  const fileThreads = useMemo(
    () =>
      (comments?.threads ?? []).filter(
        (t) =>
          t.anchor.kind === 'line' && t.anchor.path === path && side === 'head' && rev === null,
      ),
    [comments?.threads, path, side, rev],
  )
  const body = useRepoFile({ path, side, rev })
  const lines = body.data?.kind === 'text' ? body.data.lines : null
  const total = lines?.length ?? 0
  /** Threads drawn under their last line, and every line some thread covers. A
   * thread whose lines the file no longer has sits under its last line. */
  const { byEnd, covered } = useMemo(() => {
    const byEnd = new Map<number, ReviewThread[]>()
    const covered = new Set<number>()
    if (total === 0) return { byEnd, covered }
    for (const t of fileThreads) {
      if (t.anchor.kind !== 'line') continue
      const start = Math.min(t.anchor.line, total)
      const end = Math.min(t.anchor.endLine ?? t.anchor.line, total)
      byEnd.set(end, [...(byEnd.get(end) ?? []), t])
      for (let n = start; n <= end; n++) covered.add(n)
    }
    return { byEnd, covered }
  }, [fileThreads, total])
  /** The comment being written: `at` is the line it was opened on, `to` the
   * range's other edge (the composer's steppers walk it). Its words are held
   * here: the composer's row moves with the range's last line. */
  const [compose, setCompose] = useState<{ at: number; to: number } | null>(null)
  const [draft, setDraft] = useState('')
  const [draftIntent, setDraftIntent] = useState<ThreadIntent | undefined>(undefined)
  const span = compose
    ? { from: Math.min(compose.at, compose.to), to: Math.max(compose.at, compose.to) }
    : null
  const onAdd = useCallback((n: number, widen: boolean) => {
    setCompose((c) => (widen && c ? { at: c.at, to: n } : { at: n, to: n }))
  }, [])
  const closeComposer = useCallback(() => {
    setCompose(null)
    setDraft('')
    setDraftIntent(undefined)
  }, [])
  const impl: LineRange | null = useMemo(
    () => (lines && definition && line !== null ? blockRange(lines, line, path) : null),
    [lines, definition, line, path],
  )
  const unit = useMemo(() => (lines ? indentUnit(lines) : 4), [lines])

  const dark = useDarkMode()
  const tokenKey = `${path}:${side}:${rev}:${dark}`
  const [tokens, setTokens] = useState<{ key: string; lines: LineTokens[] | null } | null>(null)
  useEffect(() => {
    if (!lines || lines.length > HIGHLIGHT_LINES) return
    // A minified bundle is one huge line: colouring it would stall the page.
    let chars = 0
    for (const l of lines) {
      chars += l.length
      if (l.length > HIGHLIGHT_LINE_CHARS || chars > HIGHLIGHT_CHARS) return
    }
    const stop = new AbortController()
    void tokenizeInSlices(
      lines,
      path,
      dark,
      (t) => setTokens({ key: tokenKey, lines: t }),
      stop.signal,
    )
    return () => stop.abort()
  }, [lines, path, dark, tokenKey])
  const lineTokens = tokens?.key === tokenKey ? tokens.lines : null

  // Land: an implementation from its top, a little air above; a line centred.
  // The code pane scrolls, never the page under the overlay. The symbol crumb
  // lands again on request.
  const [landing, setLanding] = useState(0)
  const scroller = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `landing` is the ask to land again
  useLayoutEffect(() => {
    const pane = scroller.current
    if (!pane || !lines) return
    if (line === null) {
      pane.scrollTop = 0
      return
    }
    const rowAt = (n: number) => pane.querySelector<HTMLElement>(`tr[data-ln="${n}"]`)
    if (impl) {
      const top = rowAt(Math.max(1, impl.from - 2))
      if (top) pane.scrollTop = top.offsetTop - 8
      return
    }
    const row = rowAt(line)
    if (row) pane.scrollTop = row.offsetTop - pane.clientHeight / 2 + row.offsetHeight / 2
  }, [lines, line, impl, landing])

  const { name } = splitPath(path)
  const folders = path.split('/').slice(0, -1)
  const status = side === 'base' ? 'before' : changed ? 'in review' : 'unchanged'
  return (
    <section className="ex-file" aria-label={path}>
      <nav className="ex-crumbs" aria-label="Path">
        {folders.map((folder, i) => {
          const dir = folders.slice(0, i + 1).join('/')
          return (
            <span key={dir} className="ex-crumb-wrap">
              <button
                type="button"
                className="ex-crumb"
                title={`Show ${dir} in the project tree`}
                onClick={() => onReveal(dir)}
              >
                <Icon name="folder" size="xs" className="ex-crumb-folder" />
                {folder}
              </button>
              <Icon name="chev" size="xs" className="ex-crumb-sep" />
            </span>
          )
        })}
        <button
          type="button"
          className="ex-crumb ex-crumb-file"
          title="Show it in the project tree"
          onClick={() => onReveal(path)}
        >
          <FileIcon path={path} />
          {name}
        </button>
        {definition && line !== null && (
          <span className="ex-crumb-wrap">
            <Icon name="chev" size="xs" className="ex-crumb-sep" />
            <button
              type="button"
              className="ex-crumb ex-crumb-symbol"
              title={`Back to ${definition}`}
              onClick={() => setLanding((n) => n + 1)}
            >
              <Icon name="fn" size="xs" />
              {definition}
            </button>
          </span>
        )}
      </nav>
      <div
        className="ex-code"
        ref={scroller}
        data-explore-path={path}
        data-explore-rev={rev ?? ''}
        style={{ '--ex-unit': `${unit}ch` } as CSSProperties}
      >
        {body.status === 'pending' ? (
          <div className="ex-note">Opening {name}…</div>
        ) : body.status === 'error' ? (
          <div className="ex-note">Couldn’t open {path} on this side.</div>
        ) : body.data.kind === 'image' ? (
          <div className="ex-image">
            <img src={body.data.url} alt={path} />
          </div>
        ) : body.data.kind === 'large' ? (
          <div className="ex-note">Too large to show here.</div>
        ) : (
          <table className="ex-lines">
            <tbody>
              {body.data.lines.map((text, i) => {
                const n = i + 1
                const inImpl = impl !== null && n >= impl.from && n <= impl.to
                const inSpan = span !== null && n >= span.from && n <= span.to
                const cls = `ex-row${inImpl ? ' ex-impl' : ''}${n === line ? ' ex-cur' : ''}${
                  inSpan ? ' ex-sel' : ''
                }${covered.has(n) ? ' ex-commented' : ''}`
                const below = byEnd.get(n)
                const composing = span !== null && span.to === n
                return [
                  <CodeRow
                    key={n}
                    n={n}
                    text={text}
                    tokens={lineTokens?.[i] ?? null}
                    side={side}
                    cls={cls}
                    canAdd={canComment && !inDiffLine(n)}
                    onAdd={onAdd}
                  />,
                  (below || composing) && comments && (
                    <tr key={`t${n}`} className="ex-thread-row">
                      <td colSpan={2}>
                        <div className="ex-threads">
                          {below && (
                            <ThreadList
                              threads={below}
                              actions={comments.actions}
                              agentConnected={comments.agentConnected}
                              workingOn={comments.workingOn}
                              queuedOn={comments.queuedOn}
                              inExplorer
                            />
                          )}
                          {composing && span && (
                            <LineComposer
                              path={path}
                              from={span.from}
                              to={span.to}
                              comments={comments}
                              draft={draft}
                              onDraft={setDraft}
                              draftIntent={draftIntent}
                              onDraftIntent={setDraftIntent}
                              onAdjust={(by) =>
                                setCompose((c) =>
                                  c ? { at: c.at, to: Math.max(1, Math.min(total, c.to + by)) } : c,
                                )
                              }
                              onDone={closeComposer}
                            />
                          )}
                        </div>
                      </td>
                    </tr>
                  ),
                ]
              })}
            </tbody>
          </table>
        )}
      </div>
      <div className="ex-status">
        <span className="ex-status-path">{path}</span>
        <span className={`ex-tag ex-tag-${status.replace(' ', '-')}`}>{status}</span>
        <span className="ex-spacer" />
        {impl && definition && (
          <span>
            {definition} ·{' '}
            {impl.from === impl.to ? `line ${impl.from}` : `lines ${impl.from}–${impl.to}`}
          </span>
        )}
        {line !== null && <span>Ln {line}</span>}
        {lines && <span>{lines.length} lines</span>}
        <span>{languageName(path)}</span>
        <span className="ex-status-ro">
          <Icon name="lock" size="xs" />
          Read-only
        </span>
      </div>
    </section>
  )
}

/** One line of the file. Memoized: typing a comment re-renders the table,
 * and thousands of unchanged rows must not re-render with it. */
const CodeRow = memo(function CodeRow({
  n,
  text,
  tokens,
  side,
  cls,
  canAdd,
  onAdd,
}: {
  n: number
  text: string
  tokens: LineTokens | null
  side: 'base' | 'head'
  cls: string
  canAdd: boolean
  onAdd: (n: number, widen: boolean) => void
}) {
  const ind = leadingColumns(text)
  return (
    <tr className={cls} data-ln={n}>
      <td className="ex-ln">
        {canAdd && (
          <button
            type="button"
            className="ex-add"
            aria-label={`Comment on line ${n}`}
            title="Comment on this line (shift-click to widen)"
            onClick={(e) => onAdd(n, e.shiftKey)}
          >
            <Icon name="plus" size="xs" />
          </button>
        )}
        {n}
      </td>
      <td
        className="ex-src"
        data-side={side}
        {...(side === 'base' ? { 'data-old': n } : { 'data-new': n })}
        style={ind > 0 ? ({ '--ex-ind': `${ind}ch` } as CSSProperties) : undefined}
      >
        <CodeLine text={text} tokens={tokens} />
      </td>
    </tr>
  )
})

/** A comment on lines outside the change, written where they are read. It is
 * for the agent: GitHub takes comments on the diff alone. */
function LineComposer({
  path,
  from,
  to,
  comments,
  draft,
  onDraft,
  draftIntent,
  onDraftIntent,
  onAdjust,
  onDone,
}: {
  path: string
  from: number
  to: number
  comments: ExplorerComments
  draft: string
  onDraft: (text: string) => void
  draftIntent: ThreadIntent | undefined
  onDraftIntent: (intent: ThreadIntent | undefined) => void
  onAdjust: (by: -1 | 1) => void
  onDone: () => void
}) {
  const { name } = splitPath(path)
  const anchor = {
    kind: 'line' as const,
    path,
    line: from,
    ...(to > from ? { endLine: to } : {}),
  }
  const label = `${name}:${anchorSpan(anchor)}`
  return (
    <CommentBox
      title={`Comment on ${label}`}
      placeholder="This code is outside the change — say how the change should use, reuse or fix it…"
      scope={{
        label,
        canWiden: false,
        adjust: { up: () => onAdjust(-1), down: () => onAdjust(1) },
      }}
      fixedAudience="agent"
      agentConnected={comments.agentConnected}
      draft={draft}
      onDraft={onDraft}
      draftIntent={draftIntent}
      onDraftIntent={onDraftIntent}
      onSubmit={(text, _wide, intent) => {
        void comments.actions.create(anchor, text, intent)
        onDone()
      }}
      onSend={(text, _wide, intent) => {
        void comments.actions.create(anchor, text, intent).then((t) => comments.actions.send(t.id))
        onDone()
      }}
      onCancel={onDone}
    />
  )
}

/** One line of code, coloured — comments, strings and syntax opt out of the
 * symbol hover, the way they do in the diff. */
function CodeLine({ text, tokens }: { text: string; tokens: LineTokens | null }) {
  if (!tokens) return <>{text}</>
  return (
    <>
      {tokens.map((t, i) =>
        symbolRuns(t).map((run, j) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: runs of one line — position is the identity
            key={`${i}:${j}`}
            style={t.color ? { color: t.color } : undefined}
            className={run.sym ? undefined : 'nosym'}
          >
            {run.content}
          </span>
        )),
      )}
    </>
  )
}
