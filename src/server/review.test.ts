import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type Anchor, type Coverage, REVIEWER_LIMITS } from '../shared/review.js'
import type { ChangesetSpec } from '../shared/types.js'
import { DiffoDb } from './db.js'
import { parseReview, ReviewStore } from './review.js'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn()
})

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'diffo-review-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function makeStore(root: string): ReviewStore {
  const dbDir = `${root}-db`
  cleanups.push(() => rmSync(dbDir, { recursive: true, force: true }))
  return new ReviewStore(root, new DiffoDb(join(dbDir, 'diffo.db')), SPEC)
}

const SPEC: ChangesetSpec = { kind: 'working-tree' }

const hunkAnchor = (hunkId = 'abc123'): Anchor => ({
  kind: 'hunk',
  hunkId,
  path: 'src/a.ts',
  side: 'new',
  line: 12,
})

const coverage = (): Coverage => ({
  viewedHunks: 1,
  totalHunks: 1,
  viewedFiles: 1,
  totalFiles: 1,
  skippedFiles: [],
})

describe('ReviewStore', () => {
  it('persists threads in the DB and never writes into the worktree', () => {
    const root = tempRoot()
    const store = makeStore(root)

    const thread = store.createThread(hunkAnchor(), 'rename this', { codeContext: '+const x = 1' })
    expect(thread.state).toBe('open')
    expect(thread.messages).toHaveLength(1)
    expect(thread.messages[0]!.author).toBe('reviewer')

    expect(existsSync(join(root, '.diffo'))).toBe(false)

    const reread = makeStore(root)
    expect(reread.get().threads).toEqual([thread])
  })

  it('a brief keeps its mark across a restart, and a re-post still replaces it', () => {
    const root = tempRoot()
    const store = makeStore(root)
    const brief = store.createThread(
      { kind: 'changeset' },
      'Adds weekly emails.',
      null,
      undefined,
      'agent',
      {
        brief: true,
      },
    )
    const reread = makeStore(root)
    expect(reread.brief()?.id).toBe(brief.id)
    expect(reread.replaceBrief(brief.id, 'Adds a weekly email, off by default.')?.brief).toBe(true)
    expect(makeStore(root).brief()?.messages[0]?.text).toBe('Adds a weekly email, off by default.')
  })

  it('two repos in one DB never see each other', () => {
    const rootA = tempRoot()
    const rootB = tempRoot()
    const db = new DiffoDb(join(`${rootA}-db`, 'diffo.db'))
    cleanups.push(() => rmSync(`${rootA}-db`, { recursive: true, force: true }))
    const a = new ReviewStore(rootA, db, SPEC)
    const b = new ReviewStore(rootB, db, SPEC)
    a.createThread(hunkAnchor(), 'only in A', null)
    expect(b.get().threads).toEqual([])
    expect(new ReviewStore(rootB, db, SPEC).get().threads).toEqual([])
    expect(new ReviewStore(rootA, db, SPEC).get().threads).toHaveLength(1)
  })

  it('the same directory on two bases keeps two reviews', () => {
    const root = tempRoot()
    const db = new DiffoDb(join(`${root}-db`, 'diffo.db'))
    cleanups.push(() => rmSync(`${root}-db`, { recursive: true, force: true }))
    const working = new ReviewStore(root, db, { kind: 'working-tree' })
    const vsMain = new ReviewStore(root, db, { kind: 'branch', base: 'main' })
    working.createThread(hunkAnchor(), 'about my uncommitted work', null)
    expect(vsMain.get().threads).toEqual([])
    expect(new ReviewStore(root, db, { kind: 'working-tree' }).get().threads).toHaveLength(1)
  })

  it('a checkout swaps the review instead of dragging threads across', () => {
    const root = tempRoot()
    const db = new DiffoDb(join(`${root}-db`, 'diffo.db'))
    cleanups.push(() => rmSync(`${root}-db`, { recursive: true, force: true }))
    const store = new ReviewStore(root, db, SPEC)
    expect(store.scope.branch).toBe('')
    store.createThread(hunkAnchor(), 'about the first branch', null)

    let notified = -1
    store.subscribe((state) => {
      notified = state.threads.length
    })
    store.rescope('feature/x')
    expect(store.get().threads).toEqual([])
    expect(notified).toBe(0)

    store.createThread(hunkAnchor(), 'about feature/x', null)
    store.rescope('')
    expect(store.get().threads.map((t) => t.messages[0]!.text)).toEqual(['about the first branch'])
    store.rescope('feature/x')
    expect(store.get().threads.map((t) => t.messages[0]!.text)).toEqual(['about feature/x'])
  })

  it('reply, send, resolve walk the state machine', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor(), 'why this?', null)

    const replied = store.addMessage(thread.id, 'agent', 'because X')
    expect(replied!.messages.map((m) => m.author)).toEqual(['reviewer', 'agent'])

    expect(store.send(thread.id)!.state).toBe('sent')
    expect(store.send(thread.id)!.state).toBe('sent')

    expect(store.setState(thread.id, 'resolved')!.state).toBe('resolved')
    expect(store.addMessage('nope', 'reviewer', 'x')).toBeNull()
  })

  it('removeThread drops it for good and persists the removal', () => {
    const root = tempRoot()
    const store = makeStore(root)
    const keep = store.createThread(hunkAnchor('keep'), 'keep me', null)
    const noise = store.createThread(hunkAnchor('noise'), 'stray thought', null)

    expect(store.removeThread(noise.id)).toBe(true)
    expect(store.get().threads.map((t) => t.id)).toEqual([keep.id])
    expect(store.removeThread(noise.id)).toBe(false)
    expect(store.removeThread('never-existed')).toBe(false)

    expect(
      makeStore(root)
        .get()
        .threads.map((t) => t.id),
    ).toEqual([keep.id])
  })

  it('reset empties the review, returns the ids, and persists', () => {
    const root = tempRoot()
    const store = makeStore(root)
    const a = store.createThread(hunkAnchor('a'), 'one', null)
    const b = store.createThread(hunkAnchor('b'), 'two', null)

    expect(store.reset().sort()).toEqual([a.id, b.id].sort())
    expect(store.get().threads).toEqual([])
    expect(store.reset()).toEqual([])
    expect(makeStore(root).get().threads).toEqual([])
  })

  it('reset takes lastFinish and the landed marker too, but leaves seenHead', () => {
    const root = tempRoot()
    const store = makeStore(root)
    store.createThread(hunkAnchor(), 'old round', null)
    store.recordFinish(['h1'], coverage())
    store.noteHead('base')
    store.markLanded({ sha: 'landing', subject: 'ship it', at: new Date().toISOString() })

    store.reset()

    const state = makeStore(root).get()
    expect(state.threads).toEqual([])
    // A surviving lastFinish would carry dead hunk ids into the next review's
    // "since last review" lens; a surviving marker would re-offer the clearing.
    expect(state.lastFinish).toBeUndefined()
    expect(state.landed).toBeUndefined()
    expect(state.seenHead).toBe('base')
  })

  it('the landed marker and seenHead persist and clear on their own', () => {
    const root = tempRoot()
    const store = makeStore(root)
    store.noteHead('base')
    store.markLanded({ sha: 'landing', subject: 'ship it', at: '2026-08-22T00:00:00.000Z' })

    const reread = makeStore(root)
    expect(reread.get().seenHead).toBe('base')
    expect(reread.get().landed).toEqual({
      sha: 'landing',
      subject: 'ship it',
      at: '2026-08-22T00:00:00.000Z',
    })

    reread.clearLanded()
    expect(makeStore(root).get().landed).toBeUndefined()
    expect(makeStore(root).get().seenHead).toBe('base')
  })

  it('removeThread notifies subscribers', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor(), 'noise', null)
    let seen = -1
    store.subscribe((state) => {
      seen = state.threads.length
    })
    store.removeThread(thread.id)
    expect(seen).toBe(0)
  })

  it("an offered reply rides the agent message, never the reviewer's, and survives a reload", () => {
    const root = tempRoot()
    const store = makeStore(root)
    const opened = store.createThread(hunkAnchor('h1'), 'fold these?', null, undefined, 'agent', {
      suggestedReply: 'fold them',
    })
    expect(opened.messages[0]).toMatchObject({ author: 'agent', suggestedReply: 'fold them' })

    const asked = store.createThread(hunkAnchor('h2'), 'why?', null, undefined, 'reviewer', {
      suggestedReply: 'ignored',
    })
    expect(asked.messages[0]!.suggestedReply).toBeUndefined()

    store.addMessage(
      asked.id,
      'agent',
      'want me to rename it?',
      false,
      undefined,
      false,
      'yes, rename',
    )
    store.addMessage(asked.id, 'reviewer', 'hmm', false, undefined, false, 'ignored')
    const messages = store.get().threads[1]!.messages
    expect(messages[1]!.suggestedReply).toBe('yes, rename')
    expect(messages[2]!.suggestedReply).toBeUndefined()

    const reloaded = makeStore(root).get().threads
    expect(reloaded[0]!.messages[0]!.suggestedReply).toBe('fold them')
    expect(reloaded[1]!.messages[1]!.suggestedReply).toBe('yes, rename')
  })

  it("a suggested PR comment rides the agent's message, is decided once, and survives a reload", () => {
    const root = tempRoot()
    const store = makeStore(root)
    const asked = store.createThread(hunkAnchor('h1'), 'does this reset the streak?', null)
    store.addMessage(
      asked.id,
      'agent',
      'yes',
      false,
      undefined,
      false,
      undefined,
      'Keep the streak?',
    )
    const message = store.get().threads[0]!.messages[1]!
    expect(message.prComment).toEqual({ text: 'Keep the streak?' })

    // The reviewer cannot carry one; a reviewer-side origin is only for public drafts.
    store.addMessage(asked.id, 'reviewer', 'ok', false, undefined, false, undefined, 'ignored')
    expect(store.get().threads[0]!.messages[2]!.prComment).toBeUndefined()
    const own = store.createThread(hunkAnchor('h2'), 'draft', null, undefined, 'reviewer', {
      prComment: 'ignored',
      origin: { threadId: asked.id, messageId: message.id, edited: true },
    })
    expect(own.messages[0]!.prComment).toBeUndefined()
    expect(own.origin).toBeUndefined()

    const draft = store.createThread(
      hunkAnchor('h1'),
      'Keep the streak!',
      null,
      undefined,
      'reviewer',
      {
        audience: 'pr',
        origin: { threadId: asked.id, messageId: message.id, edited: true },
      },
    )
    expect(draft.origin).toEqual({ threadId: asked.id, messageId: message.id, edited: true })

    const at = '2026-10-02T00:00:00Z'
    const decided = store.decidePrComment(asked.id, message.id, {
      kind: 'added',
      draftThreadId: draft.id,
      edited: true,
      at,
    })
    expect(decided!.messages[1]!.prComment!.outcome).toMatchObject({
      kind: 'added',
      draftThreadId: draft.id,
    })
    // Decided once: a second decision is refused, as is one on a message without a suggestion.
    expect(store.decidePrComment(asked.id, message.id, { kind: 'dismissed', at })).toBeNull()
    expect(
      store.decidePrComment(asked.id, asked.messages[0]!.id, { kind: 'dismissed', at }),
    ).toBeNull()

    const reloaded = makeStore(root).get().threads
    expect(reloaded[0]!.messages[1]!.prComment).toEqual({
      text: 'Keep the streak?',
      outcome: { kind: 'added', draftThreadId: draft.id, edited: true, at },
    })
    expect(reloaded.find((t) => t.id === draft.id)!.origin).toEqual({
      threadId: asked.id,
      messageId: message.id,
      edited: true,
    })
  })

  it('a dismissed suggestion can be restored; an added one only once its draft is discarded', () => {
    const store = makeStore(tempRoot())
    const asked = store.createThread(hunkAnchor('h1'), 'hm?', null)
    store.addMessage(asked.id, 'agent', 'yes', false, undefined, false, undefined, 'Keep it?')
    const message = store.get().threads[0]!.messages[1]!
    const at = '2026-10-02T00:00:00Z'

    store.decidePrComment(asked.id, message.id, { kind: 'dismissed', at })
    expect(store.restorePrComment(asked.id, message.id)!.messages[1]!.prComment).toEqual({
      text: 'Keep it?',
    })
    // Nothing to restore on a live one.
    expect(store.restorePrComment(asked.id, message.id)).toBeNull()

    const draft = store.createThread(hunkAnchor('h1'), 'Keep it!', null, undefined, 'reviewer', {
      audience: 'pr',
      origin: { threadId: asked.id, messageId: message.id, edited: true },
    })
    store.decidePrComment(asked.id, message.id, {
      kind: 'added',
      draftThreadId: draft.id,
      edited: true,
      at,
    })
    // The draft stands: restoring would offer the same comment twice.
    expect(store.restorePrComment(asked.id, message.id)).toBeNull()
    // Discarding the draft hands the suggestion back on its own.
    expect(store.removeThread(draft.id)).toBe(true)
    expect(store.get().threads[0]!.messages[1]!.prComment).toEqual({ text: 'Keep it?' })
  })

  it('annotateAgentReplies stamps the newest unstamped agent message only', () => {
    const root = tempRoot()
    const store = makeStore(root)
    const answered = store.createThread(hunkAnchor('h1'), 'why?', null)
    store.addMessage(answered.id, 'agent', 'because')
    const silent = store.createThread(hunkAnchor('h2'), 'fix this', null)

    store.annotateAgentReplies([answered.id, silent.id], 62_000)
    expect(store.get().threads[0]!.messages[1]!.durationMs).toBe(62_000)
    expect(store.get().threads[1]!.messages[0]!.durationMs).toBeUndefined()

    store.addMessage(answered.id, 'reviewer', 'and this?')
    store.addMessage(answered.id, 'agent', 'also because')
    store.annotateAgentReplies([answered.id], 5_000)
    const messages = store.get().threads[0]!.messages
    expect(messages[1]!.durationMs).toBe(62_000)
    expect(messages[3]!.durationMs).toBe(5_000)

    expect(makeStore(root).get().threads[0]!.messages[1]!.durationMs).toBe(62_000)
  })

  it('an agent thread persists with its voice', () => {
    const root = tempRoot()
    const store = makeStore(root)
    const thread = store.createThread(hunkAnchor(), 'name this', null, undefined, 'agent')
    expect(thread.messages[0]!.author).toBe('agent')

    const reread = makeStore(root).get().threads[0]!
    expect(reread.messages[0]!.author).toBe('agent')
  })

  it('finish flushes every open thread to sent, leaves the rest alone', () => {
    const store = makeStore(tempRoot())
    const a = store.createThread(hunkAnchor('h1'), 'one', null)
    const b = store.createThread(hunkAnchor('h2'), 'two', null)
    store.setState(b.id, 'resolved')

    const all = store.finish()
    expect(all.find((t) => t.id === a.id)!.state).toBe('sent')
    expect(all.find((t) => t.id === b.id)!.state).toBe('resolved')
  })

  it('reconcile: sent thread whose hunk vanished flips to addressed', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor('gone'), 'fix this', null)
    store.send(thread.id)

    store.reconcile(new Set(['other']))
    expect(store.get().threads[0]!.state).toBe('addressed')
  })

  it('reconcile: open thread gets codeChanged, cleared when the hunk returns', () => {
    const store = makeStore(tempRoot())
    store.createThread(hunkAnchor('h1'), 'note', null)

    store.reconcile(new Set([]))
    expect(store.get().threads[0]!.codeChanged).toBe(true)

    store.reconcile(new Set(['h1']))
    expect(store.get().threads[0]!.codeChanged).toBe(false)
  })

  it('reconcile ignores file/changeset anchors and notifies only on change', () => {
    const store = makeStore(tempRoot())
    store.createThread({ kind: 'file', path: 'a.ts' }, 'file note', null)
    store.createThread({ kind: 'changeset' }, 'overall', null)
    let pings = 0
    store.subscribe(() => pings++)

    store.reconcile(new Set(['whatever']))
    expect(pings).toBe(0)
    expect(store.get().threads.every((t) => !t.codeChanged)).toBe(true)
  })

  it('markUnanswered records the agent moving on, and persists it', () => {
    const root = tempRoot()
    const store = makeStore(root)
    const thread = store.createThread(hunkAnchor('h1'), 'why this?', null)
    store.send(thread.id)

    store.markUnanswered([thread.id])
    expect(store.get().threads[0]!.unanswered).toBe(true)
    expect(makeStore(root).get().threads[0]!.unanswered).toBe(true)
  })

  it('a resolved thread is never marked unanswered — the reviewer moved on first', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor('h1'), 'nit', null)
    store.setState(thread.id, 'resolved')

    store.markUnanswered([thread.id])
    expect(store.get().threads[0]!.unanswered).toBeUndefined()
  })

  it('anyone speaking un-strands the thread, and the flag leaves the JSON', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor('h1'), 'fix this', null)
    store.send(thread.id)
    store.markUnanswered([thread.id])

    store.addMessage(thread.id, 'agent', 'sorry — done now')
    expect(store.get().threads[0]!.unanswered).toBeUndefined()
    expect('unanswered' in store.get().threads[0]!).toBe(false)
  })

  it('resolving sheds the frozen diff but keeps the anchored lines — a follow-up needs them', () => {
    const store = makeStore(tempRoot())
    const anchored = { start: 0, end: 0, text: '+ const a = 1' }
    const thread = store.createThread(hunkAnchor('h1'), 'why this?', {
      codeContext: '+ const a = 1\n- const a = 2',
      anchored,
    })
    expect(store.get().threads[0]!.codeContext).not.toBeNull()
    expect(store.get().threads[0]!.anchored).toEqual(anchored)

    store.setState(thread.id, 'resolved')
    expect(store.get().threads[0]!.codeContext).toBeNull()
    expect(store.get().threads[0]!.anchored).toEqual(anchored)
    expect(store.get().threads[0]!.messages).toHaveLength(1)
  })

  it('a finish records where you left off, and overwrites rather than piling up', () => {
    const root = tempRoot()
    const store = makeStore(root)
    store.recordFinish(['h1', 'h2'], coverage())
    expect(store.get().lastFinish!.hunkIds).toEqual(['h1', 'h2'])

    store.recordFinish(['h3'], coverage())
    expect(store.get().lastFinish!.hunkIds).toEqual(['h3'])
    expect(makeStore(root).get().lastFinish!.hunkIds).toEqual(['h3'])
  })

  it('a collected finish is stamped once — a restart only owes an uncollected one', () => {
    const store = makeStore(tempRoot())
    store.recordFinish(['h1'], coverage())
    expect(store.get().lastFinish!.collectedAt).toBeUndefined()

    store.markFinishCollected()
    const at = store.get().lastFinish!.collectedAt
    expect(typeof at).toBe('string')
    store.markFinishCollected()
    expect(store.get().lastFinish!.collectedAt).toBe(at)

    store.recordFinish(['h2'], coverage())
    expect(store.get().lastFinish!.collectedAt).toBeUndefined()
  })

  it('clearUnanswered puts it back on the clock when it is redelivered', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor('h1'), 'fix this', null)
    store.send(thread.id)
    store.markUnanswered([thread.id])

    store.clearUnanswered([thread.id])
    expect(store.get().threads[0]!.unanswered).toBeUndefined()
    let pings = 0
    store.subscribe(() => pings++)
    store.clearUnanswered([thread.id])
    expect(pings).toBe(0)
  })

  it('a --more reply promises a follow-up; the next plain reply settles it', () => {
    const root = tempRoot()
    const store = makeStore(root)
    const thread = store.createThread(hunkAnchor('h1'), 'why this?', null)
    store.send(thread.id)

    store.addMessage(thread.id, 'agent', 'digging in — back soon', false, undefined, true)
    expect(store.get().threads[0]!.awaitingFollowUp).toBe(true)
    expect(makeStore(root).get().threads[0]!.awaitingFollowUp).toBe(true)

    store.addMessage(thread.id, 'agent', 'found it — fixed')
    expect('awaitingFollowUp' in store.get().threads[0]!).toBe(false)
  })

  it('a reviewer message leaves the promise standing — the agent still owes the ending', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor('h1'), 'why this?', null)
    store.send(thread.id)
    store.addMessage(thread.id, 'agent', 'checking', false, undefined, true)

    store.addMessage(thread.id, 'reviewer', 'also look at the other branch')
    expect(store.get().threads[0]!.awaitingFollowUp).toBe(true)
  })

  it('another --more renews the promise instead of settling it', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor('h1'), 'why this?', null)
    store.send(thread.id)
    store.addMessage(thread.id, 'agent', 'checking', false, undefined, true)
    store.addMessage(thread.id, 'agent', 'still checking', false, undefined, true)
    expect(store.get().threads[0]!.awaitingFollowUp).toBe(true)
  })

  it('markUnanswered keeps the promise — a follow-up that never came is still owed', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor('h1'), 'why this?', null)
    store.send(thread.id)
    store.addMessage(thread.id, 'agent', 'checking', false, undefined, true)

    store.markUnanswered([thread.id])
    const after = store.get().threads[0]!
    expect(after.unanswered).toBe(true)
    expect(after.awaitingFollowUp).toBe(true)
  })

  it('resolving settles the promise along with the thread', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor('h1'), 'why this?', null)
    store.send(thread.id)
    store.addMessage(thread.id, 'agent', 'checking', false, undefined, true)

    store.setState(thread.id, 'resolved')
    expect('awaitingFollowUp' in store.get().threads[0]!).toBe(false)
  })

  it('the follow-up lands after the interim reply, before raced reviewer words', async () => {
    const tick = () => new Promise((r) => setTimeout(r, 20))
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor('h1'), 'why this?', null)
    store.send(thread.id)
    const deliveredAt = Date.now()
    store.addMessage(thread.id, 'agent', 'interim', false, deliveredAt, true)
    await tick()
    store.addMessage(thread.id, 'reviewer', 'raced in meanwhile')

    store.addMessage(thread.id, 'agent', 'the real answer', false, deliveredAt)
    const texts = store.get().threads[0]!.messages.map((m) => m.text)
    expect(texts).toEqual(['why this?', 'interim', 'the real answer', 'raced in meanwhile'])
  })
})

describe('ReviewStore.editMessage', () => {
  it('a draft the agent never saw is fixed in place — no edited mark, nothing cut', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor('h1'), 'rename ths', null)
    const id = thread.messages[0]!.id

    const edited = store.editMessage(thread.id, id, 'rename this')!
    expect(edited.messages).toEqual([{ ...thread.messages[0]!, text: 'rename this' }])
    expect(edited.state).toBe('open')
    expect('rewound' in edited).toBe(false)
  })

  it('an edit the agent has answered rewinds: everything after it goes, the thread is the agent’s again', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor('h1'), 'cache this', null)
    store.send(thread.id)
    store.addMessage(thread.id, 'agent', 'added an LRU cache')
    store.addMessage(thread.id, 'reviewer', 'size limit?')
    store.addMessage(thread.id, 'agent', 'capping it — back soon', false, undefined, true)
    store.setState(thread.id, 'addressed')
    expect(store.get().threads[0]!.awaitingFollowUp).toBe(true)
    const first = store.get().threads[0]!.messages[0]!

    const edited = store.editMessage(thread.id, first.id, 'memoize per request instead')!
    expect(edited.messages).toHaveLength(1)
    expect(edited.messages[0]!.text).toBe('memoize per request instead')
    expect(edited.messages[0]!.id).toBe(first.id)
    expect(edited.messages[0]!.at).toBe(first.at)
    expect(typeof edited.messages[0]!.editedAt).toBe('string')
    expect(edited.state).toBe('sent')
    expect(edited.rewound).toBe(true)
    expect('awaitingFollowUp' in edited).toBe(false)
  })

  it('a rewind with nothing of the agent’s cut keeps its follow-up promise', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor('h1'), 'why?', null)
    store.send(thread.id)
    store.addMessage(thread.id, 'agent', 'checking', false, undefined, true)
    store.addMessage(thread.id, 'reviewer', 'also X')
    store.addMessage(thread.id, 'reviewer', 'and Y')
    const alsoX = store.get().threads[0]!.messages[2]!

    const edited = store.editMessage(thread.id, alsoX.id, 'also X, not Y')!
    expect(edited.messages.map((m) => m.text)).toEqual(['why?', 'checking', 'also X, not Y'])
    expect(edited.awaitingFollowUp).toBe(true)
  })

  it('an edit the agent saw un-strands the thread; withheld holds it back', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor('h1'), 'why?', null)
    store.send(thread.id)
    store.markDelivered([thread.id])
    store.markUnanswered([thread.id])

    const edited = store.editMessage(thread.id, thread.messages[0]!.id, 'why, really?', true)!
    expect('unanswered' in edited).toBe(false)
    expect(edited.withheld).toBe(true)
    expect(typeof edited.messages[0]!.editedAt).toBe('string')
    // Nothing came after it, so nothing was withdrawn.
    expect('rewound' in edited).toBe(false)
  })

  it('the edited mark and the rewind survive a restart; the next delivery clears the rewind', () => {
    const root = tempRoot()
    const store = makeStore(root)
    const thread = store.createThread(hunkAnchor('h1'), 'why?', null)
    store.send(thread.id)
    store.addMessage(thread.id, 'agent', 'because')
    store.editMessage(thread.id, thread.messages[0]!.id, 'why, really?')

    const reread = makeStore(root)
    const after = reread.get().threads[0]!
    expect(after.rewound).toBe(true)
    expect(typeof after.messages[0]!.editedAt).toBe('string')

    reread.markDelivered([thread.id])
    expect('rewound' in reread.get().threads[0]!).toBe(false)
    expect(typeof reread.get().threads[0]!.messages[0]!.editedAt).toBe('string')
  })

  it('unknown thread or message ids change nothing', () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor('h1'), 'why?', null)
    expect(store.editMessage('nope', thread.messages[0]!.id, 'x')).toBeNull()
    expect(store.editMessage(thread.id, 'nope', 'x')).toBeNull()
    expect(store.get().threads[0]!.messages[0]!.text).toBe('why?')
  })
})

describe('ReviewStore titles', () => {
  it('a title outlives a restart, and a reset takes it with the round', () => {
    const root = tempRoot()
    const store = makeStore(root)
    store.setTitle('tab titles from the agent')

    // The reviewer reloads, or the server is restarted under them: the tab
    // keeps its name without the agent having to poll again.
    expect(makeStore(root).get().title).toBe('tab titles from the agent')

    store.reset()
    expect(store.get().title).toBeUndefined()
    expect(makeStore(root).get().title).toBeUndefined()
  })

  it('reset is still a no-op on an untouched review, and a title alone is enough to make it one', () => {
    const store = makeStore(tempRoot())
    expect(store.reset()).toEqual([])
    store.setTitle('retry on flaky uploads')
    expect(store.reset()).toEqual([])
    expect(store.get().title).toBeUndefined()
  })
})

describe('parseReview', () => {
  it('drops malformed threads, keeps valid ones', () => {
    const parsed = parseReview(
      JSON.stringify({
        threads: [
          {
            id: 'ok',
            state: 'open',
            anchor: { kind: 'changeset' },
            messages: [{ author: 'reviewer', text: 'hi' }],
          },
          { id: 'bad-state', state: 'wat', anchor: { kind: 'changeset' }, messages: [] },
          { id: 'bad-anchor', state: 'open', anchor: { kind: 'hunk' }, messages: [] },
          'not even an object',
        ],
      }),
    )
    expect(parsed!.threads.map((t) => t.id)).toEqual(['ok'])
  })

  it('a range anchor survives the round trip — endLine must not vanish on reload', () => {
    const stored = (endLine: unknown) =>
      JSON.stringify({
        threads: [
          {
            id: 't',
            state: 'open',
            anchor: { kind: 'hunk', hunkId: 'h', path: 'a.ts', side: 'new', line: 4, endLine },
            messages: [{ author: 'reviewer', text: 'hi' }],
          },
        ],
      })
    expect(parseReview(stored(9))!.threads[0]!.anchor).toEqual({
      kind: 'hunk',
      hunkId: 'h',
      path: 'a.ts',
      side: 'new',
      line: 4,
      endLine: 9,
    })
    // A span that doesn't extend past its start collapses back to a single line.
    for (const bad of [4, 3, 4.5, '9', null]) {
      const anchor = parseReview(stored(bad))!.threads[0]!.anchor
      expect(anchor).toEqual({ kind: 'hunk', hunkId: 'h', path: 'a.ts', side: 'new', line: 4 })
    }
  })

  it('the commit a comment was made in survives the round trip; a bad sha is dropped', () => {
    const stored = (fromCommit: unknown) =>
      JSON.stringify({
        threads: [
          {
            id: 't',
            state: 'open',
            anchor: { kind: 'hunk', hunkId: 'h', path: 'a.ts', side: 'new', line: 4, fromCommit },
            messages: [{ author: 'reviewer', text: 'hi' }],
          },
        ],
      })
    const sha = 'c'.repeat(40)
    expect(parseReview(stored(sha))!.threads[0]!.anchor).toMatchObject({ fromCommit: sha })
    expect(parseReview(stored('uncommitted'))!.threads[0]!.anchor).toMatchObject({
      fromCommit: 'uncommitted',
    })
    for (const bad of ['abc', 7, null]) {
      expect(parseReview(stored(bad))!.threads[0]!.anchor).not.toHaveProperty('fromCommit')
    }
    const pinned = JSON.parse(stored(sha)) as { threads: { anchor: Record<string, unknown> }[] }
    pinned.threads[0]!.anchor.commit = 'd'.repeat(40)
    expect(parseReview(JSON.stringify(pinned))!.threads[0]!.anchor).toMatchObject({
      commit: 'd'.repeat(40),
      fromCommit: sha,
    })
    pinned.threads[0]!.anchor.commit = 'uncommitted'
    expect(parseReview(JSON.stringify(pinned))!.threads[0]!.anchor).toMatchObject({
      commit: 'uncommitted',
    })
    for (const bad of ['abc', 7, null]) {
      pinned.threads[0]!.anchor.commit = bad
      expect(parseReview(JSON.stringify(pinned))!.threads).toEqual([])
    }
  })

  it('anchored lines survive the round trip; a malformed record is dropped, not fatal', () => {
    const stored = (anchored: unknown) =>
      JSON.stringify({
        threads: [
          {
            id: 't',
            state: 'open',
            anchor: { kind: 'hunk', hunkId: 'h', path: 'a.ts', side: 'new', line: 4 },
            messages: [{ author: 'reviewer', text: 'hi' }],
            anchored,
          },
        ],
      })
    const good = { start: 1, end: 2, text: '+a\n+b' }
    expect(parseReview(stored(good))!.threads[0]!.anchored).toEqual(good)
    for (const bad of [
      { start: -1, end: 2, text: 'x' },
      { start: 3, end: 2, text: 'x' },
      { start: 0.5, end: 2, text: 'x' },
      { start: 0, end: 1 },
      'nope',
    ]) {
      const thread = parseReview(stored(bad))!.threads[0]!
      expect(thread.id).toBe('t')
      expect(thread.anchored).toBeUndefined()
    }
  })

  it('normalizes a stored title, and drops an unusable one', () => {
    const withTitle = (title: unknown) => parseReview(JSON.stringify({ threads: [], title }))!
    expect(withTitle('  tab\n titles  ').title).toBe('tab titles')
    expect(withTitle('x'.repeat(200)).title).toBe(`${'x'.repeat(39)}…`)
    expect(withTitle('   ').title).toBeUndefined()
    expect(withTitle(42).title).toBeUndefined()
    expect(withTitle(undefined).title).toBeUndefined()
  })

  it('returns null for non-review JSON', () => {
    expect(parseReview('[]')).toBeNull()
    expect(parseReview('{"threads": 5}')).toBeNull()
    expect(parseReview('null')).toBeNull()
  })

  it('drops the retired role field on threads that still carry it', () => {
    const parsed = parseReview(
      JSON.stringify({
        threads: [
          {
            id: 'old-flag',
            state: 'open',
            anchor: { kind: 'file', path: 'a.ts' },
            role: 'flag',
            messages: [{ author: 'agent', text: 'name this' }],
          },
        ],
      }),
    )
    expect(parsed!.threads[0]!.messages[0]!.author).toBe('agent')
    expect('role' in parsed!.threads[0]!).toBe(false)
  })

  it('round-trips awaitingFollowUp, alone or beside unanswered', () => {
    const stored = (extra: Record<string, unknown>) =>
      JSON.stringify({
        threads: [
          {
            id: 't',
            state: 'sent',
            anchor: { kind: 'file', path: 'a.ts' },
            messages: [{ author: 'agent', text: 'checking' }],
            ...extra,
          },
        ],
      })
    expect(parseReview(stored({ awaitingFollowUp: true }))!.threads[0]!.awaitingFollowUp).toBe(true)
    const both = parseReview(stored({ awaitingFollowUp: true, unanswered: true }))!.threads[0]!
    expect(both.unanswered).toBe(true)
    expect(both.awaitingFollowUp).toBe(true)
  })

  it('round-trips seenHead and the landed marker, and drops a sha-less marker', () => {
    const parsed = parseReview(
      JSON.stringify({
        threads: [],
        seenHead: 'base',
        landed: { sha: 'landing', subject: 'ship it', at: '2026-08-22T00:00:00.000Z' },
      }),
    )
    expect(parsed!.seenHead).toBe('base')
    expect(parsed!.landed).toEqual({
      sha: 'landing',
      subject: 'ship it',
      at: '2026-08-22T00:00:00.000Z',
    })

    // A marker that can't name its commit can't be checked against history.
    const broken = parseReview(JSON.stringify({ threads: [], landed: { subject: 'ship it' } }))
    expect(broken!.landed).toBeUndefined()
    // The caption and stamp time are recoverable; the sha is not negotiable.
    const bare = parseReview(JSON.stringify({ threads: [], landed: { sha: 'landing' } }))
    expect(bare!.landed).toMatchObject({ sha: 'landing', subject: '' })
  })

  it('migrates legacy suggestions into agent comment threads on their file', () => {
    const parsed = parseReview(
      JSON.stringify({
        threads: [],
        suggestions: [
          { id: 's-1', file: 'a.ts', line: 12, text: 'missing null check', at: '2026-01-01' },
          { file: 'b.ts', text: 'no id, still fine' },
          { text: 'no file — dropped' },
        ],
      }),
    )
    expect(parsed!.threads).toHaveLength(2)
    expect(parsed!.threads[0]).toMatchObject({
      id: 's-1',
      state: 'open',
      anchor: { kind: 'file', path: 'a.ts' },
      createdAt: '2026-01-01',
    })
    expect(parsed!.threads[0]!.messages[0]).toMatchObject({
      author: 'agent',
      text: 'missing null check',
    })
  })
})

describe('ReviewStore layers', () => {
  const post = (store: ReviewStore, titles: string[]) =>
    store.setLayers(titles.map((title) => ({ title, files: [`${title}.ts`] })))

  it('mints ids, persists the list, and GET-side state carries it after a restart', () => {
    const root = tempRoot()
    const store = makeStore(root)
    const layers = post(store, ['Contract', 'Callers'])
    expect(layers.items.map((l) => l.title)).toEqual(['Contract', 'Callers'])
    expect(new Set(layers.items.map((l) => l.id)).size).toBe(2)
    expect(makeStore(root).get().layers).toEqual(layers)
  })

  it('a re-post replaces the list and keeps the id of every title that survives', () => {
    const store = makeStore(tempRoot())
    const first = post(store, ['Contract', 'Callers', 'Tests'])
    const second = post(store, ['Tests', 'Contract', 'Docs'])
    const id = (layers: typeof first, title: string) =>
      layers.items.find((l) => l.title === title)!.id
    expect(second.items.map((l) => l.title)).toEqual(['Tests', 'Contract', 'Docs'])
    expect(id(second, 'Contract')).toBe(id(first, 'Contract'))
    expect(id(second, 'Tests')).toBe(id(first, 'Tests'))
    expect(second.items.map((l) => l.id)).not.toContain(id(first, 'Callers'))
    expect(store.get().layers).toEqual(second)
  })

  it('a re-post that drops a layer overtakes the sent threads on it; open ones stay', () => {
    const store = makeStore(tempRoot())
    const first = post(store, ['Contract', 'Callers'])
    const [contract, callers] = first.items
    const sent = store.createThread(
      { kind: 'layer', layerId: callers!.id, title: 'Callers' },
      'why split here?',
      null,
    )
    store.setState(sent.id, 'sent')
    const open = store.createThread(
      { kind: 'layer', layerId: callers!.id, title: 'Callers' },
      'draft',
      null,
    )
    const kept = store.createThread(
      { kind: 'layer', layerId: contract!.id, title: 'Contract' },
      'still here',
      null,
    )
    store.setState(kept.id, 'sent')
    post(store, ['Contract'])
    const byId = new Map(store.get().threads.map((t) => [t.id, t]))
    expect(byId.get(sent.id)?.state).toBe('addressed')
    expect(byId.get(open.id)?.state).toBe('open')
    expect(byId.get(kept.id)?.state).toBe('sent')
  })

  it('a layer thread survives a restart with its anchor and frozen layer intact', () => {
    const root = tempRoot()
    const store = makeStore(root)
    const [layer] = post(store, ['Contract']).items
    const t = store.createThread({ kind: 'layer', layerId: layer!.id, title: 'Contract' }, 'q', {
      codeContext: null,
      anchoredLayer: { title: 'Contract', summary: 'the parser', files: ['Contract.ts'] },
    })
    const back = makeStore(root)
      .get()
      .threads.find((x) => x.id === t.id)!
    expect(back.anchor).toEqual({ kind: 'layer', layerId: layer!.id, title: 'Contract' })
    expect(back.anchoredLayer).toEqual({
      title: 'Contract',
      summary: 'the parser',
      files: ['Contract.ts'],
    })
    expect(back.codeContext).toBeNull()
  })

  it('a post answers the suggestion and keeps what it named; a new one is refused once layers exist', () => {
    const root = tempRoot()
    const store = makeStore(root)
    expect(store.suggestLayers('the parser change explains the rest')).toBe(true)
    expect(store.get().layersSuggested).toEqual({ reason: 'the parser change explains the rest' })
    expect(makeStore(root).get().layersSuggested).toEqual({
      reason: 'the parser change explains the rest',
    })
    post(store, ['Contract'])
    const answered = { reason: 'the parser change explains the rest', answered: true }
    expect(store.get().layersSuggested).toEqual(answered)
    expect(store.suggestLayers()).toBe(false)
    expect(store.get().layersSuggested).toEqual(answered)
    // The layers removed, it is still there for the empty tab to open on; a
    // fresh suggestion nudges again.
    store.removeLayers()
    expect(store.get().layersSuggested).toEqual(answered)
    expect(makeStore(root).get().layersSuggested).toEqual(answered)
    expect(store.suggestLayers('again', 'importance')).toBe(true)
    expect(store.get().layersSuggested).toEqual({ reason: 'again', preset: 'importance' })
  })

  it('a skip and a draft survive a reload; layers answer the skip, a reset clears it', () => {
    const root = tempRoot()
    const store = makeStore(root)
    expect(store.skipLayers('One small fix')).toBe(true)
    expect(makeStore(root).get().layersSkipped).toEqual({ reason: 'One small fix' })
    store.setLayers([{ title: 'A', files: ['a.ts'] }], { draft: true })
    expect(store.get().layersSkipped).toBeUndefined()
    expect(makeStore(root).get().layers?.draft).toBe(true)
    expect(store.skipLayers('late')).toBe(false)
    store.setLayers([{ title: 'A', files: ['a.ts'] }])
    expect(makeStore(root).get().layers?.draft).toBeUndefined()
    store.removeLayers()
    store.skipLayers('again')
    store.reset()
    expect(store.get().layersSkipped).toBeUndefined()
  })

  it('a preset the agent picked for a post is remembered as its suggestion', () => {
    const store = makeStore(tempRoot())
    store.suggestLayers('first thought', 'concept')
    store.setLayers([{ title: 'A', files: ['a.ts'] }], {
      preset: { id: 'importance', picked: true, why: 'a large feature' },
    })
    expect(store.get().layersSuggested).toEqual({
      preset: 'importance',
      reason: 'a large feature',
      answered: true,
    })
    // A preset the reviewer chose says nothing about what the agent thinks.
    store.setLayers([{ title: 'A', files: ['a.ts'] }], { preset: { id: 'concept' } })
    expect(store.get().layersSuggested?.preset).toBe('importance')
  })

  it('a suggestion without a reason is still a suggestion', () => {
    const store = makeStore(tempRoot())
    expect(store.suggestLayers()).toBe(true)
    expect(store.get().layersSuggested).toEqual({})
  })

  it('reset takes the layers and the suggestion with the round', () => {
    const store = makeStore(tempRoot())
    post(store, ['Contract'])
    expect(store.reset()).toEqual([])
    expect(store.get().layers).toBeUndefined()
    store.suggestLayers()
    store.reset()
    expect(store.get().layersSuggested).toBeUndefined()
    expect(store.reset()).toEqual([])
  })

  it('a suggestion and a post each notify subscribers — the SSE fan-out rides on commit', () => {
    const store = makeStore(tempRoot())
    let seen = 0
    store.subscribe(() => seen++)
    store.suggestLayers()
    post(store, ['Contract'])
    expect(seen).toBe(2)
    // Refused, so nothing changed, so nobody is told.
    store.suggestLayers()
    expect(seen).toBe(2)
  })
})

describe('parseReview layers', () => {
  it('round-trips layers with their ids and the suggestion', () => {
    const stored = JSON.stringify({
      version: 1,
      threads: [],
      layers: {
        items: [
          {
            id: 'l-1',
            title: 'Contract',
            summary: 's',
            files: ['a.ts', { path: 'b.ts', note: 'n' }],
          },
          { id: 'l-2', title: 'Callers', kind: 'mechanical', files: ['c.ts:1-4'] },
        ],
        postedAt: '2026-09-20T00:00:00Z',
      },
    })
    expect(parseReview(stored)!.layers).toEqual({
      items: [
        {
          id: 'l-1',
          title: 'Contract',
          summary: 's',
          files: ['a.ts', { path: 'b.ts', note: 'n' }],
        },
        { id: 'l-2', title: 'Callers', kind: 'mechanical', files: ['c.ts:1-4'] },
      ],
      postedAt: '2026-09-20T00:00:00Z',
    })
    const suggested = parseReview(
      JSON.stringify({ version: 1, threads: [], layersSuggested: { reason: 'why' } }),
    )!
    expect(suggested.layersSuggested).toEqual({ reason: 'why' })
    expect(
      parseReview(JSON.stringify({ version: 1, threads: [], layersSuggested: {} }))!,
    ).toHaveProperty('layersSuggested', {})
  })

  it('re-mints a missing id and drops a list that would fail validation', () => {
    const minted = parseReview(
      JSON.stringify({
        version: 1,
        threads: [],
        layers: { items: [{ title: 'Contract', files: ['a.ts'] }] },
      }),
    )!
    expect(typeof minted.layers!.items[0]!.id).toBe('string')
    expect(minted.layers!.postedAt).toBeTruthy()
    const broken = parseReview(
      JSON.stringify({ version: 1, threads: [], layers: { items: [{ title: 'No files' }] } }),
    )!
    expect(broken.layers).toBeUndefined()
    expect(
      parseReview(JSON.stringify({ version: 1, threads: [], layers: 'x' }))!.layers,
    ).toBeUndefined()
  })

  it('a suggestion stored next to layers is kept as answered', () => {
    const parsed = parseReview(
      JSON.stringify({
        version: 1,
        threads: [],
        layers: { items: [{ id: 'l', title: 'A', files: ['a.ts'] }], postedAt: 'x' },
        layersSuggested: { reason: 'stale' },
      }),
    )!
    expect(parsed.layers).toBeDefined()
    expect(parsed.layersSuggested).toEqual({ reason: 'stale', answered: true })
  })
})

describe('parseReview layers presets', () => {
  it('round-trips the preset the outline follows; a bad one is dropped alone', () => {
    const stored = (preset: unknown) =>
      JSON.stringify({
        version: 1,
        threads: [],
        layers: {
          items: [{ id: 'l-1', title: 'A', files: ['a.ts'] }],
          postedAt: '2026-09-20T00:00:00Z',
          preset,
        },
      })
    const good = parseReview(stored({ id: 'mine1', picked: true, why: 'big' }))!
    expect(good.layers?.preset).toEqual({ id: 'mine1', picked: true, why: 'big' })
    const bad = parseReview(stored({ id: 'has space' }))!
    expect(bad.layers?.items).toHaveLength(1)
    expect(bad.layers?.preset).toBeUndefined()
  })
})

describe('ReviewStore — reviewer agents', () => {
  /** A reviewer agent's thread, sent, as the comment route leaves it. */
  const opened = (store: ReviewStore, by = 'codex') => {
    const thread = store.createThread(hunkAnchor(), 'this leaks', null, undefined, 'reviewer', {
      by,
    })
    store.send(thread.id)
    return thread.id
  }
  const agentSays = (store: ReviewStore, id: string, more = false) =>
    store.addMessage(id, 'agent', 'answer', false, undefined, more)!
  const codexSays = (store: ReviewStore, id: string) =>
    store.addMessage(
      id,
      'reviewer',
      'again',
      false,
      undefined,
      false,
      undefined,
      undefined,
      'codex',
    )!
  const toTheCap = (store: ReviewStore, id: string) => {
    agentSays(store, id)
    for (let i = 1; i < REVIEWER_LIMITS.rounds; i++) {
      codexSays(store, id)
      agentSays(store, id)
    }
  }

  it('a message keeps the name of the reviewer agent that wrote it, across a restart', () => {
    const root = tempRoot()
    const store = makeStore(root)
    const id = opened(store)
    store.addMessage(id, 'agent', 'fixed')
    codexSays(store, id)
    store.addMessage(id, 'reviewer', 'the human here')
    const names = (s: ReviewStore) => s.get().threads[0]!.messages.map((m) => m.by)
    expect(names(store)).toEqual(['codex', undefined, 'codex', undefined])
    expect(names(makeStore(root))).toEqual(['codex', undefined, 'codex', undefined])
    // A name is only ever a reviewer's: the author agent's message carries none.
    const own = store.createThread(hunkAnchor(), 'mine', null, undefined, 'agent', { by: 'codex' })
    expect(own.messages[0]!.by).toBeUndefined()
  })

  it('a stored name the door would refuse is dropped, and the message reads as the human’s', () => {
    const stored = (by: unknown) =>
      JSON.stringify({
        version: 1,
        threads: [
          {
            id: 't',
            anchor: { kind: 'changeset' },
            state: 'sent',
            messages: [{ id: 'm', author: 'reviewer', text: 'x', at: 'now', by }],
          },
        ],
      })
    expect(parseReview(stored('codex'))!.threads[0]!.messages[0]!.by).toBe('codex')
    for (const bad of ['agent', 'Two Words', 7, '']) {
      expect(parseReview(stored(bad))!.threads[0]!.messages[0]!.by, String(bad)).toBeUndefined()
    }
  })

  it('the answer that completes the last round marks the thread as needing the human', () => {
    const root = tempRoot()
    const store = makeStore(root)
    const id = opened(store)
    agentSays(store, id)
    for (let i = 1; i < REVIEWER_LIMITS.rounds; i++) {
      expect(store.get().threads[0]!.needsYou).toBeUndefined()
      codexSays(store, id)
      agentSays(store, id)
    }
    expect(store.get().threads[0]!.needsYou).toBe('rounds')
    // Stored, so it survives a restart.
    expect(makeStore(root).get().threads[0]!.needsYou).toBe('rounds')
  })

  it('an interim answer leaves the round open; the plain one closes it', () => {
    const store = makeStore(tempRoot())
    const id = opened(store)
    agentSays(store, id)
    for (let i = 2; i < REVIEWER_LIMITS.rounds; i++) {
      codexSays(store, id)
      agentSays(store, id)
    }
    codexSays(store, id)
    expect(agentSays(store, id, true).needsYou).toBeUndefined()
    expect(agentSays(store, id).needsYou).toBe('rounds')
  })

  it("the human's threads never stop, however long they run", () => {
    const store = makeStore(tempRoot())
    const thread = store.createThread(hunkAnchor(), 'mine', null)
    for (let i = 0; i < REVIEWER_LIMITS.rounds + 2; i++) {
      store.addMessage(thread.id, 'agent', 'answer')
      store.addMessage(thread.id, 'reviewer', 'more')
    }
    expect(store.get().threads[0]!.needsYou).toBeUndefined()
  })

  it("only the human's word takes a stopped thread back", () => {
    const store = makeStore(tempRoot())
    const id = opened(store)
    toTheCap(store, id)
    expect(codexSays(store, id).needsYou).toBe('rounds')
    expect(agentSays(store, id).needsYou).toBe('rounds')
    expect(store.addMessage(id, 'reviewer', 'do the jitter')!.needsYou).toBeUndefined()
    // The count starts over from their word.
    expect(agentSays(store, id).needsYou).toBeUndefined()
  })

  it('resolving settles it; reopening with the rounds spent hands it back to the human', () => {
    const store = makeStore(tempRoot())
    const id = opened(store)
    toTheCap(store, id)
    expect(store.setState(id, 'resolved')!.needsYou).toBeUndefined()
    expect(store.setState(id, 'open')!.needsYou).toBe('rounds')
    // An edit is the human's word too: it lifts the stop like a reply does.
    const mine = store.addMessage(id, 'reviewer', 'typo')!.messages.at(-1)!
    agentSays(store, id)
    for (let i = 0; i < REVIEWER_LIMITS.rounds; i++) {
      codexSays(store, id)
      agentSays(store, id)
    }
    expect(store.get().threads[0]!.needsYou).toBe('rounds')
    expect(store.editMessage(id, mine.id, 'fixed typo')!.needsYou).toBeUndefined()
  })

  it('records the reviewer agent that closed a thread, until it is reopened', () => {
    const root = tempRoot()
    const store = makeStore(root)
    const id = opened(store)
    expect(store.setState(id, 'resolved', 'codex')!.resolvedBy).toBe('codex')
    expect(makeStore(root).get().threads[0]!.resolvedBy).toBe('codex')
    expect(store.setState(id, 'open')!.resolvedBy).toBeUndefined()
    expect(store.setState(id, 'resolved')!.resolvedBy).toBeUndefined()
  })

  it('seats a reviewer once, keeps the seats across a restart, and clears them with the review', () => {
    const root = tempRoot()
    const store = makeStore(root)
    const seat = store.registerReviewer('codex')
    expect(store.registerReviewer('codex')).toBe(seat)
    store.registerReviewer('gemini')
    expect(
      makeStore(root)
        .get()
        .reviewers?.map((r) => r.name),
    ).toEqual(['codex', 'gemini'])
    store.reset()
    expect(store.get().reviewers).toBeUndefined()
    expect(makeStore(root).get().reviewers).toBeUndefined()
  })

  it('a seat remembers its role, keeps it when joined again without one, and takes a new one', () => {
    const root = tempRoot()
    const store = makeStore(root)
    expect(store.registerReviewer('codex', 'security').role).toBe('security')
    expect(store.registerReviewer('codex').role).toBe('security')
    expect(store.registerReviewer('codex', 'tests').role).toBe('tests')
    expect(store.get().reviewers).toHaveLength(1)
    expect(makeStore(root).get().reviewers![0]).toMatchObject({ name: 'codex', role: 'tests' })
  })

  it('keeps the suggestion of a reviewer across a restart, and drops it with the review', () => {
    const root = tempRoot()
    const store = makeStore(root)
    store.suggestReviewer('security', 'builds a shell command')
    expect(makeStore(root).get().reviewerSuggested).toEqual({
      role: 'security',
      reason: 'builds a shell command',
    })
    expect(store.clearReviewerSuggestion('tests')).toBe(false)
    expect(store.clearReviewerSuggestion('security')).toBe(true)
    expect(store.clearReviewerSuggestion()).toBe(false)
    store.suggestReviewer('tests')
    expect(store.get().reviewerSuggested).toEqual({ role: 'tests' })
    store.reset()
    expect(store.get().reviewerSuggested).toBeUndefined()
    // A stored role that is not a name is no suggestion at all.
    const bad = JSON.stringify({
      version: 1,
      threads: [],
      reviewerSuggested: { role: 'Two Words' },
    })
    expect(parseReview(bad)!.reviewerSuggested).toBeUndefined()
  })

  it("keeps the author agent's pick of a set across a restart, until the review starts over", () => {
    const root = tempRoot()
    const store = makeStore(root)
    store.pickReviewerSet('refactor', 'moves the retry logic')
    expect(makeStore(root).get().reviewerSet).toEqual({
      set: 'refactor',
      reason: 'moves the retry logic',
    })
    // The newest pick stands.
    store.pickReviewerSet('data')
    expect(store.get().reviewerSet).toEqual({ set: 'data' })
    store.reset()
    expect(store.get().reviewerSet).toBeUndefined()
    const bad = JSON.stringify({ version: 1, threads: [], reviewerSet: { set: 'Two Words' } })
    expect(parseReview(bad)!.reviewerSet).toBeUndefined()
  })

  it("remembers through which message a reviewer agent's inbox was handed over", () => {
    const root = tempRoot()
    const store = makeStore(root)
    const id = opened(store)
    const other = opened(store, 'gemini')
    store.markReviewerSeen([{ threadId: id, through: '2026-11-22T10:00:00.000Z' }])
    const byId = (s: ReviewStore, t: string) => s.get().threads.find((x) => x.id === t)!
    expect(byId(store, id).reviewerSeenAt).toBe('2026-11-22T10:00:00.000Z')
    expect(byId(store, other).reviewerSeenAt).toBeUndefined()
    expect(byId(makeStore(root), id).reviewerSeenAt).toBe('2026-11-22T10:00:00.000Z')
  })
})
