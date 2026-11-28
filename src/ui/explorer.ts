import type { Side } from './usages.js'

/**
 * The repo explorer's model: where it is open, the trail of jumps behind it, the
 * file tree it browses, and the URL that brings it back. Pure, so every rule can
 * be tested without a DOM (see components/Explorer.tsx for the overlay).
 */

/** A place in the repo the explorer opens on. */
export interface ExploreTarget {
  path: string
  side: Side
  /** A listed commit, when the place was found in one commit's own diff. */
  rev: string | null
  /** The line to land on; null opens the file at the top. */
  line: number | null
  /** Set when the line is a definition: the name, so the view lights its whole
   * implementation and the trail can say what was followed. */
  definition: string | null
}

export function sameTarget(a: ExploreTarget, b: ExploreTarget): boolean {
  return a.path === b.path && a.side === b.side && a.rev === b.rev && a.line === b.line
}

/** A place as a person names it: the file, and the line when there is one. */
export function placeLabel(t: ExploreTarget): string {
  const name = t.path.slice(t.path.lastIndexOf('/') + 1)
  return t.line === null ? name : `${name}:${t.line}`
}

/* ---------- the URL ---------- */

const HASH_KEY = 'explore='

/** `#explore=src/a.ts:42` — head side only: a link is for the code as it is. */
export function formatHash(t: ExploreTarget): string {
  return `#${HASH_KEY}${encodeURI(t.path)}${t.line === null ? '' : `:${t.line}`}`
}

export function parseHash(hash: string): ExploreTarget | null {
  const raw = hash.replace(/^#/, '')
  if (!raw.startsWith(HASH_KEY)) return null
  let value: string
  try {
    value = decodeURI(raw.slice(HASH_KEY.length))
  } catch {
    return null
  }
  const m = /^(.+?)(?::(\d+))?$/.exec(value)
  if (!m || m[1]!.includes('..')) return null
  return {
    path: m[1]!,
    side: 'head',
    rev: null,
    line: m[2] ? Number(m[2]) : null,
    definition: null,
  }
}

/* ---------- the tree ---------- */

export interface TreeDir {
  kind: 'dir'
  /** Full path, no trailing slash; '' for the root. */
  path: string
  name: string
  children: TreeNode[]
}

export interface TreeFile {
  kind: 'file'
  path: string
  name: string
}

export type TreeNode = TreeDir | TreeFile

/** The repo's files as a tree: folders before files, each by name. A folder
 * holding only one folder is folded into it (`src/server`), as editors do. */
export function buildTree(paths: readonly string[]): TreeDir {
  const root: TreeDir = { kind: 'dir', path: '', name: '', children: [] }
  const dirs = new Map<string, TreeDir>([['', root]])
  const dirFor = (path: string): TreeDir => {
    let dir = dirs.get(path)
    if (dir) return dir
    const cut = path.lastIndexOf('/')
    const parent = dirFor(cut === -1 ? '' : path.slice(0, cut))
    dir = { kind: 'dir', path, name: path.slice(cut + 1), children: [] }
    parent.children.push(dir)
    dirs.set(path, dir)
    return dir
  }
  for (const path of paths) {
    const cut = path.lastIndexOf('/')
    dirFor(cut === -1 ? '' : path.slice(0, cut)).children.push({
      kind: 'file',
      path,
      name: path.slice(cut + 1),
    })
  }
  const order = (dir: TreeDir): TreeDir => {
    for (const child of dir.children) if (child.kind === 'dir') order(child)
    dir.children.sort((a, b) =>
      a.kind !== b.kind ? (a.kind === 'dir' ? -1 : 1) : a.name.localeCompare(b.name),
    )
    // Fold a chain of single-folder folders into one row.
    dir.children = dir.children.map((child) => {
      let node = child
      while (
        node.kind === 'dir' &&
        node.children.length === 1 &&
        node.children[0]!.kind === 'dir'
      ) {
        const only = node.children[0] as TreeDir
        node = { ...only, name: `${node.name}/${only.name}` }
      }
      return node
    })
    return dir
  }
  return order(root)
}

/** Every folder above `path`, outermost first — what must be open to show it. */
export function ancestors(path: string): string[] {
  const out: string[] = []
  let at = path.indexOf('/')
  while (at !== -1) {
    out.push(path.slice(0, at))
    at = path.indexOf('/', at + 1)
  }
  return out
}

/** Folders holding at least one changed file, so a collapsed folder can say so. */
export function changedDirs(changed: Iterable<string>): Set<string> {
  const out = new Set<string>()
  for (const path of changed) for (const dir of ancestors(path)) out.add(dir)
  return out
}

/** Quick filter: every word somewhere in the path; a hit in the file name ranks
 * above one in its folder, a shorter path above a longer. */
export function filterPaths(paths: readonly string[], query: string, limit = 200): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const scored: { path: string; score: number }[] = []
  for (const path of paths) {
    const lower = path.toLowerCase()
    const name = lower.slice(lower.lastIndexOf('/') + 1)
    let score = 0
    let ok = true
    for (const w of words) {
      if (name.startsWith(w)) score += 0
      else if (name.includes(w)) score += 1
      else if (lower.includes(w)) score += 3
      else {
        ok = false
        break
      }
    }
    if (ok) scored.push({ path, score: score * 1000 + path.length })
  }
  scored.sort((a, b) => a.score - b.score)
  return scored.slice(0, limit).map((s) => s.path)
}

/* ---------- tabs and navigation ---------- */

/**
 * The explorer as the reviewer left it: the files open as tabs (one per file,
 * each remembering where in it they were), which one is shown, and the way back.
 *
 * Back and forward are an IDE's "navigate back": they remember *jumps* — a
 * definition followed, a usage or link opened — so ← returns to where the
 * reviewer came from. Switching tabs or picking a file in the tree is looking
 * around, not going somewhere, and is not recorded.
 */
export interface ExplorerState {
  tabs: ExploreTarget[]
  active: string | null
  back: ExploreTarget[]
  forward: ExploreTarget[]
}

export const EMPTY_EXPLORER: ExplorerState = { tabs: [], active: null, back: [], forward: [] }

/** How far back the explorer remembers. */
const MAX_BACK = 50

/** One tab per file on one side. */
export function tabKey(t: ExploreTarget): string {
  return `${t.side}:${t.rev ?? ''}:${t.path}`
}

export function currentOf(state: ExplorerState): ExploreTarget | null {
  return state.tabs.find((t) => tabKey(t) === state.active) ?? null
}

/** A file's tab shows the latest place in it; a new file's tab opens right of
 * the current one, the way an editor does. */
function placeTab(
  tabs: readonly ExploreTarget[],
  t: ExploreTarget,
  current: ExploreTarget | null,
): ExploreTarget[] {
  const key = tabKey(t)
  const next = [...tabs]
  const at = next.findIndex((x) => tabKey(x) === key)
  if (at !== -1) {
    next[at] = t
    return next
  }
  const cur = current ? next.findIndex((x) => tabKey(x) === tabKey(current)) : -1
  next.splice(cur === -1 ? next.length : cur + 1, 0, t)
  return next
}

function show(state: ExplorerState, t: ExploreTarget): ExplorerState {
  return { ...state, tabs: placeTab(state.tabs, t, currentOf(state)), active: tabKey(t) }
}

/**
 * Show a place. A `jump` — a definition, a usage, a link — remembers where the
 * reviewer was, so Back returns there; a `switch` — a tab, the tree — does not.
 */
export function openTarget(
  state: ExplorerState | null,
  t: ExploreTarget,
  how: 'jump' | 'switch' = 'jump',
): ExplorerState {
  const prev = state ?? EMPTY_EXPLORER
  const current = currentOf(prev)
  if (
    how === 'switch' ||
    !current ||
    (sameTarget(current, t) && current.definition === t.definition)
  ) {
    return show(prev, t)
  }
  return show({ ...prev, back: [...prev.back, current].slice(-MAX_BACK), forward: [] }, t)
}

export function goBack(state: ExplorerState): ExplorerState {
  const to = state.back.at(-1)
  if (!to) return state
  const current = currentOf(state)
  return show(
    {
      ...state,
      back: state.back.slice(0, -1),
      forward: current ? [...state.forward, current] : state.forward,
    },
    to,
  )
}

export function goForward(state: ExplorerState): ExplorerState {
  const to = state.forward.at(-1)
  if (!to) return state
  const current = currentOf(state)
  return show(
    {
      ...state,
      forward: state.forward.slice(0, -1),
      back: current ? [...state.back, current] : state.back,
    },
    to,
  )
}

/** Close a tab; closing the one shown shows its neighbour. Back and forward
 * still remember it, and reopen it when they lead there. */
export function closeTab(state: ExplorerState, key: string): ExplorerState {
  const at = state.tabs.findIndex((t) => tabKey(t) === key)
  if (at === -1) return state
  const tabs = state.tabs.filter((_, i) => i !== at)
  if (state.active !== key) return { ...state, tabs }
  const neighbour = tabs[Math.min(at, tabs.length - 1)]
  return { ...state, tabs, active: neighbour ? tabKey(neighbour) : null }
}
