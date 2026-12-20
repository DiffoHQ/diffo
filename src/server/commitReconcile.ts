import type { ChangesetSpec } from '../shared/types.js'
import {
  commitMessagesOf,
  followCommitLine,
  isMissingObject,
  listCommitMessages,
} from './commits.js'
import { listCommitShasAsync } from './git.js'
import type { CommitMessage, FollowedLine, ReviewStore } from './review.js'

export interface CommitReconcileDeps {
  listMessages: typeof listCommitMessages
  /** The branch's shas alone: no diffing, so cheap enough for every save. */
  listShas: typeof listCommitShasAsync
  messagesOf: typeof commitMessagesOf
  follow: typeof followCommitLine
}

const DEFAULT_DEPS: CommitReconcileDeps = {
  listMessages: listCommitMessages,
  listShas: listCommitShasAsync,
  messagesOf: commitMessagesOf,
  follow: followCommitLine,
}

export interface CommitReconciler {
  run(): Promise<void>
  schedule(): void
  cached(): { messages: number; lost: number; followed: number }
}

export function createCommitReconciler(
  root: string,
  spec: ChangesetSpec,
  review: ReviewStore,
  log: (line: string) => void,
  deps: CommitReconcileDeps = DEFAULT_DEPS,
): CommitReconciler {
  let latest = 0
  // The branch's shas at the last pass that reconciled commit layers: while
  // they stay the same, nothing those layers hang on has moved.
  let layerShas: string | null = null
  const oldMessages = new Map<string, CommitMessage>()
  const lostCommits = new Set<string>()
  const followed = new Map<string, FollowedLine | null>()
  const logged = new Set<string>()
  const logOnce = (key: string, line: string) => {
    if (logged.has(key)) return
    logged.add(key)
    log(line)
  }

  const run = async (): Promise<void> => {
    const state = review.get()
    const onCommit = state.threads.some(
      (t) =>
        t.anchor.kind === 'commit' ||
        (t.anchor.kind === 'hunk' &&
          (t.anchor.commit !== undefined || t.anchor.fromCommit !== undefined)),
    )
    // Commit layers follow their commit too, by its message, with or without threads.
    const onLayers = state.commitLayers !== undefined
    if (!onCommit) {
      oldMessages.clear()
      lostCommits.clear()
      followed.clear()
      logged.clear()
      if (!onLayers) return
    }
    const pass = ++latest
    let shas: string | null = null
    if (onLayers) {
      shas = (await deps.listShas(root, spec)).join(' ')
      if (pass !== latest) return
      if (!onCommit && shas === layerShas) return
    }
    const listed = await deps.listMessages(root, spec)
    if (pass !== latest) return
    if (onLayers && shas !== null) {
      review.reconcileCommitLayers(listed, layerShas !== null && shas !== layerShas)
      layerShas = shas
    }
    if (!onCommit) return
    review.reconcileCommits(listed)

    const stale = new Set(review.staleLineCommits(listed))
    for (const sha of oldMessages.keys()) if (!stale.has(sha)) oldMessages.delete(sha)
    for (const sha of lostCommits) if (!stale.has(sha)) lostCommits.delete(sha)
    const unreadable = new Set<string>()
    const wanted = [...stale].filter((sha) => !oldMessages.has(sha) && !lostCommits.has(sha))
    if (wanted.length > 0) {
      const { found, missing, failed } = await deps.messagesOf(root, wanted)
      for (const [sha, message] of found) oldMessages.set(sha, message)
      for (const sha of missing) lostCommits.add(sha)
      if (pass !== latest) return
      for (const [sha, err] of failed) {
        unreadable.add(sha)
        logOnce(`message:${sha}`, `commit ${sha.slice(0, 7)} not read: ${err.message}`)
      }
    }

    const moves = stale.size > 0 ? review.lineCommitMoves(listed, oldMessages) : []
    const keys = new Set(moves.map((move) => `${move.id}:${move.to}`))
    for (const key of followed.keys()) if (!keys.has(key)) followed.delete(key)
    for (const key of logged) {
      if (!key.startsWith('message:') && !keys.has(key)) logged.delete(key)
      if (key.startsWith('message:') && !stale.has(key.slice('message:'.length))) logged.delete(key)
    }
    const unsure = new Set<string>()
    for (const move of moves) {
      const key = `${move.id}:${move.to}`
      if (followed.has(key)) continue
      try {
        followed.set(key, await deps.follow(root, move.anchor, move.from, move.to))
      } catch (err) {
        if (isMissingObject(err)) {
          followed.set(key, null)
        } else {
          unsure.add(move.id)
          logOnce(key, `comment not followed to ${move.to.slice(0, 7)}: ${(err as Error).message}`)
        }
      }
    }
    if (pass !== latest) return
    for (const thread of review.get().threads) {
      const anchor = thread.anchor
      if (anchor.kind === 'hunk' && anchor.commit !== undefined && unreadable.has(anchor.commit)) {
        unsure.add(thread.id)
      }
    }
    if (stale.size > 0) {
      const lines = new Map<string, FollowedLine>()
      for (const [key, line] of followed) if (line) lines.set(key, line)
      review.reconcileLineCommits(listed, oldMessages, lines, unsure)
    }
    review.reconcileCommitHunks(listed, unsure)
  }

  return {
    run,
    cached: () => ({
      messages: oldMessages.size,
      lost: lostCommits.size,
      followed: followed.size,
    }),
    schedule: () => {
      run().catch((err: Error) => log(`commit threads not reconciled: ${err.message}`))
    },
  }
}
