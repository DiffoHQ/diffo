import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { LayersAtOpen } from '../../shared/presets.js'
import type { Changeset, PrInfo } from '../../shared/types.js'
import { REVIEWER_STATUS_WORDS, type ReviewerRow, reviewerRows, useReviewers } from '../actors.js'
import type { Presence, PresenceReason } from '../api.js'
import { isDevServer } from '../devMode.js'
import { shortAgo } from '../markdown.js'
import { openGithub } from '../starNudge.js'
import type { Theme } from '../theme.js'
import { StatusFace } from './AgentsPanel.js'
import { type CritterEyes, CritterFace, type CritterPal, CritterTrack } from './Critter.js'
import { Icon } from './Icon.js'
import { LivingMark } from './LivingMark.js'
import { Menu, MenuItem, MenuLabel, MenuSep } from './Menu.js'
import { type StarAsk, StarBubble } from './StarAsk.js'

/** Where you are, in one line: `repo · from → to`. The branch is one of the two
 * sides, so it is never repeated beside them; the worktree, when there is one,
 * and the size of the change are not where you are, so they live in the hover
 * and in the pane bar respectively. On a pull request the PR chips say all of
 * this, and the line steps aside. */
function Comparison({ changeset }: { changeset: Changeset }) {
  const { spec, repo, pr } = changeset
  if (pr) return null
  const working = spec.kind === 'working-tree'
  const from = working ? 'working tree' : repo.branch || 'HEAD'
  const to = working ? 'HEAD' : spec.base
  const where = [
    working
      ? `comparing your working tree against HEAD${repo.branch ? ` on branch ${repo.branch}` : ''}`
      : `comparing ${from} against ${to}`,
    repo.worktree && `linked worktree '${repo.worktree}'`,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <span className="cmp" title={where}>
      <span className="repo">{repo.name}</span>
      <span className="cmp-dot" aria-hidden="true">
        ·
      </span>
      <span className="cmp-side">{from}</span>
      <Icon name="arrow" size="sm" className="cmp-arrow" />
      <span className="cmp-side cmp-side-base">{to}</span>
    </span>
  )
}

const CHECK_LABEL: Record<PrInfo['checks']['state'], string> = {
  success: 'CI passing',
  failure: 'CI failing',
  pending: 'CI running',
  none: 'no checks',
  unknown: 'checks not visible to your token',
}

/** The one chip the header shows beside the title: the most decision-relevant
 * state, by priority. Everything else is in the card. */
function prStatus(pr: PrInfo): { label: string; className: string } | null {
  if (pr.state !== 'open')
    return { label: pr.state, className: `chip-mute pr-state pr-state-${pr.state}` }
  if (pr.changesRequested > 0) return { label: 'changes requested', className: 'chip-attn' }
  if (pr.checks.state === 'failure') return { label: 'CI failing', className: 'pr-check-failure' }
  if (pr.draft) return { label: 'draft', className: 'chip-mute pr-state pr-state-draft' }
  if (pr.checks.state === 'pending') return { label: 'CI running', className: 'pr-check-pending' }
  return null
}

function Avatar({ user, large = false }: { user: PrInfo['author']; large?: boolean }) {
  const cls = large ? 'pr-avatar pr-avatar-lg' : 'pr-avatar'
  return user.avatarUrl ? (
    <img className={cls} src={user.avatarUrl} alt="" />
  ) : (
    <span className={`${cls} pr-avatar-none`}>
      <Icon name="user" size={large ? 'md' : 'sm'} />
    </span>
  )
}

const ago = (iso: string) => {
  const t = shortAgo(iso)
  return /^\d/.test(t) ? `${t} ago` : t
}

/** Everything about the pull request that is not glance-time: who, from where,
 * how it stands, what was pushed, and the way to GitHub. Opens from the title
 * chip and adds to it, never repeats it. */
function PrCard({ pr }: { pr: PrInfo }) {
  const [commitsOpen, setCommitsOpen] = useState(false)
  const last = pr.commits.at(-1)
  const checks = [CHECK_LABEL[pr.checks.state], last ? `pushed ${ago(last.at)}` : '']
    .filter(Boolean)
    .join(' · ')
  const reviews =
    pr.approvals === 0 && pr.changesRequested === 0
      ? { text: 'no reviews yet', tone: 'mute' }
      : pr.changesRequested > 0
        ? {
            text: `changes requested${pr.approvals > 0 ? ` · ${pr.approvals} ${pr.approvals === 1 ? 'approval' : 'approvals'}` : ''}`,
            tone: 'attn',
          }
        : { text: `${pr.approvals} ${pr.approvals === 1 ? 'approval' : 'approvals'}`, tone: 'ok' }
  const n = pr.commits.length
  const commitUrl = (sha: string) =>
    `https://${pr.host}/${pr.owner}/${pr.repo}/pull/${pr.number}/commits/${sha}`
  return (
    <section className="menu-panel menu-panel-left pr-card" aria-label="pull request details">
      <div className="pr-card-who">
        <Avatar user={pr.author} large />
        <span className="pr-card-who-text">
          <span className="pr-card-login">{pr.author.login}</span>
          <span className="pr-card-where">
            {pr.owner}/{pr.repo} #{pr.number}
          </span>
        </span>
      </div>
      <div className="pr-card-body">
        <div className="pr-card-refs" title={`${pr.head.ref} into ${pr.base.ref}`}>
          <code className="pr-ref">{pr.head.ref}</code>
          <Icon name="arrow" size="sm" className="cmp-arrow" />
          <code className="pr-ref pr-ref-base">{pr.base.ref}</code>
        </div>
        <ul className="pr-card-facts">
          <li className={`pr-fact pr-fact-${pr.checks.state}`}>
            <i className="pr-fact-dot" aria-hidden="true" />
            {pr.checks.url ? (
              <a href={pr.checks.url} target="_blank" rel="noreferrer">
                {checks}
              </a>
            ) : (
              checks
            )}
          </li>
          <li className={`pr-fact pr-fact-${reviews.tone}`}>
            <Icon
              name={reviews.tone === 'ok' ? 'check' : reviews.tone === 'attn' ? 'alert' : 'chat'}
              size="sm"
            />
            {reviews.text}
          </li>
        </ul>
        {n > 0 && (
          <div className="pr-commits">
            <button
              type="button"
              className="pr-commits-toggle"
              aria-expanded={commitsOpen}
              onClick={() => setCommitsOpen((v) => !v)}
            >
              <span className={`chevron${commitsOpen ? '' : ' chevron-shut'}`}>
                <Icon name="chev" size="sm" />
              </span>
              {n} {n === 1 ? 'commit' : 'commits'}
            </button>
            {commitsOpen && (
              <ol className="pr-commit-list">
                {[...pr.commits].reverse().map((c) => (
                  <li key={c.sha}>
                    <a
                      className="pr-commit"
                      href={commitUrl(c.sha)}
                      target="_blank"
                      rel="noreferrer"
                      title={`${c.subject}${c.author ? `, by ${c.author.login}` : ''}, opens on GitHub`}
                    >
                      <code className="pr-commit-sha">{c.sha.slice(0, 7)}</code>
                      <span className="pr-commit-subject">{c.subject}</span>
                      <span className="pr-commit-ago">{shortAgo(c.at)}</span>
                    </a>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}
      </div>
      <a className="btn btn-ghost pr-card-link" href={pr.url} target="_blank" rel="noreferrer">
        Open on GitHub
        <Icon name="link" size="sm" />
      </a>
    </section>
  )
}

/** The pull request's chips: the title owns the row, one status chip beside it,
 * and the card behind the title holds the rest. */
function PrChips({ pr }: { pr: PrInfo }) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])
  const status = prStatus(pr)
  return (
    <span className="where pr-chips menu" ref={wrap}>
      <button
        type="button"
        className="pr-title"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title={
          open
            ? undefined
            : `${pr.owner}/${pr.repo}#${pr.number}: author, branches, checks, reviews`
        }
      >
        <Icon name="pr" size="sm" />
        <span className="pr-number">#{pr.number}</span>
        <span className="pr-title-text">{pr.title}</span>
      </button>
      {status && <span className={`chip ${status.className}`}>{status.label}</span>}
      {open && <PrCard pr={pr} />}
    </span>
  )
}

const PRESENCE_TITLE: Record<Presence, string> = {
  waiting:
    'no agent is attached; sends queue for the next poll, and the prompt is copied so you can paste it yourself',
  listening: 'your agent is here and listening; anything you send reaches it right away',
  working: 'the agent received feedback and is working on it',
}

/** Working a batch says nothing about whether a send reaches the agent now:
 * that is whether a poll is attached, a second fact the chip's hover spells out. */
const WORKING_LISTENING_TITLE =
  'the agent is working on your feedback and still listening; a new send reaches it within moments, while it works'
const WORKING_DEAF_TITLE =
  'the agent is working on your feedback and is not listening meanwhile; a new send queues and reaches it when it polls again'

/** Between polls because the poll ended on its own (the window closed, or the
 * process was killed under its harness), not because anyone left: the chip
 * keeps the agent, and the tooltip says what a send does meanwhile. */
const REPOLLING_TITLE =
  'the agent is attached but its last poll ended; a send queues and reaches it when it polls again'

/** Between the open and the first poll: the agent's CLI opened this review and
 * the agent is reading the change for its guide. It has not polled yet, so a
 * send queues — but it is here, and the chip says what it is doing. */
const ARRIVING_TITLE =
  'your agent opened this review and is reading the change before it starts listening — ' +
  'its guide lands first; a send queues and reaches it at its first poll'

/** What the chip says: a verb that carries the state, then the detail after it. */
export interface ChipWords {
  verb: string
  detail?: string
}

/** The activity strings the client composes (agentActivity, the outline), split
 * at the verb so the chip can set the two apart. */
const ACTIVITY = /^(working on|answered|picked up|layering) (.+)$/

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

export function chipWords(
  presence: Presence,
  reason: PresenceReason | undefined,
  activity: string | null | undefined,
  invite: boolean,
): ChipWords {
  if (presence === 'waiting')
    return invite ? { verb: 'Invite', detail: 'your agent' } : { verb: 'No agent' }
  if (presence === 'listening') return { verb: 'Listening' }
  if (activity) {
    const parts = ACTIVITY.exec(activity)
    return parts ? { verb: capital(parts[1]!), detail: parts[2] } : { verb: capital(activity) }
  }
  if (reason === 'arriving') return { verb: 'Reading', detail: 'the change' }
  if (reason === 'repolling') return { verb: 'Paused', detail: 'sends wait' }
  return { verb: 'Working' }
}

/** The face the chip wears: asleep with nobody here, open while listening or
 * reading, + + while it writes, happy for the moment a batch is answered. */
function chipEyes(
  presence: Presence,
  reason: PresenceReason | undefined,
  cheer: boolean,
): CritterEyes {
  if (cheer) return 'happy'
  if (presence === 'waiting') return 'shut'
  if (presence === 'listening' || reason === 'arriving' || reason === 'repolling') return 'open'
  return 'plus'
}

export function presenceTitle(
  presence: Presence,
  reason: PresenceReason | undefined,
  listening?: boolean,
): string {
  if (presence !== 'working') return PRESENCE_TITLE[presence]
  if (reason === 'repolling') return REPOLLING_TITLE
  if (reason === 'arriving') return ARRIVING_TITLE
  if (reason === 'delivered' || reason === 'stalled') {
    return listening ? WORKING_LISTENING_TITLE : WORKING_DEAF_TITLE
  }
  return PRESENCE_TITLE[presence]
}

/** A batch in the agent's hands with no poll attached: what the reviewer sends
 * now waits for it to finish. Said on the chip, because it changes what a Send
 * does; the usual case, working and listening, needs no words. */
export function sendsWait(
  presence: Presence,
  reason: PresenceReason | undefined,
  listening: boolean | undefined,
): boolean {
  return presence === 'working' && (reason === 'delivered' || reason === 'stalled') && !listening
}

function formatAgo(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  return `${Math.round(s / 60)}m`
}

export interface AgentBatch {
  segments: readonly ('done' | 'now' | 'wait')[]
  done: number
}

/** The agent flagged at open that this read benefits from layers. The chip
 * becomes the call to action, the way it does for Invite when nobody is
 * attached: agent status is the header's job, and the rail carries no
 * notifications. */
export interface LayersSuggestion {
  reason?: string
  onOutline: () => void
}

function PresenceChip({
  presence,
  reason,
  since,
  listening,
  activity,
  onInvite,
  batch,
  monitorOpen = false,
  onOpenMonitor,
  monitorPanel,
  suggestion,
  seat,
  faceAway = false,
  onHover,
}: {
  presence: Presence
  reason?: PresenceReason
  since?: number | null
  listening?: boolean
  activity?: string | null
  onInvite?: () => void
  batch?: AgentBatch
  monitorOpen?: boolean
  onOpenMonitor?: (open: boolean) => void
  monitorPanel?: ReactNode
  suggestion?: LayersSuggestion
  /** The face's seat, where the companion lands when it comes home. */
  seat?: RefObject<HTMLSpanElement | null>
  /** The companion is out on the header floor: the seat keeps a faint face. */
  faceAway?: boolean
  /** The cursor reached the chip while an agent is here: the companion reacts. */
  onHover?: () => void
}) {
  // A ticking clock needs ticking renders — but only while it shows one.
  const [, setTick] = useState(0)
  const wrap = useRef<HTMLDivElement>(null)
  const showAgo = presence === 'working' && typeof since === 'number'
  useEffect(() => {
    if (!showAgo) return
    const timer = setInterval(() => setTick((t) => t + 1), 10_000)
    return () => clearInterval(timer)
  }, [showAgo])
  // Outside mousedown closes, as everywhere. Escape is the monitor's own listener.
  useEffect(() => {
    if (!monitorOpen || !onOpenMonitor) return
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) onOpenMonitor(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [monitorOpen, onOpenMonitor])
  // The moment a batch is answered: a happy face and a hop, here in the chip,
  // so it lands even with the companion switched off.
  const [cheer, setCheer] = useState(false)
  const lastReason = useRef(reason)
  useEffect(() => {
    const was = lastReason.current
    lastReason.current = reason
    if (reason !== 'replied' || was === 'replied') return
    setCheer(true)
    const timer = setTimeout(() => setCheer(false), 1500)
    return () => {
      clearTimeout(timer)
      setCheer(false)
    }
  }, [reason])
  const total = batch?.segments.length ?? 0
  const suggests = presence !== 'waiting' && !!suggestion && total === 0
  const words: ChipWords = suggests
    ? { verb: 'Suggests', detail: 'layers' }
    : chipWords(presence, reason, activity, presence === 'waiting' && !!onInvite)
  // Nobody attached: nobody to come out.
  const hover = presence === 'waiting' ? undefined : onHover
  const face = (
    <span
      className={`presence-face${faceAway ? ' presence-face-away' : ''}${cheer ? ' presence-face-cheer' : ''}`}
      ref={seat}
      aria-hidden="true"
    >
      <CritterFace eyes={suggests ? 'happy' : chipEyes(presence, reason, cheer)} />
    </span>
  )
  const body = (
    <>
      {face}
      <span className="presence-label">
        <span className="presence-verb">{words.verb}</span>
        {words.detail && (
          <>
            {' '}
            <span className="presence-detail">{words.detail}</span>
          </>
        )}
        {showAgo && <span className="presence-ago"> · {formatAgo(Date.now() - since)}</span>}
        {sendsWait(presence, reason, listening) && (
          <span className="presence-ago"> · sends wait</span>
        )}
      </span>
    </>
  )
  if (presence === 'waiting' && onInvite) {
    return (
      <button
        type="button"
        className="presence presence-waiting presence-invite"
        onClick={onInvite}
        title="bring your agent into this review"
      >
        {body}
      </button>
    )
  }
  // A live batch outranks the suggestion: what the agent is doing right now is
  // the thing to show, and the offer waits in the Layers tab meanwhile.
  if (suggests) {
    return (
      <button
        type="button"
        className={`presence presence-${presence} presence-suggests`}
        onClick={suggestion!.onOutline}
        onPointerEnter={hover}
        title={
          suggestion!.reason
            ? `the agent suggests reading this in layers: “${suggestion!.reason}”`
            : 'the agent suggests reading this in layers'
        }
      >
        {body}
        <span className="presence-cta">Ask it</span>
      </button>
    )
  }
  if (presence === 'waiting' || total === 0 || !onOpenMonitor) {
    return (
      <span
        className={`presence presence-${presence}`}
        title={presenceTitle(presence, reason, listening)}
        onPointerEnter={hover}
      >
        {body}
      </span>
    )
  }
  // The batch fills the pill itself as threads come back.
  const filled = Math.round((batch!.done / total) * 100)
  return (
    <div className="menu monitor-anchor" ref={wrap}>
      <button
        type="button"
        className={`presence presence-${presence} presence-batch`}
        aria-haspopup="dialog"
        aria-expanded={monitorOpen}
        onClick={() => onOpenMonitor(!monitorOpen)}
        onPointerEnter={hover}
        title={`${presenceTitle(presence, reason, listening)}. ${batch!.done} of ${total} answered; click to watch the queue`}
      >
        {filled > 0 && (
          <span className="presence-fill" style={{ width: `${filled}%` }} aria-hidden="true" />
        )}
        {body}{' '}
        <span className="presence-batch-n">
          {batch!.done}/{total}
        </span>
      </button>
      {monitorOpen && monitorPanel}
    </div>
  )
}

/** How a reviewer still at it walks the header; done or gone, it does not. */
const PAL_STATE: Partial<Record<ReviewerRow['status'], CritterPal['state']>> = {
  working: 'active',
  waiting: 'listening',
  needs: 'listening',
  starting: 'starting',
}

/** How many faces the stack shows before it folds the rest into "+N". */
const STACK_MAX = 4

/**
 * The reviewer agents beside the author agent's chip: a face each, in its own
 * colour, saying only who is here. A face opens the reviewer agents sidebar on
 * that reviewer, and "+" adds one.
 */
function AgentStack({
  onAdd,
  onShow,
  suggested,
}: {
  onAdd?: () => void
  /** Open the reviewer agents panel, on this reviewer when one is named. */
  onShow?: (name?: string) => void
  /** The agent's suggestion of a reviewer, while it stands: the button says it. */
  suggested?: { role: string; reason?: string }
}) {
  const reviewers = useReviewers()
  const rows = reviewerRows(reviewers)
  if (rows.length === 0 && !onAdd) return null
  const shown = rows.slice(0, STACK_MAX)
  const folded = rows.length - shown.length
  return (
    <fieldset className="stack" aria-label="Reviewer agents">
      {shown.length > 0 && (
        <span className="stack-faces">
          {shown.map((row) => {
            const tip = `${row.name}: ${REVIEWER_STATUS_WORDS[row.status].toLowerCase()}`
            return onShow && row.seated ? (
              <button
                key={row.name}
                type="button"
                className="stack-face"
                data-tip={tip}
                aria-label={`${tip}. Open it`}
                onClick={() => onShow(row.name)}
              >
                <StatusFace row={row} />
              </button>
            ) : (
              <span
                key={`${row.seated ? '' : 'starting:'}${row.name}`}
                className="stack-face"
                data-tip={tip}
              >
                <StatusFace row={row} />
              </span>
            )
          })}
          {folded > 0 && <span className="stack-more">+{folded}</span>}
        </span>
      )}
      {onAdd &&
        (suggested ? (
          <button
            type="button"
            className="stack-add stack-add-suggested"
            onClick={onAdd}
            data-tip={`Your agent suggests a ${suggested.role} reviewer${suggested.reason ? `: ${suggested.reason}` : ''}`}
            aria-label={`Add the ${suggested.role} reviewer your agent suggests`}
          >
            <Icon name="plus" size="sm" />
            <span className="stack-add-word">{suggested.role} reviewer?</span>
          </button>
        ) : (
          // Until the first reviewer, the button says what it does; then it
          // is the "+" after their faces.
          <button
            type="button"
            className={`stack-add${rows.length === 0 ? ' stack-add-labeled' : ''}`}
            onClick={onAdd}
            data-tip="Add a reviewer agent: a second AI that reads this change"
            aria-label="Add a reviewer agent"
          >
            <Icon name="plus" size="sm" />
            {rows.length === 0 && <span className="stack-add-word">Add reviewer</span>}
          </button>
        ))}
    </fieldset>
  )
}

export interface HeaderAgent {
  presence?: Presence
  /** Why the state holds — only `repolling` and `arriving` change what the chip says. */
  reason?: PresenceReason
  since?: number | null
  /** A poll is attached right now: a send reaches the agent even mid-work. */
  listening?: boolean
  /** What the agent is doing right now — replaces the static working label. */
  activity?: string | null
  onInvite?: () => void
  batch?: AgentBatch
  monitorOpen?: boolean
  onOpenMonitor?: (open: boolean) => void
  monitorPanel?: ReactNode
  /** Set while the agent's layers suggestion stands and no layers exist yet. */
  suggestion?: LayersSuggestion
  /** Opens the Add reviewer dialog. Absent where reviewer agents cannot join
   * (a pull-request review). */
  onAddReviewer?: () => void
  /** Open the agents panel, on this reviewer when one is named. */
  onShowReviewer?: (name?: string) => void
  /** The agent's standing suggestion of a reviewer, by role, with its reason. */
  reviewerSuggested?: { role: string; reason?: string }
  /** The reviewer agents sidebar's switch: the right edge's twin of the file
   * list's. Absent where reviewer agents cannot join. */
  reviewersPanel?: { open: boolean; onToggle: () => void }
}

export interface HeaderReview {
  openComments?: number
  /** Public drafts among them: Finish also submits to GitHub. */
  publicDrafts?: number
  onFinishReview?: () => void
  /** Opens the command palette (⌘K). */
  onOpenPalette?: () => void
  /** Opens the file explorer (⌘⇧E). */
  onOpenExplorer?: () => void
}

export interface HeaderSettings {
  theme?: Theme
  onSetTheme?: (theme: Theme) => void
  /** Whether decorative motion runs — the header critter, the logo loops; on
   * unless switched off. */
  critter?: boolean
  onSetCritter?: (on: boolean) => void
  /** Opens the Voice dialog: how the agent writes PR comments in the reviewer's name. */
  onShowVoice?: () => void
  /** Opens the Layers dialog: what the layers are for — presets, the default. */
  onShowLayers?: () => void
  /** When the agent layers a review it opens (see shared/presets.ts). */
  layersAtOpen?: LayersAtOpen
  onSetLayersAtOpen?: (when: LayersAtOpen) => void
  /** A callout from the Settings button, pointing at it: what just changed
   * and that it lives here. Opening the menu dismisses it. */
  hint?: { text: ReactNode; onDismiss: () => void }
  /** Opens the reviewer agents dialog: their roles, and bringing one in. */
  onShowReviewers?: () => void
  onShowShortcuts?: () => void
  /** Opens the Privacy dialog, where the usage-data switch lives. */
  onShowPrivacy?: () => void
}

/** The Settings menu's choices for when the agent layers a review. */
const LAYERS_AT_OPEN_CHOICES: readonly { value: LayersAtOpen; label: string; tip: string }[] = [
  {
    value: 'auto',
    label: 'When it helps',
    tip: 'The agent layers every change that reads better in order, and says why when it skips one',
  },
  { value: 'always', label: 'Always', tip: 'The agent layers every change it opens' },
  {
    value: 'request',
    label: 'When I ask',
    tip: 'No layers until you ask for them on the Layers tab',
  },
]

export function Header({
  changeset,
  agent = {},
  review = {},
  settings = {},
  starAsk,
  bar,
  nav,
  phone,
}: {
  /** The phone's header: where you are, in place of the desktop's bar, how
   * far through you are, and the View options the bar would have held. */
  phone?: {
    kicker: string
    title: string
    progress?: number | null
    view?: (close: () => void) => ReactNode
  }
  /** The reading pane's bar, docked: progress, the pager and the View menu
   * sit in this bar, so the shell has one bar and not two. */
  bar?: ReactNode
  /** The sidebar's switch: the bar's first control, at the edge of the panel
   * it opens and shuts. */
  nav?: { hidden: boolean; onToggle: () => void }
  changeset: Changeset
  agent?: HeaderAgent
  review?: HeaderReview
  settings?: HeaderSettings
  /** The one-time GitHub-star ask, said by the critter (or on its own without one). */
  starAsk?: StarAsk
}) {
  const {
    openComments = 0,
    publicDrafts = 0,
    onFinishReview,
    onOpenPalette,
    onOpenExplorer,
  } = review
  // The chip's face is the companion's seat; it is empty while the companion is out.
  const seat = useRef<HTMLSpanElement>(null)
  const [companionAway, setCompanionAway] = useState(false)
  const [summon, setSummon] = useState(0)
  const {
    theme,
    onSetTheme,
    critter = true,
    onSetCritter,
    onShowVoice,
    onShowShortcuts,
    onShowPrivacy,
    onShowLayers,
    layersAtOpen,
    onSetLayersAtOpen,
    hint,
    onShowReviewers,
  } = settings
  // The reviewers still at it walk the header with the agent's critter, each
  // in its own colour; one that finished, or left, is not on the floor.
  const reviewers = useReviewers()
  const pals: CritterPal[] = reviewerRows(reviewers).flatMap((row) => {
    // "Needs you" is about its threads, not whether it is here: one that left
    // after its thread stopped does not walk.
    const gone = (reviewers.states.get(row.name) ?? 'away') === 'away'
    const state = row.status === 'needs' && gone ? undefined : PAL_STATE[row.status]
    return state ? [{ name: row.name, hue: row.hue, state }] : []
  })
  const settingsMenu = (
    <Menu label="Settings" icon="gear" triggerClassName="btn btn-ghost btn-icon">
      {(close) => (
        <>
          {/* On a phone the header has no room for these, so the menu carries them. */}
          {phone && onOpenPalette && (
            <MenuItem
              icon="search"
              onClick={() => {
                close()
                onOpenPalette()
              }}
            >
              Jump to…
            </MenuItem>
          )}
          {phone && onOpenExplorer && (
            <MenuItem
              icon="folder"
              onClick={() => {
                close()
                onOpenExplorer()
              }}
            >
              File explorer
            </MenuItem>
          )}
          {phone && agent.reviewersPanel && (
            <MenuItem
              icon="user"
              onClick={() => {
                close()
                agent.reviewersPanel?.onToggle()
              }}
            >
              {agent.reviewersPanel.open ? 'Hide reviewer agents' : 'Reviewer agents at work'}
            </MenuItem>
          )}
          {phone && agent.onAddReviewer && (
            <MenuItem
              icon="plus"
              onClick={() => {
                close()
                agent.onAddReviewer?.()
              }}
            >
              Add reviewer agents
            </MenuItem>
          )}
          {phone && (onOpenPalette || agent.reviewersPanel) && <MenuSep />}
          {phone?.view && (
            <>
              {phone.view(close)}
              <MenuSep />
            </>
          )}
          {onSetTheme && (
            <>
              <MenuLabel>Theme</MenuLabel>
              <MenuItem
                icon="display"
                checked={theme === 'system'}
                onClick={() => {
                  close()
                  onSetTheme('system')
                }}
              >
                System
              </MenuItem>
              <MenuItem
                icon="sun"
                checked={theme === 'light'}
                onClick={() => {
                  close()
                  onSetTheme('light')
                }}
              >
                Light
              </MenuItem>
              <MenuItem
                icon="moon"
                checked={theme === 'dark'}
                onClick={() => {
                  close()
                  onSetTheme('dark')
                }}
              >
                Dark
              </MenuItem>
            </>
          )}
          {onSetCritter && (
            <>
              {onSetTheme && <MenuSep />}
              <MenuItem
                icon="sparkle"
                checked={critter}
                onClick={() => {
                  close()
                  onSetCritter(!critter)
                }}
              >
                Animations
              </MenuItem>
            </>
          )}
          {onShowVoice && (
            <>
              {(onSetTheme || onSetCritter) && <MenuSep />}
              <MenuItem
                icon="chat"
                onClick={() => {
                  close()
                  onShowVoice()
                }}
              >
                Voice
              </MenuItem>
            </>
          )}
          {onShowLayers && (
            <>
              {(onSetTheme || onSetCritter || onShowVoice) && <MenuSep />}
              <MenuItem
                icon="list"
                onClick={() => {
                  close()
                  onShowLayers()
                }}
              >
                Layers presets
              </MenuItem>
            </>
          )}
          {onShowReviewers && (
            <MenuItem
              icon="user"
              onClick={() => {
                close()
                onShowReviewers()
              }}
            >
              Reviewer agents
            </MenuItem>
          )}
          {onSetLayersAtOpen && (
            <>
              {(onSetTheme || onSetCritter || onShowVoice || onShowLayers || onShowReviewers) && (
                <MenuSep />
              )}
              <MenuLabel>Layer a new review</MenuLabel>
              {LAYERS_AT_OPEN_CHOICES.map(({ value, label, tip }) => (
                <MenuItem
                  key={value}
                  checked={layersAtOpen === value}
                  title={tip}
                  onClick={() => {
                    close()
                    onSetLayersAtOpen(value)
                  }}
                >
                  {label}
                </MenuItem>
              ))}
            </>
          )}
          {onShowShortcuts && (
            <>
              {(onSetTheme || onSetCritter || onShowVoice || onShowLayers) && <MenuSep />}
              <MenuItem
                icon="keys"
                kbd="?"
                onClick={() => {
                  close()
                  onShowShortcuts()
                }}
              >
                Shortcuts
              </MenuItem>
            </>
          )}
          {onShowPrivacy && (
            <>
              {(onSetTheme || onSetCritter || onShowVoice || onShowLayers || onShowShortcuts) && (
                <MenuSep />
              )}
              <MenuItem
                icon="lock"
                onClick={() => {
                  close()
                  onShowPrivacy()
                }}
              >
                Privacy
              </MenuItem>
            </>
          )}
          {(onSetTheme ||
            onSetCritter ||
            onShowVoice ||
            onShowLayers ||
            onShowShortcuts ||
            onShowPrivacy) && <MenuSep />}
          <MenuItem
            icon="star"
            onClick={() => {
              close()
              openGithub()
            }}
          >
            Star on GitHub
          </MenuItem>
        </>
      )}
    </Menu>
  )
  // The menu, with its callout when there is one: the button lit, a card
  // under it pointing up at it.
  const settingsSlot = (
    <span
      className="hdr-settings"
      data-hint={hint ? '' : undefined}
      onClickCapture={hint ? hint.onDismiss : undefined}
    >
      {settingsMenu}
      {hint && (
        <span className="settings-callout" role="status">
          <span>{hint.text}</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={(e) => {
              e.stopPropagation()
              hint.onDismiss()
            }}
          >
            Got it
          </button>
        </span>
      )}
    </span>
  )
  const finishLabel = changeset.pr
    ? `Submit${publicDrafts > 0 ? ` (${publicDrafts})` : ''}`
    : `Finish${openComments > 0 ? ` (${openComments})` : ''}`
  if (phone) {
    // The phone keeps what a reviewer needs within reach and drops the rest:
    // the navigator's switch, where you are, the agent's face, and Finish.
    // The comparison, the companion and the reviewer avatars live in the
    // sheets, and the layers offer waits in the navigator's Layers tab.
    return (
      <header className="top top-phone">
        {nav && (
          <button
            type="button"
            className="pane-icon top-nav"
            onClick={nav.onToggle}
            aria-label="Steps, files and threads"
            aria-expanded={!nav.hidden}
          >
            <Icon name="list" size="lg" />
          </button>
        )}
        <span className="top-phone-where">
          <span className="top-phone-kicker">
            {isDevServer() && <span className="dev-badge">dev</span>}
            <span className="top-phone-kicker-text">{phone.kicker}</span>
          </span>
          <span className="top-phone-title">{phone.title}</span>
        </span>
        {agent.presence && (
          <PresenceChip
            presence={agent.presence}
            reason={agent.reason}
            since={agent.since}
            listening={agent.listening}
            activity={agent.activity}
            onInvite={agent.onInvite}
            batch={agent.batch}
            monitorOpen={agent.monitorOpen}
            onOpenMonitor={agent.onOpenMonitor}
            monitorPanel={agent.monitorPanel}
            seat={seat}
            faceAway={false}
          />
        )}
        {onFinishReview && (
          <button type="button" className="btn btn-primary btn-sm" onClick={onFinishReview}>
            {changeset.pr && <Icon name="globe" size="sm" />}
            {finishLabel}
          </button>
        )}
        {settingsSlot}
        {phone.progress != null && (
          <span className="prog-track top-phone-prog" aria-hidden="true">
            <i style={{ width: `${Math.round(phone.progress * 100)}%` }} />
          </span>
        )}
      </header>
    )
  }
  return (
    <header className="top">
      {nav && (
        <button
          type="button"
          className="pane-icon top-nav"
          onClick={nav.onToggle}
          data-tip={`${nav.hidden ? 'Show' : 'Hide'} the sidebar (b)`}
          aria-label={`${nav.hidden ? 'Show' : 'Hide'} the sidebar`}
          aria-pressed={!nav.hidden}
        >
          <Icon name="sidebar" size="md" />
        </button>
      )}
      <span className="mark">
        <LivingMark size={36} />
        <span className="wordmark" role="img" aria-label="Diffo">
          {[...'Diffo'].map((letter, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: letters of a fixed word; the index is the identity
              key={i}
              className="wordmark-letter"
              style={{ '--i': i } as CSSProperties}
              aria-hidden="true"
            >
              {letter}
            </span>
          ))}
        </span>
        {isDevServer() && (
          <span
            className="dev-badge"
            title="this review is served by a diffo running from a source checkout, not the released CLI"
          >
            dev
          </span>
        )}
      </span>
      {changeset.pr && <PrChips pr={changeset.pr} />}
      <Comparison changeset={changeset} />
      {bar}
      {agent.presence && critter ? (
        <CritterTrack
          presence={agent.presence}
          reason={agent.reason}
          seat={seat}
          onAway={setCompanionAway}
          summon={summon}
          starAsk={starAsk}
          pals={pals}
          {...(agent.onShowReviewer ? { onPal: agent.onShowReviewer } : {})}
        />
      ) : starAsk ? (
        <span className="grow star-floor">
          <StarBubble ask={starAsk} />
        </span>
      ) : (
        <span className="grow" />
      )}
      {agent.presence && (
        <PresenceChip
          presence={agent.presence}
          reason={agent.reason}
          since={agent.since}
          listening={agent.listening}
          activity={agent.activity}
          onInvite={agent.onInvite}
          batch={agent.batch}
          monitorOpen={agent.monitorOpen}
          onOpenMonitor={agent.onOpenMonitor}
          monitorPanel={agent.monitorPanel}
          suggestion={agent.suggestion}
          seat={seat}
          faceAway={critter && companionAway}
          onHover={critter ? () => setSummon((n) => n + 1) : undefined}
        />
      )}
      <AgentStack
        onAdd={agent.onAddReviewer}
        onShow={agent.onShowReviewer}
        suggested={agent.reviewerSuggested}
      />
      {onOpenExplorer && (
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          onClick={onOpenExplorer}
          aria-label="File explorer"
          data-tip="File explorer (⌘⇧E)"
        >
          <Icon name="folder" size="md" />
        </button>
      )}
      {onOpenPalette && (
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          onClick={onOpenPalette}
          aria-label="Jump to a layer, file, thread or action"
          data-tip="Jump to… (⌘K)"
        >
          <Icon name="search" size="md" />
        </button>
      )}
      {onFinishReview && (
        <button
          type="button"
          className="btn btn-primary"
          onClick={onFinishReview}
          title={
            changeset.pr
              ? publicDrafts > 0
                ? `submit your review on GitHub with ${publicDrafts} pending ${publicDrafts === 1 ? 'comment' : 'comments'}; private threads go to your agent`
                : 'submit your review on GitHub; private threads and coverage go to your agent'
              : 'finish review: send open comments + coverage to your agent'
          }
        >
          {changeset.pr ? (
            <>
              <Icon name="globe" size="sm" /> Submit review
              {publicDrafts > 0 ? ` (${publicDrafts})` : ''}
            </>
          ) : (
            `Finish review${openComments > 0 ? ` (${openComments})` : ''}`
          )}
        </button>
      )}
      {settingsSlot}
      {/* The right edge's switch, last in the bar so it never moves: the twin of
          the file list's switch at the left edge. */}
      {agent.reviewersPanel && (
        <button
          type="button"
          className="pane-icon top-agents"
          onClick={agent.reviewersPanel.onToggle}
          data-tip={`${agent.reviewersPanel.open ? 'Hide' : 'Show'} reviewer agents (⇧B)`}
          aria-label={`${agent.reviewersPanel.open ? 'Hide' : 'Show'} reviewer agents`}
          aria-pressed={agent.reviewersPanel.open}
        >
          <Icon name="sidebar" size="md" />
        </button>
      )}
    </header>
  )
}
