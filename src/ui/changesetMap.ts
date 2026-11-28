import type { FileChange } from '../shared/types.js'
import { buildTree, type TreeNode } from './components/Nav.js'
import { isGenerated } from './diffStub.js'
import type { ResolvedLayer } from './layers.js'
import type { MapColor } from './mapPref.js'

/**
 * The changeset map: the whole change as one picture, a treemap whose boxes are
 * the files, nested in their folders, each sized by how much of it changed. It
 * answers "where does this change land?" before a line is read. Everything here
 * is pure — the component only draws what `layoutMap` returns.
 */

/** What a box's area stands for. `lines`: every changed line. `code`: the
 * lines that carry logic — blank lines drop out, and files whose lines are
 * mostly not logic (styles, docs, data, config) count a quarter, generated
 * files a twentieth. A 900-line stylesheet then stops crowding out a 20-line
 * change to a parser. */
export type MapSize = 'lines' | 'code'

/** Styles, docs, data and config: their lines are real, but rarely logic. */
const LIGHT =
  /\.(css|scss|sass|less|styl|md|mdx|markdown|rst|txt|json|jsonc|json5|ya?ml|toml|ini|cfg|conf|env|csv|tsv|svg|xml|html?)$/i

export const LIGHT_FACTOR = 0.25
export const GENERATED_FACTOR = 0.05

export interface LineCounts {
  additions: number
  deletions: number
}

export function lineCounts(file: FileChange): LineCounts {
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

/** A file's area on the map. Never below one: a rename, a binary, or a file
 * whose patch was too large to hold still changed, and still gets a place. */
export function fileWeight(file: FileChange, size: MapSize): number {
  let n = 0
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind === 'context') continue
      if (size === 'code' && line.text.trim() === '') continue
      n++
    }
  }
  if (size === 'code') {
    if (isGenerated(file.path)) n *= GENERATED_FACTOR
    else if (LIGHT.test(file.path)) n *= LIGHT_FACTOR
  }
  return Math.max(n, 1)
}

/** How a file changed, in five steps from all-new to all-gone — the map's
 * default color. `none` is a file with no changed lines: a rename, a binary. */
export type ChangeTone = 'added' | 'grown' | 'reworked' | 'shrunk' | 'removed' | 'none'

export function changeTone(file: FileChange): ChangeTone {
  if (file.status === 'added') return 'added'
  if (file.status === 'deleted') return 'removed'
  const { additions, deletions } = lineCounts(file)
  const total = additions + deletions
  if (total === 0) return 'none'
  const share = additions / total
  if (share >= 0.95) return 'added'
  if (share >= 0.65) return 'grown'
  if (share > 0.35) return 'reworked'
  if (share > 0.05) return 'shrunk'
  return 'removed'
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Squarified treemap (Bruls, Huizing, van Wijk): lay the values out in rows
 * along the shorter side of what is left, closing a row as soon as adding the
 * next value would make its worst aspect ratio worse. Largest first, so the
 * big boxes sit top-left where the eye starts.
 */
export function squarify<T>(
  items: readonly { value: number; item: T }[],
  rect: Rect,
  /** The thinnest a row may be. A last, small value otherwise ends up as a
   * strip a pixel or two thick: the right area, in a shape no one can see or
   * click. A row this thick takes its room from the rows after it. */
  minThick = 0,
): { item: T; rect: Rect }[] {
  const list = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value)
  if (list.length === 0 || rect.w <= 0 || rect.h <= 0) return []
  const out: { item: T; rect: Rect }[] = []
  let free: Rect = { ...rect }
  // Areas are worked out against what is left, row by row, so a row forced
  // thicker than its share squeezes the rest instead of overflowing the box.
  let remaining = list.reduce((s, i) => s + i.value, 0)
  const scale = () => (remaining > 0 ? (free.w * free.h) / remaining : 0)

  const worst = (row: readonly { value: number }[], side: number, k: number) => {
    let sum = 0
    let max = 0
    let min = Number.POSITIVE_INFINITY
    for (const { value } of row) {
      const area = value * k
      sum += area
      if (area > max) max = area
      if (area < min) min = area
    }
    const s2 = side * side
    return Math.max((s2 * max) / (sum * sum), (sum * sum) / (s2 * min))
  }

  const lay = (row: readonly { item: T; value: number }[], last: boolean) => {
    const value = row.reduce((s, i) => s + i.value, 0)
    const k = scale()
    // A row runs `across` the short side; it grows into the long one.
    const across = Math.min(free.w, free.h)
    const along = Math.max(free.w, free.h)
    // The last row takes everything left. Any other is at least `minThick`,
    // and leaves at least that much for the rows still to come.
    const reserve = Math.min(minThick, along / 2)
    const thick = last ? along : Math.min(along - reserve, Math.max((value * k) / across, reserve))
    let at = 0
    for (const { item, value: v } of row) {
      const len = (v / value) * across
      out.push({
        item,
        rect:
          free.w >= free.h
            ? { x: free.x, y: free.y + at, w: thick, h: len }
            : { x: free.x + at, y: free.y, w: len, h: thick },
      })
      at += len
    }
    free =
      free.w >= free.h
        ? { x: free.x + thick, y: free.y, w: Math.max(0, free.w - thick), h: free.h }
        : { x: free.x, y: free.y + thick, w: free.w, h: Math.max(0, free.h - thick) }
    remaining -= value
  }

  let row: { item: T; value: number }[] = []
  for (let i = 0; i < list.length; ) {
    const next = list[i]!
    const side = Math.min(free.w, free.h)
    const k = scale()
    if (row.length === 0 || worst([...row, next], side, k) <= worst(row, side, k)) {
      row.push(next)
      i++
    } else {
      lay(row, false)
      row = []
    }
  }
  if (row.length > 0) lay(row, true)
  return out
}

export interface MapTile {
  file: FileChange
  rect: Rect
  weight: number
}

export interface MapFolder {
  path: string
  /** The folder as the file tree names it: a chain of single folders reads as
   * one, `ui/components`. */
  name: string
  rect: Rect
  weight: number
  depth: number
  /** Big enough to carry its name in a strip along its top. */
  labelled: boolean
}

export interface MapLayout {
  tiles: MapTile[]
  folders: MapFolder[]
  total: number
}

/** The least of the canvas any box is drawn at, whatever its weight: a
 * four-line edit beside a thousand-line one is still a file to read, so it gets
 * a box you can see and click. Only the drawing is floored; the shares the map
 * reports stay true. */
export const MIN_SHARE = 0.006

/** The thinnest a row of boxes is drawn (see `squarify`). */
export const MIN_THICK = 20

/** Space between sibling boxes, inside a folder's edge, and the folder's name strip. */
export const MAP_GAP = 3
export const FOLDER_PAD = 4
export const FOLDER_HEAD = 19

function leaves(node: TreeNode): TreeNode[] {
  return node.kind === 'file' ? [node] : node.children.flatMap(leaves)
}

function nodeWeight(node: TreeNode, weights: ReadonlyMap<string, number>): number {
  if (node.kind === 'file') return weights.get(node.file.path) ?? 1
  return node.children.reduce((s, c) => s + nodeWeight(c, weights), 0)
}

/** The whole map, laid out into `width` × `height`. Folders nest the way the
 * Files tab nests them (`buildTree`), so the two always agree. */
export function layoutMap(
  files: readonly FileChange[],
  size: MapSize,
  width: number,
  height: number,
): MapLayout {
  const weights = new Map(files.map((f) => [f.path, fileWeight(f, size)]))
  const tiles: MapTile[] = []
  const folders: MapFolder[] = []
  const total = [...weights.values()].reduce((s, w) => s + w, 0)
  const floor = total * MIN_SHARE

  const place = (nodes: readonly TreeNode[], rect: Rect, depth: number) => {
    const placed = squarify(
      nodes.map((n) => ({ value: Math.max(nodeWeight(n, weights), floor), item: n })),
      rect,
      MIN_THICK,
    )
    for (const { item, rect: r } of placed) {
      const cell = {
        x: r.x + MAP_GAP / 2,
        y: r.y + MAP_GAP / 2,
        w: Math.max(0, r.w - MAP_GAP),
        h: Math.max(0, r.h - MAP_GAP),
      }
      if (item.kind === 'file') {
        tiles.push({ file: item.file, rect: cell, weight: weights.get(item.file.path) ?? 1 })
        continue
      }
      const labelled = cell.w >= 44 && cell.h >= FOLDER_HEAD + 16
      folders.push({
        path: item.path,
        name: item.name,
        rect: cell,
        weight: nodeWeight(item, weights),
        depth,
        labelled,
      })
      const top = labelled ? FOLDER_HEAD : FOLDER_PAD
      const inner = {
        x: cell.x + FOLDER_PAD,
        y: cell.y + top,
        w: cell.w - FOLDER_PAD * 2,
        h: cell.h - top - FOLDER_PAD,
      }
      // Too small to frame a box you can click: its files fill the folder's
      // box as it stands, so none of them drops off the map.
      if (inner.w >= 12 && inner.h >= 12) place(item.children, inner, depth + 1)
      else place(item.children.flatMap(leaves), cell, depth + 1)
    }
  }

  // A change that sits in one folder needs no frame round the whole map: the
  // summary line already names the folder.
  let top = buildTree([...files])
  while (top.length === 1 && top[0]!.kind === 'dir') top = top[0]!.children
  place(top, { x: 0, y: 0, w: width, h: height }, 0)
  return { tiles, folders, total }
}

export interface FolderShare {
  /** The folder the files sit in directly; '' for the repository root. */
  path: string
  files: FileChange[]
  weight: number
  /** Of the whole map, 0–1. */
  share: number
}

const dirname = (path: string) => {
  const at = path.lastIndexOf('/')
  return at === -1 ? '' : path.slice(0, at)
}

/** The change by folder, largest first: each file counted in the folder it
 * sits in directly, so `src/ui` and `src/ui/components` are two rows. */
export function folderShares(files: readonly FileChange[], size: MapSize): FolderShare[] {
  const groups = new Map<string, FolderShare>()
  let total = 0
  for (const file of files) {
    const w = fileWeight(file, size)
    total += w
    const key = dirname(file.path)
    const group = groups.get(key) ?? { path: key, files: [], weight: 0, share: 0 }
    group.files.push(file)
    group.weight += w
    groups.set(key, group)
  }
  const out = [...groups.values()]
  for (const g of out) g.share = total > 0 ? g.weight / total : 0
  return out.sort((a, b) => b.weight - a.weight || a.path.localeCompare(b.path))
}

/**
 * The step each file mostly reads in: the layer whose entries hold the most
 * of its changed lines, the earlier one on a tie. A file the agent split across
 * steps still gets one color — the step it is mostly about.
 */
export function stepByPath(layers: readonly ResolvedLayer[]): Map<string, ResolvedLayer> {
  const best = new Map<string, { layer: ResolvedLayer; lines: number }>()
  for (const layer of layers) {
    for (const entry of layer.files) {
      let lines = 0
      for (const hunk of entry.hunks) {
        for (const line of hunk.lines) if (line.kind !== 'context') lines++
      }
      const path = entry.file.path
      const had = best.get(path)
      if (!had || lines > had.lines) best.set(path, { layer, lines })
    }
  }
  return new Map([...best].map(([path, { layer }]) => [path, layer]))
}

/** The categorical colors steps are drawn in; step n takes `(n - 1) % STEP_HUES + 1`. */
export const STEP_HUES = 8

export function stepHue(layer: ResolvedLayer | undefined): number | null {
  if (!layer || layer.number === null) return null
  return ((layer.number - 1) % STEP_HUES) + 1
}

/** The fence that draws the map in a comment: ```changeset-map. */
export const MAP_FENCE = 'changeset-map'

const COLORS: readonly MapColor[] = ['change', 'review', 'steps']

/**
 * What a ```changeset-map fence asks for, one `key: value` a line. Only
 * `color` today — `change`, `review` or `steps` — and anything else is ignored,
 * so a typo costs the card its option, never the card.
 */
export function mapFenceColor(body: string): MapColor | undefined {
  for (const line of body.split('\n')) {
    const m = /^\s*color\s*[:=]\s*(\w+)\s*$/i.exec(line)
    const color = m?.[1]?.toLowerCase()
    if (color && (COLORS as readonly string[]).includes(color)) return color as MapColor
  }
  return undefined
}
