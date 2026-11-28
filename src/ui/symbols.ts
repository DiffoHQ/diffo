import { useQuery } from '@tanstack/react-query'
import type { SymbolHit, SymbolLookup } from '../shared/symbols.js'
import type { FileChange } from '../shared/types.js'
import type { Side } from './usages.js'

/**
 * The whole-repo half of the symbol card: where a name is defined and used
 * outside the diff, fetched from `GET /api/symbol`, and the small decisions that
 * hang off it — is a line in the diff (jump) or only in the repo (explore)?
 */

/** What a lookup is keyed on: the name, the version of the code it was read in,
 * and the file — whose imports rank the definitions. */
export interface SymbolQuery {
  word: string
  side: Side
  /** The file the name was read in. */
  from: string | null
  /** A listed commit, when the name was read in one commit's own diff. */
  rev: string | null
  /** The line it was read on: a definition above it in the same file is the one
   * it means. */
  line: number | null
}

function sideQuery(side: Side, rev: string | null): string {
  // One commit's tree is the head side only; the base of a commit view is the
  // review's base, the same as the diff's.
  return rev && side === 'head' ? `side=head&rev=${encodeURIComponent(rev)}` : `side=${side}`
}

export function fileUrl(path: string, side: Side, rev: string | null): string {
  return `/api/file?path=${encodeURIComponent(path)}&${sideQuery(side, rev)}`
}

/** One lookup per name and place, cached: hovering the same name again asks
 * the server nothing. */
export function symbolQueryKey(q: SymbolQuery | null) {
  return ['symbol', q?.word, q?.side, q?.from, q?.rev, q?.line] as const
}

/** Fetch a lookup — the card's hook and ⌘-click both go through this. */
export async function fetchSymbol(q: SymbolQuery, signal?: AbortSignal): Promise<SymbolLookup> {
  const from =
    (q.from ? `&from=${encodeURIComponent(q.from)}` : '') + (q.line ? `&line=${q.line}` : '')
  const res = await fetch(
    `/api/symbol?word=${encodeURIComponent(q.word)}&${sideQuery(q.side, q.rev)}${from}`,
    signal ? { signal } : undefined,
  )
  if (!res.ok) throw new Error(`/api/symbol → ${res.status}`)
  return res.json() as Promise<SymbolLookup>
}

export function useSymbol(q: SymbolQuery | null) {
  return useQuery<SymbolLookup>({
    queryKey: symbolQueryKey(q),
    enabled: q !== null,
    staleTime: 15_000,
    retry: false,
    queryFn: ({ signal }) => fetchSymbol(q!, signal),
  })
}

/** Past this a file is not drawn at all. */
const MAX_FILE_BYTES = 2 * 1024 * 1024

/** A repo file as the explorer and the hover card read it. */
export type RepoFileBody =
  | { kind: 'text'; lines: string[] }
  | { kind: 'image'; url: string }
  | { kind: 'large' }

/** One file on one side, cached: the hover card's preview and the explorer's
 * tab share it, so opening a definition the card previewed is instant. */
export function useRepoFile(target: { path: string; side: Side; rev: string | null } | null) {
  return useQuery<RepoFileBody>({
    queryKey: ['repo-file', target?.path, target?.side, target?.rev],
    enabled: target !== null,
    staleTime: 15_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const url = fileUrl(target!.path, target!.side, target!.rev)
      const res = await fetch(url, { signal })
      if (!res.ok) throw new Error(`/api/file → ${res.status}`)
      if (res.headers.get('content-type')?.startsWith('image/')) return { kind: 'image', url }
      const text = await res.text()
      if (text.length > MAX_FILE_BYTES) return { kind: 'large' }
      const lines = text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n')
      return { kind: 'text', lines }
    },
  })
}

/** Every file in the repo, for quick open and the explorer's tree — fetched only
 * while one of them is up. */
export function useRepoFiles(enabled: boolean) {
  return useQuery<{ files: string[]; total: number }>({
    queryKey: ['repo-files'],
    enabled,
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const res = await fetch('/api/files?side=head', { signal })
      if (!res.ok) throw new Error(`/api/files → ${res.status}`)
      return res.json() as Promise<{ files: string[]; total: number }>
    },
  })
}

/** Whether `line` on `side` of `path` is a row of the diff — so a pick there
 * jumps to it, where it can be commented on, instead of opening the explorer. */
export function inDiff(
  files: readonly FileChange[],
  path: string,
  side: Side,
  line: number,
): boolean {
  const file = files.find((f) => f.path === path)
  if (file?.kind !== 'text') return false
  return file.hunks.some((h) => h.lines.some((l) => (side === 'base' ? l.oldNo : l.newNo) === line))
}

export interface HitGroup {
  path: string
  /** The file is part of the changeset. */
  inChange: boolean
  hits: SymbolHit[]
}

/** Prose mentions a name in passing; code is where it lives. */
const PROSE = /\.(md|mdx|markdown|txt|rst|adoc)$/i

/**
 * Every mention of the name in the repo — definitions included, as the in-change
 * list counts them — grouped by file: files under review first, then code, then
 * prose, each by path; lines in order.
 */
export function groupRepoHits(lookup: SymbolLookup, changed: ReadonlySet<string>): HitGroup[] {
  const byPath = new Map<string, Map<number, SymbolHit>>()
  for (const hit of [...lookup.definitions, ...lookup.usages]) {
    let lines = byPath.get(hit.path)
    if (!lines) {
      lines = new Map()
      byPath.set(hit.path, lines)
    }
    if (!lines.has(hit.line)) lines.set(hit.line, hit)
  }
  return [...byPath]
    .map(([path, lines]) => ({
      path,
      inChange: changed.has(path),
      hits: [...lines.values()].sort((a, b) => a.line - b.line),
    }))
    .sort(
      (a, b) =>
        Number(b.inChange) - Number(a.inChange) ||
        Number(PROSE.test(a.path)) - Number(PROSE.test(b.path)) ||
        (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
    )
}

/** How many mentions "Whole repo" holds, past the cap included. */
export function repoCount(lookup: SymbolLookup): number {
  return lookup.definitions.length + lookup.total
}

/** A path as the eye scans it: the file name, then its folder. */
export function splitPath(path: string): { name: string; dir: string } {
  const cut = path.lastIndexOf('/')
  return cut === -1
    ? { name: path, dir: '' }
    : { name: path.slice(cut + 1), dir: path.slice(0, cut) }
}
