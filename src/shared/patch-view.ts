import type { FileChange } from './types.js'

export interface PatchViewResult {
  file: FileChange
  headLines: string[]
  origins: PatchLineOrigin[]
}

export type PatchSide = 'old' | 'new'

export interface PatchLineOrigin {
  patchSide: PatchSide
  patchLine: number
  sourceSide: PatchSide
  sourceLine: number
}
