import type { FileChange } from '../shared/types.js'
import { isFileViewed } from './fileMarks.js'
import { type LayerListKind, layerReadEntries } from './layerListPref.js'
import { entryViewed, layerKey, type ResolvedLayer } from './layers.js'

export interface CommitStop {
  sha: string
  layer: string | null
  title: string
}

export interface UnreadStop {
  sha: string
  file: FileChange
  hunk: string | null
  layer: string | null
}

function holds(layer: ResolvedLayer, path: string, hunkId?: string): boolean {
  return layer.files.some(
    (f) =>
      f.file.path === path &&
      (hunkId === undefined || !f.partial || f.hunks.some((h) => h.id === hunkId)),
  )
}

export function commitLayerFor(
  layers: readonly ResolvedLayer[],
  current: string | null,
  path: string,
  hunkId?: string,
): string | null {
  if (layers.length === 0) return current
  const here = layers.find((l) => layerKey(l) === current) ?? layers[0]!
  if (holds(here, path, hunkId)) return current
  const target =
    (hunkId !== undefined ? layers.find((l) => holds(l, path, hunkId)) : undefined) ??
    layers.find((l) => holds(l, path))
  return target ? layerKey(target) : current
}

export function stepCommitStop(
  commits: readonly { sha: string; subject: string }[],
  index: number,
  layersBySha: ReadonlyMap<string, readonly ResolvedLayer[]>,
  layerIndex: number,
  dir: 1 | -1,
): CommitStop | null {
  const here = commits[index]
  const own = here ? layersBySha.get(here.sha) : undefined
  const inLayer = own && layerIndex >= 0 ? own[layerIndex + dir] : undefined
  if (here && inLayer) return { sha: here.sha, layer: layerKey(inLayer), title: inLayer.title }
  const next = commits[index + dir]
  if (!next) return null
  const layers = layersBySha.get(next.sha)
  const land = layers && layers.length > 0 ? (dir < 0 ? layers.at(-1) : layers[0]) : undefined
  return land
    ? { sha: next.sha, layer: layerKey(land), title: land.title }
    : { sha: next.sha, layer: null, title: next.subject }
}

export function nextUnreadStop(
  commits: readonly { sha: string; files: readonly FileChange[] | undefined }[],
  index: number,
  layersBySha: ReadonlyMap<string, readonly ResolvedLayer[]>,
  layerIndex: number,
  viewed: ReadonlySet<string>,
  kind: LayerListKind,
): UnreadStop | null {
  const unreadIn = (
    sha: string,
    files: readonly FileChange[] | undefined,
    from: number,
  ): UnreadStop | null => {
    const layers = layersBySha.get(sha)
    if (!layers || layers.length === 0) {
      const file = files?.find((f) => !isFileViewed(f, viewed))
      return file ? { sha, file, hunk: null, layer: null } : null
    }
    for (const layer of [...layers.slice(from), ...layers.slice(0, from)]) {
      const hit = layerReadEntries(layer, kind).find((e) => !entryViewed(e, viewed))
      if (hit)
        return { sha, file: hit.file, hunk: hit.hunks[0]?.id ?? null, layer: layerKey(layer) }
    }
    return null
  }
  for (let i = Math.max(index, 0); i < commits.length; i++) {
    const commit = commits[i]!
    const hit = unreadIn(commit.sha, commit.files, i === index ? Math.max(layerIndex, 0) : 0)
    if (hit) return hit
  }
  return null
}
