import { isDocFile, isLockFile, isTestFile } from './fileKinds.js'
import type { FileChange } from './types.js'

/**
 * How much of the change's code a reviewer agent read, and whether that is
 * enough to finish. Measured in changed lines, not files: a two-line import
 * fix and a rewrite are not the same read. Tests, docs, lock files and what
 * has no text diff are left out, for every role alike: the bar is about the
 * code, and a role that reads tests or docs reads them on top of it.
 */
export const COVERAGE_BAR = 0.8

/** At or under either size the whole of the code is read: one unread file in
 * a change this small may be the change. */
export const COVERAGE_SMALL = { files: 5, lines: 200 } as const

/** How many unread files a send-back names. */
export const COVERAGE_LIST_MAX = 12

export interface CoverageGate {
  /** Changed code lines in the change, and how many of them it read. */
  lines: number
  read: number
  /** read / lines, 1 when there is no code to read. */
  share: number
  /** The bar it had to reach: COVERAGE_BAR, or 1 on a small change. */
  bar: number
  met: boolean
  /** Code files it did not read, the biggest first. */
  unread: { path: string; lines: number }[]
}

/** A file whose changed lines count toward the bar. */
export function isCoverageCode(file: FileChange): boolean {
  return (
    file.kind === 'text' &&
    !file.tooLarge &&
    !isTestFile(file.path) &&
    !isDocFile(file.path) &&
    !isLockFile(file.path)
  )
}

export function changedLines(file: FileChange): number {
  return file.hunks.reduce((n, h) => n + h.lines.filter((l) => l.kind !== 'context').length, 0)
}

/**
 * `fetched`: the files it pulled through `diffo diff`; `skipped`: the ones it
 * says it did not read. A file counts as read when it was fetched and not
 * named as skipped.
 */
export function coverageGate(
  files: readonly FileChange[],
  fetched: readonly string[],
  skipped: readonly string[],
): CoverageGate {
  const code = files
    .filter(isCoverageCode)
    .map((f) => ({ path: f.path, lines: changedLines(f) }))
    .filter((f) => f.lines > 0)
  const read = new Set(fetched.filter((p) => !skipped.includes(p)))
  const lines = code.reduce((n, f) => n + f.lines, 0)
  const readLines = code.filter((f) => read.has(f.path)).reduce((n, f) => n + f.lines, 0)
  const small = code.length <= COVERAGE_SMALL.files || lines <= COVERAGE_SMALL.lines
  const bar = small ? 1 : COVERAGE_BAR
  const share = lines === 0 ? 1 : readLines / lines
  return {
    lines,
    read: readLines,
    share,
    bar,
    met: share >= bar,
    unread: code.filter((f) => !read.has(f.path)).sort((a, b) => b.lines - a.lines),
  }
}
