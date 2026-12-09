import {
  askedBy,
  betweenAgents,
  commitLabel,
  type ReviewThread,
  untouchedAgentVoice,
} from '../shared/review.js'

/**
 * What's worth telling a reviewer who isn't looking: the agent answered a thread
 * of theirs, or opened one of its own. This module is the pure half — diffing
 * review snapshots into notices — so it tests without a DOM in sight. The hook
 * (useAgentNotifications) owns the browser: the notice cards and the tab-title badge.
 */

export interface AgentNotice {
  /** `${threadId}:${messageId}` — one notice per agent message, ever. */
  key: string
  /** `answer` = a reply into a thread the reviewer is part of; `thread` = the
   * agent opened this thread itself and the reviewer hasn't touched it;
   * `guide` = that same untouched agent thread, on the whole changeset — the
   * orientation comment the agent posts while the reviewer is opening the page;
   * `brief` = a pull request's guide, which the Overview card shows. */
  kind: 'answer' | 'thread' | 'guide' | 'brief'
  threadId: string
  /** Where it sits, for the card: `path:line`, a path, or null for a
   * changeset-level note. */
  anchor: string | null
  /** First line of the agent's message. */
  preview: string
}

const key = (threadId: string, messageId: string) => `${threadId}:${messageId}`

/** Every agent message currently in the review, as notice keys. Seeding `seen`
 * from this on first load is what keeps a page refresh from replaying history. */
export function agentMessageKeys(threads: readonly ReviewThread[]): string[] {
  return threads.flatMap((t) =>
    t.messages.filter((m) => m.author === 'agent').map((m) => key(t.id, m.id)),
  )
}

function anchorLabel(thread: ReviewThread): string | null {
  const a = thread.anchor
  if (a.kind === 'changeset') return null
  if (a.kind === 'file') return a.path
  if (a.kind === 'layer') return `layer “${a.title}”`
  if (a.kind === 'commit') return commitLabel(a)
  return `${a.path}:${a.line}`
}

/**
 * The notices a fresh snapshot owes: per thread, the latest agent message not in
 * `seen`. One notice per thread — an agent that wrote twice into one thread is
 * still one "it answered here", not two cards.
 */
export function collectNotices(
  threads: readonly ReviewThread[],
  seen: ReadonlySet<string>,
): AgentNotice[] {
  const notices: AgentNotice[] = []
  for (const thread of threads) {
    // An answer to a reviewer agent is not news for the human, until the two
    // run out of rounds or one asks for their decision, and the thread is
    // theirs to settle: then the last word, whichever agent said it, is.
    const between = betweenAgents(thread)
    if (between && !thread.needsYou) continue
    const last =
      between && askedBy(thread) === 'reviewer'
        ? thread.messages.at(-1)
        : [...thread.messages].reverse().find((m) => m.author === 'agent')
    if (!last || seen.has(key(thread.id, last.id))) continue
    const untouched = untouchedAgentVoice(thread)
    notices.push({
      key: key(thread.id, last.id),
      // A pull request's brief lands on the Overview, in front of the reviewer:
      // its card is an ordinary one that fades, where a guide's stays up.
      kind: !untouched
        ? 'answer'
        : thread.brief
          ? 'brief'
          : thread.anchor.kind === 'changeset'
            ? 'guide'
            : 'thread',
      threadId: thread.id,
      anchor: anchorLabel(thread),
      preview: last.text.split('\n', 1)[0]!.trim(),
    })
  }
  return notices
}

/** The tab-strip badge: `(3) Diffo`. Zero restores the title untouched. */
export function badgeTitle(pending: number, base: string): string {
  return pending > 0 ? `(${pending}) ${base}` : base
}

/**
 * The tab's name: what the agent called this change, and nothing else.
 *
 * A tab in a crowded strip shows around twenty characters, so every one spent
 * on the app's own name is one the title loses — and the favicon sits right
 * there saying "Diffo" already. Until an agent sends a title the name IS the
 * app's, unchanged from what the server served.
 *
 * `dev` is the exception worth six characters: a review served from a source
 * checkout has to announce itself in the tab, not only in the header badge,
 * or a dev review gets read as a shipped one.
 */
export function tabTitle(title: string | undefined, app: string, dev = false): string {
  if (!title) return app
  return dev ? `dev · ${title}` : title
}
