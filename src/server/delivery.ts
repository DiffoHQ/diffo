import { type ArtifactReport, REPORT_ISSUES_MAX } from '../shared/artifacts.js'
import type { Coverage } from '../shared/review.js'

export type Presence = 'waiting' | 'listening' | 'working'

export type PresenceReason =
  | 'no-agent'
  | 'arriving'
  | 'polling'
  | 'delivered'
  | 'stalled'
  | 'replied'
  | 'repolling'
  | 'ended'
  | 'disconnected'

export interface PresenceDetail {
  state: Presence
  reason: PresenceReason
  /** Epoch ms when this (state, reason) pair began. */
  since: number
}

export const STALL_AFTER_MS = 5 * 60_000

export const REPLY_GRACE_MS = 90_000

export const GRACE_CHECK_MS = 5_000

export const SESSION_GRACE_CAP_MS = 10 * 60_000

/** How long an agent that opened the review (and has no session pid to watch)
 * is taken at its word that it is reading the change before its first poll.
 * Longer than a reply's grace: the guide is written from a cold read of the
 * whole changeset. */
export const ARRIVE_GRACE_MS = 5 * 60_000

/** A re-poll within this window of a delivery reads as "hasn't started yet". */
export const BATCH_SETTLE_MS = 2_000

/** An outline owed this long with no post reads as stalled: the reviewer gets
 * the reason and their button back instead of "Outlining…" for good. Shorter
 * than a reply's stall — an agent whose harness refused the post is told to
 * stop, and nothing else ends the wait: no re-poll, no reply clock. */
export const OUTLINE_STALL_MS = 3 * 60_000

/** Polls in a row that may end with nothing from the reviewer (timed out, or
 * cut off by the agent's harness) before the agent is told to stop and ask
 * the user whether to keep listening: an unattended agent re-polling all
 * night spends tokens on nobody. */
export const QUIET_POLL_LIMIT = 20

export type BatchCloseReason = 'repoll' | 'ended' | 'gone'

export interface BatchClosed {
  threadIds: string[]
  unanswered: string[]
  /** Epoch ms. */
  deliveredAt: number
  closedAt: number
  reason: BatchCloseReason
}

/** Signal 0 probes existence without touching the process; EPERM still proves it exists. */
export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export type AttachOutcome = 'data' | 'superseded' | 'ended' | 'gone'

export type Snapshot =
  | { kind: 'threads'; threadIds: string[] }
  | { kind: 'finish'; coverage: Coverage; absorbedThreadIds: string[] }
  | { kind: 'layers'; ask: LayersAsk }
  | { kind: 'preset'; id: string }
  /** The reviewer wrote to the agent about a reviewer role: by role id, or a
   * new role's draft key. */
  | { kind: 'role'; id: string }
  | { kind: 'cleared' }
  | { kind: 'submitted'; submitted: Submitted }
  | { kind: 'artifacts'; reports: ArtifactReport[] }
  /** The reviewer asked the author agent to start reviewer agents, by role. */
  | { kind: 'reviewers'; roles: string[] }

/** The reviewer submitted the pull-request review: context for the agent, no
 * work owed. */
export interface Submitted {
  event: string
  comments: number
  body: string
  url?: string
  /** The agent's suggested review comments on this review, and what became of
   * them: posted (added and still a draft at submit), edited among those,
   * dismissed, or never decided. */
  suggestions?: {
    total: number
    posted: number
    edited: number
    dismissed: number
    undecided: number
  }
}

/** Where the reviewer's request for layers stands: parked for the next poll,
 * in the agent's hands, or nowhere. */
export type LayersRequest = 'queued' | 'outlining' | 'stalled' | null

/**
 * What the reviewer asked the layers to be (see shared/presets.ts): left to
 * the agent, a named preset, or their own words alone. `note` is what they
 * want this time only, on top of the preset; with `own` it is the whole ask.
 * `add` asks for no new layers at all, only for the code that changed since
 * to be placed in the ones the review has.
 */
export type LayersAsk =
  | { kind: 'auto'; note?: string; atOpen?: AtOpenAsk }
  | { kind: 'preset'; id: string; note?: string; atOpen?: AtOpenAsk }
  | { kind: 'own'; note: string }
  /** Not a new split: place what is outside the layers into the ones there. */
  | { kind: 'add' }

/** An ask the open made, not the reviewer: the setting it came from. `auto`
 * lets the agent skip a change that reads fine without layers. */
export type AtOpenAsk = 'auto' | 'always'

interface ScopePending {
  threads: Set<string>
  finish: Coverage | null
  /** The reviewer started the review over — the agent is owed a heads-up (and
   * a chance to post a fresh guide). Rides behind real feedback: take() only
   * surfaces it once nothing else is pending. */
  cleared: boolean
  /** The reviewer asked for the outline (or a fresh one), and what for. One
   * slot like `cleared`: two clicks before a poll are one request, the later
   * ask winning. */
  layers: LayersAsk | null
  /** Presets whose conversation has a reviewer message the agent has not
   * seen (Layers dialog): ids, in the order they were spoken to. */
  presets: Set<string>
  /** Reviewer roles whose conversation has a reviewer message the agent has
   * not seen (Reviewer agents page): role ids or draft keys, in order. */
  roles: Set<string>
  /** The reviewer submitted the PR review — one notice, the newest wins. */
  submitted: Submitted | null
  /** The agent's artifacts that broke in the reviewer's browser, oldest
   * first. Work the agent owes, but its own: behind the reviewer's words. */
  artifacts: ArtifactReport[]
  /** Reviewer agents the reviewer asked this agent to start, by role id, in
   * the order asked. Asking twice for one role before a poll is one ask. */
  reviewers: Set<string>
  /** The request was delivered and the outline is owed: epoch ms of the
   * delivery, or null. Per scope like the request itself — a branch switch
   * must not carry "outlining" to a review nobody asked about. No batch and no
   * reply clock: the post that answers it (`layersPosted`) or a settled
   * re-poll without one ends it. */
  outlining: number | null
  /** The ask the agent was last handed, until a post answers it. It outlives
   * a lapsed request: a post that comes late still answers the reviewer's
   * last ask, and carries its note. */
  asked: LayersAsk | null
  /** The reviewer stopped an ask the agent was already writing for: a post
   * that comes anyway is refused, and the agent told to stop. Cleared by the
   * next ask. */
  stopped: boolean
}

export class DeliveryQueue {
  private buckets = new Map<string, ScopePending>()
  private scope = ''
  private waiter: ((outcome: AttachOutcome) => void) | null = null
  private awaitingReply = false
  /** Thread id -> epoch ms it was delivered. */
  private deliveredAt = new Map<string, number>()
  private listeners = new Set<(presence: Presence) => void>()
  private stalled = false
  private outlineTimer: ReturnType<typeof setTimeout> | null = null
  private stallTimer: ReturnType<typeof setTimeout> | null = null
  private betweenPolls = false
  /** Why the agent is parked between polls: a reply just landed, its poll
   * ended on its own and the re-poll is expected, or it opened the review and
   * is still orienting itself before its first poll. */
  private parked: 'replied' | 'repolling' | 'arriving' = 'replied'
  private graceTimer: ReturnType<typeof setTimeout> | null = null
  private lastDetach: 'ended' | 'disconnected' | null = null
  private since = Date.now()
  private lastDetail: { state: Presence; reason: PresenceReason } = {
    state: 'waiting',
    reason: 'no-agent',
  }

  private owner: number | null = null

  /** Polls started since the reviewer last sent anything (see `QUIET_POLL_LIMIT`). */
  private quietPolls = 0

  /** The session pid that last received the full reply protocol. Later
   * deliveries to the same session carry the compact form — the full text is
   * the loop's largest recurring token cost. A takeover (new pid) or an
   * anonymous session (null pid) always gets the full form again. */
  private protocolPid: number | null = null

  private batch: { threadIds: string[]; deliveredAt: number; sawReply: boolean } | null = null
  private batchWatch: ReturnType<typeof setInterval> | null = null
  private waiterWatch: ReturnType<typeof setInterval> | null = null
  private batchListeners = new Set<(closed: BatchClosed) => void>()

  constructor(
    private stallAfterMs: number = STALL_AFTER_MS,
    private replyGraceMs: number = REPLY_GRACE_MS,
    private liveness: {
      isAlive?: (pid: number) => boolean
      checkEveryMs?: number
      capMs?: number
      /** The anonymous arrival's window (see `agentArrived`). */
      arriveGraceMs?: number
    } = {},
    private batchSettleMs: number = BATCH_SETTLE_MS,
    private outlineStallMs: number = OUTLINE_STALL_MS,
  ) {}

  onBatchClosed(listener: (closed: BatchClosed) => void): () => void {
    this.batchListeners.add(listener)
    return () => this.batchListeners.delete(listener)
  }

  private closeBatch(reason: BatchCloseReason): void {
    const batch = this.batch
    if (!batch) return
    const closed: BatchClosed = {
      threadIds: batch.threadIds,
      // Whatever is still on the clock never got a reply.
      unanswered: [...this.deliveredAt.keys()],
      deliveredAt: batch.deliveredAt,
      closedAt: Date.now(),
      reason,
    }
    this.batch = null
    this.deliveredAt.clear()
    this.awaitingReply = false
    this.stalled = false
    this.clearStall()
    this.clearBatchWatch()
    for (const listener of this.batchListeners) listener(closed)
  }

  private armBatchWatch(): void {
    this.clearBatchWatch()
    const isAlive = this.liveness.isAlive ?? pidAlive
    const timer = setInterval(() => {
      if (!this.batch) return this.clearBatchWatch()
      const pid = this.owner
      if (pid === null || isAlive(pid)) return
      this.closeBatch('gone')
      this.notify()
    }, this.liveness.checkEveryMs ?? GRACE_CHECK_MS)
    timer.unref?.()
    this.batchWatch = timer
  }

  private clearBatchWatch(): void {
    if (this.batchWatch !== null) clearInterval(this.batchWatch)
    this.batchWatch = null
  }

  private static clean(pid: number | null): number | null {
    return pid !== null && Number.isInteger(pid) && pid > 1 ? pid : null
  }

  private ownerConnected(): boolean {
    if (this.owner === null) return false
    if (this.waiter === null && this.batch === null) return false
    const isAlive = this.liveness.isAlive ?? pidAlive
    return isAlive(this.owner)
  }

  ownerPid(): number | null {
    return this.ownerConnected() ? this.owner : null
  }

  needsFullProtocol(): boolean {
    return this.owner === null || this.owner !== this.protocolPid
  }

  markProtocolSent(): void {
    this.protocolPid = this.owner
  }

  /**
   * A poll attaches for its session; the newest poll always carries the review.
   * Returns the pid of a still-live session it took the review from, so both
   * sides can say a hand-off happened. Null when the review was free.
   */
  claimSession(pid: number | null): number | null {
    const claimant = DeliveryQueue.clean(pid)
    const previous = this.ownerConnected() ? this.owner : null
    // A different session is a fresh listener: the quiet streak was not its own.
    if (claimant !== this.owner) this.quietPolls = 0
    this.owner = claimant
    return previous !== null && previous !== claimant ? previous : null
  }

  /**
   * A non-poll verb (a `reply`) named its session. It may adopt an unowned
   * review, but never take one off the session that holds it.
   */
  noteSession(pid: number | null): void {
    const caller = DeliveryQueue.clean(pid)
    if (caller === null) return
    if (this.owner === null) this.owner = caller
  }

  private bucket(): ScopePending {
    let bucket = this.buckets.get(this.scope)
    if (!bucket) {
      bucket = {
        threads: new Set(),
        finish: null,
        cleared: false,
        layers: null,
        presets: new Set(),
        roles: new Set(),
        outlining: null,
        asked: null,
        stopped: false,
        submitted: null,
        artifacts: [],
        reviewers: new Set(),
      }
      this.buckets.set(this.scope, bucket)
    }
    return bucket
  }

  rescope(scope: string): void {
    if (scope === this.scope) return
    this.scope = scope
    if (this.hasPending() && this.waiter !== null) this.wake()
    else this.notify()
  }

  presence(): Presence {
    // 'working' outranks 'listening': an agent that re-polls before answering is
    // still holding the reviewer's feedback, and that is the more useful fact.
    // A stall does NOT drop out of 'working' — a slow agent is indistinguishable
    // from a dead one, so `reason`/`since` carry how long it has been quiet.
    if (this.awaitingReply) return 'working'
    if (this.outlining() !== null) return 'working'
    if (this.waiter) return 'listening'
    if (this.betweenPolls) return 'working'
    return 'waiting'
  }

  /** Where the reviewer's layers request stands (see `LayersRequest`). */
  layersRequest(): LayersRequest {
    if (this.outlining() !== null) return this.outlineStalled() ? 'stalled' : 'outlining'
    if (this.buckets.get(this.scope)?.layers) return 'queued'
    return null
  }

  /** The parked ask, while one is parked. */
  layersAsk(): LayersAsk | null {
    return this.buckets.get(this.scope)?.layers ?? null
  }

  /** The reviewer wrote to the agent about a preset. Rides like the layers
   * ask: parked until the next poll, behind open threads. */
  enqueuePreset(id: string): void {
    this.bucket().presets.add(id)
    const queued = this.waiter === null
    this.wake()
    if (queued) this.notify()
  }

  /** The reviewer wrote to the agent about a reviewer role. Rides like a
   * preset message. */
  enqueueRole(key: string): void {
    this.bucket().roles.add(key)
    const queued = this.waiter === null
    this.wake()
    if (queued) this.notify()
  }

  private outlining(): number | null {
    return this.buckets.get(this.scope)?.outlining ?? null
  }

  /** Derived, not flagged: the clock is the delivery itself, so a stall needs
   * no state to clear — only `armOutlineWatch` to announce the crossing. */
  private outlineStalled(): boolean {
    const since = this.outlining()
    return since !== null && Date.now() - since >= this.outlineStallMs
  }

  presenceDetail(): PresenceDetail {
    return { state: this.presence(), reason: this.reason(), since: this.since }
  }

  private reason(): PresenceReason {
    if (this.awaitingReply) return this.stalled ? 'stalled' : 'delivered'
    if (this.outlining() !== null) return this.outlineStalled() ? 'stalled' : 'delivered'
    if (this.waiter) return 'polling'
    if (this.betweenPolls) return this.parked
    return this.lastDetach ?? 'no-agent'
  }

  hasListener(): boolean {
    return this.waiter !== null
  }

  deliveredThreadIds(): string[] {
    return [...this.deliveredAt.keys()]
  }

  currentBatch(): { threadIds: string[]; answered: string[] } | null {
    if (!this.batch) return null
    // A re-poll mid-batch replaces `batch.threadIds` with the newest delivery, so
    // union in whatever is still on the clock — the older threads are still owed.
    const ids = new Set(this.batch.threadIds)
    for (const id of this.deliveredAt.keys()) ids.add(id)
    return {
      threadIds: [...ids],
      answered: [...ids].filter((id) => !this.deliveredAt.has(id)),
    }
  }

  queuedThreadIds(): string[] {
    return [...(this.buckets.get(this.scope)?.threads ?? [])]
  }

  subscribe(listener: (presence: Presence) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private notify(): void {
    const state = this.presence()
    const reason = this.reason()
    const prev = this.lastDetail
    // `since` marks when this (state, reason) began, so it must NOT move on a repeat.
    if (prev.state !== state || prev.reason !== reason) {
      this.since = Date.now()
      this.lastDetail = { state, reason }
    }
    for (const listener of this.listeners) listener(state)
  }

  private armStall(): void {
    this.clearStall()
    const timer = setTimeout(() => {
      this.stallTimer = null
      if (!this.awaitingReply || this.stalled) return
      this.stalled = true
      this.notify()
    }, this.stallAfterMs)
    timer.unref?.()
    this.stallTimer = timer
  }

  private clearStall(): void {
    if (this.stallTimer !== null) clearTimeout(this.stallTimer)
    this.stallTimer = null
  }

  private armOutlineWatch(): void {
    this.clearOutlineWatch()
    const since = this.outlining()
    if (since === null) return
    this.watchOutline(since, this.outlineStallMs)
  }

  /** The crossing's witness. A lapsed or answered outline reads as such
   * already, and a re-armed one has its own timer, so only the crossing is
   * news — and it is news only once `Date.now()` agrees, because a timer can
   * fire a hair early, and a notify then would carry "delivered" to every
   * listener with nothing coming after to correct it. Early, it waits out
   * the remainder instead. */
  private watchOutline(since: number, ms: number): void {
    const timer = setTimeout(() => {
      this.outlineTimer = null
      if (this.outlining() !== since) return
      const left = since + this.outlineStallMs - Date.now()
      if (left > 0) this.watchOutline(since, left)
      else this.notify()
    }, ms)
    timer.unref?.()
    this.outlineTimer = timer
  }

  private clearOutlineWatch(): void {
    if (this.outlineTimer !== null) clearTimeout(this.outlineTimer)
    this.outlineTimer = null
  }

  private armGrace(
    why: 'replied' | 'repolling' | 'arriving' = 'replied',
    windowMs: number = this.replyGraceMs,
  ): void {
    this.clearGrace()
    this.betweenPolls = true
    this.parked = why
    const drop = () => {
      this.graceTimer = null
      if (!this.betweenPolls) return
      this.betweenPolls = false
      this.notify()
    }
    const pid = this.owner
    if (pid === null) {
      const timer = setTimeout(drop, windowMs)
      timer.unref?.()
      this.graceTimer = timer
      return
    }
    const isAlive = this.liveness.isAlive ?? pidAlive
    const capMs = this.liveness.capMs ?? SESSION_GRACE_CAP_MS
    const startedAt = Date.now()
    const timer = setInterval(() => {
      if (!this.betweenPolls) {
        this.clearGrace()
        return
      }
      if (!isAlive(pid) || Date.now() - startedAt >= capMs) {
        clearInterval(timer)
        drop()
      }
    }, this.liveness.checkEveryMs ?? GRACE_CHECK_MS)
    timer.unref?.()
    this.graceTimer = timer
  }

  private clearGrace(): void {
    // Node returns the same Timeout type for both; clearInterval stops either.
    if (this.graceTimer !== null) clearInterval(this.graceTimer)
    this.graceTimer = null
    this.betweenPolls = false
  }

  /**
   * A poll ended without `diffo end`: the poll window closed, or the process
   * died under its harness. Neither means the agent left — the CLI tells the
   * session to re-run the poll, and it usually does within moments — so the
   * reviewer keeps an agent instead of being asked to invite one again. The
   * agent parks in the same grace a reply uses: a named session is watched
   * until its process is gone (or the cap), an unnamed one gets the fixed
   * window. Only a session that is already dead reads as gone at once. When
   * the grace runs out without a re-poll, the reason it fell to waiting is
   * still the dead poll.
   */
  private pollDropped(): void {
    this.lastDetach = 'disconnected'
    const pid = this.owner
    const isAlive = this.liveness.isAlive ?? pidAlive
    const sessionGone = pid !== null && !isAlive(pid)
    // Mid-batch (a re-poll inside the settle window) the batch already says
    // working, and an outline in progress says so too; the grace is for the
    // poll that was the only thing holding the agent.
    if (!sessionGone && !this.awaitingReply && this.outlining() === null) {
      this.armGrace('repolling')
    }
    this.notify()
  }

  /**
   * An agent's CLI opened this review. The agent reads the change and writes
   * its guide before it ever polls, which can take minutes — and a reviewer who
   * opened the URL meanwhile must not be told there is no agent and offered an
   * Invite. So from the open until the first poll the agent is 'working', for
   * the reason 'arriving': a named session is watched until its process is gone
   * (or the cap), an anonymous one gets a fixed window. The first poll ends it
   * the way it ends every grace. An agent already here in any state is left
   * alone — a second open is not a second agent. Returns whether it took.
   */
  agentArrived(pid: number | null): boolean {
    if (this.presence() !== 'waiting') return false
    // Nobody is connected (waiting says so), so whatever owner is on record is
    // history: the arriving session is the one to watch.
    this.owner = DeliveryQueue.clean(pid)
    this.lastDetach = null
    this.armGrace('arriving', this.liveness.arriveGraceMs ?? ARRIVE_GRACE_MS)
    this.notify()
    return true
  }

  enqueueThreads(threadIds: string[]): void {
    const bucket = this.bucket()
    for (const id of threadIds) bucket.threads.add(id)
    const queued = this.waiter === null
    this.wake()
    if (queued) this.notify()
  }

  enqueueFinish(coverage: Coverage): void {
    this.bucket().finish = coverage
    this.wake()
  }

  /** The reviewer cleared the review. A boolean, not a queue: clearing twice
   * before a poll still owes exactly one heads-up. */
  enqueueCleared(): void {
    this.bucket().cleared = true
    const queued = this.waiter === null
    this.wake()
    if (queued) this.notify()
  }

  /** The reviewer submitted the PR review. A notice, not feedback: it rides
   * behind everything else and owes the agent no reply. */
  enqueueSubmitted(submitted: Submitted): void {
    this.bucket().submitted = submitted
    const queued = this.waiter === null
    this.wake()
    if (queued) this.notify()
  }

  /** An agent artifact broke in the reviewer's browser. Reports for the same
   * artifact merge, so a poll names each broken artifact once. */
  enqueueArtifact(report: ArtifactReport): void {
    const bucket = this.bucket()
    const same = bucket.artifacts.findIndex(
      (r) => r.index === report.index && JSON.stringify(r.owner) === JSON.stringify(report.owner),
    )
    if (same >= 0) {
      const prev = bucket.artifacts[same]!
      const issues = [
        ...prev.issues,
        ...report.issues.filter((i) => !prev.issues.includes(i)),
      ].slice(0, REPORT_ISSUES_MAX)
      bucket.artifacts[same] = { ...prev, issues }
    } else bucket.artifacts.push({ ...report, issues: report.issues.slice(0, REPORT_ISSUES_MAX) })
    const queued = this.waiter === null
    this.wake()
    if (queued) this.notify()
  }

  /** The reviewer asked for a reviewer agent in this role, started by the
   * author agent. Rides like a preset message: parked until the next poll,
   * behind the threads the reviewer is already owed an answer on. */
  enqueueReviewer(role: string): void {
    this.bucket().reviewers.add(role)
    const queued = this.waiter === null
    this.wake()
    if (queued) this.notify()
  }

  /** The reviewer cleared a preset's conversation, or deleted the preset: a
   * message about it still parked for the agent has nothing left to answer. */
  dropPreset(id: string): void {
    for (const bucket of this.buckets.values()) bucket.presets.delete(id)
    this.notify()
  }

  /** The reviewer cleared a role's conversation, or deleted the role: a
   * message about it still parked for the agent has nothing left to answer. */
  dropRole(key: string): void {
    for (const bucket of this.buckets.values()) bucket.roles.delete(key)
    this.notify()
  }

  /** The reviewer asked for layers — the outline, or a fresh one. Rides like
   * the cleared heads-up: a boolean per scope, surfaced once real feedback is
   * answered. */
  enqueueLayers(ask: LayersAsk = { kind: 'auto' }): void {
    const bucket = this.bucket()
    bucket.layers = ask
    bucket.stopped = false
    // Asking again over a stalled outline withdraws it: the click means "that
    // one is not coming", and the ask reads as parked for the next poll.
    if (this.outlineStalled()) {
      bucket.outlining = null
      this.clearOutlineWatch()
    }
    const queued = this.waiter === null
    this.wake()
    if (queued) this.notify()
  }

  /** The reviewer cleared the review: whatever request was standing is
   * withdrawn — parked or already in the agent's hands. A post that arrives
   * anyway still lands; the store does not consult the queue. */
  dropLayers(): void {
    const bucket = this.buckets.get(this.scope)
    const writing = bucket?.outlining != null
    if (bucket) {
      // An agent already writing cannot be interrupted; its post is refused
      // instead, and the refusal is how it hears to stop.
      if (writing || bucket.asked !== null) bucket.stopped = true
      bucket.layers = null
      bucket.outlining = null
      bucket.asked = null
    }
    this.clearOutlineWatch()
    // Still at work, only no longer on layers: the agent reads as working
    // until it polls again, not as gone.
    if (writing && !this.awaitingReply && !this.betweenPolls) this.armGrace()
    this.notify()
  }

  /** The layers on their way came from the open itself (Settings → Layer a
   * new review), not from the reviewer asking: the waiting screen offers to
   * turn that off only then. */
  layersFromOpen(): boolean {
    const bucket = this.buckets.get(this.scope)
    const ask = bucket?.layers ?? (bucket?.outlining != null ? bucket.asked : null)
    return ask != null && ask.kind !== 'add' && ask.kind !== 'own' && ask.atOpen !== undefined
  }

  /** The reviewer stopped the layers this agent was writing (see `stopped`). */
  layersStopped(): boolean {
    return this.buckets.get(this.scope)?.stopped === true
  }

  /** The agent answered the open's own ask — a post, a draft, a skip — before
   * its first poll carried it: the parked ask is taken as delivered, so the
   * poll does not hand it over a second time and the reviewer's "Layering…"
   * follows the answer. Only the open's ask: a reviewer's parked ask still
   * waits for its poll. */
  adoptParkedAtOpen(): void {
    const bucket = this.buckets.get(this.scope)
    const parked = bucket?.layers
    if (!bucket || !parked || parked.kind === 'add' || parked.kind === 'own' || !parked.atOpen) {
      return
    }
    bucket.layers = null
    bucket.asked = parked
    bucket.outlining = Date.now()
    this.armOutlineWatch()
    this.notify()
  }

  /** The ask the agent is outlining, without handing it over: what a draft
   * post answers, while the full post is still owed. */
  peekLayersAsk(): LayersAsk | null {
    return this.buckets.get(this.scope)?.asked ?? null
  }

  /** The agent posted its quick first pass. The ask stands — the full post
   * answers it — but the agent is plainly alive, so the stall clock starts
   * over from here. Nothing when no outline is owed. */
  layersDrafted(): void {
    const bucket = this.buckets.get(this.scope)
    if (bucket === undefined || bucket.outlining === null) return
    bucket.outlining = Date.now()
    this.armOutlineWatch()
    this.notify()
  }

  /** The ask a layers post answers, handed over once: the one the agent was
   * last given, or null when it posts of its own accord. */
  takeLayersAsk(): LayersAsk | null {
    const bucket = this.buckets.get(this.scope)
    const asked = bucket?.asked ?? null
    if (bucket) bucket.asked = null
    return asked
  }

  /** The agent posted layers. Concludes an outstanding request; a spontaneous
   * post concludes nothing. Returns how long the outline took, or null. */
  layersPosted(): number | null {
    const bucket = this.buckets.get(this.scope)
    const since = bucket?.outlining ?? null
    if (bucket === undefined || since === null) return null
    bucket.outlining = null
    this.clearOutlineWatch()
    // Not mid-batch and not already parked: the agent re-polls next, and the
    // grace window is what models that.
    if (!this.awaitingReply && !this.betweenPolls) this.armGrace()
    this.notify()
    return Date.now() - since
  }

  drop(threadId: string): void {
    for (const bucket of this.buckets.values()) bucket.threads.delete(threadId)
    this.deliveredAt.delete(threadId)
    if (this.batch) this.batch.threadIds = this.batch.threadIds.filter((id) => id !== threadId)
    this.notify()
  }

  /**
   * Attach a poll. Resolves 'data' when there is feedback to take (possibly
   * immediately), 'superseded' when a newer poll replaces this one, 'ended' on
   * `diffo end`, or 'gone' when the agent's session dies while this poll waits.
   */
  attach(onAbort?: (detach: () => void) => void): Promise<AttachOutcome> {
    this.releaseWaiter('superseded')
    this.clearGrace()
    if (this.batch !== null) {
      const worked =
        this.batch.sawReply || Date.now() - this.batch.deliveredAt >= this.batchSettleMs
      if (worked) this.closeBatch('repoll')
    }
    // A settled re-poll without a post: the agent declined or forgot, and the
    // request lapses so the reviewer's button comes back. Within the settle
    // window it reads as "hasn't started yet", same as a batch.
    const owing = this.buckets.get(this.scope)
    if (
      owing !== undefined &&
      owing.outlining !== null &&
      Date.now() - owing.outlining >= this.batchSettleMs
    ) {
      owing.outlining = null
      this.clearOutlineWatch()
    }
    if (this.hasPending()) return Promise.resolve('data')
    return new Promise((resolve) => {
      const waiter = (outcome: AttachOutcome) => resolve(outcome)
      this.waiter = waiter
      this.lastDetach = null
      this.armWaiterWatch()
      this.notify()
      onAbort?.(() => {
        if (this.waiter === waiter) {
          this.releaseWaiter(null)
          this.pollDropped()
        }
      })
    })
  }

  /**
   * A poll is starting. 'quiet' when the last `limit` polls all ended with
   * nothing from the reviewer and nothing is waiting now: the agent should stop
   * and ask the user. Answering 'quiet' starts the streak over, so the re-poll
   * the user says yes to listens again.
   */
  beginPoll(limit: number = QUIET_POLL_LIMIT): 'listen' | 'quiet' {
    if (!this.hasPending() && this.quietPolls >= limit) {
      this.wentQuiet()
      return 'quiet'
    }
    this.quietPolls++
    return 'listen'
  }

  /** A poll ran to its time cap empty. True when it was the last one the
   * streak allows: say 'quiet' now instead of sending the agent back. */
  pollTimedOutQuiet(limit: number = QUIET_POLL_LIMIT): boolean {
    if (this.quietPolls < limit) return false
    this.wentQuiet()
    return true
  }

  /** The agent was told to stop and ask the user: it is not coming back on its
   * own, so the reviewer sees it gone rather than "re-polling" for good. */
  private wentQuiet(): void {
    this.quietPolls = 0
    // A cut-off poll whose process lingers is still attached; feedback must not
    // reach it now that nobody reads it — it waits for the next real poll.
    this.releaseWaiter('superseded')
    this.clearGrace()
    this.lastDetach = 'disconnected'
    this.notify()
  }

  private releaseWaiter(outcome: AttachOutcome | null): void {
    const waiter = this.waiter
    this.waiter = null
    this.clearWaiterWatch()
    if (waiter && outcome !== null) waiter(outcome)
  }

  private armWaiterWatch(): void {
    this.clearWaiterWatch()
    const isAlive = this.liveness.isAlive ?? pidAlive
    const timer = setInterval(() => {
      if (this.waiter === null) return this.clearWaiterWatch()
      const pid = this.owner
      if (pid === null || isAlive(pid)) return
      this.releaseWaiter('gone')
      this.lastDetach = 'disconnected'
      this.notify()
    }, this.liveness.checkEveryMs ?? GRACE_CHECK_MS)
    timer.unref?.()
    this.waiterWatch = timer
  }

  private clearWaiterWatch(): void {
    if (this.waiterWatch !== null) clearInterval(this.waiterWatch)
    this.waiterWatch = null
  }

  private hasPending(): boolean {
    const bucket = this.buckets.get(this.scope)
    return (
      bucket !== undefined &&
      (bucket.threads.size > 0 ||
        bucket.finish !== null ||
        bucket.cleared ||
        bucket.layers !== null ||
        bucket.presets.size > 0 ||
        bucket.roles.size > 0 ||
        bucket.submitted !== null ||
        bucket.artifacts.length > 0 ||
        bucket.reviewers.size > 0)
    )
  }

  private wake(): void {
    if (this.waiter === null) return
    this.releaseWaiter('data')
  }

  /**
   * Peek at everything pending WITHOUT removing it. A pooled Finish wins: its
   * prompt already carries every sent thread, so per-thread items are absorbed.
   */
  take(): Snapshot | null {
    const bucket = this.buckets.get(this.scope)
    if (!bucket) return null
    if (bucket.finish !== null) {
      return {
        kind: 'finish',
        coverage: bucket.finish,
        absorbedThreadIds: [...bucket.threads],
      }
    }
    if (bucket.threads.size > 0) return { kind: 'threads', threadIds: [...bucket.threads] }
    // A preset is a few lines of writing: ahead of the outline, which is heavy.
    const presetId = bucket.presets.values().next().value
    if (presetId !== undefined) return { kind: 'preset', id: presetId }
    // A role is the same few lines of writing, asked for in the same way.
    const roleKey = bucket.roles.values().next().value
    if (roleKey !== undefined) return { kind: 'role', id: roleKey }
    // A broken artifact is the agent's own mess, a quick fix: after what the
    // reviewer said, ahead of the heavy outline.
    if (bucket.artifacts.length > 0) return { kind: 'artifacts', reports: [...bucket.artifacts] }
    // Starting a reviewer agent is one hand-off, and the review it brings is
    // what the reviewer is waiting for: ahead of the outline.
    if (bucket.reviewers.size > 0) return { kind: 'reviewers', roles: [...bucket.reviewers] }
    // The outline is heavy work: it waits behind replies the reviewer is
    // already owed, and ahead of the cleared heads-up, which owes nothing.
    if (bucket.layers !== null) return { kind: 'layers', ask: bucket.layers }
    // Real feedback outranks the heads-up: a cleared notice only surfaces once
    // nothing else is owed, and survives in the bucket until then.
    if (bucket.cleared) return { kind: 'cleared' }
    if (bucket.submitted !== null) return { kind: 'submitted', submitted: bucket.submitted }
    return null
  }

  /** The poll response for this snapshot was fully written — NOW it counts as
   * delivered. Clears exactly what the snapshot covered. */
  confirm(snapshot: Snapshot, deliveredThreadIds: string[]): void {
    this.quietPolls = 0
    if (snapshot.kind === 'layers') {
      const bucket = this.bucket()
      bucket.layers = null
      bucket.asked = snapshot.ask
      bucket.outlining = Date.now()
      this.armOutlineWatch()
      this.notify()
      return
    }
    if (snapshot.kind === 'preset') {
      // The reply or edit lands in the conversation when posted; nothing here waits for it.
      this.buckets.get(this.scope)?.presets.delete(snapshot.id)
      this.armGrace()
      this.notify()
      return
    }
    if (snapshot.kind === 'role') {
      // Like a preset: the reply or edit lands in the conversation when posted.
      this.buckets.get(this.scope)?.roles.delete(snapshot.id)
      this.armGrace()
      this.notify()
      return
    }
    if (snapshot.kind === 'cleared') {
      // No batch, no reply owed: the agent may post a guide and re-poll, which
      // is what the grace window already models.
      const bucket = this.buckets.get(this.scope)
      if (bucket) bucket.cleared = false
      this.armGrace()
      this.notify()
      return
    }
    if (snapshot.kind === 'artifacts') {
      const bucket = this.buckets.get(this.scope)
      if (bucket) bucket.artifacts = bucket.artifacts.filter((r) => !snapshot.reports.includes(r))
      this.armGrace()
      this.notify()
      return
    }
    if (snapshot.kind === 'reviewers') {
      // The reviewer agent announces itself when it joins; nothing here waits.
      const bucket = this.buckets.get(this.scope)
      for (const role of snapshot.roles) bucket?.reviewers.delete(role)
      this.armGrace()
      this.notify()
      return
    }
    if (snapshot.kind === 'submitted') {
      const bucket = this.buckets.get(this.scope)
      if (bucket && bucket.submitted === snapshot.submitted) bucket.submitted = null
      this.armGrace()
      this.notify()
      return
    }
    for (const bucket of this.buckets.values()) {
      if (snapshot.kind === 'finish') {
        if (bucket.finish === snapshot.coverage) bucket.finish = null
        for (const id of snapshot.absorbedThreadIds) bucket.threads.delete(id)
      } else {
        for (const id of snapshot.threadIds) bucket.threads.delete(id)
      }
    }
    const now = Date.now()
    for (const id of deliveredThreadIds) this.deliveredAt.set(id, now)
    this.awaitingReply = true
    this.batch = { threadIds: [...deliveredThreadIds], deliveredAt: now, sawReply: false }
    this.armBatchWatch()
    this.stalled = false
    this.armStall()
    this.notify()
  }

  /** The agent replied on a thread. Returns how long since that thread's feedback
   * was delivered, or null when the reply wasn't an answer to a delivery.
   * `interim` (a `--more` reply) keeps the thread on the clock: a follow-up is
   * still owed, so the spinner stays and a batch that closes without the
   * follow-up counts the thread unanswered. */
  agentReplied(threadId: string, interim = false): number | null {
    const at = this.deliveredAt.get(threadId)
    if (!interim) {
      this.deliveredAt.delete(threadId)
    } else if (at === undefined && this.batch) {
      // A promise made after the thread left the clock (an earlier plain reply
      // already concluded it) re-arms it: the live batch owes the follow-up
      // now, and closing without it must read as unanswered.
      this.deliveredAt.set(threadId, Date.now())
      if (!this.batch.threadIds.includes(threadId)) this.batch.threadIds.push(threadId)
      this.awaitingReply = true
      this.clearGrace()
    }
    if (this.batch) this.batch.sawReply = true
    if (this.deliveredAt.size > 0) {
      if (this.awaitingReply) {
        this.stalled = false
        this.armStall()
        this.notify()
      }
    } else if (this.awaitingReply || this.stalled || this.betweenPolls) {
      this.awaitingReply = false
      this.stalled = false
      this.clearStall()
      this.armGrace()
      this.notify()
    }
    return at === undefined ? null : Date.now() - at
  }

  end(sessionPid: number | null = null): boolean {
    const caller = DeliveryQueue.clean(sessionPid)
    if (caller !== null && caller !== this.owner && this.ownerConnected()) {
      return false
    }
    this.owner = null
    this.releaseWaiter('ended')
    this.closeBatch('ended')
    this.awaitingReply = false
    for (const bucket of this.buckets.values()) {
      bucket.outlining = null
      bucket.asked = null
    }
    this.clearOutlineWatch()
    this.stalled = false
    this.clearStall()
    this.clearGrace()
    this.deliveredAt.clear()
    this.lastDetach = 'ended'
    this.notify()
    return true
  }
}
