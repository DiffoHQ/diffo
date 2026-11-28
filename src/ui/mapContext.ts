import { createContext, useContext } from 'react'
import type { ReviewThread } from '../shared/review.js'
import type { FileChange } from '../shared/types.js'
import type { MapSize } from './changesetMap.js'
import type { ResolvedLayer } from './layers.js'
import type { MapColor } from './mapPref.js'
import type { ThreadItem } from './threads.js'

/**
 * What a changeset map needs to draw, wherever it is drawn: the review's files
 * and where the reviewer stands in them. The review provides it once; every
 * ```changeset-map card in a comment reads it from here — so a map in a
 * comment is always the live change, never a picture of it from when the
 * comment was written.
 */
export interface MapData {
  files: FileChange[]
  viewed: ReadonlySet<string>
  selectedPath: string | null
  changed: ReadonlySet<string>
  threads: Map<string, ReviewThread[]>
  attention: Map<string, ThreadItem[]>
  layers: readonly ResolvedLayer[]
  color: MapColor
  onColor: (color: MapColor) => void
  size: MapSize
  onSize: (size: MapSize) => void
  onPickFile: (path: string) => void
  onPickStep: (index: number) => void
  /** Show the map large, in a dialog — colored `color` when the card asked
   * for one. */
  onOpen: (color?: MapColor) => void
}

export const MapContext = createContext<MapData | null>(null)

/** Null outside a review — a repo file's preview, a test — where a fence stays code. */
export function useMapData(): MapData | null {
  return useContext(MapContext)
}
