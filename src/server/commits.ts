import { type HunkAnchor, indexOfSideLine } from '../shared/anchors.js'
import type { AnchoredCommit } from '../shared/review.js'
import type {
  ChangesetSpec,
  CommitChangeset,
  CommitInfo,
  CommitsResponse,
  FileChange,
} from '../shared/types.js'
import { UNCOMMITTED } from '../shared/types.js'
import {
  getCommitDiffAsync,
  getCommitMessageAsync,
  getFileDiffAsync,
  getFullDiffAsync,
  listCommitShasAsync,
  listCommitsAsync,
} from './git.js'
import { parsePatch } from './parse.js'
import type { CommitMessage, FollowedLine } from './review.js'

function stats(files: FileChange[]) {
  let additions = 0
  let deletions = 0
  for (const file of files) {
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.kind === 'add') additions++
        else if (line.kind === 'del') deletions++
      }
    }
  }
  return { files: files.length, additions, deletions }
}

/** A commit's diff has no working-tree file to size a trailing gap from, so
 * `newLineCount` stays unknown and that gap is simply not offered. The other
 * gaps read the file at `rev`, the commit's own version. */
const commitFiles = (raw: string, rev?: string): FileChange[] =>
  parsePatch(raw).map((file) => ({
    ...file,
    staged: false,
    newLineCount: null,
    ...(rev ? { rev } : {}),
  }))

/**
 * The tab fetches every commit's diff at once, and each is a git process: a
 * few at a time keeps a long branch from spawning one per commit in a burst.
 */
const GIT_SLOTS = 4
let gitBusy = 0
const gitWaiting: (() => void)[] = []
export async function withGitSlot<T>(work: () => Promise<T>): Promise<T> {
  if (gitBusy >= GIT_SLOTS) await new Promise<void>((resolve) => gitWaiting.push(resolve))
  gitBusy++
  try {
    return await work()
  } finally {
    gitBusy--
    gitWaiting.shift()?.()
  }
}

/** Whether `sha` is a full sha of one of the changeset's commits: the cheap
 * listing answers, so a reviewer-typed ref never reaches git as one. */
export async function isListedCommit(
  root: string,
  spec: ChangesetSpec,
  sha: string,
): Promise<boolean> {
  if (!/^[0-9a-f]{40}$/.test(sha)) return false
  return withGitSlot(async () => (await listCommitShasAsync(root, spec)).includes(sha))
}

const uncommittedFiles = async (root: string): Promise<FileChange[]> =>
  commitFiles(await getFullDiffAsync(root, { kind: 'working-tree' }))

/**
 * The changeset's commits, oldest first. A branch review's diff runs from the
 * merge-base to the *working tree*, so edits not yet committed are part of what
 * is under review: they follow the commits as one more entry, when there are any.
 */
export async function listCommits(root: string, spec: ChangesetSpec): Promise<CommitsResponse> {
  const raw = await listCommitsAsync(root, spec)
  if (raw.length === 0) return { commits: [] }
  const commits: CommitInfo[] = raw.map((c) => ({
    sha: c.sha,
    short: c.short,
    subject: c.subject,
    body: c.body,
    author: c.author,
    at: c.at,
    stats: c.stats,
  }))
  const pending = await uncommittedFiles(root)
  if (pending.length > 0) {
    commits.push({
      sha: UNCOMMITTED,
      short: '',
      subject: 'Uncommitted changes',
      body: '',
      author: null,
      at: null,
      stats: stats(pending),
    })
  }
  return { commits }
}

/**
 * One listed commit's own diff. The sha must be one `listCommits` returns: the
 * route never hands git a ref the reviewer typed, only a full sha it already
 * listed — checked against the cheap sha listing, not the one that diffs every
 * commit for its stats. Null when it is not in the changeset.
 */
export async function getCommitChangeset(
  root: string,
  spec: ChangesetSpec,
  sha: string,
): Promise<CommitChangeset | null> {
  if (sha === UNCOMMITTED) {
    if (spec.kind !== 'branch') return null
    return { sha, files: await uncommittedFiles(root) }
  }
  if (!(await isListedCommit(root, spec, sha))) return null
  const raw = await withGitSlot(() => getCommitDiffAsync(root, sha))
  return { sha, files: commitFiles(raw, sha) }
}

/** A listed commit's message, or null when the sha is not one of the
 * changeset's commits — the same guard as its diff. */
export async function getCommitMessage(
  root: string,
  spec: ChangesetSpec,
  sha: string,
): Promise<AnchoredCommit | null> {
  if (!(await isListedCommit(root, spec, sha))) return null
  const { subject, body } = await withGitSlot(() => getCommitMessageAsync(root, sha))
  return { subject, ...(body ? { body } : {}) }
}

/** Each listed commit's sha and message, for following commit threads across
 * a rebase. Empty where the changeset is not made of commits. */
export async function listCommitMessages(
  root: string,
  spec: ChangesetSpec,
): Promise<CommitMessage[]> {
  if (spec.kind !== 'branch') return []
  const raw = await withGitSlot(() => listCommitsAsync(root, spec))
  return raw.map(({ sha, subject, body }) => ({ sha, subject, body }))
}

export interface CommitMessages {
  found: Map<string, CommitMessage>
  missing: string[]
  failed: [string, Error][]
}

export async function commitMessagesOf(
  root: string,
  shas: readonly string[],
): Promise<CommitMessages> {
  const out: CommitMessages = { found: new Map(), missing: [], failed: [] }
  for (const sha of shas) {
    try {
      const message = await withGitSlot(() => getCommitMessageAsync(root, sha))
      out.found.set(sha, { sha, ...message })
    } catch (err) {
      if (isMissingObject(err)) out.missing.push(sha)
      else out.failed.push([sha, err as Error])
    }
  }
  return out
}

export function isMissingObject(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /bad object|bad revision|unknown revision|not a valid object name/i.test(message)
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

export function lineThroughDiff(diff: string, line: number): number | null {
  let delta = 0
  for (const row of diff.split('\n')) {
    const m = HUNK_HEADER.exec(row)
    if (!m) continue
    const oldStart = Number(m[1])
    const oldCount = m[2] === undefined ? 1 : Number(m[2])
    const newCount = m[4] === undefined ? 1 : Number(m[4])
    if (oldCount === 0) {
      if (line <= oldStart) break
      delta += newCount
      continue
    }
    if (line < oldStart) break
    if (line < oldStart + oldCount) return null
    delta += newCount - oldCount
  }
  return line + delta
}

export async function followCommitLine(
  root: string,
  anchor: HunkAnchor,
  from: string,
  to: string,
): Promise<FollowedLine | null> {
  const [a, b] = anchor.side === 'new' ? [from, to] : [`${from}^`, `${to}^`]
  {
    const diff = await withGitSlot(() => getFileDiffAsync(root, a, b, anchor.path))
    const line = lineThroughDiff(diff, anchor.line)
    if (line === null) return null
    const endLine = anchor.endLine === undefined ? undefined : lineThroughDiff(diff, anchor.endLine)
    if (endLine === null) return null
    const files = commitFiles(await withGitSlot(() => getCommitDiffAsync(root, to)), to)
    const hunk = files
      .find((f) => f.path === anchor.path)
      ?.hunks.find(
        (h) =>
          indexOfSideLine(h.lines, anchor.side, line) !== -1 &&
          (endLine === undefined || indexOfSideLine(h.lines, anchor.side, endLine) !== -1),
      )
    if (!hunk) return null
    return { hunkId: hunk.id, line, ...(endLine !== undefined ? { endLine } : {}) }
  }
}
