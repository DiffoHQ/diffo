import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isTestFile } from '../../shared/fileKinds.js'
import type { ReviewThread } from '../../shared/review.js'
import type { FileChange, FileStatus } from '../../shared/types.js'
import { fileMarks, isFileViewed } from '../fileMarks.js'
import { fileAnchor, glideTo } from '../hooks.js'
import type { ThreadItem } from '../threads.js'
import { Icon } from './Icon.js'
import { MarkBox } from './MarkBox.js'
import { BIG_TREE_FILES, Parked } from './Parked.js'

export type TreeDir = {
  kind: 'dir'
  name: string
  path: string
  children: TreeNode[]
}
export type TreeFile = { kind: 'file'; file: FileChange }
export type TreeNode = TreeDir | TreeFile

const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)

const STATUS_WORD: Record<FileStatus, string> = {
  added: 'new file',
  deleted: 'deleted',
  renamed: 'renamed',
  modified: 'edited',
}

export function buildTree(files: FileChange[]): TreeNode[] {
  type Draft = { dirs: Map<string, Draft>; files: FileChange[]; path: string }
  const root: Draft = { dirs: new Map(), files: [], path: '' }
  for (const file of files) {
    const segs = file.path.split('/')
    let node = root
    for (const seg of segs.slice(0, -1)) {
      let child = node.dirs.get(seg)
      if (!child) {
        child = { dirs: new Map(), files: [], path: node.path === '' ? seg : `${node.path}/${seg}` }
        node.dirs.set(seg, child)
      }
      node = child
    }
    node.files.push(file)
  }
  const finish = (draft: Draft): TreeNode[] => {
    const dirs: TreeDir[] = []
    for (const [name, child] of draft.dirs) {
      let dir: TreeDir = { kind: 'dir', name, path: child.path, children: finish(child) }
      for (;;) {
        const only = dir.children.length === 1 ? dir.children[0] : undefined
        if (only === undefined || only.kind !== 'dir') break
        dir = {
          kind: 'dir',
          name: `${dir.name}/${only.name}`,
          path: only.path,
          children: only.children,
        }
      }
      dirs.push(dir)
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name))
    const leaves: TreeFile[] = draft.files
      .map((file) => ({ kind: 'file' as const, file }))
      .sort((a, b) => basename(a.file.path).localeCompare(basename(b.file.path)))
    return [...dirs, ...leaves]
  }
  return finish(root)
}

function filesUnder(node: TreeNode): FileChange[] {
  if (node.kind === 'file') return [node.file]
  return node.children.flatMap(filesUnder)
}

/** The rail's tree, flattened — the one file order the whole review reads in.
 * The reading pane, J/K, and "next unreviewed" all follow it, so the rail is
 * always a map of the pane. */
export function treeOrder(files: FileChange[]): FileChange[] {
  return buildTree(files).flatMap(filesUnder)
}

export function FileRow({
  file,
  depth,
  done,
  partly = false,
  current,
  threads,
  wantsYou = 0,
  changed = false,
  note,
  part,
  onPick,
  onToggleViewed,
  onAsk,
}: {
  file: FileChange
  depth: number
  done: boolean
  /** Some of its marks are read and some are not — a file split across steps
   * with one part read. The box shows the folder roll-up's mixed state. */
  partly?: boolean
  current: boolean
  threads?: ReviewThread[]
  wantsYou?: number
  changed?: boolean
  /** The agent's one line on why this file is in its layer — the row's tooltip. */
  note?: string
  /** The file is split across steps: `2 of 5 hunks` under a layer, `steps 1 · 3`
   * on the Files tab. Absent for a file that reads whole in one place. */
  part?: string
  onPick?: () => void
  onToggleViewed?: () => void
  onAsk?: () => void
}) {
  const count = threads?.length ?? 0
  let additions = 0
  let deletions = 0
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind === 'add') additions++
      else if (line.kind === 'del') deletions++
    }
  }
  const stat =
    additions > 0 || deletions > 0
      ? ` · ${additions > 0 ? `+${additions}` : ''}${additions > 0 && deletions > 0 ? ' ' : ''}${deletions > 0 ? `−${deletions}` : ''}`
      : ''
  return (
    <div
      className={`row${done ? ' row-done' : ''}`}
      aria-current={current ? 'true' : undefined}
      data-path={file.path}
      style={{ paddingLeft: 12 + depth * 14 }}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: shares the row-box treatment with the folder roll-up, which needs mixed */}
      <button
        type="button"
        className="row-box"
        role="checkbox"
        aria-checked={done ? true : partly ? 'mixed' : false}
        aria-label={`${done ? 'Mark not reviewed' : 'Mark reviewed'}: ${file.path}`}
        data-tip={
          done ? 'Mark not reviewed' : partly ? 'Part read · mark reviewed' : 'Mark reviewed'
        }
        disabled={!onToggleViewed}
        onClick={onToggleViewed}
      >
        <MarkBox state={done ? true : partly ? 'mixed' : false} />
      </button>
      <button
        type="button"
        className="row-pick"
        title={`${file.path} · ${STATUS_WORD[file.status]}${done ? ' · read' : ''}${stat}${note ? `, ${note}` : ''}`}
        onClick={() => {
          if (onPick) return onPick()
          const node = document.getElementById(fileAnchor(file.path))
          if (node) glideTo(node)
        }}
      >
        <span className="row-name">
          {file.status === 'added' && (
            <span className="row-st row-st-add" aria-hidden="true">
              +
            </span>
          )}
          {file.status === 'deleted' && (
            <span className="row-st row-st-del" aria-hidden="true">
              −
            </span>
          )}
          {file.status === 'renamed' && file.oldPath !== null && (
            <span className="row-was">{basename(file.oldPath)} →</span>
          )}
          <span className={`row-base${file.status === 'deleted' ? ' row-base-del' : ''}`}>
            {basename(file.path)}
          </span>
          {part && (
            <span className="row-part" title="this file is split across steps">
              {part}
            </span>
          )}
        </span>
      </button>
      <span className="row-right">
        {changed && (
          <span
            role="img"
            className="row-since row-since-changed"
            title="your agent rewrote this since you last finished a review"
            aria-label="changed since your last review"
          />
        )}
        <span className="row-passive">
          {wantsYou > 0 ? (
            <span
              className="row-count row-count-hot"
              title={`${wantsYou} of ${count} thread${count === 1 ? '' : 's'} needs you`}
            >
              <Icon name="chat" size="sm" />
              {wantsYou} needs you
            </span>
          ) : count > 0 ? (
            <span className="row-count" title={`${count} thread${count === 1 ? '' : 's'}`}>
              <Icon name="chat" size="sm" />
              {count}
            </span>
          ) : null}
        </span>
        <span className="row-acts">
          {onAsk && (
            <button
              type="button"
              className="row-act"
              data-tip="Comment on this file"
              aria-label="Comment on this file"
              onClick={onAsk}
            >
              <Icon name="chat" size="sm" />
            </button>
          )}
        </span>
      </span>
    </div>
  )
}

/** What every file row in a tree is told about its file, and can do to it. */
export interface FileTreeProps {
  files: FileChange[]
  viewed?: ReadonlySet<string>
  selectedPath?: string | null
  onPickFile?: (path: string) => void
  onToggleFileViewed?: (path: string) => void
  onMarkFiles?: (paths: string[]) => void
  onClearFiles?: (paths: string[]) => void
  onAskFile?: (path: string) => void
  threads?: Map<string, ReviewThread[]>
  attention?: Map<string, ThreadItem[]>
  changed?: ReadonlySet<string>
  /** The agent's one line on a file, by path — a layer's notes, as row tooltips. */
  notes?: ReadonlyMap<string, string>
  /** A short label after the name of a file split across steps, by path. */
  parts?: ReadonlyMap<string, string>
  /** What a file's read mark is made of here, when not its own hunks: under a
   * layer that holds part of a file, that part alone. */
  marksFor?: (file: FileChange) => readonly string[]
  /** Every folder open, whatever was folded: while a filter narrows the tree, a
   * shut folder would hide the very match the reviewer typed for. */
  forceOpen?: boolean
}

/** Rows per parkable run. A changeset of thousands of files drew every row on
 * every click; only the runs near the rail's scroll position are mounted now. */
const TREE_CHUNK = 50
/** A tree row's height, for a run that was never drawn. */
const TREE_ROW_PX = 28.6

/**
 * The tree itself: folders that fold, file rows under them, a roll-up mark on
 * every folder. The Files tab wraps it in the filter head and the tally; the
 * Layers tab shows one per opened layer, so a layer's files read the way the
 * Files tab does — by folder, never as a flat list.
 */
export function FileTree({
  files,
  viewed,
  selectedPath,
  onPickFile,
  onToggleFileViewed,
  onMarkFiles,
  onClearFiles,
  onAskFile,
  threads,
  attention,
  changed,
  notes,
  parts,
  marksFor,
  forceOpen = false,
}: FileTreeProps) {
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set())
  const chunkHeights = useRef(new Map<string, number>()).current
  const isDone = useCallback(
    (file: FileChange) =>
      marksFor
        ? viewed !== undefined && marksFor(file).every((m) => viewed.has(m))
        : isFileViewed(file, viewed),
    [viewed, marksFor],
  )
  const tree = useMemo(() => buildTree(files), [files])

  const isPartly = useCallback(
    (file: FileChange) => {
      if (viewed === undefined) return false
      const marks = marksFor ? marksFor(file) : fileMarks(file)
      let seen = 0
      for (const m of marks) if (viewed.has(m)) seen++
      return seen > 0 && seen < marks.length
    },
    [viewed, marksFor],
  )
  const fileRow = (file: FileChange, depth: number) => (
    <FileRow
      key={file.path}
      file={file}
      depth={depth}
      done={isDone(file)}
      partly={isPartly(file)}
      current={selectedPath === file.path}
      threads={threads?.get(file.path)}
      wantsYou={(attention?.get(file.path) ?? []).filter((i) => i.turn === 'yours').length}
      changed={changed?.has(file.path) ?? false}
      note={notes?.get(file.path)}
      part={parts?.get(file.path)}
      onPick={onPickFile ? () => onPickFile(file.path) : undefined}
      onToggleViewed={onToggleFileViewed ? () => onToggleFileViewed(file.path) : undefined}
      onAsk={onAskFile ? () => onAskFile(file.path) : undefined}
    />
  )

  const dirRows = (dir: TreeDir, depth: number): ReactElement[] => {
    const inside = filesUnder(dir)
    const open = forceOpen || !shut.has(dir.path)
    // Every file under here can be owed — including the hunkless ones. Same cut as
    // `fileProgress`.
    const doneCount = inside.filter(isDone).length
    const allDone = inside.length > 0 && doneCount === inside.length
    const markable = inside.filter((f) => !isDone(f))
    const row = (
      <div
        key={`dir:${dir.path}`}
        className={`row row-dir${allDone ? ' row-done' : ''}`}
        style={{ paddingLeft: 12 + depth * 14 }}
      >
        {/* biome-ignore lint/a11y/useSemanticElements: a native checkbox cannot express the folder roll-up's mixed state */}
        <button
          type="button"
          className="row-box"
          role="checkbox"
          aria-checked={allDone ? true : doneCount > 0 ? 'mixed' : false}
          aria-label={
            allDone
              ? `Mark ${dir.name} not reviewed`
              : `Mark ${markable.length} file${markable.length === 1 ? '' : 's'} in ${dir.name} reviewed`
          }
          data-tip={
            allDone
              ? `Mark ${inside.length} file${inside.length === 1 ? '' : 's'} not reviewed`
              : `Mark ${markable.length} file${markable.length === 1 ? '' : 's'} reviewed`
          }
          disabled={allDone ? !onClearFiles : !onMarkFiles}
          onClick={() => {
            if (allDone) onClearFiles?.(inside.map((f) => f.path))
            else onMarkFiles?.(markable.map((f) => f.path))
          }}
        >
          <MarkBox state={allDone ? true : doneCount > 0 ? 'mixed' : false} />
        </button>
        <button
          type="button"
          className="row-pick"
          title={dir.path}
          aria-expanded={open}
          onClick={() =>
            setShut((prev) => {
              const next = new Set(prev)
              if (open) next.add(dir.path)
              else next.delete(dir.path)
              return next
            })
          }
        >
          <span className="row-name">
            <span className={`chevron${open ? '' : ' chevron-shut'}`}>
              <Icon name="chev" size="sm" />
            </span>
            <span className="dir-ico">
              <Icon name="folder" size="sm" />
            </span>
            <span className="row-base">{dir.name}</span>
          </span>
        </button>
      </div>
    )
    return open ? [row, ...nodeRows(dir.children, depth + 1)] : [row]
  }

  const nodeRows = (nodes: TreeNode[], depth: number): ReactElement[] =>
    nodes.flatMap((node) =>
      node.kind === 'file' ? [fileRow(node.file, depth)] : dirRows(node, depth),
    )

  const rows = nodeRows(tree, 0)
  if (files.length < BIG_TREE_FILES) return <>{rows}</>
  const chunks: ReactElement[] = []
  for (let i = 0; i < rows.length; i += TREE_CHUNK) {
    const run = rows.slice(i, i + TREE_CHUNK)
    const id = String(run[0]!.key)
    chunks.push(
      <Parked key={id} id={id} heights={chunkHeights} estimate={run.length * TREE_ROW_PX}>
        {run}
      </Parked>,
    )
  }
  return <>{chunks}</>
}

export function Nav({
  files,
  viewed,
  selectedPath,
  onPickFile,
  onToggleFileViewed,
  onMarkFiles,
  onClearFiles,
  onAskFile,
  threads,
  attention,
  changed,
  parts,
  query: sharedQuery,
  onQuery,
  focusTick = 0,
  hideReviewed = false,
  onHideReviewed,
  hideTests = false,
  onHideTests,
  onlyChanged = false,
  onOnlyChanged,
}: Omit<FileTreeProps, 'notes' | 'marksFor' | 'forceOpen'> & {
  /** The typed filter is review-wide state, not the rail's: the pane narrows by the
   * same word (`useReviewFilter`), so the tree stays a map of what the pane shows. */
  query?: string
  onQuery?: (q: string) => void
  /** Bumped by the app when `/` is pressed. Focusing is Nav's own job: the press may
   * also be what reveals the rail, and only an effect here runs after that commit —
   * a display:none input swallows focus(). */
  focusTick?: number
  hideReviewed?: boolean
  onHideReviewed?: (on: boolean) => void
  hideTests?: boolean
  onHideTests?: (on: boolean) => void
  onlyChanged?: boolean
  onOnlyChanged?: (on: boolean) => void
}) {
  // Uncontrolled fallback so the rail still filters when no owner drives it.
  const [localQuery, setLocalQuery] = useState('')
  const query = sharedQuery ?? localQuery
  const setQuery = onQuery ?? setLocalQuery
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (focusTick > 0) searchRef.current?.focus()
  }, [focusTick])

  const isDone = useCallback((file: FileChange) => isFileViewed(file, viewed), [viewed])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return files.filter(
      (f) =>
        (q === '' || f.path.toLowerCase().includes(q)) &&
        !(hideReviewed && isDone(f)) &&
        !(hideTests && isTestFile(f.path)) &&
        !(onlyChanged && !(changed?.has(f.path) ?? false)),
    )
  }, [files, query, hideReviewed, hideTests, onlyChanged, changed, isDone])

  const filtering = query.trim() !== ''
  // What the toggles took away, as distinct from what the typed word narrowed:
  // a file that vanished from the list must be traceable to the switch that hid
  // it, and the list is where you notice it is gone.
  const q = query.trim().toLowerCase()
  const hiddenByFilters =
    files.filter((f) => q === '' || f.path.toLowerCase().includes(q)).length - visible.length
  const canShowHidden = !!(onHideReviewed || onHideTests || onOnlyChanged)
  const showHidden = () => {
    if (hideReviewed) onHideReviewed?.(false)
    if (hideTests) onHideTests?.(false)
    if (onlyChanged) onOnlyChanged?.(false)
  }

  return (
    <>
      <div className="rail-search">
        <span className="sb">
          <Icon name="search" size="sm" />
          <input
            ref={searchRef}
            className="nav-search"
            type="search"
            placeholder="Filter files"
            aria-label="Filter files"
            title="Press / to jump here"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query !== '' && (
            <button
              type="button"
              className="sb-clear"
              data-tip="Clear filter"
              aria-label="Clear filter"
              onClick={() => {
                setQuery('')
                searchRef.current?.focus()
              }}
            >
              <Icon name="x" size="sm" />
            </button>
          )}
        </span>
      </div>

      <div className="rail-scroll">
        <FileTree
          files={visible}
          viewed={viewed}
          selectedPath={selectedPath}
          onPickFile={onPickFile}
          onToggleFileViewed={onToggleFileViewed}
          onMarkFiles={onMarkFiles}
          onClearFiles={onClearFiles}
          onAskFile={onAskFile}
          threads={threads}
          attention={attention}
          changed={changed}
          parts={parts}
          forceOpen={filtering}
        />
        {visible.length === 0 && hiddenByFilters === 0 && (
          <div className="rail-empty">no files match</div>
        )}
      </div>
      {hiddenByFilters > 0 && (
        <div className="rail-hidden">
          {hiddenByFilters} {hiddenByFilters === 1 ? 'file' : 'files'} hidden by filters
          {canShowHidden && (
            <button type="button" className="rail-hidden-show" onClick={showHidden}>
              show
            </button>
          )}
        </div>
      )}
    </>
  )
}
