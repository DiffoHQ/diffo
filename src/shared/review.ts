import type { LayersPresetUse } from './presets.js'
import type { Answers, Questions } from './questions.js'
import type { FileChange, GhUser } from './types.js'

export type ThreadState = 'open' | 'sent' | 'addressed' | 'resolved'

export type ThreadIntent = 'question' | 'fix'

export const THREAD_INTENTS: readonly ThreadIntent[] = ['fix', 'question']

export type Anchor =
  /** `line` is the first (or only) anchored line; `endLine` widens it to a range.
   * Absent `endLine` ⇒ a single line, so every pre-range anchor is already valid. */
  | {
      kind: 'hunk'
      hunkId: string
      path: string
      side: 'old' | 'new'
      line: number
      endLine?: number
      /** The comment was made on this commit's own diff, and its hunk is not
       * in the full diff: `line` is numbered as that commit's diff numbers it,
       * so outside that commit the thread sits on its file, never on a line. */
      commit?: string
      fromCommit?: string
    }
  | { kind: 'file'; path: string }
  /** A line of the repository *outside* the change — read in the file explorer,
   * on a file the change does not touch or a line its hunks do not show. Always
   * the working tree (head side); `endLine` widens it to a range. The line's
   * text is frozen in the capture, which is how the thread still says what it
   * was about once the file moves. Agent-only: GitHub takes review comments on
   * the diff alone. */
  | { kind: 'line'; path: string; line: number; endLine?: number }
  | { kind: 'changeset' }
  /** One step of the agent's outline. `layerId` is the server-minted id, which
   * a re-post keeps for a matching title, so the thread follows its layer by
   * title. `title` is carried so a thread whose layer left the outline can
   * still say which step it was about. Agent-only: GitHub has no layers. */
  | { kind: 'layer'; layerId: string; title: string }
  /** A commit, read commit by commit: a comment on the commit as a whole, its
   * message most of all. `subject` is carried so the thread can still name the
   * commit once it leaves the branch. A rebase that keeps the message moves the
   * thread to the new sha (the server's `reconcileCommits`). Agent-only: GitHub
   * has no review comments on a commit. */
  | { kind: 'commit'; sha: string; subject: string }

/** `github` is a person on the pull request — the author, another reviewer, a
 * bot — carried on the message's `github` block. The reviewer's own words posted
 * to GitHub stay `reviewer`: the message gains a `github` id when it lands. */
export type Author = 'reviewer' | 'agent' | 'github'

/**
 * A reviewer agent: a second AI session the user sent to read the change and
 * comment on it like a person would. Its messages are `reviewer` messages that
 * carry its name in `by`; the human's carry none. The role stays `reviewer`
 * on purpose: a thread whose last word is a reviewer's, human or agent, is the
 * author agent's to answer (`undeliveredThreadIds`), and that rule needs no
 * second branch.
 */
export interface ReviewerAgent {
  name: string
  joinedAt: string
  /** The role it reviews in (shared/roles.ts), by id. Absent when the seat
   * was taken by a command other than `join` (read as the default role). */
  role?: string
  /** Its colour on the page, 1-based (`--rev-N`). Given when it takes its
   * seat and kept for the review, so removing one reviewer never repaints
   * the others. */
  hue: number
}

/** How many reviewer colours the page has: `--rev-1` … in styles.css. */
export const REVIEWER_HUES = 6

/** The colour for the next reviewer: the first one nobody here wears, and
 * once all are worn, round again. */
export function nextReviewerHue(taken: readonly number[]): number {
  for (let hue = 1; hue <= REVIEWER_HUES; hue++) {
    if (!taken.includes(hue)) return hue
  }
  return (taken.length % REVIEWER_HUES) + 1
}

/**
 * One line of what a reviewer agent did, for the human watching it work. Most
 * are written by the server from the command the reviewer ran; `doing` is the
 * reviewer's own word (`diffo progress`), the only way the page learns what it
 * is reading before it has said anything. `told` is the human's own message to
 * the reviewer, in their words; `heard` is the reviewer picking it up; `said`
 * is the reviewer's answer to them (see `ReviewerChatMessage`).
 */
export const REVIEWER_EVENT_KINDS = [
  'joined',
  'doing',
  'commented',
  'replied',
  'asked',
  'closed',
  'waiting',
  'answered',
  'done',
  'told',
  'heard',
  'said',
  'stopped',
] as const

/** How long the human's message to a reviewer agent may be, or its answer. */
export const REVIEWER_MESSAGE_MAX = 2000

/** How many messages a conversation with one reviewer keeps. */
export const REVIEWER_CHAT_MAX = 200

/**
 * One message of the human's private conversation with a reviewer agent: what
 * they wrote to it from the page, or what it answered with `diffo chat`. It
 * lives beside the reviewer, never in a thread, and never reaches the author
 * agent.
 */
export interface ReviewerChatMessage {
  at: string
  from: 'you' | 'agent'
  text: string
}

/**
 * How much of the change a reviewer agent read. Two accounts, since neither
 * is the whole truth: the files it fetched through `diffo diff` (measured,
 * though it may read some with plain git instead), and what it said it left
 * unread when it finished (`diffo covered`, its own word).
 */
export interface ReviewerCoverage {
  /** Changed files it fetched through `diffo diff`, by path. */
  fetched: string[]
  /** Its own account at the end: the changed files it did not read. */
  reported?: { skipped: string[]; at: string }
}

/** A stored or sent coverage, read leniently: null when it is not one. */
export function parseReviewerCoverage(value: unknown): ReviewerCoverage | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  const paths = (list: unknown) =>
    Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string') : []
  const r = v.reported as Record<string, unknown> | undefined
  return {
    fetched: paths(v.fetched),
    ...(typeof r === 'object' && r !== null && typeof r.at === 'string'
      ? { reported: { skipped: paths(r.skipped), at: r.at } }
      : {}),
  }
}

/** A stored or sent conversation, read leniently: a bad message is dropped alone. */
export function parseReviewerChat(value: unknown): ReviewerChatMessage[] {
  if (!Array.isArray(value)) return []
  const chat: ReviewerChatMessage[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const m = entry as Record<string, unknown>
    if (typeof m.at !== 'string' || typeof m.text !== 'string') continue
    if (m.from !== 'you' && m.from !== 'agent') continue
    chat.push({ at: m.at, from: m.from, text: m.text })
  }
  return chat.slice(-REVIEWER_CHAT_MAX)
}

export type ReviewerEventKind = (typeof REVIEWER_EVENT_KINDS)[number]

/** Where a reviewer agent is right now: holding a poll, between commands,
 * gone quiet, or stopped by the human. */
export type ReviewerState = 'listening' | 'active' | 'away' | 'stopped'

const oneOf = <T extends string>(all: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (all as readonly string[]).includes(value)

/** What the events stream says of the reviewer agents (`reviewers`): every
 * seated one with its state, log, conversation and coverage, and the roles on
 * their way. Built by the server from state it already checked, and read by
 * the page it serves: a cast, not a parse. */
export interface ReviewersPayload {
  seats: {
    name: string
    state: ReviewerState
    activity: readonly ReviewerEvent[]
    chat: readonly ReviewerChatMessage[]
    coverage: ReviewerCoverage
  }[]
  starting: string[]
}

export interface ReviewerEvent {
  at: string
  kind: ReviewerEventKind
  text: string
  threadId?: string
}

/** A reviewer's log as it arrives on the page's event stream: what parses. */
export function parseReviewerEvents(value: unknown): ReviewerEvent[] {
  if (!Array.isArray(value)) return []
  const events: ReviewerEvent[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const e = entry as Record<string, unknown>
    if (typeof e.at !== 'string' || typeof e.text !== 'string') continue
    if (!oneOf(REVIEWER_EVENT_KINDS, e.kind)) continue
    events.push({
      at: e.at,
      kind: e.kind,
      text: e.text,
      ...(typeof e.threadId === 'string' ? { threadId: e.threadId } : {}),
    })
  }
  return events
}

/**
 * The cap on a reviewer agent, enforced by the server (see server/index.ts).
 * There is none on how many threads it opens: what is worth a comment is the
 * review brief's to teach (`REVIEWER_BRIEF`), and a number here would be a
 * guess made before anyone has watched reviewers work.
 */
export const REVIEWER_LIMITS = {
  /** Rounds per thread: a reviewer agent's message answered by the author
   * agent is one. After this many the thread stops and waits for the human. */
  rounds: 3,
} as const

const REVIEWER_NAME = /^[a-z0-9-]{1,24}$/

/** Names that already mean someone else on the page or in a prompt. */
const RESERVED_NAMES = new Set(['you', 'reviewer', 'agent', 'author', 'github'])

export function parseReviewerName(
  value: unknown,
): { ok: true; name: string } | { ok: false; error: string } {
  const name = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!REVIEWER_NAME.test(name)) {
    return {
      ok: false,
      error: 'a reviewer name is 1 to 24 characters of a-z, 0-9 and "-" (for example: codex)',
    }
  }
  if (RESERVED_NAMES.has(name)) {
    return { ok: false, error: `"${name}" is taken by the review itself; pick another name` }
  }
  return { ok: true, name }
}

/** Who a thread is for. Absent means the agent — every thread from before pull
 * requests existed, and every private thread since. A `pr` thread is a review
 * comment: drafted here, posted to GitHub on Finish, never handed to the agent. */
export type Audience = 'pr' | 'agent'

/** The exact lines a hunk anchor covers, frozen at creation: where they sit
 * inside `codeContext` (0-based row indices, inclusive) and their text
 * (`+`/`-`/` `-prefixed like the snapshot, capped). The text outlives the
 * snapshot — `codeContext` is dropped on resolve, and once the code moves the
 * anchor's line numbers go stale, so this text is how a later follow-up still
 * identifies what the comment was about. */
export interface AnchoredLines {
  start: number
  end: number
  text: string
}

/** The layer as it was outlined when a layer thread was opened. A re-post may
 * reword the summary or move files; this is what the comment was about. */
export interface AnchoredLayer {
  title: string
  summary?: string
  files: string[]
}

/** The commit message as it was when a commit thread was opened. A reword may
 * change it; this is what the comment was about, and what a rebased commit is
 * matched by. */
export interface AnchoredCommit {
  subject: string
  body?: string
}

/** What a new thread freezes about the code it anchors to. `anchored` is absent
 * for pre-range snapshots and for anchors whose lines fell outside the hunk.
 * A layer thread freezes the layer instead and carries no snapshot. */
export interface ThreadCapture {
  codeContext: string | null
  anchored?: AnchoredLines
  anchoredLayer?: AnchoredLayer
  anchoredCommit?: AnchoredCommit
}

export interface ReviewMessage {
  id: string
  author: Author
  text: string
  at: string
  durationMs?: number
  /** Agent only: a reply the agent offers the reviewer, one line. The composer
   * shows it as ghost text while the reviewer has typed nothing; Tab takes it.
   * Never sent on its own — the reviewer still presses send. */
  suggestedReply?: string
  /** Agent only, on a pull request: a review comment it drafted for the
   * reviewer to leave the author. Nothing of it reaches GitHub on its own —
   * the reviewer adds it to their review (as a public draft on the same
   * anchor), edits it first, or dismisses it; the `outcome` records which.
   * Absent `outcome` on the latest such message ⇒ the suggestion is live. */
  prComment?: PrCommentSuggestion
  /** An agent's message only (the author agent's, or a reviewer agent's in a
   * thread it opened): a decision put to the reviewer as choices, one to four
   * questions answered on a card under the message (shared/questions.ts).
   * The reviewer's answer is their next message, which carries `answers`. */
  questions?: Questions
  /** The human reviewer only: this message answers the questions of another,
   * picked on the card. Its `text` says the same in words, for the agent. */
  answers?: Answers
  /** ISO, stamped when the reviewer rewrites a message the agent had already
   * seen. An edit to words the agent never saw is just a draft fixed in place. */
  editedAt?: string
  /** A reviewer agent wrote this: its name (see {@link ReviewerAgent}). Only on
   * `reviewer` messages; absent on the human's. */
  by?: string
  /** Agent only: the agent dismissed the thread instead of acting on it
   * (`diffo reply --dismiss`), and the text says why. It settles the thread
   * like any reply — the reviewer resolves it, or writes again to hand it back. */
  dismissed?: true
  /** Set once the message exists on GitHub: the comment's node id, who wrote it
   * there, and where. A `reviewer` message in a posted public thread without
   * this block is a reply still owed to GitHub. */
  github?: { id: string; user: GhUser; url?: string }
}

export interface PrCommentSuggestion {
  /** The comment as GitHub will show it: Markdown, a ```suggestion block allowed. */
  text: string
  outcome?: PrCommentOutcome
}

export type PrCommentOutcome =
  /** The reviewer added it to their review: `draftThreadId` is the public
   * draft it became, `edited` whether they changed the words first. */
  | { kind: 'added'; draftThreadId: string; edited: boolean; at: string }
  | { kind: 'dismissed'; at: string }

/** Where a public draft came from, when the agent wrote the first version:
 * the private thread and message that carried the suggestion. Rendering
 * only — the draft is the reviewer's, and posts under their login. */
export interface DraftOrigin {
  threadId: string
  messageId: string
  edited: boolean
}

/** A review comment on GitHub tops out at 65 536 characters; a suggestion that
 * long is a mistake, and the reviewer edits it in a thread card. */
export const PR_COMMENT_MAX = 10_000

export function parsePrComment(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text ? text.slice(0, PR_COMMENT_MAX) : undefined
}

/**
 * The suggestion the reviewer can still act on: the latest agent message
 * carrying one, while nothing has been decided about it and the thread is
 * open. Earlier suggestions in the same thread are superseded, decided or
 * not — a redraft replaces, it never stacks.
 */
export function liveSuggestion(
  thread: Pick<ReviewThread, 'messages' | 'state' | 'audience'>,
): ReviewMessage | null {
  if (isPublic(thread) || thread.state === 'resolved') return null
  for (let i = thread.messages.length - 1; i >= 0; i--) {
    const m = thread.messages[i]!
    if (m.author !== 'agent' || !m.prComment) continue
    return m.prComment.outcome === undefined ? m : null
  }
  return null
}

/** Ghost text has one line and little room: collapse whitespace and cap it. */
export const SUGGESTED_REPLY_MAX = 120

export function parseSuggestedReply(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const line = value.replace(/\s+/g, ' ').trim()
  return line ? line.slice(0, SUGGESTED_REPLY_MAX) : undefined
}

/** What a pull request with no description is imported as: the thread still
 * exists, since a reply to the description has to land somewhere, but the
 * Overview has nothing to fold under its card. */
export const NO_DESCRIPTION = '_No description._'

/** A public thread's link to GitHub, filled when it is imported or posted. */
export interface GithubThread {
  /** The review thread's node id (inline), the review's (a body), the comment's
   * (a general comment), or `description`. What replies and resolves address. */
  threadId: string
  kind: 'inline' | 'review' | 'comment' | 'description'
  /** For a `review` thread: the verdict it carried. */
  reviewState?: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED'
  resolved: boolean
  /** GitHub's own verdict: the commented line is no longer in the diff. */
  outdated: boolean
  /** The line GitHub reports, for re-anchoring after a push. */
  line?: number | null
  startLine?: number | null
  side?: 'LEFT' | 'RIGHT'
  url?: string
}

/** Why a thread stopped for the human (see `ReviewThread.needsYou`). */
export type NeedsYou = 'rounds' | 'author' | 'reviewer'

/** An agent asked the human to decide it, rather than the rounds running out. */
export const askedBy = (thread: { needsYou?: NeedsYou }): 'author' | 'reviewer' | null =>
  thread.needsYou === 'author' || thread.needsYou === 'reviewer' ? thread.needsYou : null

export interface ReviewThread {
  id: string
  anchor: Anchor
  state: ThreadState
  /** See {@link Audience}. Absent ⇒ 'agent'. */
  audience?: Audience
  /** A private aside under a public thread: same anchor, rendered nested under
   * its parent, delivered to the agent like any private thread. */
  parentId?: string
  /** Present on every public thread that exists on GitHub. */
  github?: GithubThread
  /** A public draft the agent first wrote; see {@link DraftOrigin}. */
  origin?: DraftOrigin
  /** Queued for Finish — nothing has left the machine. */
  queued?: { resolve?: true; unresolve?: true }
  intent?: ThreadIntent
  codeContext: string | null
  /** See {@link AnchoredLines}. Absent on threads created before it existed. */
  anchored?: AnchoredLines
  /** See {@link AnchoredLayer}. Present on every layer thread. */
  anchoredLayer?: AnchoredLayer
  /** See {@link AnchoredCommit}. Present on every commit thread. */
  anchoredCommit?: AnchoredCommit
  /** The anchored hunk no longer exists in the current changeset (its
   * content-addressed ID rotated), or — on a commit thread — no commit on the
   * branch has the anchored sha or message any more. A `sent` hunk thread
   * becomes `addressed` instead; a `sent` commit thread becomes both. */
  codeChanged: boolean
  /** The agent left this thread without a reply — it detached, its session
   * died, or the reminders ran out. A label for the reviewer only: the thread
   * is still owed, and goes to the agent again. */
  unanswered?: boolean
  /** The agent's last reply was posted with `--more`: an interim word, with a
   * follow-up promised on this thread. The UI keeps waiting on the agent
   * instead of handing the turn back. Cleared by the agent's next plain
   * reply; marked `unanswered` too when the batch closes without one, and
   * still owed then. */
  awaitingFollowUp?: true
  /** The reviewer's closing note for one Finish round, kept as a thread rather
   * than as prose in the prompt: a note the agent cannot reply to is the one
   * piece of the review with no way back. Anchored to the changeset, created by
   * Finish, and flushed in that same batch. */
  closingNote?: true
  /** The agent's brief on a pull request (shared/brief.ts): the guide comment,
   * marked, so the review holds exactly one — posting it again replaces its
   * text — and the Overview knows which comment heads it, whatever else the
   * agent says about the whole pull request later. */
  brief?: true
  /** ISO, stamped on the transition to `sent`. The queue's line is FIFO by this,
   * so it has to survive a restart. */
  sentAt?: string
  /** The reviewer added a reply and chose not to hand it over yet. Stored rather
   * than inferred, because "the last message is the reviewer's" is also true of a
   * reply that WAS delivered. */
  withheld?: boolean
  /** ISO, stamped when a delivery hands this thread to the agent. Messages after
   * it raced in mid-answer: the agent's reply inserts before them, and the UI
   * draws its typing indicator there rather than under words the agent has
   * never seen. */
  deliveredThrough?: string
  /** The reviewer rewrote a message the agent had seen and everything after it
   * was cut. The agent's session still remembers the cut replies, so the next
   * delivery has to say they are withdrawn; that delivery clears the flag. */
  rewound?: true
  /** The thread stopped for the human, and why: a reviewer agent and the
   * author agent went {@link REVIEWER_LIMITS}.rounds rounds without settling
   * it (`rounds`), or one of them asked for the human's decision (`reply
   * --ask`: `author` or `reviewer`). Neither agent is handed it and neither
   * may write in it until the human replies or resolves. Stored, because it
   * is a hand-over, not a count: the human's reply clears it while the
   * messages stay. */
  needsYou?: NeedsYou
  /** The reviewer agent that closed this thread, one it opened. Absent when
   * the human resolved it. */
  resolvedBy?: string
  /** ISO: the reviewer agent that opened this thread has been handed
   * everything written before this. Its inbox is derived from it
   * (server/reviewers.ts), so it survives a restart. */
  reviewerSeenAt?: string
  messages: ReviewMessage[]
  createdAt: string
  updatedAt: string
}

/** For the agent, or for GitHub. Absent audience is the agent — every thread
 * from before pull requests existed. */
export function isPublic(thread: Pick<ReviewThread, 'audience'>): boolean {
  return thread.audience === 'pr'
}

/** A public thread the reviewer wrote here and has not posted yet. */
export function isDraft(thread: ReviewThread): boolean {
  return isPublic(thread) && thread.state === 'open' && thread.github === undefined
}

/** Reviewer replies on a posted public thread that GitHub has not seen. */
export function unpostedReplies(thread: ReviewThread): ReviewMessage[] {
  if (!isPublic(thread) || thread.github === undefined) return []
  return thread.messages.filter((m) => isHumanMessage(m) && m.github === undefined)
}

/** The retired predecessor of agent-started threads. Kept only so `parseReview`
 * can migrate a stored review that still carries them. */
export interface LegacySuggestion {
  id: string
  file: string
  line: number | null
  text: string
  at: string
}

/** The thread was started by the agent (its opening message is the agent's).
 * Drives rendering — avatar, head label — and never changes. */
export function startedByAgent(thread: ReviewThread): boolean {
  return thread.messages[0]?.author === 'agent'
}

/** The human wrote this message: a `reviewer` message no reviewer agent signed. */
export function isHumanMessage(message: Pick<ReviewMessage, 'author' | 'by'>): boolean {
  return message.author === 'reviewer' && message.by === undefined
}

/** The reviewer agent that opened this thread, or null: the human's threads,
 * the author agent's and GitHub's have none. Never changes. */
export function openedByReviewerAgent(thread: Pick<ReviewThread, 'messages'>): string | null {
  const first = thread.messages[0]
  return first?.author === 'reviewer' && first.by !== undefined ? first.by : null
}

/**
 * On a pull request: a reviewer agent's thread whose last word is the
 * copilot's answer carrying a suggested comment for the author. The finding
 * held and the comment is drafted, so the thread is the human's from here,
 * decided or not: the reviewer agent is done with it. Once the human writes
 * in it, it is a conversation again.
 */
export function draftedForHuman(thread: Pick<ReviewThread, 'messages' | 'audience'>): boolean {
  if (isPublic(thread) || openedByReviewerAgent(thread) === null) return false
  const last = thread.messages.at(-1)
  return last?.author === 'agent' && last.prComment !== undefined
}

/**
 * The agents are talking to each other here, not to the human: a reviewer
 * agent's thread in which the last reviewer to speak was an agent. Once the
 * human writes in it, the next answer is to them, and the thread reads as any
 * thread of theirs until a reviewer agent speaks again. On a pull request an
 * answer that drafts a comment for the author is to them too
 * (`draftedForHuman`).
 */
export function betweenAgents(
  thread: Pick<ReviewThread, 'messages' | 'state' | 'audience'>,
): boolean {
  if (
    openedByReviewerAgent(thread) === null ||
    draftedForHuman(thread) ||
    liveSuggestion(thread) !== null
  ) {
    return false
  }
  const last = thread.messages.findLast((m) => m.author === 'reviewer')
  return last !== undefined && !isHumanMessage(last)
}

/**
 * Rounds between a reviewer agent and the author agent: each reviewer-agent
 * message the author agent answered is one. Counted since the human last
 * spoke, so their reply hands the thread back with the count at zero.
 */
export function roundsOf(thread: Pick<ReviewThread, 'messages'>): number {
  let rounds = 0
  let asked = false
  for (const m of thread.messages) {
    if (isHumanMessage(m)) {
      rounds = 0
      asked = false
    } else if (m.author === 'reviewer') {
      asked = true
    } else if (m.author === 'agent' && asked) {
      rounds++
      asked = false
    }
  }
  return rounds
}

/** The agent has this message: it replied after it, or a delivery carried it.
 * Decides what an edit is — a draft fixed in place, or a change of mind the
 * agent has to be told about. */
export function seenByAgent(thread: ReviewThread, index: number): boolean {
  const message = thread.messages[index]
  if (!message) return false
  if (thread.messages.slice(index + 1).some((m) => m.author === 'agent')) return true
  return (
    thread.deliveredThrough !== undefined &&
    Date.parse(message.at) <= Date.parse(thread.deliveredThrough)
  )
}

/** Agent-started with nothing of the reviewer's in it. Only these are excluded
 * from the reviewer's counts, Send, and the finish flush — the moment the
 * reviewer writes a reply into an agent thread, it carries their feedback and
 * moves exactly like a thread they opened themselves. */
export function untouchedAgentVoice(thread: ReviewThread): boolean {
  return startedByAgent(thread) && !thread.messages.some(isHumanMessage)
}

/** An agent opened this thread, the author or a reviewer agent, and the human
 * has written nothing in it: none of it is their engagement with the code. */
export function untouchedByHuman(thread: ReviewThread): boolean {
  return (
    (startedByAgent(thread) || openedByReviewerAgent(thread) !== null) &&
    !thread.messages.some(isHumanMessage)
  )
}

/**
 * Where you left off: the last time you hit Finish. One record, overwritten each
 * time, never a history. `hunkIds` does the real work — hunk ids are
 * content-addressed, so `current − hunkIds` IS "what changed since I last looked".
 */
export interface LastFinish {
  at: string
  hunkIds: string[]
  coverage: Coverage
  /** Absent ⇒ nobody has picked the batch up yet, so a restart must send it again. */
  collectedAt?: string
}

/**
 * The commit that took this review's changeset — the local equivalent of "PR
 * merged", and the one moment a review's life provably ends. Stamped when the
 * diff empties because HEAD advanced (a stash empties the diff too, but HEAD
 * stays put); dropped again if that commit leaves HEAD's history (an amend or a
 * reset brought the work back). Pure metadata: nothing is deleted on its
 * account — it only lets the UI *offer* a fresh start.
 */
export interface Landed {
  sha: string
  /** The commit subject at stamp time, so the offer can name what landed. */
  subject: string
  at: string
}

/**
 * One step of the change, as the agent that wrote it would explain it: a
 * coherent unit — *the parser now returns null instead of throwing* — and the
 * files that belong to that step. Ordered the way the change is explained, not
 * the way it was committed. A layer says what a step IS, never whether it is
 * fine: the guide's stance applies to every summary.
 */
export interface Layer {
  /** Server-minted. Stable across re-posts while the title matches, so a
   * re-post never resets the reviewer's place. */
  id: string
  title: string
  /** Markdown; a ```mermaid fence renders, same as the guide. */
  summary?: string
  /** `mechanical`: the files render collapsed — a rename, a call-site
   * follow-through. Nothing else changes: fold, never hide. `background`: how
   * the change is done, not what the reviewer decides on — implementation the
   * review layers already describe, tests, wiring. Listed whole; the lines a
   * review layer highlights are that layer's, and a background layer holds
   * what is left of its files (see `rowClaims`). The rail groups them last,
   * folded, with their line count. */
  kind?: LayerKind
  files: LayerFile[]
  /** What the agent chose, found, or ran into while making this step — the
   * handful of lines a reviewer reads before (or instead of) the diff. Most
   * layers have none; a plumbing step has nothing to decide. At most five. */
  decisions?: Decision[]
}

/**
 * A decision is one short line — what the agent chose, found, or ran into
 * while making the step — with an optional sentence more and the places it
 * lives. Nothing about it is typed: the line carries its own weight.
 */
export interface Decision {
  /** One short line — the agent is asked for under eight words. */
  text: string
  /** One sentence more, inline markdown; the card shows it on open. */
  detail?: string
  /** Where it lives in the code, head side: one to three places, since a
   * decision can span hunks (the rule and the test that pins it). The line is
   * optional: a decision may point at a file, or at nothing in the changeset. */
  at?: DecisionAt[]
}

/** The most places one decision names: enough for a rule and its test, never
 * a file list — the layer's files are that. */
export const DECISION_PLACES = 3

export interface DecisionAt {
  path: string
  line?: number
  endLine?: number
}

/**
 * A file in a layer: the path, or the path with a one-line note on why it is
 * in this step. Stored as the agent sent it. The path may carry a head-side
 * line range, `path:from-to` (or `path:line`): then the entry is the hunks
 * that range touches, not the whole file, and the same path may appear in
 * other layers with other ranges. A bare path is the whole file, every hunk.
 * `highlight` names the head-side lines, `from-to` or `line`, this step is
 * about within the file, for a hunk several steps share.
 */
export type LayerFile = string | { path: string; note?: string; highlight?: string[] }

export type LayerKind = 'mechanical' | 'background'

export interface Layers {
  items: Layer[]
  postedAt: string
  /** The preset the outline follows (see shared/presets.ts): a built-in or
   * one of the reviewer's. Absent on an outline posted without one. */
  preset?: LayersPresetUse
  /** What the reviewer asked of these layers for this change only (see
   * `parseLayersNote`): theirs, stamped by the server from the ask the post
   * answers, never the agent's. With no `preset`, it was the whole ask. */
  note?: string
  /** Set when the layers arrived in a reading guide someone shared on the pull
   * request (`diffo share`), not from this review's own agent. A post of this
   * review's own replaces them, and the field goes with them. */
  shared?: SharedLayersFrom
  /** The agent's quick first pass: titles, order and files, the summaries,
   * pictures and highlights still being written. The full post replaces it. */
  draft?: true
}

/**
 * One commit's own layers, read in the Commits view: the steps of that commit
 * alone, claimed against its own diff (`sha^..sha`), never the cumulative one.
 */
export interface CommitLayers extends Layers {
  /** The commit's message when the layers were posted: what carries them to
   * the commit's new sha after a rebase or an amend that keeps the words.
   * Absent on the uncommitted edits, which have no message. */
  message?: AnchoredCommit
}

/** Where shared layers came from: the pull-request comment that carries them. */
export interface SharedLayersFrom {
  /** The GitHub login that posted the guide. */
  by: string
  /** The head commit the layers' line ranges were written against. */
  sha: string
  /** The comment's node id, and when the guide inside it was made: together,
   * what tells a re-shared guide from the one already loaded. */
  commentId: string
  postedAt: string
  url?: string
}

/** A head-side line range on a layer file, inclusive, 1-based. */
export interface LineRange {
  from: number
  to: number
}

const RANGE_SUFFIX = /:(\d+)(?:-(\d+))?$/

/** The entry as the agent wrote it: `path` or `path:from-to`. */
export function layerFileRef(file: LayerFile): string {
  return typeof file === 'string' ? file : file.path
}

/** The path a layer file names, without any `:from-to` range. */
export function layerFilePath(file: LayerFile): string {
  return layerFileRef(file).replace(RANGE_SUFFIX, '')
}

/** The range a layer file carries, or null for a whole-file entry. A single
 * `:line` is the one-line range. */
export function layerFileRange(file: LayerFile): LineRange | null {
  const m = RANGE_SUFFIX.exec(layerFileRef(file))
  if (!m) return null
  const from = Number.parseInt(m[1]!, 10)
  const to = m[2] === undefined ? from : Number.parseInt(m[2], 10)
  return { from, to }
}

export function layerFileNote(file: LayerFile): string | undefined {
  return typeof file === 'string' ? undefined : file.note
}

const LINE_SPAN = /^(\d+)(?:-(\d+))?$/

export function parseLineSpan(raw: string): LineRange | null {
  const m = LINE_SPAN.exec(raw.trim())
  if (!m) return null
  const from = Number.parseInt(m[1]!, 10)
  const to = m[2] === undefined ? from : Number.parseInt(m[2], 10)
  return { from, to }
}

export function layerFileHighlight(file: LayerFile): LineRange[] {
  if (typeof file === 'string') return []
  return (file.highlight ?? []).flatMap((raw) => parseLineSpan(raw) ?? [])
}

export interface ReviewState {
  version: 1
  threads: ReviewThread[]
  /**
   * The agent's reading plan for this changeset. Resolved against the live
   * changeset at render, never at write: a listed path that no longer differs
   * contributes nothing, and a file no layer lists lands in a derived trailing
   * layer the UI computes and never stores.
   */
  layers?: Layers
  commitLayers?: Record<string, CommitLayers>
  /**
   * The agent flagged at open that this read benefits from layers, without
   * writing them — generating them is heavy and happens on the reviewer's
   * request — and, when it named one, by which preset. A post answers it
   * (`answered`): the nudges stop, and the preset is remembered, so the empty
   * Layers tab still opens on it if the reviewer removes the layers. A preset
   * the agent picked for a post is remembered the same way.
   */
  layersSuggested?: { reason?: string; preset?: string; answered?: true }
  /**
   * The agent was asked for layers at open (Settings → Layer a new review:
   * When it helps) and judged this change reads fine without them: its one
   * line on why. The Layers tab says so instead of waiting; a post, or the
   * reviewer asking anyway, replaces it.
   */
  layersSkipped?: { reason: string }
  /**
   * What this changeset is, in a few words, as the agent named it when it
   * started polling. Exists for one job: telling a reviewer's tabs apart, all
   * of them otherwise titled "Diffo". Absent until an agent sends one — the tab
   * keeps the plain name rather than guessing from the branch, which is how the
   * reviewer got here in the first place.
   */
  title?: string
  lastFinish?: LastFinish
  /** Pull-request review bookkeeping: the pending review Diffo is filling, and
   * what it has submitted. Present only on a review opened on a PR. */
  pr?: {
    pendingReviewId?: string
    submissions: { at: string; event: string; reviewId: string; comments: number }[]
  }
  /**
   * HEAD as of the last recompute that could move it: the base the work under
   * review sits on. What makes a commit made while no server ran detectable at
   * the next startup — and deliberately frozen while the diff is empty over a
   * non-empty review (landed or stashed), so an amend of the landing commit
   * still reads as "landed" and a hard reset back to this sha reads as "not".
   */
  seenHead?: string
  landed?: Landed
  /** The reviewer agents that joined this review (`diffo join --role <id>`),
   * in the order they came. Who is connected right now is the server's to
   * say; this is who has a seat. */
  reviewers?: ReviewerAgent[]
  /**
   * The author agent flagged that this change deserves a second reader, in a
   * role (shared/roles.ts), and why. A suggestion only: the human starts a
   * reviewer, or passes. It goes when they do either, or when a reviewer
   * joins in that role.
   */
  reviewerSuggested?: { role: string; reason?: string }
  /**
   * The set of reviewer agents the author agent says fits this change
   * (shared/roles.ts, `diffo reviewer --set`), and why. Quieter than a
   * suggestion: it only decides which agents the picker opens with ticked.
   */
  reviewerSet?: { set: string; reason?: string }
}

/**
 * Feedback the reviewer is still owed an answer on — the delivery queue's contents,
 * derived rather than remembered, so a restart cannot drop an Ask nobody collected.
 * The cuts: handed over at all; not deliberately withheld; not stopped for the
 * human; and the agent still owes the next word — a reviewer spoke last (the
 * human, or a reviewer agent, whose words go to the author agent the same way),
 * or the agent's last word was an interim `--more` reply. A thread marked "no
 * answer" is still owed: the mark tells the reviewer, it never stops delivery.
 */
export function undeliveredThreadIds(threads: readonly ReviewThread[]): string[] {
  return (
    threads
      .filter(
        (t) =>
          !isPublic(t) &&
          (t.state === 'sent' || t.state === 'addressed') &&
          t.withheld !== true &&
          t.needsYou === undefined &&
          (t.messages.at(-1)?.author === 'reviewer' || t.awaitingFollowUp === true),
      )
      // Send order, not array order — the queue's line is a promise a rebuilt queue
      // has to make again. `sentAt` is absent only on older threads, which sort first.
      .sort((a, b) => (a.sentAt ?? '').localeCompare(b.sentAt ?? ''))
      .map((t) => t.id)
  )
}

export interface Coverage {
  viewedHunks: number
  totalHunks: number
  viewedFiles?: number
  totalFiles?: number
  skippedFiles: string[]
  changedFiles?: string[]
  commentedUnread?: string[]
  filteredOut?: string[]
  note?: string
  /** The author asked the agent to post the layers on the pull request as a
   * reading guide (`diffo share`), now or once the PR is open. Branch reviews
   * with layers only; the server drops it anywhere else. */
  shareLayers?: true
}

export interface OutgoingThread {
  id: string
  anchor: Anchor
  text: string
  fresh: boolean
}

/**
 * The longest title worth carrying. A tab shows around twenty characters, so
 * this is a backstop against an agent's essay, not a target — the slack over
 * twenty is for the full name the browser shows on hover.
 */
export const MAX_TITLE_LEN = 40

/**
 * Whatever the agent sent, made fit to be a tab's name: controls stripped,
 * whitespace collapsed to one line, capped. Null for anything that isn't a
 * usable title — the caller then leaves the existing name alone rather than
 * blanking it.
 */
export function normalizeTitle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const line = raw
    // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (line === '') return null
  return line.length > MAX_TITLE_LEN ? `${line.slice(0, MAX_TITLE_LEN - 1).trimEnd()}…` : line
}

export const EMPTY_REVIEW: ReviewState = { version: 1, threads: [] }

/**
 * Threads this changeset still owns, and the ones it has left behind. A thread is
 * *active* while the diff still has somewhere to put it — its hunk, or failing that
 * its file — and a changeset-level note lives as long as the changeset has files.
 *
 * Past threads are hidden, never deleted: a stash or a branch switch empties the diff
 * for a minute and must not destroy a thread.
 */
export function threadsInChangeset(
  files: readonly FileChange[],
  threads: readonly ReviewThread[],
  layers?: Layers,
  commitLayers?: Record<string, CommitLayers>,
): { active: ReviewThread[]; past: ReviewThread[] } {
  const hunkIds = new Set(files.flatMap((f) => f.hunks.map((h) => h.id)))
  // A thread anchors to the path as it was when it was opened, so a renamed file
  // must answer to both names.
  const paths = new Set(files.flatMap((f) => (f.oldPath ? [f.path, f.oldPath] : [f.path])))
  // A layer thread lives exactly as long as its layer is in the outline; a
  // re-post that drops the title retires the thread with it.
  const layerIds = new Set(allLayerIds(layers, commitLayers))
  const lives = (thread: ReviewThread): boolean => {
    const anchor = thread.anchor
    if (anchor.kind === 'changeset') return files.length > 0
    // Whether the commit is still on the branch only git can say: the server
    // flags one a reword or a drop took away (`reconcileCommits`).
    if (anchor.kind === 'commit') return files.length > 0 && !thread.codeChanged
    if (anchor.kind === 'file') return paths.has(anchor.path)
    // Code outside the change was never in the diff: it lives as long as the
    // review does, like a note on the whole changeset.
    if (anchor.kind === 'line') return files.length > 0
    if (anchor.kind === 'layer') return layerIds.has(anchor.layerId)
    return hunkIds.has(anchor.hunkId) || paths.has(anchor.path)
  }
  const active: ReviewThread[] = []
  const past: ReviewThread[] = []
  for (const thread of threads) (lives(thread) ? active : past).push(thread)
  return { active, past }
}

export function allLayerIds(
  layers?: Layers,
  commitLayers?: Record<string, CommitLayers>,
): string[] {
  return [
    ...(layers?.items ?? []),
    ...Object.values(commitLayers ?? {}).flatMap((c) => c.items),
  ].map((l) => l.id)
}

export const shortSha = (sha: string): string => sha.slice(0, 7)

export function commitLabel(anchor: Extract<Anchor, { kind: 'commit' }>): string {
  return `commit ${shortSha(anchor.sha)} “${anchor.subject}”`
}

/** The message as `git log` prints it, one entry per line: the subject, then a
 * blank line and the body when there is one. */
export function commitMessageLines(message: AnchoredCommit): string[] {
  return message.body ? [message.subject, '', ...message.body.split('\n')] : [message.subject]
}

/** The line part of a line anchor's label: `12`, or `12-20` for a range. */
export function anchorSpan(anchor: { line: number; endLine?: number }): string {
  return anchor.endLine === undefined ? `${anchor.line}` : `${anchor.line}-${anchor.endLine}`
}

export function describeAnchor(anchor: Anchor): string {
  if (anchor.kind === 'changeset') return 'the whole changeset'
  if (anchor.kind === 'file') return anchor.path
  if (anchor.kind === 'layer') return `layer "${anchor.title}"`
  if (anchor.kind === 'commit') return `commit ${shortSha(anchor.sha)} "${anchor.subject}"`
  if (anchor.kind === 'line') return `${anchor.path}:${anchorSpan(anchor)} (outside the change)`
  return `${anchor.path}:${anchorSpan(anchor)} (${anchor.side} side)`
}
