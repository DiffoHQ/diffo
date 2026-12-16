import { describe, expect, it } from 'vitest'
import { DeliveryQueue } from './delivery.js'

describe('DeliveryQueue', () => {
  it('starts waiting, with nothing pending', () => {
    const q = new DeliveryQueue()
    expect(q.presence()).toBe('waiting')
    expect(q.hasListener()).toBe(false)
    expect(q.take()).toBeNull()
  })

  it('attach resolves immediately when feedback is already queued', async () => {
    const q = new DeliveryQueue()
    q.enqueueThreads(['t1'])
    expect(await q.attach()).toBe('data')
    expect(q.presence()).toBe('waiting')
  })

  it('enqueue wakes a waiting attach; presence walks waiting → listening → working', async () => {
    const q = new DeliveryQueue()
    const states: string[] = []
    q.subscribe((s) => states.push(s))
    const attached = q.attach()
    expect(q.presence()).toBe('listening')
    q.enqueueThreads(['t1'])
    expect(await attached).toBe('data')
    const snapshot = q.take()!
    q.confirm(snapshot, ['t1'])
    expect(q.presence()).toBe('working')
    expect(states).toEqual(['listening', 'working'])
  })

  it('take does NOT deliver — only confirm does, and only what the snapshot covered', async () => {
    const q = new DeliveryQueue()
    q.enqueueThreads(['t1'])
    const snapshot = q.take()!
    expect(q.take()).toEqual(snapshot)

    q.enqueueThreads(['t2'])
    q.confirm(snapshot, ['t1'])
    expect(q.take()).toMatchObject({ kind: 'threads', threadIds: ['t2'] })
  })

  it('a pooled finish wins the snapshot and confirm clears the absorbed threads', () => {
    const q = new DeliveryQueue()
    q.enqueueThreads(['t1', 't2'])
    q.enqueueFinish({ viewedHunks: 1, totalHunks: 2, skippedFiles: [] })
    const snapshot = q.take()!
    expect(snapshot.kind).toBe('finish')
    q.confirm(snapshot, ['t1', 't2'])
    expect(q.take()).toBeNull()
  })

  it('a cleared notice wakes a waiting attach and is consumed by its confirm', async () => {
    const q = new DeliveryQueue()
    const attached = q.attach()
    q.enqueueCleared()
    expect(await attached).toBe('data')
    const snapshot = q.take()!
    expect(snapshot).toEqual({ kind: 'cleared' })
    q.confirm(snapshot, [])
    expect(q.take()).toBeNull()
    // No reply is owed for a heads-up: the agent parks in the re-poll grace,
    // never in an awaiting-reply batch that would read as stalled.
    expect(q.presence()).toBe('working')
    expect(q.currentBatch()).toBeNull()
  })

  it('real feedback outranks the heads-up, which survives until its own turn', () => {
    const q = new DeliveryQueue()
    q.enqueueCleared()
    q.enqueueThreads(['t1'])
    const first = q.take()!
    expect(first).toMatchObject({ kind: 'threads', threadIds: ['t1'] })
    q.confirm(first, ['t1'])
    expect(q.take()).toEqual({ kind: 'cleared' })
  })

  it('clearing twice before a poll still owes exactly one heads-up', () => {
    const q = new DeliveryQueue()
    q.enqueueCleared()
    q.enqueueCleared()
    const snapshot = q.take()!
    q.confirm(snapshot, [])
    expect(q.take()).toBeNull()
  })

  it('a cleared notice is scoped — a branch switch parks it like any feedback', () => {
    const q = new DeliveryQueue()
    q.enqueueCleared()
    q.rescope('other')
    expect(q.take()).toBeNull()
    q.rescope('')
    expect(q.take()).toEqual({ kind: 'cleared' })
  })

  it('a newer attach supersedes the old one', async () => {
    const q = new DeliveryQueue()
    const first = q.attach()
    const second = q.attach()
    expect(await first).toBe('superseded')
    q.enqueueThreads(['t1'])
    expect(await second).toBe('data')
  })

  it('an aborted listener stops listening without resolving; the agent parks for its re-poll', async () => {
    const q = new DeliveryQueue()
    let detach: (() => void) | null = null
    let resolved = false
    void q.attach((d) => (detach = d)).then(() => (resolved = true))
    await Promise.resolve()
    expect(q.presence()).toBe('listening')
    detach!()
    expect(q.hasListener()).toBe(false)
    expect(q.presenceDetail()).toMatchObject({ state: 'working', reason: 'repolling' })
    q.enqueueThreads(['t1'])
    await Promise.resolve()
    expect(resolved).toBe(false)
    expect(q.take()).toMatchObject({ threadIds: ['t1'] })
  })

  it('agentReplied returns the reviewer-perceived wait; working parks in the re-poll grace', async () => {
    const q = new DeliveryQueue(5 * 60_000, 10)
    q.enqueueThreads(['t1'])
    const snapshot = q.take()!
    q.confirm(snapshot, ['t1'])
    expect(q.presence()).toBe('working')
    const waited = q.agentReplied('t1')
    expect(typeof waited).toBe('number')
    expect(waited!).toBeGreaterThanOrEqual(0)
    expect(q.presence()).toBe('working')
    expect(q.presenceDetail().reason).toBe('replied')
    await new Promise((r) => setTimeout(r, 30))
    expect(q.presence()).toBe('waiting')
    expect(q.agentReplied('t1')).toBeNull()
    expect(q.agentReplied('never-delivered')).toBeNull()
  })

  it("deliveredThreadIds names exactly the threads in the agent's hands", () => {
    const q = new DeliveryQueue()
    expect(q.deliveredThreadIds()).toEqual([])
    q.enqueueThreads(['t1', 't2'])
    q.confirm(q.take()!, ['t1', 't2'])
    expect(q.deliveredThreadIds().sort()).toEqual(['t1', 't2'])
    q.agentReplied('t1')
    expect(q.deliveredThreadIds()).toEqual(['t2'])
    q.end()
    expect(q.deliveredThreadIds()).toEqual([])
  })

  it('an interim reply keeps the thread on the clock — still working, still delivered', () => {
    const q = new DeliveryQueue()
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    const waited = q.agentReplied('t1', true)
    expect(typeof waited).toBe('number')
    // The thread stays in the agent's hands: spinner stays, presence stays working.
    expect(q.deliveredThreadIds()).toEqual(['t1'])
    expect(q.presence()).toBe('working')
    expect(q.presenceDetail().reason).toBe('delivered')
    // The follow-up concludes it like any reply, timed from the original delivery.
    expect(typeof q.agentReplied('t1')).toBe('number')
    expect(q.deliveredThreadIds()).toEqual([])
    expect(q.presenceDetail().reason).toBe('replied')
  })

  it('a --more after a plain reply re-arms the clock — the batch owes the follow-up again', () => {
    const q = new DeliveryQueue()
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    q.agentReplied('t1')
    expect(q.deliveredThreadIds()).toEqual([])
    q.agentReplied('t1', true)
    expect(q.deliveredThreadIds()).toEqual(['t1'])
    expect(q.presence()).toBe('working')
    expect(q.presenceDetail().reason).toBe('delivered')
  })

  it('a --more with no live batch arms nothing — there is no clock to keep', () => {
    const q = new DeliveryQueue()
    expect(q.agentReplied('t1', true)).toBeNull()
    expect(q.deliveredThreadIds()).toEqual([])
    expect(q.presence()).toBe('waiting')
  })

  it('a thread left on an interim reply stays owed through a new poll, and is unanswered when the agent leaves', async () => {
    const q = new DeliveryQueue(5 * 60_000, 10)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    q.agentReplied('t1', true)
    let closed: { unanswered: string[] } | null = null
    q.onBatchClosed((c) => (closed = c))
    // A new poll is the agent listening, not the agent done: the promise stands.
    void q.attach()
    expect(closed).toBeNull()
    expect(q.deliveredThreadIds()).toEqual(['t1'])
    q.end()
    expect(closed!.unanswered).toEqual(['t1'])
  })

  it('a mid-batch reply keeps working — the agent still owes answers', () => {
    const q = new DeliveryQueue()
    q.enqueueThreads(['t1', 't2'])
    q.confirm(q.take()!, ['t1', 't2'])
    q.agentReplied('t1')
    expect(q.presence()).toBe('working')
    expect(q.presenceDetail().reason).toBe('delivered')
    q.agentReplied('t2')
    expect(q.presenceDetail().reason).toBe('replied')
  })

  it('a known session pid makes the grace a real check: dead process drops at once', async () => {
    let alive = true
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, {
      isAlive: () => alive,
      checkEveryMs: 5,
      capMs: 60_000,
    })
    q.claimSession(4242)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    q.agentReplied('t1')
    await new Promise((r) => setTimeout(r, 25))
    expect(q.presence()).toBe('working')
    alive = false
    await new Promise((r) => setTimeout(r, 25))
    expect(q.presence()).toBe('waiting')
  })

  it('even a live session decays at the cap — an abandoned app is not an agent', async () => {
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, {
      isAlive: () => true,
      checkEveryMs: 5,
      capMs: 20,
    })
    q.claimSession(4242)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    q.agentReplied('t1')
    await new Promise((r) => setTimeout(r, 60))
    expect(q.presence()).toBe('waiting')
  })

  it('a poll that cannot name its session clears the stale pid (fixed grace returns)', async () => {
    const q = new DeliveryQueue(5 * 60_000, 10, {
      isAlive: () => true,
      checkEveryMs: 5,
      capMs: 60_000,
    })
    q.claimSession(4242)
    q.claimSession(null)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    q.agentReplied('t1')
    await new Promise((r) => setTimeout(r, 40))
    expect(q.presence()).toBe('waiting')
  })

  it('the re-poll ends the grace: reply → attach → listening', () => {
    const q = new DeliveryQueue()
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    q.agentReplied('t1')
    expect(q.presence()).toBe('working')
    void q.attach()
    expect(q.presence()).toBe('listening')
    expect(q.presenceDetail().reason).toBe('polling')
  })

  it('queuedThreadIds is the line in send order, and confirm clears exactly what was taken', () => {
    const q = new DeliveryQueue()
    expect(q.queuedThreadIds()).toEqual([])
    q.enqueueThreads(['t1'])
    q.enqueueThreads(['t2', 't3'])
    expect(q.queuedThreadIds()).toEqual(['t1', 't2', 't3'])

    const snapshot = q.take()!
    q.enqueueThreads(['t4'])
    q.confirm(snapshot, ['t1', 't2', 't3'])
    expect(q.queuedThreadIds()).toEqual(['t4'])
    expect(q.deliveredThreadIds().sort()).toEqual(['t1', 't2', 't3'])
  })

  it('queuedThreadIds is scoped — parked feedback on another branch is not in line', () => {
    const q = new DeliveryQueue()
    q.rescope('main')
    q.enqueueThreads(['t1'])
    q.rescope('feature')
    expect(q.queuedThreadIds()).toEqual([])
    q.rescope('main')
    expect(q.queuedThreadIds()).toEqual(['t1'])
  })

  it('a queued send announces itself; an instant handoff stays quiet until confirm', async () => {
    const q = new DeliveryQueue()
    let notified = 0
    q.subscribe(() => notified++)
    q.enqueueThreads(['t1'])
    expect(notified).toBe(1)
    q.drop('t1')
    expect(notified).toBe(2)

    const attached = q.attach()
    expect(notified).toBe(3)
    q.enqueueThreads(['t2'])
    expect(await attached).toBe('data')
    expect(notified).toBe(3)
    q.confirm(q.take()!, ['t2'])
    expect(notified).toBe(4)
  })

  it('drop removes a deleted thread from the queue and the reply clock', () => {
    const q = new DeliveryQueue()
    q.enqueueThreads(['t1', 't2'])
    q.drop('t1')
    expect(q.take()).toMatchObject({ threadIds: ['t2'] })
  })

  it('a rescope parks queued feedback instead of letting a poll destroy it', async () => {
    const q = new DeliveryQueue()
    q.rescope('main')
    q.enqueueThreads(['t1'])
    q.rescope('feature')
    expect(q.take()).toBeNull()
    const attached = q.attach()
    expect(q.presence()).toBe('listening')
    q.enqueueThreads(['f1'])
    expect(await attached).toBe('data')
    expect(q.take()).toMatchObject({ kind: 'threads', threadIds: ['f1'] })
    q.confirm(q.take()!, ['f1'])
    q.rescope('main')
    expect(q.take()).toMatchObject({ kind: 'threads', threadIds: ['t1'] })
  })

  it('returning to a branch with parked feedback wakes an attached poll', async () => {
    const q = new DeliveryQueue()
    q.rescope('main')
    q.enqueueFinish({ viewedHunks: 1, totalHunks: 1, skippedFiles: [] })
    q.rescope('feature')
    const attached = q.attach()
    expect(q.presence()).toBe('listening')
    q.rescope('main')
    expect(await attached).toBe('data')
    expect(q.take()).toMatchObject({ kind: 'finish' })
  })

  it('a rescoped-away drop still removes the thread from its parked bucket', () => {
    const q = new DeliveryQueue()
    q.rescope('main')
    q.enqueueThreads(['t1', 't2'])
    q.rescope('feature')
    q.drop('t1')
    q.rescope('main')
    expect(q.take()).toMatchObject({ threadIds: ['t2'] })
  })

  it('end releases the waiter, clears working, and keeps queued feedback', async () => {
    const q = new DeliveryQueue()
    const attached = q.attach()
    q.end()
    expect(await attached).toBe('ended')
    expect(q.presence()).toBe('waiting')

    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    expect(q.presence()).toBe('working')
    q.end()
    expect(q.presence()).toBe('waiting')
    // What it left unanswered goes back in line, ahead of what came after.
    q.enqueueThreads(['t2'])
    expect(q.take()).toMatchObject({ threadIds: ['t1', 't2'] })
  })
})

describe('DeliveryQueue presence honesty', () => {
  it("a poll while working stays 'working', and says the agent is listening too", async () => {
    const q = new DeliveryQueue(undefined, undefined, {}, { repliedMomentMs: 10 })
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    expect(q.presence()).toBe('working')
    expect(q.presenceDetail().listening).toBe(false)

    void q.attach()
    expect(q.presence()).toBe('working')
    expect(q.presenceDetail()).toMatchObject({ reason: 'delivered', listening: true })

    // The last reply lands under a poll that is already listening: "answered"
    // shows for a moment, then the chip is back to listening. No re-poll needed.
    q.agentReplied('t1')
    expect(q.presenceDetail()).toMatchObject({ state: 'working', reason: 'replied' })
    await new Promise((r) => setTimeout(r, 30))
    expect(q.presenceDetail()).toMatchObject({ state: 'listening', reason: 'polling' })
    q.end()
  })

  it('an unanswered delivery is reported, not acted on — the agent still has it', async () => {
    const q = new DeliveryQueue(10)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    expect(q.presenceDetail().reason).toBe('delivered')

    await new Promise((r) => setTimeout(r, 30))
    expect(q.presence()).toBe('working')
    expect(q.presenceDetail().reason).toBe('stalled')
  })

  it('a stalled delivery is concluded by the reply, however late', async () => {
    const q = new DeliveryQueue(10, 10)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    await new Promise((r) => setTimeout(r, 30))
    expect(q.presenceDetail().reason).toBe('stalled')

    q.agentReplied('t1')
    expect(q.presence()).toBe('working')
    expect(q.presenceDetail().reason).toBe('replied')
    await new Promise((r) => setTimeout(r, 30))
    expect(q.presence()).toBe('waiting')
    expect(q.presenceDetail().reason).toBe('no-agent')
  })

  it('a fresh delivery un-stalls and restarts the clock', async () => {
    const q = new DeliveryQueue(30)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    await new Promise((r) => setTimeout(r, 50))
    expect(q.presenceDetail().reason).toBe('stalled')

    q.enqueueThreads(['t2'])
    q.confirm(q.take()!, ['t2'])
    expect(q.presence()).toBe('working')
    expect(q.presenceDetail().reason).toBe('delivered')
  })

  it('reason separates a polite end from a poll that died', async () => {
    const ended = new DeliveryQueue()
    void ended.attach()
    ended.end()
    expect(ended.presenceDetail()).toMatchObject({ state: 'waiting', reason: 'ended' })

    // A dead poll is not a gone agent: the CLI tells the session to re-run it,
    // so with no session to watch the reviewer keeps an agent for the fixed
    // grace, and only then does the death show.
    const dropped = new DeliveryQueue(5 * 60_000, 20)
    let detach = () => {}
    void dropped.attach((d) => {
      detach = d
    })
    expect(dropped.presenceDetail().reason).toBe('polling')
    detach()
    expect(dropped.presenceDetail()).toMatchObject({ state: 'working', reason: 'repolling' })
    await new Promise((r) => setTimeout(r, 40))
    expect(dropped.presenceDetail()).toMatchObject({ state: 'waiting', reason: 'disconnected' })

    void dropped.attach()
    expect(dropped.presenceDetail().reason).toBe('polling')
  })

  it('since marks when the current state began, and does not move on a repeat', async () => {
    const q = new DeliveryQueue()
    const first = q.presenceDetail().since
    await new Promise((r) => setTimeout(r, 5))
    q.enqueueThreads(['t1'])
    expect(q.presenceDetail().since).toBe(first)

    q.confirm(q.take()!, ['t1'])
    expect(q.presenceDetail().since).toBeGreaterThanOrEqual(first)
    expect(q.presenceDetail().state).toBe('working')
  })
})

describe('DeliveryQueue batch boundary', () => {
  const eager = () => new DeliveryQueue(5 * 60_000, 5 * 60_000)

  const closes = (q: DeliveryQueue) => {
    const seen: Parameters<Parameters<DeliveryQueue['onBatchClosed']>[0]>[0][] = []
    q.onBatchClosed((c) => seen.push(c))
    return seen
  }

  it('a new poll closes nothing: what has no reply yet is still owed', async () => {
    const q = eager()
    const closed = closes(q)
    q.enqueueThreads(['t1', 't2', 't3'])
    q.confirm(q.take()!, ['t1', 't2', 't3'])
    q.agentReplied('t2')
    expect(q.deliveredThreadIds()).toEqual(['t1', 't3'])

    void q.attach()
    expect(closed).toHaveLength(0)
    expect(q.deliveredThreadIds()).toEqual(['t1', 't3'])
    expect(q.currentBatch()).toEqual({ threadIds: ['t1', 't2', 't3'], answered: ['t2'] })
    expect(q.owed().map((o) => o.threadId)).toEqual(['t1', 't3'])
    q.end()
  })

  it('currentBatch is the flight, not the ledger: fills as replies land, gone once a poll finds it answered', () => {
    const q = eager()
    expect(q.currentBatch()).toBeNull()
    q.enqueueThreads(['t1', 't2'])
    q.confirm(q.take()!, ['t1', 't2'])
    expect(q.currentBatch()).toEqual({ threadIds: ['t1', 't2'], answered: [] })
    q.agentReplied('t1')
    expect(q.currentBatch()).toEqual({ threadIds: ['t1', 't2'], answered: ['t1'] })
    q.agentReplied('t2')
    expect(q.currentBatch()).toEqual({ threadIds: ['t1', 't2'], answered: ['t1', 't2'] })
    void q.attach()
    expect(q.currentBatch()).toBeNull()
  })

  it('a delivery that lands mid-batch joins the flight instead of replacing it', () => {
    const q = eager()
    const closed = closes(q)
    q.enqueueThreads(['t1', 't2'])
    q.confirm(q.take()!, ['t1', 't2'])
    q.enqueueThreads(['t3'])
    void q.attach()
    const snapshot = q.take()
    if (snapshot) q.confirm(snapshot, ['t3'])
    const batch = q.currentBatch()!
    expect(batch.threadIds).toEqual(['t1', 't2', 't3'])
    expect(batch.answered).toEqual([])
    expect(closed).toHaveLength(0)
    q.end()
  })

  it('a delivery after an answered batch starts a new one', () => {
    const q = eager()
    const closed = closes(q)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    q.agentReplied('t1')
    q.enqueueThreads(['t2'])
    q.confirm(q.take()!, ['t2'])
    expect(closed).toHaveLength(1)
    expect(closed[0]).toMatchObject({ reason: 'answered', threadIds: ['t1'], unanswered: [] })
    expect(q.currentBatch()).toEqual({ threadIds: ['t2'], answered: [] })
    q.end()
  })

  it('`diffo end` closes the batch it was holding', () => {
    const q = eager()
    const closed = closes(q)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    q.end()
    expect(closed).toHaveLength(1)
    expect(closed[0]!.reason).toBe('ended')
    expect(closed[0]!.unanswered).toEqual(['t1'])
  })

  it('a session that dies holding a batch closes it — the forever-typing case', async () => {
    let alive = true
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, { isAlive: () => alive, checkEveryMs: 5 })
    const closed = closes(q)
    q.claimSession(4242)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    await new Promise((r) => setTimeout(r, 25))
    expect(closed).toHaveLength(0)
    alive = false
    await new Promise((r) => setTimeout(r, 25))
    expect(closed).toHaveLength(1)
    expect(closed[0]!.reason).toBe('gone')
    expect(closed[0]!.unanswered).toEqual(['t1'])
    expect(q.presence()).toBe('waiting')
  })

  it('a thread deleted mid-batch is not reported unanswered', () => {
    const q = eager()
    const closed = closes(q)
    q.enqueueThreads(['t1', 't2'])
    q.confirm(q.take()!, ['t1', 't2'])
    q.drop('t2')
    q.end()
    expect(closed[0]!.threadIds).toEqual(['t1'])
    expect(closed[0]!.unanswered).toEqual(['t1'])
  })

  it('a thread the reviewer resolved comes off the clock without counting as unanswered', () => {
    const q = eager()
    const closed = closes(q)
    q.enqueueThreads(['t1', 't2'])
    q.confirm(q.take()!, ['t1', 't2'])
    q.release('t1')
    expect(q.deliveredThreadIds()).toEqual(['t2'])
    expect(q.presence()).toBe('working')
    // The last one released: nothing is owed, so the agent stops reading as
    // working on a batch, exactly as after a last reply.
    q.release('t2')
    expect(q.presenceDetail()).toMatchObject({ state: 'working', reason: 'replied' })
    void q.attach()
    expect(closed).toHaveLength(1)
    expect(closed[0]).toMatchObject({ reason: 'answered', unanswered: [] })
    q.end()
  })

  it('every thread answered closes at the next poll, with nothing unanswered', () => {
    const q = eager()
    const closed = closes(q)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    q.agentReplied('t1')
    expect(closed).toHaveLength(0)
    void q.attach()
    expect(closed).toHaveLength(1)
    expect(closed[0]).toMatchObject({ reason: 'answered', unanswered: [] })
  })

  it('with a poll already listening, the last reply closes the batch once the answered moment passes', async () => {
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, {}, { repliedMomentMs: 10 })
    const closed = closes(q)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    void q.attach()
    q.agentReplied('t1')
    expect(closed).toHaveLength(0)
    await new Promise((r) => setTimeout(r, 30))
    expect(closed).toHaveLength(1)
    expect(closed[0]!.reason).toBe('answered')
    expect(q.presence()).toBe('listening')
    q.end()
  })

  it('a poll with no batch outstanding closes nothing', async () => {
    const q = eager()
    const closed = closes(q)
    void q.attach()
    q.enqueueThreads(['t1'])
    expect(closed).toHaveLength(0)
  })
})

describe('DeliveryQueue — a poll that ended without detaching', () => {
  // The poll window closing, or the harness killing the process: the agent is
  // expected back on its next `diffo poll`, so the reviewer must not be told
  // there is no agent to invite while it is working.
  const dropPoll = (q: DeliveryQueue) => {
    let detach = () => {}
    void q.attach((d) => {
      detach = d
    })
    return detach
  }

  it('parks a live session in the re-poll grace, and its death ends it as disconnected', async () => {
    let alive = true
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, {
      isAlive: () => alive,
      checkEveryMs: 5,
      capMs: 60_000,
    })
    q.claimSession(4242)
    const detach = dropPoll(q)
    expect(q.presence()).toBe('listening')
    detach()
    expect(q.presenceDetail()).toMatchObject({ state: 'working', reason: 'repolling' })
    await new Promise((r) => setTimeout(r, 25))
    expect(q.presence()).toBe('working')
    alive = false
    await new Promise((r) => setTimeout(r, 25))
    expect(q.presenceDetail()).toMatchObject({ state: 'waiting', reason: 'disconnected' })
  })

  it('a session that is already dead reads as disconnected at once', () => {
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, { isAlive: () => false, checkEveryMs: 5 })
    q.claimSession(4242)
    const detach = dropPoll(q)
    detach()
    expect(q.presenceDetail()).toMatchObject({ state: 'waiting', reason: 'disconnected' })
  })

  it('the cap still bounds it — a session that never re-polls is not an agent', async () => {
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, {
      isAlive: () => true,
      checkEveryMs: 5,
      capMs: 20,
    })
    q.claimSession(4242)
    dropPoll(q)()
    expect(q.presence()).toBe('working')
    await new Promise((r) => setTimeout(r, 60))
    expect(q.presenceDetail()).toMatchObject({ state: 'waiting', reason: 'disconnected' })
  })

  it('the re-poll ends the grace: listening again, and sends made meanwhile are queued for it', () => {
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, { isAlive: () => true, checkEveryMs: 5 })
    q.claimSession(4242)
    dropPoll(q)()
    q.enqueueThreads(['t1'])
    expect(q.presence()).toBe('working')
    expect(q.queuedThreadIds()).toEqual(['t1'])
    let outcome: string | null = null
    void q.attach().then((o) => (outcome = o))
    expect(q.take()).toEqual({ kind: 'threads', threadIds: ['t1'] })
    q.confirm(q.take()!, ['t1'])
    expect(q.presenceDetail()).toMatchObject({ state: 'working', reason: 'delivered' })
    return new Promise<void>((r) => setImmediate(r)).then(() => expect(outcome).toBe('data'))
  })

  it('a poll dropped mid-batch leaves the batch to say working', async () => {
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    const detach = dropPoll(q)
    expect(q.presenceDetail()).toMatchObject({ state: 'working', reason: 'delivered' })
    detach()
    expect(q.presenceDetail()).toMatchObject({ state: 'working', reason: 'delivered' })
    q.agentReplied('t1')
    expect(q.presenceDetail()).toMatchObject({ state: 'working', reason: 'replied' })
  })

  it('a reply during the window restarts it as replied', () => {
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, { isAlive: () => true, checkEveryMs: 5 })
    q.claimSession(4242)
    dropPoll(q)()
    expect(q.presenceDetail().reason).toBe('repolling')
    q.agentReplied('t-old')
    expect(q.presenceDetail()).toMatchObject({ state: 'working', reason: 'replied' })
  })

  it('a polite end still reads as ended, grace or not', () => {
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, { isAlive: () => true, checkEveryMs: 5 })
    q.claimSession(4242)
    dropPoll(q)()
    expect(q.presence()).toBe('working')
    expect(q.end(4242)).toBe(true)
    expect(q.presenceDetail()).toMatchObject({ state: 'waiting', reason: 'ended' })
  })
})

describe('DeliveryQueue — the agent opened the review and has not polled yet', () => {
  // Between `diffo` and the first `diffo poll` the agent is reading the change
  // and writing its guide. The reviewer who opens the URL meanwhile has an
  // agent, not an invitation to send one.
  it('reads as working (arriving) from the open, and the first poll takes over', async () => {
    const q = new DeliveryQueue()
    expect(q.presenceDetail()).toMatchObject({ state: 'waiting', reason: 'no-agent' })
    expect(q.agentArrived(null)).toBe(true)
    expect(q.presenceDetail()).toMatchObject({ state: 'working', reason: 'arriving' })
    void q.attach()
    await Promise.resolve()
    expect(q.presenceDetail()).toMatchObject({ state: 'listening', reason: 'polling' })
  })

  it('an anonymous arrival lapses after its own window, back to no agent', async () => {
    // The window is the arrival's, not the reply grace: a reply grace of five
    // minutes must not keep an agent that never polled on screen past 20ms here.
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, { arriveGraceMs: 20 })
    q.agentArrived(null)
    expect(q.presence()).toBe('working')
    await new Promise((r) => setTimeout(r, 60))
    expect(q.presenceDetail()).toMatchObject({ state: 'waiting', reason: 'no-agent' })
  })

  it('a named session is watched: its death ends the arrival as no agent', async () => {
    let alive = true
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, {
      isAlive: () => alive,
      checkEveryMs: 5,
      capMs: 60_000,
    })
    q.agentArrived(4242)
    expect(q.presenceDetail()).toMatchObject({ state: 'working', reason: 'arriving' })
    await new Promise((r) => setTimeout(r, 25))
    expect(q.presence()).toBe('working')
    alive = false
    await new Promise((r) => setTimeout(r, 25))
    // It never polled, so nothing "disconnected": there was simply no agent.
    expect(q.presenceDetail()).toMatchObject({ state: 'waiting', reason: 'no-agent' })
  })

  it('the cap bounds a session that never gets to its first poll', async () => {
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, {
      isAlive: () => true,
      checkEveryMs: 5,
      capMs: 20,
    })
    q.agentArrived(4242)
    expect(q.presence()).toBe('working')
    await new Promise((r) => setTimeout(r, 60))
    expect(q.presenceDetail()).toMatchObject({ state: 'waiting', reason: 'no-agent' })
  })

  it('a send made while the agent is arriving queues for its first poll', async () => {
    const q = new DeliveryQueue()
    q.agentArrived(null)
    q.enqueueThreads(['t1'])
    expect(q.presence()).toBe('working')
    expect(await q.attach()).toBe('data')
    expect(q.take()).toMatchObject({ kind: 'threads', threadIds: ['t1'] })
  })

  it('leaves an agent that is already here alone', async () => {
    const q = new DeliveryQueue()
    void q.attach()
    await Promise.resolve()
    expect(q.presence()).toBe('listening')
    expect(q.agentArrived(4242)).toBe(false)
    expect(q.presenceDetail()).toMatchObject({ state: 'listening', reason: 'polling' })
    expect(q.ownerPid()).toBeNull()
  })

  it('a fresh arrival after `diffo end` is an agent again, not the one that left', () => {
    const q = new DeliveryQueue()
    q.end()
    expect(q.presenceDetail()).toMatchObject({ state: 'waiting', reason: 'ended' })
    q.agentArrived(null)
    expect(q.presenceDetail()).toMatchObject({ state: 'working', reason: 'arriving' })
  })
})

describe('DeliveryQueue — a listening poll whose session died', () => {
  const watched = (alive: () => boolean) =>
    new DeliveryQueue(5 * 60_000, 5 * 60_000, { isAlive: alive, checkEveryMs: 5 })

  it("releases the waiter as 'gone' and stops reading as listening", async () => {
    let alive = true
    const q = watched(() => alive)
    q.claimSession(4242)
    const attached = q.attach()
    await new Promise((r) => setTimeout(r, 15))
    expect(q.presence()).toBe('listening')

    alive = false
    expect(await attached).toBe('gone')
    expect(q.presence()).toBe('waiting')
    expect(q.hasListener()).toBe(false)
  })

  it('leaves a live session attached however long it waits', async () => {
    const q = watched(() => true)
    q.claimSession(4242)
    let outcome: string | null = null
    void q.attach().then((o) => (outcome = o))
    await new Promise((r) => setTimeout(r, 40))
    expect(outcome).toBeNull()
    expect(q.presence()).toBe('listening')
  })

  it('never probes when the session is unknown — the fixed windows still apply', async () => {
    let probes = 0
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, {
      isAlive: () => {
        probes++
        return false
      },
      checkEveryMs: 5,
    })
    q.claimSession(null)
    let outcome: string | null = null
    void q.attach().then((o) => (outcome = o))
    await new Promise((r) => setTimeout(r, 40))
    expect(probes).toBe(0)
    expect(outcome).toBeNull()
    expect(q.presence()).toBe('listening')
  })

  it('stops watching once the poll is released, whatever released it', async () => {
    let probes = 0
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, {
      isAlive: () => {
        probes++
        return true
      },
      checkEveryMs: 5,
    })
    q.claimSession(4242)
    void q.attach()
    await new Promise((r) => setTimeout(r, 20))
    expect(probes).toBeGreaterThan(0)
    q.end()
    const after = probes
    await new Promise((r) => setTimeout(r, 30))
    expect(probes).toBe(after)
  })
})

describe('DeliveryQueue — two sessions, one review', () => {
  const shared = (dead: Set<number> = new Set()) =>
    new DeliveryQueue(5 * 60_000, 5 * 60_000, {
      isAlive: (pid) => !dead.has(pid),
      checkEveryMs: 5,
    })

  it('lets the second session attach, and names who it took the review from', async () => {
    const q = shared()
    expect(q.claimSession(111)).toBeNull()
    void q.attach()
    await new Promise((r) => setTimeout(r, 10))
    expect(q.claimSession(222)).toBe(111)
    expect(q.ownerPid()).toBe(222)
  })

  it('releases the previous session as superseded rather than leaving it hanging', async () => {
    const q = shared()
    q.claimSession(111)
    let outcome: string | null = null
    void q.attach().then((o) => (outcome = o))
    await new Promise((r) => setTimeout(r, 10))

    q.claimSession(222)
    void q.attach()
    await new Promise((r) => setTimeout(r, 10))
    expect(outcome).toBe('superseded')
  })

  it('says nothing about a session that was never connected', () => {
    const q = shared()
    q.claimSession(111)
    expect(q.claimSession(222)).toBeNull()
  })

  it('says nothing about a hand-off from a dead session', async () => {
    const dead = new Set<number>()
    const q = shared(dead)
    q.claimSession(111)
    void q.attach()
    await new Promise((r) => setTimeout(r, 10))
    dead.add(111)
    expect(q.claimSession(222)).toBeNull()
  })

  it('reports nothing when the SAME session re-polls, and tells its older poll it was replaced', async () => {
    const q = shared()
    q.claimSession(111)
    const first = q.attach()
    await new Promise((r) => setTimeout(r, 10))
    expect(q.claimSession(111)).toBeNull()
    void q.attach()
    // Not "superseded": no other session took anything.
    expect(await first).toBe('replaced')
  })

  it('a session that takes the review over is handed what the last one still owed, in full', async () => {
    const q = shared()
    const closed: unknown[] = []
    q.onBatchClosed((c) => closed.push(c))
    q.claimSession(111)
    q.enqueueThreads(['t1', 't2'])
    q.confirm(q.take()!, ['t1', 't2'])
    q.agentReplied('t1')
    q.claimSession(222)
    // Queued again for the newcomer, which never saw it: not owed, not unanswered.
    expect(q.deliveredThreadIds()).toEqual([])
    expect(q.queuedThreadIds()).toEqual(['t2'])
    expect(closed).toHaveLength(0)
    expect(await q.attach()).toBe('data')
    q.end(222)
  })

  it("ignores a non-owner's reply instead of retargeting the liveness watch", async () => {
    const dead = new Set<number>()
    const q = shared(dead)
    q.claimSession(111)
    let outcome: string | null = null
    void q.attach().then((o) => (outcome = o))
    await new Promise((r) => setTimeout(r, 10))

    q.noteSession(222)
    dead.add(222)
    await new Promise((r) => setTimeout(r, 20))
    expect(outcome).toBeNull()
    expect(q.ownerPid()).toBe(111)
  })

  it("refuses a non-owner's end, leaving the attached session alone", async () => {
    const q = shared()
    q.claimSession(111)
    let outcome: string | null = null
    void q.attach().then((o) => (outcome = o))
    await new Promise((r) => setTimeout(r, 10))

    expect(q.end(222)).toBe(false)
    await new Promise((r) => setTimeout(r, 10))
    expect(outcome).toBeNull()
    expect(q.presence()).toBe('listening')

    expect(q.end(111)).toBe(true)
    await new Promise((r) => setTimeout(r, 10))
    expect(outcome).toBe('ended')
    expect(q.ownerPid()).toBeNull()
  })

  it('lets any session end the review once nobody is connected', () => {
    const q = shared()
    q.claimSession(111)
    expect(q.end(222)).toBe(true)
  })

  it('reports nothing when the session cannot be named', () => {
    const q = shared()
    expect(q.claimSession(null)).toBeNull()
    expect(q.ownerPid()).toBeNull()
  })
})

describe('DeliveryQueue — the full protocol is owed once per session', () => {
  it('starts owed, is settled by markProtocolSent, and stays settled for that pid', () => {
    const q = new DeliveryQueue()
    expect(q.needsFullProtocol()).toBe(true)
    q.claimSession(111)
    expect(q.needsFullProtocol()).toBe(true)
    q.markProtocolSent()
    expect(q.needsFullProtocol()).toBe(false)
  })

  it('a takeover owes the new session the full protocol again', () => {
    const q = new DeliveryQueue()
    q.claimSession(111)
    q.markProtocolSent()
    q.claimSession(222)
    expect(q.needsFullProtocol()).toBe(true)
  })

  it('an anonymous session (no pid) is always owed the full protocol', () => {
    const q = new DeliveryQueue()
    q.claimSession(null)
    q.markProtocolSent()
    expect(q.needsFullProtocol()).toBe(true)
  })
})

describe('DeliveryQueue — the layers request', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

  it('wakes a waiting attach, is consumed by its confirm, and reads as outlining', async () => {
    const q = new DeliveryQueue()
    const attached = q.attach()
    expect(q.layersRequest()).toBeNull()
    q.enqueueLayers()
    expect(await attached).toBe('data')
    const snapshot = q.take()!
    expect(snapshot).toEqual({ kind: 'layers', ask: { kind: 'auto' } })
    q.confirm(snapshot, [])
    expect(q.take()).toBeNull()
    // No batch, no reply owed — but the outline IS owed, and presence says so.
    expect(q.presence()).toBe('working')
    expect(q.presenceDetail().reason).toBe('delivered')
    expect(q.layersRequest()).toBe('outlining')
    expect(q.currentBatch()).toBeNull()
  })

  it('a preset message rides ahead of the outline, behind threads; one item per preset', async () => {
    const q = new DeliveryQueue()
    const attached = q.attach()
    q.enqueueLayers()
    q.enqueuePreset('p1')
    q.enqueuePreset('p1')
    q.enqueuePreset('p2')
    q.enqueueThreads(['t1'])
    expect(await attached).toBe('data')
    const first = q.take()!
    expect(first).toMatchObject({ kind: 'threads' })
    q.confirm(first, ['t1'])
    const second = q.take()!
    expect(second).toEqual({ kind: 'preset', id: 'p1' })
    q.confirm(second, [])
    expect(q.take()).toEqual({ kind: 'preset', id: 'p2' })
    q.confirm(q.take()!, [])
    expect(q.take()).toEqual({ kind: 'layers', ask: { kind: 'auto' } })
  })

  it('a role message rides like a preset message, after it; clearing it drops it', async () => {
    const q = new DeliveryQueue()
    const attached = q.attach()
    q.enqueueLayers()
    q.enqueueRole('perf')
    q.enqueueRole('perf')
    q.enqueueRole('draft-0a1b2c3d')
    q.enqueuePreset('p1')
    expect(await attached).toBe('data')
    const first = q.take()!
    expect(first).toEqual({ kind: 'preset', id: 'p1' })
    q.confirm(first, [])
    const second = q.take()!
    expect(second).toEqual({ kind: 'role', id: 'perf' })
    q.confirm(second, [])
    expect(q.take()).toEqual({ kind: 'role', id: 'draft-0a1b2c3d' })
    q.dropRole('draft-0a1b2c3d')
    expect(q.take()).toEqual({ kind: 'layers', ask: { kind: 'auto' } })
  })

  it('reads as queued while parked, and two clicks before a poll are one item', () => {
    const q = new DeliveryQueue()
    q.enqueueLayers()
    q.enqueueLayers()
    expect(q.layersRequest()).toBe('queued')
    expect(q.presence()).toBe('waiting')
    const snapshot = q.take()!
    q.confirm(snapshot, [])
    expect(q.take()).toBeNull()
  })

  it('waits behind replies the reviewer is owed, ahead of the cleared heads-up', () => {
    const q = new DeliveryQueue()
    q.enqueueCleared()
    q.enqueueLayers()
    q.enqueueThreads(['t1'])
    const first = q.take()!
    expect(first).toMatchObject({ kind: 'threads', threadIds: ['t1'] })
    q.confirm(first, ['t1'])
    const second = q.take()!
    expect(second).toEqual({ kind: 'layers', ask: { kind: 'auto' } })
    q.confirm(second, [])
    expect(q.take()).toEqual({ kind: 'cleared' })
  })

  it('the post concludes it and parks the agent in the re-poll grace', () => {
    const q = new DeliveryQueue()
    q.enqueueLayers()
    q.confirm(q.take()!, [])
    expect(q.layersPosted()).toBeGreaterThanOrEqual(0)
    expect(q.layersRequest()).toBeNull()
    expect(q.presence()).toBe('working')
    expect(q.presenceDetail().reason).toBe('replied')
    // A spontaneous post — no request standing — concludes nothing.
    expect(q.layersPosted()).toBeNull()
  })

  it('a poll does not lapse the request: the agent listens while it writes the layers', async () => {
    const q = new DeliveryQueue(undefined, undefined, {}, { outlineStallMs: 10_000 })
    q.enqueueLayers()
    q.confirm(q.take()!, [])
    await sleep(15)
    void q.attach()
    expect(q.layersRequest()).toBe('outlining')
    expect(q.owesLayers()).toBe(true)
    expect(q.presenceDetail()).toMatchObject({ state: 'working', listening: true })
    q.end()
  })

  it('an outline stalled for a whole second window lapses, poll or no poll', async () => {
    const q = new DeliveryQueue(undefined, undefined, {}, { outlineStallMs: 20 })
    q.enqueueLayers()
    q.confirm(q.take()!, [])
    void q.attach()
    await sleep(30)
    expect(q.layersRequest()).toBe('stalled')
    await sleep(30)
    expect(q.layersRequest()).toBeNull()
    expect(q.presence()).toBe('listening')
    // A post that comes late still answers the ask it was given.
    expect(q.takeLayersAsk()).toEqual({ kind: 'auto' })
    q.end()
  })

  it('an outline owed past the stall window reads as stalled, and announces the crossing', async () => {
    const q = new DeliveryQueue(undefined, undefined, {}, { outlineStallMs: 20 })
    const seen: string[] = []
    q.subscribe(() => seen.push(q.presenceDetail().reason))
    q.enqueueLayers()
    q.confirm(q.take()!, [])
    expect(q.layersRequest()).toBe('outlining')
    expect(q.presenceDetail().reason).toBe('delivered')
    // No re-poll, no post: the harness refused the command and told the agent
    // to stop. The clock alone turns the wait into a reason the reviewer can
    // act on — and the announcement is what the UI re-renders from, so it is
    // the announcement that must already read stalled. Waited for, not slept
    // past: a timer may fire a hair before the clock agrees, and the queue is
    // expected to hold its news until it does.
    const announced = new Promise<string>((resolve) => {
      q.subscribe(() => resolve(q.presenceDetail().reason))
    })
    expect(await announced).toBe('stalled')
    expect(q.layersRequest()).toBe('stalled')
    expect(q.presence()).toBe('working')
    expect(seen.at(-1)).toBe('stalled')
    // A late post still concludes it.
    expect(q.layersPosted()).toBeGreaterThanOrEqual(20)
    expect(q.layersRequest()).toBeNull()
    q.end()
  })

  it('a draft keeps the ask standing, restarts the stall clock, and lends its ask', async () => {
    const q = new DeliveryQueue(undefined, undefined, {}, { outlineStallMs: 60 })
    q.enqueueLayers({ kind: 'auto', atOpen: 'auto' })
    q.confirm(q.take()!, [])
    await sleep(40)
    q.layersDrafted()
    // Past the first window, not past the restarted one: still being written.
    await sleep(40)
    expect(q.layersRequest()).toBe('outlining')
    expect(q.peekLayersAsk()).toEqual({ kind: 'auto', atOpen: 'auto' })
    // The full post takes the ask and concludes it.
    expect(q.takeLayersAsk()).toEqual({ kind: 'auto', atOpen: 'auto' })
    expect(q.layersPosted()).not.toBeNull()
    expect(q.layersRequest()).toBeNull()
    // A draft nobody asked for concludes and restarts nothing.
    q.layersDrafted()
    expect(q.layersRequest()).toBeNull()
    q.end()
  })

  it('keeps an ask parked while a poll was still delivering the one before it', () => {
    const q = new DeliveryQueue()
    q.enqueueLayers({ kind: 'commit', shas: ['a'.repeat(40)] })
    const snapshot = q.take()!
    q.enqueueLayers({ kind: 'commit', shas: ['b'.repeat(40)] })
    q.confirm(snapshot, [])
    expect(q.peekLayersAsk()).toEqual({ kind: 'commit', shas: ['a'.repeat(40)] })
    expect(q.take()).toMatchObject({ kind: 'layers', ask: { shas: ['b'.repeat(40)] } })
    q.end()
  })

  it('narrows the commits ask it was given while the agent holds it, and no other ask', () => {
    const q = new DeliveryQueue()
    q.enqueueLayers({ kind: 'commit', shas: ['a'.repeat(40), 'b'.repeat(40)] })
    q.confirm(q.take()!, [])
    const first = q.peekLayersAsk()!
    q.narrowCommitAsk(first, ['b'.repeat(40)])
    expect(q.commitLayersRequest()).toEqual({ shas: ['b'.repeat(40)], request: 'outlining' })
    q.narrowCommitAsk(first, ['a'.repeat(40)])
    expect(q.commitLayersRequest()).toEqual({ shas: ['b'.repeat(40)], request: 'outlining' })
    q.takeLayersAsk()
    q.layersPosted()
    q.enqueueLayers({ kind: 'commit', shas: ['c'.repeat(40), 'd'.repeat(40)] })
    q.confirm(q.take()!, [])
    q.narrowCommitAsk(first, ['c'.repeat(40)])
    expect(q.peekLayersAsk()).toEqual({ kind: 'commit', shas: ['c'.repeat(40), 'd'.repeat(40)] })
    q.takeLayersAsk()
    q.layersPosted()
    q.enqueueLayers()
    q.confirm(q.take()!, [])
    const auto = q.peekLayersAsk()!
    q.narrowCommitAsk(auto, ['b'.repeat(40)])
    expect(q.peekLayersAsk()).toEqual({ kind: 'auto' })
    q.end()
  })

  it('asking again over a stalled outline withdraws it and parks the new ask', async () => {
    const q = new DeliveryQueue(undefined, undefined, {}, { outlineStallMs: 30 })
    q.enqueueLayers()
    q.confirm(q.take()!, [])
    await sleep(40)
    expect(q.layersRequest()).toBe('stalled')
    q.enqueueLayers()
    expect(q.layersRequest()).toBe('queued')
    expect(q.presence()).toBe('waiting')
    // ...and the next poll carries it again.
    expect(q.take()).toEqual({ kind: 'layers', ask: { kind: 'auto' } })
    // Before the window, a second click changes nothing: the outline is still being written.
    const fresh = new DeliveryQueue(undefined, undefined, {}, { outlineStallMs: 10_000 })
    fresh.enqueueLayers()
    fresh.confirm(fresh.take()!, [])
    fresh.enqueueLayers()
    expect(fresh.layersRequest()).toBe('outlining')
    fresh.end()
    q.end()
  })

  it('the ask the agent was handed waits for the post that answers it, once', () => {
    const q = new DeliveryQueue()
    expect(q.takeLayersAsk()).toBeNull()
    const ask = { kind: 'preset' as const, id: 'importance', note: 'tests last' }
    q.enqueueLayers(ask)
    // Parked is not handed over: a post now answers nothing.
    expect(q.takeLayersAsk()).toBeNull()
    q.confirm(q.take()!, [])
    expect(q.takeLayersAsk()).toEqual(ask)
    expect(q.takeLayersAsk()).toBeNull()
    // Withdrawn with the request.
    q.enqueueLayers({ kind: 'own', note: 'db only' })
    q.confirm(q.take()!, [])
    q.dropLayers()
    expect(q.takeLayersAsk()).toBeNull()
  })

  it('says whether the layers on their way came from the open or the reviewer', () => {
    const q = new DeliveryQueue()
    expect(q.layersFromOpen()).toBe(false)
    q.enqueueLayers({ kind: 'auto', atOpen: 'auto' })
    expect(q.layersFromOpen()).toBe(true)
    q.confirm(q.take()!, [])
    expect(q.layersFromOpen()).toBe(true)
    // The reviewer asks again: theirs now.
    q.enqueueLayers({ kind: 'auto' })
    expect(q.layersFromOpen()).toBe(false)
    q.end()
  })

  it('dropLayers withdraws a parked request and an outline in flight alike', () => {
    const q = new DeliveryQueue()
    q.enqueueLayers()
    q.dropLayers()
    expect(q.take()).toBeNull()
    expect(q.layersRequest()).toBeNull()
    q.enqueueLayers()
    q.confirm(q.take()!, [])
    expect(q.layersRequest()).toBe('outlining')
    q.dropLayers()
    expect(q.layersRequest()).toBeNull()
    // The agent was writing and cannot be interrupted: it reads as working,
    // not gone, until it polls again, and its late post is refused.
    expect(q.presence()).toBe('working')
    expect(q.layersStopped()).toBe(true)
    q.enqueueLayers()
    expect(q.layersStopped()).toBe(false)
  })

  it('is scoped like any feedback, and end() clears an outline in flight', () => {
    const q = new DeliveryQueue()
    q.enqueueLayers()
    q.rescope('other')
    expect(q.take()).toBeNull()
    expect(q.layersRequest()).toBeNull()
    q.rescope('')
    expect(q.take()).toEqual({ kind: 'layers', ask: { kind: 'auto' } })
    q.confirm(q.take()!, [])
    // The outline owed on this branch is not owed on another.
    q.rescope('other')
    expect(q.layersRequest()).toBeNull()
    expect(q.presence()).toBe('waiting')
    q.rescope('')
    expect(q.layersRequest()).toBe('outlining')
    q.end()
    expect(q.layersRequest()).toBeNull()
    expect(q.presence()).toBe('waiting')
  })
})

describe('DeliveryQueue quiet polls', () => {
  it('after `limit` polls with nothing from the reviewer, the next one is told to stop', () => {
    const q = new DeliveryQueue()
    for (let i = 0; i < 3; i++) expect(q.beginPoll(3)).toBe('listen')
    expect(q.beginPoll(3)).toBe('quiet')
    // The streak starts over: the re-poll the user said yes to listens again.
    expect(q.beginPoll(3)).toBe('listen')
  })

  it('the poll that times out as the last of the streak is the one that stops', () => {
    const q = new DeliveryQueue()
    q.beginPoll(2)
    expect(q.pollTimedOutQuiet(2)).toBe(false)
    q.beginPoll(2)
    expect(q.pollTimedOutQuiet(2)).toBe(true)
    expect(q.presenceDetail()).toMatchObject({ state: 'waiting', reason: 'disconnected' })
    expect(q.beginPoll(2)).toBe('listen')
  })

  it('anything delivered resets the streak', () => {
    const q = new DeliveryQueue()
    q.beginPoll(2)
    q.beginPoll(2)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    q.agentReplied('t1')
    expect(q.beginPoll(2)).toBe('listen')
    expect(q.beginPoll(2)).toBe('listen')
    expect(q.beginPoll(2)).toBe('quiet')
  })

  it('polls made while a batch is owed are the agent listening as it works, never the reviewer gone quiet', () => {
    const q = new DeliveryQueue()
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    for (let i = 0; i < 5; i++) expect(q.beginPoll(2)).toBe('listen')
    q.end()
  })

  it('slow reminders for threads past their answer do not keep an unattended agent polling forever', async () => {
    const q = new DeliveryQueue(10, undefined, {}, { reminderMax: 1, slowReminderMs: 15 })
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    expect(await q.attach()).toBe('reminder')
    q.confirmReminder(['t1'])
    // Still within its reminders: the agent is working, never quiet.
    expect(q.beginPoll(1)).toBe('listen')
    expect(q.beginPoll(1)).toBe('listen')
    expect(await q.attach()).toBe('reminder')
    q.confirmReminder(['t1'])
    // Past them: that reminder no longer reset the streak, so it stops.
    expect(q.beginPoll(1)).toBe('quiet')
    // The thread is still owed for whoever polls next.
    expect(q.deliveredThreadIds()).toEqual(['t1'])
    q.end()
  })

  it('a quiet stop releases a cut-off poll still attached, so feedback waits for the next', async () => {
    const q = new DeliveryQueue()
    q.beginPoll(1)
    const lingering = q.attach()
    expect(q.beginPoll(1)).toBe('quiet')
    expect(await lingering).toBe('superseded')
    expect(q.hasListener()).toBe(false)
  })

  it('feedback already waiting is never held back by the limit', () => {
    const q = new DeliveryQueue()
    q.beginPoll(1)
    q.enqueueThreads(['t1'])
    expect(q.beginPoll(1)).toBe('listen')
  })

  it('a different session starts its own streak', () => {
    const q = new DeliveryQueue(undefined, undefined, { isAlive: () => true })
    q.claimSession(1234)
    q.beginPoll(1)
    q.claimSession(5678)
    expect(q.beginPoll(1)).toBe('listen')
    q.claimSession(5678)
    expect(q.beginPoll(1)).toBe('quiet')
  })
})

describe('DeliveryQueue — reminders for what the agent never answered', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const deliver = (q: DeliveryQueue, ...ids: string[]) => {
    q.enqueueThreads(ids)
    q.confirm(q.take()!, ids)
  }

  it('owed threads alone never end a poll: only the stall clock does', async () => {
    const q = new DeliveryQueue(10_000)
    deliver(q, 't1')
    let outcome: string | null = null
    void q.attach().then((o) => (outcome = o))
    await sleep(20)
    // Otherwise every poll would return at once and the agent would spin.
    expect(outcome).toBeNull()
    expect(q.presenceDetail()).toMatchObject({ state: 'working', listening: true })
    q.end()
  })

  it('a stall wakes a listening poll with a reminder, and the count rides the owed list', async () => {
    const q = new DeliveryQueue(20)
    deliver(q, 't1', 't2')
    q.agentReplied('t2')
    expect(await q.attach()).toBe('reminder')
    expect(q.presenceDetail().reason).toBe('stalled')
    expect(q.owed()).toMatchObject([{ threadId: 't1', reminders: 0 }])
    q.confirmReminder(['t1'])
    expect(q.owed()).toMatchObject([{ threadId: 't1', reminders: 1 }])
    q.end()
  })

  it('a stall with nobody listening holds the reminder for the next poll, once', async () => {
    const q = new DeliveryQueue(20)
    deliver(q, 't1')
    await sleep(30)
    expect(q.presenceDetail()).toMatchObject({ reason: 'stalled', listening: false })
    expect(await q.attach()).toBe('reminder')
    q.confirmReminder(['t1'])
    // Told once: the next poll waits for the clock again instead of spinning.
    let outcome: string | null = null
    void q.attach().then((o) => (outcome = o))
    await sleep(5)
    expect(outcome).toBeNull()
    q.end()
  })

  it('a reminder nobody confirmed is still owed to the next poll', async () => {
    const q = new DeliveryQueue(20)
    deliver(q, 't1')
    expect(await q.attach()).toBe('reminder')
    // The write never landed (the client vanished): no confirm.
    expect(await q.attach()).toBe('reminder')
    q.end()
  })

  it('new feedback goes ahead of a reminder that is due', async () => {
    const q = new DeliveryQueue(20)
    deliver(q, 't1')
    await sleep(30)
    q.enqueueThreads(['t2'])
    expect(await q.attach()).toBe('data')
    q.end()
  })

  it('a reply restarts the clock and clears the stall', async () => {
    const q = new DeliveryQueue(30)
    deliver(q, 't1', 't2')
    await sleep(40)
    expect(q.presenceDetail().reason).toBe('stalled')
    q.agentReplied('t1')
    expect(q.presenceDetail().reason).toBe('delivered')
    // The reminder that was due is withdrawn with it: the agent is at work.
    let outcome: string | null = null
    void q.attach().then((o) => (outcome = o))
    await sleep(5)
    expect(outcome).toBeNull()
    q.end()
  })

  it('after the last reminder the thread reads no answer, and stays owed', async () => {
    const q = new DeliveryQueue(15, undefined, {}, { reminderMax: 2, slowReminderMs: 60_000 })
    const closed: { reason: string; threadIds: string[]; unanswered: string[] }[] = []
    q.onBatchClosed((c) => closed.push(c))
    deliver(q, 't1')
    await sleep(40)
    // Two windows gone: two strikes on t1. A second thread arrives now, with none.
    deliver(q, 't2')
    await sleep(20)
    expect(closed).toEqual([
      expect.objectContaining({ reason: 'lapsed', threadIds: ['t1'], unanswered: ['t1'] }),
    ])
    // Told, never dropped: both are still the agent's to answer.
    expect(q.deliveredThreadIds()).toEqual(['t1', 't2'])
    expect(q.presence()).toBe('working')
    q.end()
  })

  it('once everything owed is past its reminders, it keeps coming back at the slow pace', async () => {
    const q = new DeliveryQueue(10, undefined, {}, { reminderMax: 1, slowReminderMs: 60 })
    const closed: { reason: string }[] = []
    q.onBatchClosed((c) => closed.push(c))
    deliver(q, 't1')
    // Window 1: a reminder. Window 2: marked no answer, and a reminder again.
    expect(await q.attach()).toBe('reminder')
    q.confirmReminder(['t1'])
    expect(await q.attach()).toBe('reminder')
    q.confirmReminder(['t1'])
    expect(closed.map((c) => c.reason)).toEqual(['lapsed'])
    expect(q.presence()).toBe('working')
    // Now the slow window: nothing for a while…
    let outcome: string | null = null
    void q.attach().then((o) => (outcome = o))
    await sleep(30)
    expect(outcome).toBeNull()
    // …and then it comes back, still owed. The mark is reported once.
    await sleep(60)
    expect(outcome).toBe('reminder')
    expect(closed.map((c) => c.reason)).toEqual(['lapsed'])
    expect(q.owed()).toMatchObject([{ threadId: 't1', reminders: 2 }])
    q.end()
  })

  it('a reply settles a thread that already reads no answer', async () => {
    const q = new DeliveryQueue(10, undefined, {}, { reminderMax: 1, slowReminderMs: 60_000 })
    const closed: { reason: string }[] = []
    q.onBatchClosed((c) => closed.push(c))
    deliver(q, 't1')
    await sleep(35)
    expect(closed.map((c) => c.reason)).toEqual(['lapsed'])
    q.agentReplied('t1')
    expect(q.deliveredThreadIds()).toEqual([])
    expect(q.presenceDetail()).toMatchObject({ state: 'working', reason: 'replied' })
    q.end()
  })

  it('a thread the reviewer wrote in again starts its reminders over', async () => {
    const q = new DeliveryQueue(20)
    deliver(q, 't1')
    expect(await q.attach()).toBe('reminder')
    q.confirmReminder(['t1'])
    deliver(q, 't1')
    expect(q.owed()).toMatchObject([{ threadId: 't1', reminders: 0 }])
    q.end()
  })

  it('edits in the tree push the reminder back, but not past the cap', async () => {
    const q = new DeliveryQueue(30, undefined, {}, { editCapMs: 60 })
    deliver(q, 't1')
    let outcome: string | null = null
    void q.attach().then((o) => (outcome = o))
    for (let i = 0; i < 4; i++) {
      await sleep(15)
      q.noteEdit()
    }
    // 60ms in, still no reminder: the agent is visibly at work.
    expect(outcome).toBeNull()
    // Past the cap the edits stop counting, and the clock runs out.
    await sleep(15)
    q.noteEdit()
    await sleep(40)
    expect(outcome).toBe('reminder')
    q.end()
  })

  it('an edit clears a stall it was showing', async () => {
    const q = new DeliveryQueue(15)
    deliver(q, 't1')
    await sleep(25)
    expect(q.presenceDetail().reason).toBe('stalled')
    q.noteEdit()
    expect(q.presenceDetail().reason).toBe('delivered')
    q.end()
  })
})

describe('DeliveryQueue — sends made while the agent works', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const tuned = () =>
    new DeliveryQueue(undefined, undefined, {}, { coalesceMs: 20, coalesceMaxMs: 60 })

  it('an idle agent is woken at once', async () => {
    const q = tuned()
    const poll = q.attach()
    q.enqueueThreads(['t1'])
    expect(await poll).toBe('data')
  })

  it('a working agent is interrupted once for several quick sends', async () => {
    const q = tuned()
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    let woke = 0
    void q.attach().then(() => woke++)
    q.enqueueThreads(['t2'])
    await sleep(10)
    q.enqueueThreads(['t3'])
    await sleep(10)
    // Held: each send restarted the short wait. The page still sees them queued.
    expect(woke).toBe(0)
    expect(q.queuedThreadIds()).toEqual(['t2', 't3'])
    expect(q.hasListener()).toBe(true)
    await sleep(30)
    expect(woke).toBe(1)
    expect(q.take()).toEqual({ kind: 'threads', threadIds: ['t2', 't3'] })
    q.end()
  })

  it('the hold never outlasts its cap, however many sends follow', async () => {
    const q = tuned()
    q.enqueueThreads(['t0'])
    q.confirm(q.take()!, ['t0'])
    let woke = 0
    void q.attach().then(() => woke++)
    for (let i = 1; i <= 8; i++) {
      q.enqueueThreads([`t${i}`])
      await sleep(12)
    }
    expect(woke).toBe(1)
    q.end()
  })

  it('a finish is never held: the reviewer is done reading', async () => {
    const q = tuned()
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    const poll = q.attach()
    q.enqueueFinish({ viewedHunks: 1, totalHunks: 1, skippedFiles: [] })
    expect(await poll).toBe('data')
    q.end()
  })

  it('the last reply releases what was held, without waiting out the hold', async () => {
    const q = new DeliveryQueue(
      undefined,
      undefined,
      {},
      { coalesceMs: 10_000, coalesceMaxMs: 10_000 },
    )
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    const poll = q.attach()
    q.enqueueThreads(['t2'])
    q.agentReplied('t1')
    expect(await poll).toBe('data')
    q.end()
  })

  it('a poll that attaches with sends already waiting takes them at once', async () => {
    const q = tuned()
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    q.enqueueThreads(['t2'])
    expect(await q.attach()).toBe('data')
    q.end()
  })

  it('pendingCount is what the next poll would bring', () => {
    const q = tuned()
    expect(q.pendingCount()).toBe(0)
    q.enqueueThreads(['t1', 't2'])
    q.enqueueLayers()
    expect(q.pendingCount()).toBe(3)
    q.confirm(q.take()!, ['t1', 't2'])
    expect(q.pendingCount()).toBe(1)
    q.end()
  })
})

describe('DeliveryQueue — a delivery is a lease, never a hand-off for good', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

  it('an agent that ends holding threads hands them to the next poll, from any session, at once', async () => {
    const q = new DeliveryQueue(undefined, undefined, { isAlive: () => true })
    const closed: { reason: string; unanswered: string[] }[] = []
    q.onBatchClosed((c) => closed.push(c))
    q.claimSession(1111)
    q.enqueueThreads(['t1', 't2'])
    q.confirm(q.take()!, ['t1', 't2'])
    q.agentReplied('t1')
    expect(q.end(1111)).toBe(true)
    // The reviewer is told it went unanswered…
    expect(closed).toEqual([expect.objectContaining({ reason: 'ended', unanswered: ['t2'] })])
    // …and it is waiting in line, not gone.
    expect(q.queuedThreadIds()).toEqual(['t2'])
    q.claimSession(2222)
    expect(q.beginPoll()).toBe('listen')
    expect(await q.attach()).toBe('data')
    expect(q.take()).toEqual({ kind: 'threads', threadIds: ['t2'] })
    q.end()
  })

  it('a session that dies holding threads hands them to the next poll', async () => {
    let alive = true
    const q = new DeliveryQueue(5 * 60_000, 5 * 60_000, {
      isAlive: (pid) => pid !== 1111 || alive,
      checkEveryMs: 5,
    })
    q.claimSession(1111)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    alive = false
    await sleep(25)
    expect(q.deliveredThreadIds()).toEqual([])
    expect(q.queuedThreadIds()).toEqual(['t1'])
    expect(q.presence()).toBe('waiting')
    // A new agent joins later: its very first poll carries the thread.
    q.claimSession(2222)
    expect(await q.attach()).toBe('data')
    expect(q.take()).toEqual({ kind: 'threads', threadIds: ['t1'] })
    q.end()
  })

  it('the same agent coming back after end gets what it left, too', async () => {
    const q = new DeliveryQueue()
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    q.end()
    expect(await q.attach()).toBe('data')
    expect(q.take()).toEqual({ kind: 'threads', threadIds: ['t1'] })
    q.end()
  })

  it('a thread the reviewer resolved after the agent left is not handed to anyone', () => {
    const q = new DeliveryQueue()
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    q.end()
    q.drop('t1')
    expect(q.take()).toBeNull()
  })

  it('a leased thread never wakes a listening poll just by being owed', async () => {
    const q = new DeliveryQueue(60_000)
    q.enqueueThreads(['t1'])
    q.confirm(q.take()!, ['t1'])
    let outcome: string | null = null
    void q.attach().then((o) => (outcome = o))
    await sleep(20)
    // The agent's background poll keeps listening while it works: no spin.
    expect(outcome).toBeNull()
    q.end()
  })
})
