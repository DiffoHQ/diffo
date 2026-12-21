import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import {
  type CSSProperties,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { isTestFile } from '../shared/fileKinds.js'
import { changedLineSpans } from '../shared/layers.js'
import {
  AGENT_PICKS,
  activePresets,
  findPreset,
  type LayersAtOpen,
  layersAtOpen,
  presetDefault,
} from '../shared/presets.js'
import {
  type Coverage,
  isDraft,
  type LineRange,
  type ReviewerChatMessage,
  type ReviewerCoverage,
  type ReviewerEvent,
  type ReviewersPayload,
  type ReviewThread,
  threadsInChangeset,
  untouchedByHuman,
} from '../shared/review.js'
import { DEFAULT_ROLE } from '../shared/roles.js'
import {
  type Changeset,
  type CommitInfo,
  type FileChange,
  type PrInfo,
  UNCOMMITTED,
} from '../shared/types.js'
import { needsYouBy, type ReviewerState, type Reviewers, ReviewersContext } from './actors.js'
import {
  type CommitLayersRequest,
  type LayersRequest,
  type Presence,
  type PresenceReason,
  type ReviewEvent,
  reviewApi,
  useChangeset,
  useCommitDiffs,
  useCommits,
  useReview,
  useReviewerRoles,
} from './api.js'
import { copyText } from './clipboard.js'
import { commitLayerFor, nextUnreadStop, stepCommitStop } from './commitLayerNav.js'
import { AgentNotices } from './components/AgentNotices.js'
import { AgentsPanel } from './components/AgentsPanel.js'
import { ArtifactViewer } from './components/ArtifactViewer.js'
import { ChangesetMap } from './components/ChangesetMap.js'
import { ClearThreads } from './components/ClearThreads.js'
import { CommandPalette } from './components/CommandPalette.js'
import { CommitRail, commitProgress } from './components/CommitRail.js'
import { Explorer } from './components/Explorer.js'
import { FinishReview } from './components/FinishReview.js'
import { Header } from './components/Header.js'
import { Icon, IconSprite } from './components/Icon.js'
import { InviteAgent } from './components/InviteAgent.js'
import { InviteReviewer } from './components/InviteReviewer.js'
import { LayeringOverview } from './components/LayeringOverview.js'
import { LayerRail } from './components/LayerRail.js'
import { LayerSource } from './components/LayerSource.js'
import type { LayersAskInput } from './components/LayersAsk.js'
import { LayersEmpty, type LayersEmptyState } from './components/LayersEmpty.js'
import { LeftPanel } from './components/LeftPanel.js'
import { LivingMark } from './components/LivingMark.js'
import { Modal } from './components/Modal.js'
import { Monitor } from './components/Monitor.js'
import { Nav, treeOrder } from './components/Nav.js'
import { ViewMenuItems } from './components/PaneBar.js'
import { isBigChangeset } from './components/Parked.js'
import { PhoneLayerBar } from './components/PhoneLayerBar.js'
import { PhoneOutline } from './components/PhoneOutline.js'
import {
  ControlsBar,
  type ElsewhereStep,
  type FilePart,
  type LayerView,
  type PaneControls,
  ReadingPane,
  type ReviewComments,
  type ViewMode,
} from './components/ReadingPane.js'
import { type SettingsSection, SettingsWindow } from './components/SettingsWindow.js'
import { Shortcuts } from './components/Shortcuts.js'
import { PlanStrip } from './components/Strips.js'
import { SubmitReview } from './components/SubmitReview.js'
import { type JumpTarget, SymbolHoverLayer } from './components/SymbolHover.js'
import { TelemetryNotice } from './components/TelemetryNotice.js'
import { ThreadRail } from './components/ThreadRail.js'
import { type ReviewActions, ThreadFocusContext } from './components/Threads.js'
import { useCritter } from './critterPref.js'
import {
  closeTab,
  currentOf,
  EMPTY_EXPLORER,
  type ExplorerState,
  type ExploreTarget,
  formatHash,
  goBack,
  goForward,
  openTarget,
  parseHash,
} from './explorer.js'
import { expandMarks, fileMarks, isFileViewed } from './fileMarks.js'
import { fileAnchor, glideTo } from './hooks.js'
import { actionForKey, isTypingTarget } from './keyboard.js'
import {
  type LayerListKind,
  layerReadEntries,
  layerReadOrder,
  useLayerList,
} from './layerListPref.js'
import { type LayerScopeKind, useLayerScope } from './layerScopePref.js'
import {
  entryMarks,
  entryMarksLines,
  entryViewed,
  findDescription,
  findGuide,
  hideLayerFiles,
  layerByHunk,
  layerByPath,
  layerKey,
  layerLineStats,
  layerProgress,
  layersByPath,
  type RefLinks,
  type ResolvedLayer,
  resolveLayers,
  startingLayer,
  stepLayer,
} from './layers.js'
import { computeDelta, EMPTY_DELTA } from './liveDelta.js'
import { MapContext, type MapData } from './mapContext.js'
import { type MapColor, useMapColor, useMapSize } from './mapPref.js'
import { timeAgo } from './markdown.js'
import type { PaletteItem } from './palette.js'
import { PhoneContext, usePhoneQuery } from './phone.js'
import { notifyPresetsChanged, useLayersPresets } from './presetsPref.js'
import { PrContext } from './prMode.js'
import { useReviewFilter } from './reviewFilter.js'
import {
  commitLineOwners,
  partitionForCommit,
  partitionThreads,
  threadsByFile,
} from './reviewPlacement.js'
import { notifyRolesChanged } from './rolesPref.js'
import { computeSinceLastReview } from './sinceLastReview.js'
import { useStarNudge } from './starNudge.js'
import { inDiff, useRepoFiles } from './symbols.js'
import { type ExplorerFrom, noteExplorer, useTelemetry } from './telemetry.js'
import { useTheme } from './theme.js'
import {
  agentActivity,
  byFile,
  isUnsent,
  type LayerSourceKind,
  type PanelTab,
  shortAnchor,
  type ThreadItem,
  threadItems,
  unsettledCount,
  yourTurnCount,
} from './threads.js'
import { useAgentNotifications } from './useAgentNotifications.js'
import { useViewed } from './useViewed.js'
import { loadViewed, storageKey } from './viewedStore.js'
import { useVoice } from './voicePref.js'

const queryClient = new QueryClient()

const RAIL_DEFAULT = 264
/** Below this the rail starts folded — half of a laptop screen, roughly. */
const NARROW_WINDOW = 800
const EMPTY_LAYERS: readonly ResolvedLayer[] = []
/** Below this a split diff and the rail do not both fit: split folds the rail. */
const SPLIT_NEEDS_RAIL_FOLDED = 1500
const RAIL_MIN = 200
const RAIL_MAX = 520
const clampRail = (w: number) => Math.min(RAIL_MAX, Math.max(RAIL_MIN, w))

const FILE_BATCH = 12

/** The active-layer key for the Overview, the guide — not a stored layer, so not an id. */
const OVERVIEW_KEY = 'overview'

const FILE_GAP = 16

const NO_THREADS: ReadonlySet<string> = new Set()
const NO_REVIEWER_STATES: ReadonlyMap<string, ReviewerState> = new Map()
const NO_ROLES: readonly string[] = []
const NO_ACTIVITY: ReadonlyMap<string, readonly ReviewerEvent[]> = new Map()
const NO_CHATS: ReadonlyMap<string, readonly ReviewerChatMessage[]> = new Map()
const NO_COVERAGE: ReadonlyMap<string, ReviewerCoverage> = new Map()
const NO_QUEUE: ReadonlyMap<string, number> = new Map()

/** Light up whatever a jump just landed on — a thread card halos, a file card
 *  washes its header (see `[data-found]` in styles.css). The attribute is invisible
 *  to React — it never appears in props, so a re-render can't wipe it mid-animation
 *  the way a className would. Clearing it first and reading layout restarts the
 *  animation when the same target is picked twice in a row. */
function flashLanding(node: Element): void {
  node.removeAttribute('data-found')
  void (node as HTMLElement).offsetWidth
  node.setAttribute('data-found', '')
  const done = () => node.removeAttribute('data-found')
  node.addEventListener('animationend', done, { once: true })
  // A card that never animates — reduced motion, a hidden subtree — never fires
  // animationend either, so the attribute would latch on. Clear it on the clock too.
  setTimeout(done, 2000)
}

const EMPTY_FILES: FileChange[] = []

/** Quick open's reach past the changeset: every other file in the repo, opened
 * read-only in the file explorer. The changed ones are already under Files. */
function repoPaletteItems(
  repo: readonly string[] | undefined,
  changed: readonly FileChange[],
  explore: (t: ExploreTarget, from: ExplorerFrom) => void,
): PaletteItem[] {
  if (!repo) return []
  const inChange = new Set(changed.map((f) => f.path))
  return repo
    .filter((path) => !inChange.has(path))
    .map((path) => {
      const cut = path.lastIndexOf('/')
      return {
        id: `r:${path}`,
        group: 'Repository' as const,
        label: path.slice(cut + 1),
        ...(cut === -1 ? {} : { hint: path.slice(0, cut) }),
        run: () =>
          explore({ path, side: 'head', rev: null, line: null, definition: null }, 'palette'),
      }
    })
}
const EMPTY_COMMITS: CommitInfo[] = []

function useLiveUpdates(): {
  presence: Presence
  reason: PresenceReason
  since: number | null
  /** A poll is attached right now, whatever the agent is doing. */
  listening: boolean
  workingOn: ReadonlySet<string>
  queuedOn: ReadonlyMap<string, number>
  answeredOn: ReadonlySet<string>
  /** The reviewer's layers request: parked for the next poll, in the agent's
   * hands, or none. */
  layersRequest: LayersRequest
  /** The layers on their way came from the open itself, not from the
   * reviewer asking (see `layersFromOpen` on the queue). */
  layersFromOpen: boolean
  /** The reviewer's ask for one commit's layers (Commits view), if one stands. */
  commitLayersRequest: CommitLayersRequest
  /** Which reviewer agents are connected (see ui/actors.ts). */
  reviewerStates: ReadonlyMap<string, ReviewerState>
  /** Roles a reviewer is on its way in: asked of the agent, not joined yet. */
  reviewersStarting: readonly string[]
  /** What each reviewer agent did, oldest first. */
  reviewerActivity: ReadonlyMap<string, readonly ReviewerEvent[]>
  /** Each reviewer agent's private conversation with the human. */
  reviewerChats: ReadonlyMap<string, readonly ReviewerChatMessage[]>
  /** How much of the change each reviewer agent read. */
  reviewerCoverage: ReadonlyMap<string, ReviewerCoverage>
} {
  const client = useQueryClient()
  const [presence, setPresence] = useState<Presence>('waiting')
  const [layersRequest, setLayersRequest] = useState<LayersRequest>(null)
  const [layersFromOpen, setLayersFromOpen] = useState(false)
  const [commitLayersRequest, setCommitLayersRequest] = useState<CommitLayersRequest>(null)
  const [reason, setReason] = useState<PresenceReason>('no-agent')
  const [since, setSince] = useState<number | null>(null)
  const [listening, setListening] = useState(false)
  const [workingOn, setWorkingOn] = useState<ReadonlySet<string>>(NO_THREADS)
  const [queuedOn, setQueuedOn] = useState<ReadonlyMap<string, number>>(NO_QUEUE)
  const [answeredOn, setAnsweredOn] = useState<ReadonlySet<string>>(NO_THREADS)
  const [reviewerStates, setReviewerStates] =
    useState<ReadonlyMap<string, ReviewerState>>(NO_REVIEWER_STATES)
  const [reviewersStarting, setReviewersStarting] = useState<readonly string[]>(NO_ROLES)
  const [reviewerActivity, setReviewerActivity] =
    useState<ReadonlyMap<string, readonly ReviewerEvent[]>>(NO_ACTIVITY)
  const [reviewerChats, setReviewerChats] =
    useState<ReadonlyMap<string, readonly ReviewerChatMessage[]>>(NO_CHATS)
  const [reviewerCoverage, setReviewerCoverage] =
    useState<ReadonlyMap<string, ReviewerCoverage>>(NO_COVERAGE)
  useEffect(() => {
    const source = new EventSource('/api/events')
    source.addEventListener('changeset', () => {
      void client.invalidateQueries({ queryKey: ['changeset'] })
    })
    source.addEventListener('review', () => {
      void client.invalidateQueries({ queryKey: ['review'] })
    })
    source.addEventListener('presets', () => notifyPresetsChanged())
    // The reviewer roles or their conversations moved (an edit by the agent,
    // a message, a save from another tab): the roles and the threads re-read.
    source.addEventListener('roles', () => {
      void client.invalidateQueries({ queryKey: ['reviewer-roles'] })
      notifyRolesChanged()
    })
    source.addEventListener('reviewers', (event) => {
      try {
        // The server that serves this page built it from checked state.
        const detail = JSON.parse((event as MessageEvent).data) as ReviewersPayload
        setReviewersStarting(detail.starting)
        setReviewerStates(new Map(detail.seats.map((r) => [r.name, r.state])))
        const did = new Map(detail.seats.map((r) => [r.name, r.activity]))
        const said = new Map(detail.seats.map((r) => [r.name, r.chat]))
        const read = new Map(detail.seats.map((r) => [r.name, r.coverage]))
        setReviewerActivity(did)
        setReviewerChats(said)
        setReviewerCoverage(read)
      } catch {
        // a malformed event is no reason to lose the stream
      }
    })
    source.addEventListener('presence', (event) => {
      try {
        const detail = JSON.parse((event as MessageEvent).data) as {
          state: Presence
          reason?: PresenceReason
          since?: number
          listening?: boolean
          workingOn?: string[]
          queued?: string[]
          answered?: string[]
          layers?: unknown
          layersFromOpen?: unknown
          commitLayers?: { shas?: unknown; request?: unknown } | null
        }
        const { state } = detail
        if (state === 'waiting' || state === 'listening' || state === 'working') {
          setPresence(state)
          setLayersRequest(
            detail.layers === 'queued' ||
              detail.layers === 'outlining' ||
              detail.layers === 'stalled'
              ? detail.layers
              : null,
          )
          setLayersFromOpen(detail.layersFromOpen === true)
          const asked = detail.commitLayers
          setCommitLayersRequest(
            asked &&
              Array.isArray(asked.shas) &&
              asked.shas.every((sha) => typeof sha === 'string') &&
              (asked.request === 'queued' ||
                asked.request === 'outlining' ||
                asked.request === 'stalled')
              ? { shas: asked.shas as string[], request: asked.request }
              : null,
          )
          if (detail.reason) setReason(detail.reason)
          setSince(typeof detail.since === 'number' ? detail.since : null)
          setListening(detail.listening === true)
          setWorkingOn(
            state === 'working' && Array.isArray(detail.workingOn)
              ? new Set(detail.workingOn.filter((id) => typeof id === 'string'))
              : NO_THREADS,
          )
          setQueuedOn(
            state !== 'waiting' && Array.isArray(detail.queued)
              ? new Map(
                  detail.queued.filter((id) => typeof id === 'string').map((id, i) => [id, i + 1]),
                )
              : NO_QUEUE,
          )
          setAnsweredOn(
            state !== 'waiting' && Array.isArray(detail.answered)
              ? new Set(detail.answered.filter((id) => typeof id === 'string'))
              : NO_THREADS,
          )
        }
      } catch {
        // a malformed event is no reason to lose the stream
      }
    })
    // On (re)connect, resync everything the server only pushes on change: the
    // changeset and presence streams replay on connect, `review` does not.
    source.onopen = () => {
      void client.invalidateQueries({ queryKey: ['review'] })
      void client.invalidateQueries({ queryKey: ['changeset'] })
    }
    source.onerror = () => {
      setPresence('waiting')
      setReason('disconnected')
      setSince(null)
      setWorkingOn(NO_THREADS)
      setQueuedOn(NO_QUEUE)
      setAnsweredOn(NO_THREADS)
      setLayersRequest(null)
      setCommitLayersRequest(null)
      setReviewerStates(NO_REVIEWER_STATES)
      setReviewersStarting(NO_ROLES)
      setReviewerActivity(NO_ACTIVITY)
      setReviewerChats(NO_CHATS)
      setReviewerCoverage(NO_COVERAGE)
    }
    return () => source.close()
  }, [client])
  return {
    presence,
    reason,
    since,
    listening,
    workingOn,
    queuedOn,
    answeredOn,
    layersRequest,
    layersFromOpen,
    commitLayersRequest,
    reviewerStates,
    reviewersStarting,
    reviewerActivity,
    reviewerChats,
    reviewerCoverage,
  }
}

/**
 * The most recent answer's anchor, at chip length. Kept between replies so the
 * chip has something truthful to say in the gap after one comment settles and
 * before the agent picks up the next; gone when the batch resets or the agent
 * stops working.
 */
function useLastAnswered(
  items: readonly ThreadItem[],
  answeredOn: ReadonlySet<string>,
  presence: Presence,
): string | null {
  const [label, setLabel] = useState<string | null>(null)
  const seen = useRef<ReadonlySet<string>>(NO_THREADS)
  useEffect(() => {
    const prev = seen.current
    seen.current = answeredOn
    if (presence !== 'working' || answeredOn.size === 0) {
      setLabel(null)
      return
    }
    const fresh = [...answeredOn].filter((id) => !prev.has(id))
    if (fresh.length === 0) return
    const item = items.find((i) => i.thread.id === fresh[fresh.length - 1])
    if (item) setLabel(shortAnchor(item.anchor))
  }, [items, answeredOn, presence])
  return label
}

function useReviewActions(): ReviewActions {
  const client = useQueryClient()
  return useMemo(() => {
    const refresh = () => client.invalidateQueries({ queryKey: ['review'] })
    return {
      create: async (anchor, text, intent, options) => {
        const thread = await reviewApi.createThread(anchor, text, intent, options)
        await refresh()
        return thread
      },
      reply: (id, text, deliver) => reviewApi.reply(id, text, deliver).then(refresh),
      edit: (id, messageId, text, deliver) =>
        reviewApi.editMessage(id, messageId, text, deliver).then(refresh),
      send: async (id) => {
        const { prompt, delivered, presence } = await reviewApi.send(id)
        if (delivered || presence !== 'waiting') {
          await refresh()
          return { delivered: true }
        }
        const copied = await copyText(prompt)
        await refresh()
        return { delivered: false, copied, prompt }
      },
      resolve: (id) => reviewApi.setState(id, 'resolved').then(refresh),
      reopen: (id) => reviewApi.setState(id, 'open').then(refresh),
      remove: (id) => reviewApi.remove(id).then(refresh),
      dismissPrComment: (id, messageId) => reviewApi.dismissPrComment(id, messageId).then(refresh),
      answer: (id, messageId, answers) =>
        reviewApi.answerQuestions(id, messageId, answers).then(refresh),
    }
  }, [client])
}

function Review() {
  const { data, isLoading, error } = useChangeset()
  const {
    presence,
    reason: presenceReason,
    since: presenceSince,
    listening: agentListening,
    workingOn,
    queuedOn,
    answeredOn,
    layersRequest,
    layersFromOpen,
    commitLayersRequest,
    reviewerStates,
    reviewersStarting,
    reviewerActivity,
    reviewerChats,
    reviewerCoverage,
  } = useLiveUpdates()
  const {
    viewed,
    loaded: viewedLoaded,
    toggleFile,
    markFiles,
    clearFiles,
    setMarks,
    progress,
    fileProgress,
  } = useViewed(data)
  const [viewMode, setViewMode] = useState<ViewMode>('unified')
  // The phone layout: one column of code, a bar at the bottom, and the rail
  // as a sheet that opens over the page and closes once you have picked.
  const phone = usePhoneQuery()
  const [phoneNav, setPhoneNav] = useState(false)
  // A phone has room for one column: split is a desktop choice it never shows,
  // and it is left as it was for when the window is wide again.
  const shownMode: ViewMode = phone ? 'unified' : viewMode
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focusPath, setFocusPath] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  // The reviewer's own choice wins; before they make one, a narrow window (a
  // review docked beside a terminal) starts with the rail folded so the diff
  // gets the width. The bar's first button and `b` bring it back.
  const [navHidden, setNavHidden] = useState(() => {
    const stored = localStorage.getItem('diffo:ui:navHidden')
    if (stored !== null) return stored === '1'
    return window.innerWidth < NARROW_WINDOW
  })
  // Focus is the page alone: both sides step out for as long as it is on, and
  // come back exactly as they were. A mode, not a preference — never stored.
  const [focusMode, setFocusMode] = useState(false)
  // A split diff needs the width: on anything but a wide window it folds the
  // rail, and going back to unified returns it — unless the reviewer has moved
  // the rail themselves in between, which `toggleNav` records by clearing this.
  const foldedForSplit = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the mode flipping does this; the rail's own state must not re-run it
  useEffect(() => {
    if (viewMode === 'split') {
      if (!navHidden && window.innerWidth < SPLIT_NEEDS_RAIL_FOLDED) {
        foldedForSplit.current = true
        setNavHidden(true)
      }
    } else if (foldedForSplit.current) {
      foldedForSplit.current = false
      setNavHidden(false)
    }
  }, [viewMode])

  const [railWidth, setRailWidth] = useState(() => {
    const stored = Number(localStorage.getItem('diffo:ui:railWidth'))
    return stored > 0 ? clampRail(stored) : RAIL_DEFAULT
  })
  const [railDragging, setRailDragging] = useState(false)
  // The drag writes to the DOM, not React state: a setState per pointermove
  // re-rendered the rail and the whole diff every frame.
  const bodyRef = useRef<HTMLDivElement>(null)
  // The live width, readable during render, so a re-render mid-drag re-applies the
  // *current* width instead of snapping back to the stale committed `railWidth`.
  const railWidthRef = useRef(railWidth)
  railWidthRef.current = railDragging ? railWidthRef.current : railWidth
  const dragTeardown = useRef<(() => void) | null>(null)
  useEffect(() => () => dragTeardown.current?.(), [])

  const { data: review } = useReview()
  const { data: roleList } = useReviewerRoles()
  // The reviewer agents with a seat here, and who of them is connected: read
  // by every byline, rail row and the header strip (ui/actors.ts).
  const reviewers: Reviewers = useMemo(
    () => ({
      seats: (review?.reviewers ?? []).map((r) => r.name),
      states: reviewerStates,
      starting: reviewersStarting,
      roles: new Map((review?.reviewers ?? []).map((r) => [r.name, r.role ?? DEFAULT_ROLE])),
      roleNames: new Map(
        (review?.reviewers ?? []).map((r) => {
          const id = r.role ?? DEFAULT_ROLE
          return [r.name, roleList?.roles.find((x) => x.id === id)?.name ?? id]
        }),
      ),
      hues: new Map((review?.reviewers ?? []).map((r) => [r.name, r.hue])),
      activity: reviewerActivity,
      chats: reviewerChats,
      coverage: reviewerCoverage,
      needsYou: needsYouBy(review?.threads ?? []),
    }),
    [
      review?.reviewers,
      review?.threads,
      roleList,
      reviewerStates,
      reviewersStarting,
      reviewerActivity,
      reviewerChats,
      reviewerCoverage,
    ],
  )
  const reviewActions = useReviewActions()
  const [composeHunkId, setComposeHunkId] = useState<string | null>(null)
  const [composeFilePath, setComposeFilePath] = useState<string | null>(null)
  const [noteComposerOpen, setNoteComposerOpen] = useState(false)
  const [finishOpen, setFinishOpen] = useState(false)
  // A finish that went through: the star ask (starNudge.ts) waits for the
  // dialog to close on it, so it never lands on top of the dialog.
  const finishedRef = useRef(false)
  const star = useStarNudge()
  const closeFinish = useCallback(() => {
    setFinishOpen(false)
    if (finishedRef.current) {
      finishedRef.current = false
      star.offer()
    }
  }, [star.offer])
  const starAsk = useMemo(
    () =>
      star.visible
        ? { onStar: () => star.end('dismissed'), onDismiss: () => star.end('snoozed') }
        : undefined,
    [star.visible, star.end],
  )
  const [clearOpen, setClearOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  // ⌘K / Ctrl-K, from anywhere — a text box included: it is how you leave one.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // The file explorer: any file, read-only, over the review. null is closed. A
  // `#explore=path:line` URL opens it on load, and its tabs and trail outlive
  // closing it, so reopening — from the header or a jump — finds them again.
  const [explorer, setExplorer] = useState<ExplorerState | null>(() => {
    const t = parseHash(window.location.hash)
    return t ? openTarget(null, t) : null
  })
  const lastExplorer = useRef<ExplorerState>(EMPTY_EXPLORER)
  /** Read by the review's single-key shortcuts: the review is hidden while
   * the explorer is up, so `v`, `c`, `?` and friends must not act on it. */
  const explorerOpen = useRef(false)
  explorerOpen.current = explorer !== null
  useEffect(() => {
    if (explorer) lastExplorer.current = explorer
    // However it closed (Escape, ⌘⇧E, Open in diff), Go to file closes with it.
    else setFileSearch(false)
  }, [explorer])
  // Usage data: an open counts once, by the way in that opened it — moving
  // around inside the explorer is not opening it.
  const noteOpen = useCallback((from: ExplorerFrom) => {
    if (!explorerOpen.current) noteExplorer({ from })
  }, [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, for a link the page loaded on
  useEffect(() => {
    if (explorer) noteExplorer({ from: 'link' })
  }, [])
  const explore = useCallback(
    (t: ExploreTarget, from: ExplorerFrom) => {
      noteOpen(from)
      setExplorer((e) => openTarget(e ?? lastExplorer.current, t))
    },
    [noteOpen],
  )
  const toggleExplorer = useCallback(
    (from: ExplorerFrom) => {
      noteOpen(from)
      setExplorer((e) => (e ? null : lastExplorer.current))
    },
    [noteOpen],
  )
  // Go to file (⌘P), over the explorer.
  const [fileSearch, setFileSearch] = useState(false)
  // ⌘⇧E / Ctrl-Shift-E toggles the explorer; ⌘P / Ctrl-P finds a file (the
  // explorer takes ⌘P itself while it is open).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = (e.metaKey || e.ctrlKey) && !e.altKey
      if (mod && e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        toggleExplorer('shortcut')
      } else if (mod && !e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault()
        noteOpen('search')
        setExplorer((x) => x ?? lastExplorer.current)
        setFileSearch(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toggleExplorer, noteOpen])
  // The URL follows the explorer, so a reload or a pasted link comes back to the
  // same line. Head side only: a link is for the code as it is.
  useEffect(() => {
    const current = explorer ? currentOf(explorer) : null
    const want =
      current && current.side === 'head' && current.rev === null ? formatHash(current) : ''
    const ours = parseHash(window.location.hash) !== null
    if (want === window.location.hash || (!want && !ours)) return
    window.history.replaceState(
      window.history.state,
      '',
      want || window.location.pathname + window.location.search,
    )
  }, [explorer])
  // Quick open lists every file in the repo, not only the changed ones.
  const repoFiles = useRepoFiles(paletteOpen)
  // Built once per listing, not on every render while the palette is up: a big
  // repo is tens of thousands of rows.
  const repoItems = useMemo(
    () =>
      paletteOpen
        ? repoPaletteItems(repoFiles.data?.files, data?.files ?? EMPTY_FILES, explore)
        : [],
    [paletteOpen, repoFiles.data, data?.files, explore],
  )
  const [inviteOpen, setInviteOpen] = useState(false)
  // The agents panel on the right: open, and on which reviewer.
  // Each ask is numbered: the sidebar opens afresh on it, so clicking the face
  // of the reviewer already shown, or Start, lands where it says.
  const [agentsPanel, setAgentsPanel] = useState<null | { on?: string; n: number }>(null)
  const agentsAsk = useRef(0)
  const openAgents = useCallback((on?: string) => {
    agentsAsk.current += 1
    setAgentsPanel({ ...(on !== undefined ? { on } : {}), n: agentsAsk.current })
  }, [])
  // The quick Add reviewer agents dialog: open, and on which roles.
  const [addReviewers, setAddReviewers] = useState<null | { roles?: readonly string[] }>(null)
  // The Settings window: open, and on which section. The gear opens it, and so
  // does everything that used to open a settings dialog of its own (the voice
  // chip, the Layers tab's presets, Manage on the reviewer agents).
  const [settingsOn, setSettingsOn] = useState<SettingsSection | null>(null)
  const openSettings = useCallback((section: SettingsSection) => {
    setAddReviewers(null)
    setSettingsOn(section)
  }, [])
  const [theme, setTheme] = useTheme()
  const [critter, setCritter] = useCritter()
  const telemetry = useTelemetry()
  const voicePref = useVoice()
  // Settings → Layers knows the open review (use a preset now, have the agent
  // write one).
  const presetsPref = useLayersPresets()
  const [panel, setPanel] = useState<PanelTab>('files')
  // The changeset map: a card in a comment, wherever an agent wrote a
  // ```changeset-map fence, opening the large map in a dialog. How it
  // is colored and sized is one choice, shared by every card and the dialog. A
  // card that asked for a color opens the dialog in it, until a switch says otherwise.
  const [mapColor, setMapColor] = useMapColor()
  const [mapSize, setMapSize] = useMapSize()
  const [mapOpen, setMapOpen] = useState<{ color?: MapColor | undefined } | null>(null)
  const [searchFocusTick, setSearchFocusTick] = useState(0)
  // The pull request under review, when there is one (see prMode.ts). Null is
  // the ordinary local review, and nothing below changes for it.
  const pr = data?.pr ?? null

  const agentAttached = presence !== 'waiting'

  const [onlyChanged, setOnlyChanged] = useState(false)
  // Reading a hunk the agent moved settles it, so the round drains as you work
  // through it rather than standing until the next Finish.
  const sinceLastReview = useMemo(
    () => computeSinceLastReview(data, review?.lastFinish, viewed),
    [data, review, viewed],
  )

  // One canonical order for the whole review: the rail's tree, flattened. The
  // pane, J/K, and "next unreviewed" all walk it, so the rail always mirrors
  // the pane instead of the raw git order.
  const allFiles = useMemo(() => treeOrder(data?.files ?? []), [data])
  const isFileDone = useCallback((file: FileChange) => isFileViewed(file, viewed), [viewed])
  const filter = useReviewFilter(allFiles, isFileDone, {
    on: onlyChanged,
    changed: sinceLastReview.changed,
    set: setOnlyChanged,
  })

  // ---------- layers: the agent's reading plan ----------
  // Resolved against the live changeset on every render, never stored (see
  // ui/layers.ts). With none, `layerMode` is off and the pane is exactly the
  // flat list it always was.
  // How much of a step's files the pane shows (lines, hunks or files). A view
  // only: what each step owns, and what its Viewed marks, never changes.
  const [layerScope, setLayerScope] = useLayerScope()
  const resolvedLayers = useMemo(
    () => resolveLayers(review?.layers, allFiles),
    [review?.layers, allFiles],
  )
  const layerMode = resolvedLayers.length > 0
  const layersByPathFirst = useMemo(() => layerByPath(resolvedLayers), [resolvedLayers])
  // Where each hunk reads: a file the agent split across steps has a layer per
  // part, and a jump to a hunk must land in the step that shows it.
  const hunkLayers = useMemo(() => layerByHunk(resolvedLayers), [resolvedLayers])
  // Every layer a file has a part in — for the Files tab, which names the
  // steps of a split file after its name.
  const layersPerPath = useMemo(() => layersByPath(resolvedLayers), [resolvedLayers])
  const splitFileSteps = useMemo(() => {
    const map = new Map<string, string>()
    for (const [path, layers] of layersPerPath) {
      if (layers.length < 2) continue
      map.set(
        path,
        `steps ${layers.map((l) => (l.number === null ? '…' : String(l.number))).join(' · ')}`,
      )
    }
    return map
  }, [layersPerPath])
  // `Hide tests` follows the reviewer into the outline — the one filter that
  // does. It retires a category of file, which the outline's narrowing has no
  // opinion on; the others (reviewed, since, the typed word) step aside here.
  // A pin wins as it does on the flat list, so a jump to a hidden test still
  // lands. Everything that reads a layer's files reads `shownLayers`;
  // `layersByPath` and the reveal keep the full outline, so a hidden file still
  // knows which layer it lives in.
  const shownLayers = useMemo(
    () =>
      filter.hideTests
        ? hideLayerFiles(resolvedLayers, (f) => isTestFile(f.path) && !filter.pinned.has(f.path))
        : resolvedLayers,
    [resolvedLayers, filter.hideTests, filter.pinned],
  )
  // The active layer is remembered by key — its stored id, which a re-post keeps
  // for a matching title — so a re-post never moves the reviewer. Until the
  // marks have loaded (or when the remembered layer is gone) the outline opens
  // on the first layer with something unread.
  const [activeLayerKey, setActiveLayerKey] = useState<string | null>(null)
  // The one open decision card in the active layer. Lives up here so `.` can
  // walk it; a layer change closes it, since the index would name a different
  // line.
  const [openDecision, setOpenDecision] = useState<number | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key change is the trigger
  useEffect(() => setOpenDecision(null), [activeLayerKey])
  const guide = useMemo(() => findGuide(review?.threads ?? []), [review?.threads])
  // On a pull request the author's description is the overview whether or not
  // the agent has posted a guide: it is the map the author drew.
  const description = useMemo(
    () => (pr ? findDescription(review?.threads ?? []) : undefined),
    [pr, review?.threads],
  )
  const hasOverview = guide !== undefined || description !== undefined
  // The Overview. Standing on it, the pane shows the guide and the other changeset
  // threads — the orientation — and no layer's files. Only exists with a guide
  // or a description.
  const onOverview = layerMode && activeLayerKey === OVERVIEW_KEY && hasOverview
  const foundLayer = resolvedLayers.findIndex((l) => layerKey(l) === activeLayerKey)
  // A fresh outline with nothing read yet opens on the Overview; otherwise on
  // the first layer with something unread.
  const untouched = useMemo(
    () =>
      resolvedLayers.every((l) => l.files.every((f) => entryMarks(f).every((m) => !viewed.has(m)))),
    [resolvedLayers, viewed],
  )
  const activeIndex = !layerMode
    ? -1
    : onOverview
      ? -1
      : foundLayer === -1
        ? startingLayer(shownLayers, viewed)
        : foundLayer
  const activeLayer: ResolvedLayer | undefined =
    layerMode && activeIndex >= 0 ? shownLayers[activeIndex] : undefined
  // The same layer with nothing hidden — for membership, where a hidden file
  // still belongs.
  const activeLayerFull: ResolvedLayer | undefined =
    layerMode && activeIndex >= 0 ? resolvedLayers[activeIndex] : undefined
  // The pane reads one layer at a time only while the Layers tab is up. On
  // Files or Threads it is the flat list it always was — the outline is a lens
  // the reviewer picks up by looking at it, not a mode the review is stuck in.
  // The Layers tab reads in one of two orders: the agent's steps, or git's
  // commits. Commits are offered once a branch review has any to step through;
  // Steps is the default either way.
  const commitsQuery = useCommits(data?.version, data?.spec.kind === 'branch')
  const commitList = commitsQuery.data?.commits ?? EMPTY_COMMITS
  const commitsOffered = commitList.length > 0
  const [sourcePick, setSourcePick] = useState<LayerSourceKind | null>(null)
  // The order the pane reads a layer in: the agent's, or the folder tree's.
  // One choice for every layer, switched on the layer card; the rail's tree
  // is the map whichever is picked.
  const [layerList, setLayerList] = useLayerList()
  const layerSource: LayerSourceKind =
    commitsOffered && sourcePick === 'commits' ? 'commits' : 'steps'
  const commitSource = panel === 'layers' && layerSource === 'commits'
  const inLayers = layerMode && panel === 'layers' && !commitSource
  const paneLayerActive = inLayers ? activeLayer : undefined
  // A pull request's Overview is what the reviewer reads while the layers are
  // written: the brief lands there first. So on the Layers tab, with the ask
  // out and nothing posted, the pane stands on the Overview under the
  // layering bar, where a review of one's own change shows a skeleton.
  const briefCover =
    pr !== null &&
    agentAttached &&
    (layersRequest === 'queued' || layersRequest === 'outlining') &&
    panel === 'layers' &&
    !commitSource &&
    !layerMode
  useEffect(() => {
    if (!layerMode || !viewedLoaded || foundLayer !== -1 || onOverview) return
    // Pin the derived start once, so a later mark cannot slide the reviewer on.
    setActiveLayerKey(
      hasOverview && untouched && activeLayerKey === null
        ? OVERVIEW_KEY
        : layerKey(resolvedLayers[activeIndex]!),
    )
  }, [
    layerMode,
    viewedLoaded,
    foundLayer,
    onOverview,
    resolvedLayers,
    activeIndex,
    hasOverview,
    untouched,
    activeLayerKey,
  ])
  // ---------- commits: the changeset as it was written ----------
  // A lens like the outline: while the Layers tab reads by commit the pane
  // shows one commit's own diff (`sha^..sha`), not the cumulative one. Marks
  // are hunk-keyed and content-addressed, so a hunk no later commit touched is
  // the same mark here and on the Files tab. Diffs load only once the lens is
  // first picked up.
  const [commitsOpened, setCommitsOpened] = useState(false)
  useEffect(() => {
    if (commitSource) setCommitsOpened(true)
  }, [commitSource])
  const commitShas = useMemo(
    () => (commitsOpened ? commitList.map((c) => c.sha) : []),
    [commitsOpened, commitList],
  )
  const commitDiffs = useCommitDiffs(commitShas, data?.version)
  const [activeCommitSha, setActiveCommitSha] = useState<string | null>(null)
  const foundCommit = commitList.findIndex((c) => c.sha === activeCommitSha)
  // Until the reviewer picks one, open on the first commit with something
  // unread — the same start the outline makes. A commit whose diff is still
  // on the way may be that one, so it counts as unread until it is in.
  const commitIndex =
    foundCommit !== -1
      ? foundCommit
      : commitList.length === 0
        ? -1
        : Math.max(
            0,
            commitList.findIndex((c) => {
              const files = commitDiffs.get(c.sha)
              return files === undefined || files.some((f) => !isFileViewed(f, viewed))
            }),
          )
  const activeCommit = commitIndex >= 0 ? commitList[commitIndex] : undefined
  const activeCommitRaw = activeCommit ? commitDiffs.get(activeCommit.sha) : undefined
  const activeCommitFiles = useMemo(
    () => (activeCommitRaw ? treeOrder(activeCommitRaw) : undefined),
    [activeCommitRaw],
  )
  // While the commit's own diff is on the way the pane is already its — empty
  // under the commit's head — never a flash of the full diff in between.
  const inCommits = commitSource && activeCommitFiles !== undefined
  useEffect(() => {
    // Pin the derived start once its own diff is in — every commit before it
    // is loaded and read by then — so a later mark cannot slide the reviewer on.
    if (!commitSource || !viewedLoaded || foundCommit !== -1 || !inCommits) return
    if (activeCommit) setActiveCommitSha(activeCommit.sha)
  }, [commitSource, viewedLoaded, foundCommit, inCommits, activeCommit])
  const commitLayersBySha = useMemo(() => {
    const out = new Map<string, ResolvedLayer[]>()
    for (const [sha, set] of Object.entries(review?.commitLayers ?? {})) {
      const files = commitDiffs.get(sha)
      if (files) out.set(sha, resolveLayers(set, files))
    }
    return out
  }, [review?.commitLayers, commitDiffs])
  const commitLayersResolved =
    (activeCommit && commitLayersBySha.get(activeCommit.sha)) || EMPTY_LAYERS
  const commitHunkLayers = useMemo(() => layerByHunk(commitLayersResolved), [commitLayersResolved])
  const [activeCommitLayerKey, setActiveCommitLayerKey] = useState<string | null>(null)
  const commitLayerIndex =
    commitLayersResolved.length === 0
      ? -1
      : Math.max(
          0,
          commitLayersResolved.findIndex((l) => layerKey(l) === activeCommitLayerKey),
        )
  const activeCommitLayer =
    inCommits && commitLayerIndex >= 0 ? commitLayersResolved[commitLayerIndex] : undefined
  const commitShaRef = useRef<string | undefined>(activeCommit?.sha)
  commitShaRef.current = activeCommit?.sha

  // The pane's file order: the active layer's files as the agent listed them,
  // every one of them — the outline is the narrowing, so the filters step
  // aside while it is up — or, outside layer mode, the filtered tree order.
  // On the Overview there are no files: the pane is the changeset threads.
  const paneOrder = useMemo(
    () =>
      commitSource
        ? activeCommitLayer
          ? layerReadOrder(activeCommitLayer, layerList)
          : (activeCommitFiles ?? EMPTY_FILES)
        : (inLayers && onOverview) || briefCover
          ? []
          : paneLayerActive
            ? layerReadOrder(paneLayerActive, layerList)
            : filter.files,
    [
      commitSource,
      activeCommitLayer,
      activeCommitFiles,
      inLayers,
      onOverview,
      briefCover,
      paneLayerActive,
      layerList,
      filter.files,
    ],
  )
  // A layer whose files all left the changeset is skipped by next/prev.
  const layerEmptied = useCallback((layer: ResolvedLayer) => layer.files.length === 0, [])

  const [visibleCount, setVisibleCount] = useState(FILE_BATCH)
  const loadMoreFiles = useCallback(() => setVisibleCount((c) => c + FILE_BATCH), [])

  const goLayer = useCallback(
    (index: number) => {
      const layer = resolvedLayers[index]
      if (!layer) return
      setActiveLayerKey(layerKey(layer))
      setSelectedId(null)
      setFocusPath(null)
      setVisibleCount(FILE_BATCH)
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>('.reading-pane')?.scrollTo({ top: 0 })
      })
    },
    [resolvedLayers],
  )
  const goOverview = useCallback(() => {
    setActiveLayerKey(OVERVIEW_KEY)
    setSelectedId(null)
    setFocusPath(null)
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('.reading-pane')?.scrollTo({ top: 0 })
    })
  }, [])

  const goCommit = useCallback((sha: string, layer: string | null = null) => {
    commitShaRef.current = sha
    setActiveCommitSha(sha)
    setActiveCommitLayerKey(layer)
    setOpenDecision(null)
    setSelectedId(null)
    setFocusPath(null)
    setVisibleCount(FILE_BATCH)
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('.reading-pane')?.scrollTo({ top: 0 })
    })
  }, [])

  const stepCommit = useCallback(
    (dir: 1 | -1) =>
      stepCommitStop(
        commitList,
        commitIndex,
        commitLayersBySha,
        activeCommitLayer ? commitLayerIndex : -1,
        dir,
      ),
    [commitList, commitIndex, commitLayersBySha, activeCommitLayer, commitLayerIndex],
  )

  // While reading in layers, a file opens inside its layer: a rail pick, a
  // thread jump, and `n` all land here first. Outside the Layers tab the pane
  // is flat and there is nothing to switch.
  const enterLayerFor = useCallback(
    (path: string, hunkId?: string) => {
      if (inCommits) {
        const layers = commitLayersBySha.get(commitShaRef.current ?? '') ?? EMPTY_LAYERS
        setActiveCommitLayerKey((prev) => commitLayerFor(layers, prev, path, hunkId))
        return
      }
      if (!inLayers) return
      // A split file: the step that shows this hunk, when one is known. The
      // active layer holds the file whole or holds this part — stay.
      const here = activeLayerFull?.files.find((f) => f.file.path === path)
      if (
        here &&
        (hunkId === undefined || !here.partial || here.hunks.some((h) => h.id === hunkId))
      )
        return
      const target =
        (hunkId !== undefined ? hunkLayers.get(hunkId) : undefined) ?? layersByPathFirst.get(path)
      if (target && target !== activeLayerFull) goLayer(resolvedLayers.indexOf(target))
    },
    [
      inCommits,
      commitLayersBySha,
      inLayers,
      activeLayerFull,
      hunkLayers,
      layersByPathFirst,
      resolvedLayers,
      goLayer,
    ],
  )

  // A mechanical layer's files arrive folded — fold, never hide — each time the
  // reviewer enters it. Expanding one is a click, and stays expanded: the fold
  // keys on the layer's identity, not the resolved object, which every
  // changeset event rebuilds.
  const mechanicalKey =
    paneLayerActive?.kind === 'mechanical' || paneLayerActive?.kind === 'background'
      ? layerKey(paneLayerActive)
      : null
  const foldLayerRef = useRef(paneLayerActive)
  foldLayerRef.current = paneLayerActive
  // The one file the fold must leave open: a jump into a mechanical layer is
  // aimed at a thread in it, and this effect runs after the jump's own
  // un-collapse — folding that file too would hide the very card the scroll
  // is looking for. Set by `openThread`, cleared once the frame has passed.
  const holdOpenRef = useRef<string | null>(null)
  useEffect(() => {
    if (mechanicalKey === null) return
    const hold = holdOpenRef.current
    const paths = (foldLayerRef.current?.files ?? [])
      .map((f) => f.file.path)
      .filter((path) => path !== hold)
    setCollapsed((prev) => new Set([...prev, ...paths]))
  }, [mechanicalKey])

  // Layers are the default tab — the one place to look — once posted, and
  // while the agent is writing them (the open asks for them, Settings → Layer
  // a new review): the tab says so, and the draft lands where the reviewer
  // already is. A tab the reviewer picked themselves is theirs: layers that
  // land later never pull them off it. An agent that skipped the layers sends
  // the review back to the files.
  const pickedPanel = useRef(false)
  const pickPanel = useCallback((view: PanelTab) => {
    pickedPanel.current = true
    setPanel(view)
  }, [])
  const layering = agentAttached && (layersRequest === 'queued' || layersRequest === 'outlining')
  const layersSkipped = review?.layersSkipped?.reason
  // Just turned auto layers off from the waiting screen: a callout from the
  // Settings button says where to turn them back on, and steps aside on its
  // own, or when the menu opens.
  const [autoLayersOffNote, setAutoLayersOffNote] = useState(false)
  useEffect(() => {
    if (!autoLayersOffNote) return
    const timer = setTimeout(() => setAutoLayersOffNote(false), 15000)
    return () => clearTimeout(timer)
  }, [autoLayersOffNote])
  useEffect(() => {
    if (pickedPanel.current) return
    if (layerMode || layering) setPanel('layers')
    else if (layersSkipped !== undefined) setPanel((p) => (p === 'layers' ? 'files' : p))
  }, [layerMode, layering, layersSkipped])

  // Outline, or refresh: the click rides the delivery queue to the agent's
  // next poll, and the presence stream carries "outlining" back. Nothing to
  // await here — the SSE event is what changes the screen.
  const commitAsking =
    commitLayersRequest?.request === 'queued' || commitLayersRequest?.request === 'outlining'
  const layerCommit = useCallback((sha: string) => {
    void reviewApi.requestCommitLayers(sha).catch(() => {})
  }, [])
  const layerAllCommits = useCallback((shas?: readonly string[]) => {
    void reviewApi.requestAllCommitLayers(shas).catch(() => {})
  }, [])
  const layeredShas = useMemo(
    () =>
      new Set(
        Object.entries(review?.commitLayers ?? {})
          .filter(([, set]) => set.items.length > 0)
          .map(([sha]) => sha),
      ),
    [review?.commitLayers],
  )
  const requestLayers = useCallback((ask: LayersAskInput = {}) => {
    void reviewApi.requestLayers(ask).catch(() => {})
  }, [])
  // The presets that are on, for the rail's menu and the empty state's picker.
  const layerPresets = useMemo(
    () =>
      activePresets(presetsPref.settings).map((p) => ({ id: p.id, name: p.name, blurb: p.blurb })),
    [presetsPref.settings],
  )
  // What the outline follows, for the rail's head: the preset's name, its one
  // line on what the layers show, and the agent's line on why when the pick
  // was its own.
  const presetUse = review?.layers?.preset
  const suggestedPreset = review?.layersSuggested?.preset
  const suggestedReason = review?.layersSuggested?.reason
  const presetChip = useMemo(() => {
    if (!presetUse) return undefined
    const preset = findPreset(presetsPref.settings, presetUse.id)
    // Deleted since the layers were posted: the id is nothing to read.
    const name = preset?.name ?? 'a deleted preset'
    return {
      id: presetUse.id,
      name,
      blurb: preset?.blurb ?? '',
      ...(presetUse.picked ? { picked: true } : {}),
      ...(presetUse.why ? { why: presetUse.why } : {}),
      // The reviewer asked for it, and it is the one the agent suggested: the
      // head says whose idea it was, with the agent's reason.
      ...(!presetUse.picked && suggestedPreset === presetUse.id
        ? { suggested: true, ...(suggestedReason ? { why: suggestedReason } : {}) }
        : {}),
    }
  }, [presetUse, presetsPref.settings, suggestedPreset, suggestedReason])
  // The preset the agent named when it suggested layers, while it is one that
  // is on: where the empty state's picker opens, with the agent's reason.
  const suggestion = review?.layersSuggested
  const suggestedLayers = useMemo(() => {
    const preset = layerPresets.find((p) => p.id === suggestion?.preset)
    return preset
      ? { preset, ...(suggestion?.reason ? { reason: suggestion.reason } : {}) }
      : undefined
  }, [layerPresets, suggestion])
  // The ask the layers on screen answered, for asking again as it was: the
  // preset (or the agent's choice, when the pick was its own) and the note.
  const layersNote = review?.layers?.note
  const standingAsk = useMemo<LayersAskInput>(() => {
    const note = layersNote ? { note: layersNote } : {}
    if (presetUse) return { preset: presetUse.picked ? AGENT_PICKS : presetUse.id, ...note }
    return layersNote ? { preset: null, note: layersNote } : {}
  }, [presetUse, layersNote])
  // A jump can target a file beyond the window — widen it, or the scroll finds no
  // node. It can also target a file the pane is *hiding*; pinning exempts that one
  // path from the filters. The window is sized from the file's index in the order
  // the pane will render: in layer mode the layer's list, as the agent wrote it —
  // the layer this file lives in, since a jump may be entering it this same
  // tick — and otherwise the whole changeset, which is never an underestimate of
  // its index in the filtered list.
  const revealFile = useCallback(
    (path: string) => {
      filter.pin(path)
      const layer = inLayers
        ? activeLayerFull?.files.some((f) => f.file.path === path)
          ? activeLayerFull
          : layersByPathFirst.get(path)
        : undefined
      // A commit with layers: the layer the jump enters, found the way
      // `enterLayerFor` finds it, not the one the pane shows this tick.
      const commitLayers = inCommits
        ? (commitLayersBySha.get(commitShaRef.current ?? '') ?? EMPTY_LAYERS)
        : EMPTY_LAYERS
      const commitKey =
        commitLayers.length > 0 ? commitLayerFor(commitLayers, activeCommitLayerKey, path) : null
      const commitLayer = commitLayers.find((l) => layerKey(l) === commitKey)
      const idx = commitLayer
        ? commitLayer.files.findIndex((f) => f.file.path === path)
        : inCommits
          ? paneOrder.findIndex((f) => f.path === path)
          : layer
            ? layer.files.findIndex((f) => f.file.path === path)
            : allFiles.findIndex((f) => f.path === path)
      if (idx >= 0) setVisibleCount((c) => Math.max(c, idx + 1))
    },
    [
      allFiles,
      filter.pin,
      inLayers,
      activeLayerFull,
      layersByPathFirst,
      inCommits,
      paneOrder,
      commitLayersBySha,
      activeCommitLayerKey,
    ],
  )
  const visibleFiles = useMemo(() => paneOrder.slice(0, visibleCount), [paneOrder, visibleCount])
  const bigChangeset = useMemo(() => isBigChangeset(paneOrder), [paneOrder])

  const { active: activeThreads, past: pastThreads } = useMemo(() => {
    const split = threadsInChangeset(
      data?.files ?? [],
      review?.threads ?? [],
      review?.layers,
      review?.commitLayers,
    )
    // A GitHub thread whose line left the diff is outdated by GitHub's word or
    // ours: it has no line to sit under, so it reads with the threads the
    // changeset left behind rather than at the top of its file.
    const outdated = split.active.filter((t) => t.github?.outdated === true)
    if (outdated.length === 0) return split
    return {
      active: split.active.filter((t) => t.github?.outdated !== true),
      past: [...split.past, ...outdated],
    }
  }, [data, review])
  const commitDiffList = useMemo(
    () =>
      commitList.flatMap((c) => {
        const files = commitDiffs.get(c.sha)
        return files ? [{ sha: c.sha, files }] : []
      }),
    [commitList, commitDiffs],
  )
  const listedShas = useMemo(() => new Set(commitList.map((c) => c.sha)), [commitList])
  const lineOwners = useMemo(
    () => commitLineOwners(activeThreads, data?.files ?? EMPTY_FILES, commitDiffList),
    [activeThreads, data, commitDiffList],
  )
  const commitThreadsByPath = useMemo(() => {
    const map = new Map<string, Map<string, ReviewThread[]>>()
    for (const { sha, files } of commitDiffList) {
      const own = partitionForCommit(files, sha, activeThreads, lineOwners, listedShas)
      map.set(sha, threadsByFile(files, own))
    }
    return map
  }, [commitDiffList, activeThreads, lineOwners, listedShas])
  const partition = useMemo(
    () =>
      inCommits && activeCommit
        ? partitionForCommit(
            activeCommitFiles!,
            activeCommit.sha,
            activeThreads,
            lineOwners,
            listedShas,
          )
        : partitionThreads(data?.files ?? [], activeThreads),
    [data, activeThreads, inCommits, activeCommit, activeCommitFiles, lineOwners, listedShas],
  )
  const items = useMemo(
    () => threadItems(activeThreads, workingOn, queuedOn),
    [activeThreads, workingOn, queuedOn],
  )
  const batch = useMemo(() => {
    const stillTo = items
      .filter((i) => i.turn === 'agent')
      .sort(
        (a, b) =>
          (a.working === true ? 0 : (a.queued ?? Number.MAX_SAFE_INTEGER)) -
          (b.working === true ? 0 : (b.queued ?? Number.MAX_SAFE_INTEGER)),
      )
    const back = items.filter((i) => answeredOn.has(i.thread.id))
    return { stillTo, back }
  }, [items, answeredOn])
  const batchForBadge = useMemo(
    () => ({
      segments: [
        ...batch.back.map(() => 'done' as const),
        ...batch.stillTo.map((i) => (i.working === true ? ('now' as const) : ('wait' as const))),
      ],
      done: batch.back.length,
    }),
    [batch],
  )
  const lastAnswered = useLastAnswered(items, answeredOn, presence)
  // A live batch names itself first; an outline in progress is the next most
  // useful thing to say, and reads the same whether it is the first or a refresh.
  const activity =
    presence === 'working'
      ? (agentActivity(batch.stillTo, lastAnswered) ??
        (layersRequest === 'outlining' ? 'layering the change' : null))
      : null
  const [monitorOpen, setMonitorOpen] = useState(false)
  useEffect(() => {
    if (monitorOpen && batch.stillTo.length === 0 && batch.back.length === 0) setMonitorOpen(false)
  }, [monitorOpen, batch])
  useEffect(() => {
    if (onlyChanged && sinceLastReview.changed.size === 0) setOnlyChanged(false)
  }, [onlyChanged, sinceLastReview])
  const pastItems = useMemo(() => threadItems(pastThreads), [pastThreads])
  const fileAttention = useMemo(() => byFile(items), [items])
  const fileThreads = useMemo(() => threadsByFile(data?.files ?? [], partition), [data, partition])
  const wantsYou = yourTurnCount(items) + yourTurnCount(pastItems)
  const liveThreads = unsettledCount(items) + unsettledCount(pastItems)
  const settledThreads = items.length + pastItems.length - liveThreads
  const [revealNotesTick, setRevealNotesTick] = useState(0)
  const [revealPastTick, setRevealPastTick] = useState(0)
  const [revealThreadId, setRevealThreadId] = useState<string | null>(null)
  const [openThreadId, setOpenThreadId] = useState<string | null>(null)
  // The thread just gone to, counted, so its card opens in full each visit.
  const [threadFocus, setThreadFocus] = useState<{ id: string; n: number } | null>(null)
  // A comment made in a commit names that commit, so the server can freeze the
  // code it was about even when the hunk exists only in that commit's diff.
  const commentCommit = inCommits ? (activeCommit?.sha ?? null) : null
  const paneActions = useMemo<ReviewActions>(
    () => ({
      ...reviewActions,
      ...(commentCommit === null
        ? {}
        : {
            create: (anchor, text, intent, options) =>
              reviewActions.create(anchor, text, intent, { ...options, commit: commentCommit }),
          }),
      editVoice: () => openSettings('voice'),
    }),
    [reviewActions, commentCommit, openSettings],
  )
  // The explorer holds the conversations about code outside the change.
  const explorerComments = useMemo(
    () => ({
      threads: (review?.threads ?? []).filter((t) => t.anchor.kind === 'line'),
      actions: paneActions,
      agentConnected: agentAttached,
      workingOn,
      queuedOn,
    }),
    [review?.threads, paneActions, agentAttached, workingOn, queuedOn],
  )
  const comments: ReviewComments = useMemo(
    () => ({
      partition,
      past: pastThreads,
      actions: paneActions,
      agentConnected: agentAttached,
      workingOn,
      queuedOn,
      composeHunkId,
      onComposeHandled: () => setComposeHunkId(null),
      composeFilePath,
      onComposeFileHandled: () => setComposeFilePath(null),
      changesetComposerOpen: noteComposerOpen,
      onOpenChangesetComposer: () => setNoteComposerOpen(true),
      onCloseChangesetComposer: () => setNoteComposerOpen(false),
      revealNotesTick,
      revealPastTick,
      revealThreadId,
    }),
    [
      partition,
      pastThreads,
      paneActions,
      agentAttached,
      workingOn,
      queuedOn,
      composeHunkId,
      composeFilePath,
      noteComposerOpen,
      revealNotesTick,
      revealPastTick,
      revealThreadId,
    ],
  )
  const openComments = useMemo(() => {
    let n = 0
    for (const t of activeThreads) if (isUnsent(t)) n++
    return n
  }, [activeThreads])
  // Past threads count too: a draft whose line went outdated after a push is
  // still in the server's pending list, so the header's number must match.
  const publicDrafts = useMemo(
    () => activeThreads.filter(isDraft).length + pastThreads.filter(isDraft).length,
    [activeThreads, pastThreads],
  )

  const [movedPaths, setMovedPaths] = useState<ReadonlySet<string>>(new Set())

  // Only the reviewer's engagement makes a file "commented" for coverage — an
  // agent note the reviewer never touched must not read as their engagement,
  // whether the author agent or a reviewer agent left it.
  const commentedPaths = useMemo(() => {
    const paths = new Set<string>()
    for (const t of activeThreads) {
      if (untouchedByHuman(t)) continue
      if (t.anchor.kind === 'hunk' || t.anchor.kind === 'file') paths.add(t.anchor.path)
    }
    return paths
  }, [activeThreads])

  const coverage: Coverage = useMemo(() => {
    const unread = allFiles.filter((f) => !isFileViewed(f, viewed))
    const changedFiles = unread.filter((f) => movedPaths.has(f.path)).map((f) => f.path)
    const changedSet = new Set(changedFiles)
    const excluded = new Set(filter.scope.excludedPaths)
    const rest = unread.filter((f) => !changedSet.has(f.path))
    return {
      viewedHunks: progress.viewed,
      totalHunks: progress.total,
      viewedFiles: fileProgress.viewed,
      totalFiles: fileProgress.total,
      changedFiles,
      commentedUnread: rest.filter((f) => commentedPaths.has(f.path)).map((f) => f.path),
      filteredOut: rest
        .filter((f) => !commentedPaths.has(f.path) && excluded.has(f.path))
        .map((f) => f.path),
      skippedFiles: rest
        .filter((f) => !commentedPaths.has(f.path) && !excluded.has(f.path))
        .map((f) => f.path),
    }
  }, [
    allFiles,
    progress,
    fileProgress,
    viewed,
    movedPaths,
    commentedPaths,
    filter.scope.excludedPaths,
  ])

  const clearThreads = useCallback(async () => {
    await reviewApi.clear()
    await queryClient.invalidateQueries({ queryKey: ['review'] })
  }, [])

  // "Keep them": the landed offer goes away, the review stays. Fire-and-forget
  // with an optimistic drop — the card must leave on the click, not on the
  // round-trip.
  const dismissLanded = useCallback(() => {
    queryClient.setQueryData(['review'], (prev: typeof review) =>
      prev ? { ...prev, landed: undefined } : prev,
    )
    void reviewApi
      .dismissLanded()
      .then(() => queryClient.invalidateQueries({ queryKey: ['review'] }))
  }, [])

  const landedNotice = useMemo(() => {
    if (!review?.landed) return undefined
    return {
      sha: review.landed.sha,
      subject: review.landed.subject,
      threads: review.threads.length,
      onClear: clearThreads,
      onDismiss: dismissLanded,
    }
  }, [review, clearThreads, dismissLanded])

  // Departed threads are owed the same as any other: an answer you haven't read is
  // unread whether or not its file is still in the diff, and the rail's badge has
  // been counting them all along. Left out, "Still on you" went quiet on exactly the
  // threads with nowhere to render.
  const checkOff = useMemo(() => {
    const owed = (i: ThreadItem) => i.turn === 'yours' || i.turn === 'unanswered'
    return [...items.filter(owed), ...pastItems.filter(owed).map((i) => ({ ...i, gone: true }))]
  }, [items, pastItems])
  const refreshFinish = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['review'] })
    await queryClient.invalidateQueries({ queryKey: ['finish-preview'] })
  }, [])
  const settleThread = useCallback(
    (threadId: string) => reviewApi.setState(threadId, 'resolved').then(refreshFinish),
    [refreshFinish],
  )
  const pushBackThread = useCallback(
    (threadId: string) => reviewApi.setState(threadId, 'open').then(refreshFinish),
    [refreshFinish],
  )

  const finishReview = useCallback(
    async (
      deliver: boolean,
      closing?: { note: string; event?: ReviewEvent; shareLayers?: boolean },
    ) => {
      const payload: Coverage = {
        ...coverage,
        ...(closing && closing.note.trim() !== '' ? { note: closing.note.trim() } : {}),
        ...(closing?.shareLayers ? { shareLayers: true } : {}),
      }
      const {
        prompt,
        delivered,
        presence: at,
        public: outcome,
      } = await reviewApi.finish(payload, deliver, closing?.event)
      await queryClient.invalidateQueries({ queryKey: ['review'] })
      await queryClient.invalidateQueries({ queryKey: ['changeset'] })
      // The pending list too: after a GitHub leg that stopped midway, what
      // posted before the stop is no longer pending, and the dialog still open
      // on top of this must not offer it again.
      await queryClient.invalidateQueries({ queryKey: ['finish-preview'] })
      const handedOver = delivered || at !== 'waiting'
      if (deliver && handedOver && openComments > 0 && !outcome?.failed) setMonitorOpen(true)
      if (!outcome?.failed) finishedRef.current = true
      return { prompt, delivered: handedOver, ...(outcome ? { public: outcome } : {}) }
    },
    [coverage, openComments],
  )

  // Document-level listeners: the cursor always outruns a 7px handle, and
  // element-scoped capture proved unreliable mid-drag. While the drag lasts the
  // body forbids text selection, or it paints a selection across the rail.
  const commitRailWidth = useCallback((w: number) => {
    const next = clampRail(w)
    railWidthRef.current = next
    setRailWidth(next)
    localStorage.setItem('diffo:ui:railWidth', String(next))
  }, [])

  const beginRailResize = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return // left-drag only; a right-click isn't a resize
      e.preventDefault()
      const startX = e.clientX
      const startW = railWidthRef.current
      let next = startW
      const move = (ev: PointerEvent) => {
        next = clampRail(startW + ev.clientX - startX)
        railWidthRef.current = next
        bodyRef.current?.style.setProperty('--rail-w', `${next}px`)
      }
      // End on pointerup AND pointercancel, and via the unmount teardown —
      // otherwise the document listeners and the body's no-select/cursor styles
      // leak and the rail keeps tracking a cursor with no button held.
      const end = () => {
        dragTeardown.current?.()
        dragTeardown.current = null
        setRailDragging(false)
        commitRailWidth(next)
      }
      dragTeardown.current = () => {
        document.removeEventListener('pointermove', move)
        document.removeEventListener('pointerup', end)
        document.removeEventListener('pointercancel', end)
        document.body.style.userSelect = ''
        document.body.style.cursor = ''
      }
      document.addEventListener('pointermove', move)
      document.addEventListener('pointerup', end)
      document.addEventListener('pointercancel', end)
      document.body.style.userSelect = 'none'
      document.body.style.cursor = 'col-resize'
      setRailDragging(true)
    },
    [commitRailWidth],
  )

  const resetRailWidth = useCallback(() => commitRailWidth(RAIL_DEFAULT), [commitRailWidth])

  // Only a choice the reviewer made is remembered: the narrow-window default
  // must not become a stored preference that hides the rail on a wide screen.
  const navChosen = useRef(localStorage.getItem('diffo:ui:navHidden') !== null)
  const toggleNav = useCallback(() => {
    navChosen.current = true
    foldedForSplit.current = false
    setNavHidden((prev) => !prev)
  }, [])
  // Persist in an effect, not inside the setState updater — updaters must be pure
  // (StrictMode double-invokes them).
  useEffect(() => {
    if (navChosen.current) localStorage.setItem('diffo:ui:navHidden', navHidden ? '1' : '0')
  }, [navHidden])

  // Reviewed files arrive folded, seeded once when the marks finish loading: the
  // marks persist across sessions and `collapsed` does not, so without this every
  // already-reviewed file sprang open on load.
  const collapseSeeded = useRef(false)
  useEffect(() => {
    if (collapseSeeded.current || !viewedLoaded || !data) return
    collapseSeeded.current = true
    const done = data.files.filter((f) => isFileViewed(f, viewed)).map((f) => f.path)
    if (done.length > 0) setCollapsed((prev) => new Set([...prev, ...done]))
  }, [viewedLoaded, data, viewed])

  // Every path in the changeset, for the phone's one-file-open folding.
  const allPaths = useMemo(() => data?.files.map((f) => f.path) ?? [], [data])
  const toggleCollapsed = useCallback(
    (path: string) => {
      setCollapsed((prev) => {
        // On a phone a file is read on its own: opening one folds the rest,
        // so the page is one file's code and a list of the others, never a
        // wall of every diff at once.
        if (phone && prev.has(path)) return new Set(allPaths.filter((p) => p !== path))
        const next = new Set(prev)
        if (next.has(path)) next.delete(path)
        else next.add(path)
        return next
      })
      // ...and brings it to the top, where its header was tapped.
      if (phone) {
        requestAnimationFrame(() => {
          const node = document.getElementById(fileAnchor(path))
          if (node && !node.classList.contains('file-section-collapsed')) {
            node.scrollIntoView({ block: 'start' })
          }
        })
      }
    },
    [phone, allPaths],
  )

  // A phone opens on the list: every file folded to its header — path, size,
  // threads, Viewed — and code only for the file the reviewer opens. Again on
  // every new layer, which is a new list. The desktop's folds are its own.
  // biome-ignore lint/correctness/useExhaustiveDependencies: arriving on a phone, the data's first load and a new layer are the triggers
  useEffect(() => {
    if (phone && data) setCollapsed(new Set(data.files.map((f) => f.path)))
  }, [phone, activeLayerKey, data === undefined])

  /**
   * Where to stand after a file you just finished leaves the pane. With Hide
   * reviewed on, ticking a file removes it and everything below slides up by its
   * height. Measured before the removal, applied in the layout effect below, so no
   * intermediate frame is painted.
   *
   *   entirely above the fold — subtract its height; nothing on screen moves.
   *   containing the fold     — land where it began, so the next file's header
   *                             arrives exactly where the finished one's was.
   *   entirely below          — nothing shifts; leave the scroll be.
   */
  const landRef = useRef<number | null>(null)
  const rememberLanding = useCallback((path: string) => {
    const pane = document.querySelector<HTMLElement>('.reading-pane')
    const node = document.getElementById(fileAnchor(path))
    if (!pane || !node) return
    const fold = pane.getBoundingClientRect().top
    const rect = node.getBoundingClientRect()
    const top = rect.top - fold + pane.scrollTop
    if (rect.bottom <= fold) {
      landRef.current = pane.scrollTop - (rect.height + FILE_GAP)
    } else if (rect.top <= fold) {
      landRef.current = top
    }
  }, [])
  useLayoutEffect(() => {
    const target = landRef.current
    if (target === null) return
    landRef.current = null
    const pane = document.querySelector<HTMLElement>('.reading-pane')
    if (pane) pane.scrollTop = Math.max(0, target)
  })

  const toggleFileViewed = useCallback(
    (path: string) => {
      // In a commit the file is that commit's version of it, whose hunks may
      // not be in the cumulative diff at all.
      const commitFile = inCommits ? activeCommitFiles!.find((f) => f.path === path) : undefined
      const file = commitFile ?? data?.files.find((f) => f.path === path)
      if (!file) return
      const wasComplete = isFileViewed(file, viewed)
      if (!wasComplete && filter.hideReviewed && !commitFile) {
        rememberLanding(path)
        filter.unpin(path)
      }
      if (commitFile) setMarks(fileMarks(commitFile), !wasComplete)
      else toggleFile(path)
      setCollapsed((prev) => {
        const next = new Set(prev)
        if (wasComplete) next.delete(path)
        else next.add(path)
        return next
      })
    },
    [
      data,
      toggleFile,
      viewed,
      filter.hideReviewed,
      filter.unpin,
      rememberLanding,
      inCommits,
      activeCommitFiles,
      setMarks,
    ],
  )

  const markCommitLayerFiles = useCallback(
    (paths: string[], layer: ResolvedLayer, on: boolean) => {
      const wanted = new Set(paths)
      setMarks(layer.files.filter((e) => wanted.has(e.file.path)).flatMap(entryMarks), on)
    },
    [setMarks],
  )
  const toggleCommitLayerFile = useCallback(
    (path: string, layer: ResolvedLayer) => {
      const entry = layer.files.find((e) => e.file.path === path)
      if (entry) markCommitLayerFiles([path], layer, !entryViewed(entry, viewed))
    },
    [markCommitLayerFiles, viewed],
  )

  // A commit's roll-up mark, and its folder rows: the files are that commit's.
  const markCommitFiles = useCallback(
    (files: readonly FileChange[]) => {
      setMarks(files.flatMap(fileMarks), true)
      setCollapsed((prev) => new Set([...prev, ...files.map((f) => f.path)]))
    },
    [setMarks],
  )
  const clearCommitFiles = useCallback(
    (files: readonly FileChange[]) => {
      setMarks(files.flatMap(fileMarks), false)
      setCollapsed((prev) => {
        const next = new Set(prev)
        for (const f of files) next.delete(f.path)
        return next
      })
    },
    [setMarks],
  )

  /**
   * Land on a file's card. A layer switch re-renders the whole pane, so one frame
   * is a race: retry across frames until the node exists, bounded so a path that
   * never renders can't spin.
   */
  const scrollToFile = useCallback((path: string) => {
    const seek = (attempts: number) => {
      const node = document.getElementById(fileAnchor(path))
      if (node) glideTo(node, flashLanding)
      else if (attempts > 0) requestAnimationFrame(() => seek(attempts - 1))
    }
    requestAnimationFrame(() => seek(30))
  }, [])

  const pickFile = useCallback(
    (path: string) => {
      // Picked from the phone's navigator sheet: the sheet steps aside for it.
      setPhoneNav(false)
      enterLayerFor(path)
      revealFile(path)
      setCollapsed((prev) => {
        // A phone reads one file at a time: the one picked opens, the rest fold.
        if (phone) return new Set(allPaths.filter((p) => p !== path))
        if (!prev.has(path)) return prev
        const next = new Set(prev)
        next.delete(path)
        return next
      })
      scrollToFile(path)
    },
    [revealFile, enterLayerFor, scrollToFile, phone, allPaths],
  )

  // A usage picked in the symbol hover card. Unlike a `path:line` reference the
  // line may be base-side (a name on a deleted line), and the landing is the row
  // itself, centred — the reviewer asked for *that* line, not the hunk it is in.
  const jumpToLine = useCallback(
    ({ path, side, line }: JumpTarget) => {
      const file = data?.files.find((f) => f.path === path)
      if (!file) return
      const hunk = file.hunks.find((h) =>
        h.lines.some((l) => (side === 'base' ? l.oldNo : l.newNo) === line),
      )
      enterLayerFor(path, hunk?.id)
      revealFile(path)
      setCollapsed((prev) => {
        if (!prev.has(path)) return prev
        const next = new Set(prev)
        next.delete(path)
        return next
      })
      if (!hunk) {
        scrollToFile(path)
        return
      }
      setSelectedId(hunk.id)
      setFocusPath(null)
      const cell = `[data-hunk-id="${hunk.id}"] td[data-${side === 'base' ? 'old' : 'new'}="${line}"]`
      requestAnimationFrame(() => {
        const seek = (attempts: number) => {
          const row = document.querySelector(cell)?.closest('tr')
          if (row) glideTo(row, flashLanding, 'center')
          else if (attempts > 0) requestAnimationFrame(() => seek(attempts - 1))
        }
        seek(30)
      })
    },
    [data, enterLayerFor, revealFile, scrollToFile],
  )
  // A file card's Explorer button: the whole file, landing on its first change.
  // A deleted file only has its before side.
  const exploreFile = useCallback(
    (file: FileChange) => {
      const deleted = file.status === 'deleted'
      const rows = file.hunks[0]?.lines ?? []
      const line = deleted
        ? (rows.find((l) => l.kind === 'del')?.oldNo ?? null)
        : (rows.find((l) => l.kind === 'add')?.newNo ??
          rows.find((l) => l.newNo !== null)?.newNo ??
          null)
      explore(
        {
          path: deleted ? (file.oldPath ?? file.path) : file.path,
          side: deleted ? 'base' : 'head',
          rev: file.rev ?? null,
          line,
          definition: null,
        },
        'file',
      )
    },
    [explore],
  )
  // The same, from the symbol card or the explorer: the diff is where the
  // reviewer is going, so the explorer closes behind them.
  const jumpFromSymbol = useCallback(
    (target: JumpTarget) => {
      setExplorer(null)
      jumpToLine(target)
    },
    [jumpToLine],
  )

  // A `path:line` reference in a layer summary or a thread. The line is
  // head-side, and the landing is its row, the way a usage lands: a new file is
  // one hunk, so landing on the hunk would mean landing on line 1. A file the
  // change does not touch opens in the explorer instead.
  const jumpTo = useCallback(
    (path: string, line: number | null) => {
      // A file the change does not touch, or a line its hunks do not show (a
      // comment on code outside the change), opens in the explorer.
      if (
        !data?.files.some((f) => f.path === path) ||
        (line !== null && !inDiff(data.files, path, 'head', line))
      ) {
        explore({ path, side: 'head', rev: null, line, definition: null }, 'link')
        return
      }
      if (line === null) pickFile(path)
      else jumpToLine({ path, side: 'head', line })
    },
    [data, pickFile, jumpToLine, explore],
  )

  // The guide is a map; a map you can click is navigation. File references in
  // the changeset threads jump the same way a layer summary's do.
  const refLinks = useMemo<RefLinks>(
    () => ({ paths: allFiles.map((f) => f.path), onJump: jumpTo }),
    [allFiles, jumpTo],
  )
  const paneComments = useMemo<ReviewComments>(
    () => ({ ...comments, links: refLinks }),
    [comments, refLinks],
  )

  const markFilesViewed = useCallback(
    (paths: string[]) => {
      markFiles(paths)
      for (const path of paths) filter.unpin(path)
      setCollapsed((prev) => new Set([...prev, ...paths]))
    },
    [markFiles, filter.unpin],
  )

  const clearFilesViewed = useCallback(
    (paths: string[]) => {
      clearFiles(paths)
      setCollapsed((prev) => {
        const next = new Set(prev)
        for (const path of paths) next.delete(path)
        return next
      })
    },
    [clearFiles],
  )

  // The same marks under a layer: a file the layer holds whole is marked whole;
  // a file it holds part of, or highlights lines in, is marked by that part's
  // hunks or lines, so reading step 3's lines of a hunk never ticks step 4's.
  const markLayerFiles = useCallback(
    (paths: string[], layer: ResolvedLayer, on: boolean) => {
      const wanted = new Set(paths)
      const entries = layer.files.filter((e) => wanted.has(e.file.path))
      const whole = entries.filter((e) => !entryMarksLines(e)).map((e) => e.file.path)
      const parts = entries.filter(entryMarksLines)
      if (whole.length > 0) (on ? markFilesViewed : clearFilesViewed)(whole)
      if (parts.length > 0) {
        const marks = parts.flatMap(entryMarks)
        setMarks(marks, on)
        // Folding is for a settled file. A part read is not that: the file's
        // other hunks are still unread in their own steps, and the fold is
        // shared across steps, so it would hide them there.
        const after = new Set([...viewed, ...marks])
        setCollapsed((prev) => {
          const next = new Set(prev)
          for (const e of parts) {
            const read = expandMarks(after, [e.file])
            const settled = on && e.file.hunks.every((h) => read.has(h.id))
            if (settled) next.add(e.file.path)
            else next.delete(e.file.path)
          }
          return next
        })
      }
    },
    [markFilesViewed, clearFilesViewed, setMarks, viewed],
  )
  const toggleLayerFile = useCallback(
    (path: string, layer: ResolvedLayer) => {
      const entry = layer.files.find((e) => e.file.path === path)
      if (!entry || !entryMarksLines(entry)) return toggleFileViewed(path)
      markLayerFiles([path], layer, !entryViewed(entry, viewed))
    },
    [toggleFileViewed, markLayerFiles, viewed],
  )
  // The pane's header toggle and `v`: under a layer, that layer's part.
  const toggleViewedHere = useCallback(
    (path: string) => {
      if (paneLayerActive) toggleLayerFile(path, paneLayerActive)
      else toggleFileViewed(path)
    },
    [paneLayerActive, toggleLayerFile, toggleFileViewed],
  )

  // `n`: the next unread file. In layer mode it walks the plan — this layer's
  // files first, then the layers after it, wrapping to the front — so one key
  // reads the whole outline end to end; the layer switches as the file does.
  const nextUnreviewed = useCallback(() => {
    const unread = (f: FileChange) => !isFileViewed(f, viewed)
    let file: FileChange | undefined
    let firstHunk: string | null = null
    if (inCommits) {
      // Like the outline: this commit first, then on into the next one with
      // something unread, as far as the diffs have loaded.
      const stop = nextUnreadStop(
        commitList.map((c) => ({
          sha: c.sha,
          files: c.sha === activeCommit?.sha ? activeCommitFiles : commitDiffs.get(c.sha),
        })),
        commitIndex,
        commitLayersBySha,
        commitLayerIndex,
        viewed,
        layerList,
      )
      if (stop) {
        file = stop.file
        firstHunk = stop.hunk
        if (stop.sha === activeCommit?.sha) {
          if (stop.layer !== null) setActiveCommitLayerKey(stop.layer)
        } else goCommit(stop.sha, stop.layer)
      }
    } else if (inLayers) {
      // From the Overview the plan starts at layer 1. A file the layer holds
      // part of is unread by that part, and the landing is its first hunk.
      const from = Math.max(activeIndex, 0)
      const walk = [...shownLayers.slice(from), ...shownLayers.slice(0, from)]
      for (const layer of walk) {
        const hit = layerReadEntries(layer, layerList).find((e) => !entryViewed(e, viewed))
        if (hit) {
          file = hit.file
          firstHunk = hit.hunks[0]?.id ?? null
          if (layer !== activeLayer) goLayer(shownLayers.indexOf(layer))
          break
        }
      }
    } else {
      file = allFiles.find(unread)
    }
    if (!file) return
    revealFile(file.path)
    setCollapsed((prev) => {
      if (!prev.has(file!.path)) return prev
      const next = new Set(prev)
      next.delete(file!.path)
      return next
    })
    setSelectedId(firstHunk ?? file.hunks[0]?.id ?? null)
    setFocusPath(file.hunks.length === 0 ? file.path : null)
    scrollToFile(file.path)
  }, [
    allFiles,
    viewed,
    revealFile,
    inLayers,
    activeIndex,
    activeLayer,
    shownLayers,
    layerList,
    goLayer,
    scrollToFile,
    inCommits,
    activeCommit,
    activeCommitFiles,
    commitLayersBySha,
    commitLayerIndex,
    commitIndex,
    commitList,
    commitDiffs,
    goCommit,
  ])

  const openThread = useCallback(
    (item: {
      threadId: string
      path: string | null
      layerId?: string
      commitSha?: string
      gone?: boolean
    }) => {
      // A thread on code outside the change reads where that code is: in the
      // file explorer, under its lines.
      const lineAnchor = review?.threads.find((t) => t.id === item.threadId)?.anchor
      if (lineAnchor?.kind === 'line') {
        explore(
          {
            path: lineAnchor.path,
            side: 'head',
            rev: null,
            line: lineAnchor.line,
            definition: null,
          },
          'thread',
        )
        return
      }
      setOpenThreadId(item.threadId)
      setThreadFocus((prev) => ({ id: item.threadId, n: (prev?.n ?? 0) + 1 }))
      // A thread whose file left the changeset has no file body to scroll to — it
      // renders in the pane's own section for the ones the diff left behind.
      if (item.gone) {
        setRevealPastTick((t) => t + 1)
      } else if (item.commitSha !== undefined) {
        // Like a layer thread: it sits on the commit's card, which only the
        // Layers tab read by commit draws.
        pickPanel('layers')
        setSourcePick('commits')
        if (item.commitSha !== activeCommit?.sha) goCommit(item.commitSha)
      } else if (item.layerId !== undefined) {
        // A layer thread's card lives on its layer's summary card, which only
        // the Layers view draws: go there, and to that layer.
        pickPanel('layers')
        setSourcePick('steps')
        const target = resolvedLayers.findIndex((l) => l.id === item.layerId)
        if (target !== -1 && layerKey(resolvedLayers[target]!) !== activeLayerKey) goLayer(target)
      } else if (item.path) {
        holdOpenRef.current = item.path
        // A thread on a file this commit did not touch is read on the Files tab.
        if (inCommits && !activeCommitFiles!.some((f) => f.path === item.path)) pickPanel('files')
        const anchor = review?.threads.find((t) => t.id === item.threadId)?.anchor
        enterLayerFor(item.path, anchor?.kind === 'hunk' ? anchor.hunkId : undefined)
        revealFile(item.path)
        setCollapsed((prev) => {
          if (!prev.has(item.path!)) return prev
          const next = new Set(prev)
          next.delete(item.path!)
          return next
        })
      } else {
        // A changeset thread lives in the changeset strip, which a layer does
        // not draw: in layers it is the Overview or, with no Overview
        // to go to, the flat pane on the Files tab.
        if (inLayers && !onOverview) {
          if (hasOverview) goOverview()
          else pickPanel('files')
        }
        setRevealThreadId(item.threadId)
        setRevealNotesTick((t) => t + 1)
      }
      // The expanded body renders whenever React commits, so one frame is a race.
      // Retry across frames until the card exists, bounded so a deleted thread
      // can't spin.
      const seek = (attempts: number) => {
        holdOpenRef.current = null
        const node = document.querySelector(`[data-thread-id="${item.threadId}"]`)
        if (node) {
          // Top, not centre: the thread you picked is the thing to read, and what
          // follows it — the rest of the conversation, the diff under it — is what
          // you read next. Centring pushes half of that below the fold. The card's
          // scroll-margin-top clears the pane bar and the file header (styles.css).
          glideTo(node, flashLanding)
          return
        }
        if (attempts > 0) requestAnimationFrame(() => seek(attempts - 1))
      }
      requestAnimationFrame(() => seek(30))
    },
    [
      revealFile,
      enterLayerFor,
      resolvedLayers,
      activeLayerKey,
      goLayer,
      inLayers,
      onOverview,
      hasOverview,
      goOverview,
      inCommits,
      activeCommitFiles,
      activeCommit?.sha,
      goCommit,
      review?.threads,
      pickPanel,
      explore,
    ],
  )
  /** The rail's row, as `openThread` wants it. */
  const threadTarget = useCallback(
    (item: ThreadItem, gone = false) => ({
      threadId: item.thread.id,
      path: item.path,
      ...(item.thread.anchor.kind === 'layer' ? { layerId: item.thread.anchor.layerId } : {}),
      ...(item.thread.anchor.kind === 'commit' ? { commitSha: item.thread.anchor.sha } : {}),
      ...(gone ? { gone } : {}),
    }),
    [],
  )

  // A notification click knows only the thread id — recover the pane target the
  // way the rail would have: active threads scroll to their card, departed ones
  // to the past section.
  const openThreadById = useCallback(
    (threadId: string) => {
      const item = items.find((i) => i.thread.id === threadId)
      if (item) {
        openThread(threadTarget(item))
        return
      }
      const past = pastItems.find((i) => i.thread.id === threadId)
      if (past) openThread(threadTarget(past, true))
    },
    [items, pastItems, openThread, threadTarget],
  )

  const banner = useAgentNotifications({
    threads: review?.threads,
    title: review?.title,
    onOpenThread: openThreadById,
  })

  const prevRef = useRef<Changeset | null>(null)
  const delta = useMemo(() => {
    if (!data) return EMPTY_DELTA
    const prev = prevRef.current
    if (prev && prev.version === data.version) return EMPTY_DELTA
    return computeDelta(prev, data, expandMarks(loadViewed(storageKey(data)), prev?.files ?? []))
  }, [data])
  // Advance the "previous version" pointer AFTER commit, not inside the memo — a
  // render-phase mutation is dropped by StrictMode's double invoke and is unsafe
  // under concurrent React.
  useEffect(() => {
    if (data) prevRef.current = data
  }, [data])

  useEffect(() => {
    if (!data || delta.changedViewedHunkIds.size === 0) return
    setMovedPaths((prev) => {
      const next = new Set(prev)
      for (const file of data.files) {
        if (file.hunks.some((h) => delta.changedViewedHunkIds.has(h.id))) next.add(file.path)
      }
      return next.size === prev.size ? prev : next
    })
  }, [data, delta])

  const hunkOrder = useMemo(
    () => paneOrder.flatMap((file) => file.hunks.map((hunk) => ({ id: hunk.id, path: file.path }))),
    [paneOrder],
  )

  // A live update can delete the selected hunk out from under us.
  useEffect(() => {
    if (selectedId && !hunkOrder.some((h) => h.id === selectedId)) setSelectedId(null)
  }, [hunkOrder, selectedId])

  const selectedPath = hunkOrder.find((h) => h.id === selectedId)?.path ?? focusPath

  const moveSelection = useCallback(
    (step: 'next-hunk' | 'prev-hunk' | 'next-file' | 'prev-file') => {
      if (hunkOrder.length === 0) return
      const index = hunkOrder.findIndex((h) => h.id === selectedId)
      let target = 0
      if (index !== -1) {
        if (step === 'next-hunk') target = Math.min(index + 1, hunkOrder.length - 1)
        else if (step === 'prev-hunk') target = Math.max(index - 1, 0)
        else if (step === 'next-file') {
          const path = hunkOrder[index]!.path
          const next = hunkOrder.findIndex((h, i) => i > index && h.path !== path)
          target = next === -1 ? index : next
        } else {
          const path = hunkOrder[index]!.path
          const prevFile = [...hunkOrder.slice(0, index)].reverse().find((h) => h.path !== path)
          target = prevFile ? hunkOrder.findIndex((h) => h.path === prevFile.path) : index
        }
      }
      const { id, path } = hunkOrder[target]!
      setSelectedId(id)
      setFocusPath(null)
      revealFile(path)
      requestAnimationFrame(() => {
        document
          .querySelector(`[data-hunk-id="${id}"]`)
          // On a phone the hunk starts at the top: there is no room to centre
          // it with context around, and its head is what says where you are.
          ?.scrollIntoView({ behavior: 'instant', block: phone ? 'start' : 'center' })
      })
    },
    [hunkOrder, selectedId, revealFile, phone],
  )

  // biome-ignore lint/correctness/useExhaustiveDependencies: rebinding on hunkOrder is wanted
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return
      if (explorerOpen.current) return
      const action = actionForKey(e.key, e.shiftKey)
      if (!action) return
      e.preventDefault()
      if (action === 'toggle-viewed') {
        if (selectedPath) toggleViewedHere(selectedPath)
      } else if (action === 'comment') {
        if (selectedId) setComposeHunkId(selectedId)
      } else if (action === 'toggle-view-mode') {
        setViewMode((m) => (m === 'unified' ? 'split' : 'unified'))
      } else if (action === 'toggle-nav') {
        toggleNav()
      } else if (action === 'toggle-agents') {
        if (agentsPanel === null) openAgents()
        else setAgentsPanel(null)
      } else if (action === 'toggle-focus') {
        setFocusMode((on) => !on)
      } else if (action === 'focus-search') {
        // The box lives on the rail's Files tab — summon both, so `/` works with
        // the rail collapsed or the Threads tab up. The tick lets Nav focus its
        // own input after the same commit that reveals it; a display:none input
        // swallows focus(), so focusing from here would be a race.
        pickPanel('files')
        setNavHidden(false)
        setSearchFocusTick((t) => t + 1)
      } else if (action === 'next-unreviewed') {
        nextUnreviewed()
      } else if (action === 'shortcuts') {
        setShortcutsOpen((v) => !v)
      } else if (action === 'toggle-fold') {
        if (selectedPath) toggleCollapsed(selectedPath)
      } else if (action === 'hide-reviewed') {
        filter.setHideReviewed(!filter.hideReviewed)
      } else if ((action === 'next-layer' || action === 'prev-layer') && commitSource) {
        const to = stepCommit(action === 'next-layer' ? 1 : -1)
        if (to) goCommit(to.sha, to.layer)
      } else if (action === 'next-layer' || action === 'prev-layer') {
        if (!inLayers) return
        const to = stepLayer(
          shownLayers,
          activeIndex,
          action === 'next-layer' ? 1 : -1,
          layerEmptied,
        )
        // `[` off the front of the outline lands on the Overview, when there is one.
        if (to !== null) goLayer(to)
        else if (action === 'prev-layer' && hasOverview && !onOverview) goOverview()
      } else if (action === 'next-decision') {
        // Walk the layer's decisions: open the next card and land on the first
        // place it names. A decision with no place in the diff opens at the
        // top of the pane instead.
        const list = paneLayerActive?.decisions
        if (!list || list.length === 0) return
        const next = openDecision === null ? 0 : (openDecision + 1) % list.length
        setOpenDecision(next)
        const first = list[next]!.places.find((p) => p.hunkId)
        if (first) jumpTo(first.at.path, first.at.line ?? null)
        else document.querySelector<HTMLElement>('.reading-pane')?.scrollTo({ top: 0 })
      } else {
        moveSelection(action)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    moveSelection,
    selectedId,
    selectedPath,
    toggleViewedHere,
    hunkOrder,
    toggleNav,
    pr,
    agentsPanel,
    openAgents,
    nextUnreviewed,
    toggleCollapsed,
    filter.hideReviewed,
    filter.setHideReviewed,
    inLayers,
    shownLayers,
    activeIndex,
    layerEmptied,
    goLayer,
    goOverview,
    guide,
    onOverview,
    paneLayerActive,
    openDecision,
    jumpTo,
    commitSource,
    commitIndex,
    commitList,
    goCommit,
  ])

  // ---------- what the pane and the bar say about the active layer ----------
  const layerCount = resolvedLayers.filter((l) => !l.derived).length
  const realCommits = useMemo(() => commitList.filter((c) => c.sha !== UNCOMMITTED), [commitList])
  const commitView: LayerView | undefined = useMemo(() => {
    if (!commitSource || !activeCommit) return undefined
    const files = activeCommitFiles ?? EMPTY_FILES
    const pending = activeCommit.sha === UNCOMMITTED
    const number = realCommits.indexOf(activeCommit) + 1
    if (activeCommitLayer) {
      const sha = activeCommit.sha
      return {
        ...buildLayerView(activeCommitLayer, {
          resolved: commitLayersResolved,
          hunkLayers: commitHunkLayers,
          onGoLayer: (index) => {
            const layer = commitLayersResolved[index]
            if (layer) goCommit(sha, layerKey(layer))
          },
          count: commitLayersResolved.filter((l) => !l.derived).length,
          kickerPrefix: pending
            ? 'Not committed yet · '
            : `Commit ${number} of ${realCommits.length} · ${activeCommit.subject} · `,
          derivedSummary: 'Lines of this commit that no layer of it claims.',
          openDecision,
          onOpenDecision: setOpenDecision,
          onJump: jumpTo,
          knownPaths: files.map((f) => f.path),
          layerList,
          onPickList: setLayerList,
          layerScope,
          onPickScope: setLayerScope,
        }),
        ...(pending ? {} : { commit: { sha } }),
      }
    }
    const who = [
      activeCommit.short,
      activeCommit.author,
      activeCommit.at && timeAgo(activeCommit.at),
    ]
      .filter(Boolean)
      .join(' · ')
    return {
      id: null,
      ...(pending ? {} : { commit: { sha: activeCommit.sha } }),
      kicker: pending ? 'Not committed yet' : `Commit ${number} of ${realCommits.length} · ${who}`,
      title: activeCommit.subject,
      mechanical: false,
      ...(pending
        ? { summary: 'Edits in the working tree that no commit holds yet.' }
        : activeCommit.body
          ? { summary: activeCommit.body }
          : {}),
      missing: [],
      listed: files.length,
      hidden: 0,
      ...(activeCommitFiles === undefined ? { loading: true } : {}),
      onJump: jumpTo,
      notes: new Map(),
      knownPaths: files.map((f) => f.path),
    }
  }, [
    commitSource,
    activeCommit,
    realCommits,
    activeCommitFiles,
    jumpTo,
    activeCommitLayer,
    commitLayersResolved,
    commitHunkLayers,
    goCommit,
    openDecision,
    layerList,
    setLayerList,
    layerScope,
    setLayerScope,
  ])
  const commitBar = useMemo(() => {
    if (!commitSource || !activeCommit) return undefined
    const p = commitProgress(activeCommitFiles ?? EMPTY_FILES, viewed)
    const pending = activeCommit.sha === UNCOMMITTED
    const left =
      activeCommitFiles === undefined
        ? 'reading…'
        : p.files === 0
          ? 'nothing here'
          : p.doneFiles === p.files
            ? 'read'
            : `${p.files - p.doneFiles} left`
    const to = (dir: 1 | -1) => {
      const t = stepCommit(dir)
      return t ? { title: t.title, onGo: () => goCommit(t.sha, t.layer) } : null
    }
    return {
      text: `${pending ? 'uncommitted' : `commit ${realCommits.indexOf(activeCommit) + 1} / ${realCommits.length}`} · ${p.files} ${p.files === 1 ? 'file' : 'files'} · ${left}`,
      title: `${p.doneFiles} of ${p.files} files in this commit marked reviewed`,
      progress: p.marks === 0 ? 0 : p.doneMarks / p.marks,
      stats: activeCommit.stats,
      prev: to(-1),
      next: to(1),
      noun: 'commit',
    }
  }, [commitSource, activeCommit, activeCommitFiles, viewed, realCommits, goCommit, stepCommit])

  const layerView: LayerView | undefined = useMemo(
    () =>
      paneLayerActive
        ? buildLayerView(paneLayerActive, {
            resolved: resolvedLayers,
            hunkLayers,
            onGoLayer: goLayer,
            count: layerCount,
            openDecision,
            onOpenDecision: setOpenDecision,
            onJump: jumpTo,
            knownPaths: allFiles.map((f) => f.path),
            layerList,
            onPickList: setLayerList,
            layerScope,
            onPickScope: setLayerScope,
          })
        : undefined,
    [
      paneLayerActive,
      layerCount,
      jumpTo,
      allFiles,
      openDecision,
      layerList,
      setLayerList,
      hunkLayers,
      resolvedLayers,
      goLayer,
      layerScope,
      setLayerScope,
    ],
  )
  const paneLayer = useMemo(() => {
    const step = (dir: 1 | -1) => stepLayer(shownLayers, activeIndex, dir, layerEmptied)
    const to = (i: number | null) =>
      i === null ? null : { title: resolvedLayers[i]!.title, onGo: () => goLayer(i) }
    if (inLayers && onOverview) {
      return {
        text: description ? 'overview · the description' : 'overview · the guide',
        title: description
          ? 'the author’s description of this change; ] enters the first layer'
          : 'the agent’s orientation to this change; ] enters the first layer',
        progress: null,
        prev: null,
        next: to(step(1)),
      }
    }
    const activeLayer = paneLayerActive
    if (!activeLayer) return undefined
    const p = layerProgress(activeLayer, viewed)
    const label = activeLayer.derived
      ? 'since your review'
      : `layer ${activeLayer.number} / ${layerCount}`
    const left =
      p.files === 0
        ? 'nothing here'
        : p.doneFiles === p.files
          ? 'read'
          : `${p.files - p.doneFiles} left`
    const prev = step(-1)
    return {
      text: `${label} · ${p.files} ${p.files === 1 ? 'file' : 'files'} · ${left}`,
      title: `${p.doneFiles} of ${p.files} files in this layer marked reviewed`,
      progress: p.marks === 0 ? 0 : p.doneMarks / p.marks,
      stats: layerLineStats(activeLayer),
      prev: prev !== null ? to(prev) : hasOverview ? { title: 'Overview', onGo: goOverview } : null,
      next: to(step(1)),
    }
  }, [
    inLayers,
    onOverview,
    paneLayerActive,
    viewed,
    resolvedLayers,
    shownLayers,
    activeIndex,
    layerEmptied,
    layerCount,
    goLayer,
    goOverview,
    description,
    hasOverview,
  ])
  // Nobody attached wins: a request parked for a poll nobody is running is not
  // "outlining", and the honest thing to offer is Invite.
  const layersEmptyState: LayersEmptyState =
    presence === 'waiting' ? 'noagent' : (layersRequest ?? 'quiet')

  // On a phone the navigator is a sheet over the page: picking a step, a file,
  // a commit or a thread is going there, so the sheet steps aside. Switching
  // the sheet's own tabs or ticking files moves none of these, so it stays.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each of these changing is the trigger
  useEffect(() => {
    setPhoneNav(false)
  }, [activeLayerKey, focusPath, threadFocus, activeCommit?.sha])

  if (isLoading) {
    return (
      <div className="center-note">
        <LivingMark size={44} className="center-mark" />
        <div className="shimmer" />
        <div className="shimmer shimmer-short" />
        Reading the changeset…
      </div>
    )
  }
  if (error) {
    return (
      <div className="center-note center-note-error">
        <IconSprite />
        <Icon name="alert" size="lg" />
        <h2>Diffo couldn't read this changeset</h2>
        <p>{(error as Error).message}</p>
        <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
          Try again
        </button>
      </div>
    )
  }
  if (!data) return null
  // Composed only while the palette is up: it reads half the review.
  const paletteItems: PaletteItem[] = !paletteOpen
    ? []
    : [
        {
          id: 'a:finish',
          group: 'Actions',
          label: data.pr ? 'Submit review' : 'Finish review',
          run: () => setFinishOpen(true),
        },
        {
          id: 'a:next',
          group: 'Actions',
          label: 'Next unreviewed file',
          kbd: 'n',
          run: nextUnreviewed,
        },
        {
          id: 'a:layout',
          group: 'Actions',
          label: viewMode === 'unified' ? 'Split diff' : 'Unified diff',
          kbd: 'u',
          run: () => setViewMode(viewMode === 'unified' ? 'split' : 'unified'),
        },
        {
          id: 'a:focus',
          group: 'Actions',
          label: focusMode ? 'Leave focus' : 'Focus: just the page',
          kbd: 'z',
          run: () => setFocusMode(!focusMode),
        },
        {
          id: 'a:plan',
          group: 'Actions',
          label: `${navHidden ? 'Show' : 'Hide'} the sidebar`,
          kbd: 'b',
          run: toggleNav,
        },
        {
          id: 'a:reviewed',
          group: 'Actions',
          label: `${filter.hideReviewed ? 'Show' : 'Hide'} reviewed files`,
          kbd: 'h',
          run: () => filter.setHideReviewed(!filter.hideReviewed),
        },
        {
          id: 'a:invite',
          group: 'Actions',
          label: 'Invite your agent',
          run: () => setInviteOpen(true),
        },
        {
          id: 'a:reviewer',
          group: 'Actions',
          label: 'Add a reviewer agent',
          run: () => setAddReviewers({}),
        },
        ...(['light', 'dark', 'system'] as const).map((t) => ({
          id: `a:theme:${t}`,
          group: 'Actions' as const,
          label: `Theme: ${t}`,
          run: () => setTheme(t),
        })),
        {
          id: 'a:explore',
          group: 'Actions',
          label: 'Open the file explorer',
          kbd: '⌘⇧E',
          run: () => {
            noteOpen('palette')
            setExplorer((e) => e ?? lastExplorer.current)
          },
        },
        {
          id: 'a:shortcuts',
          group: 'Actions',
          label: 'Keyboard shortcuts',
          kbd: '?',
          run: () => setShortcutsOpen(true),
        },
        ...(layerMode
          ? shownLayers.map((layer, index) => ({
              id: `l:${layer.id ?? index}`,
              group: 'Layers' as const,
              label: layer.number === null ? layer.title : `${layer.number}. ${layer.title}`,
              hint: `${layer.files.length} ${layer.files.length === 1 ? 'file' : 'files'}`,
              run: () => {
                pickPanel('layers')
                setSourcePick('steps')
                goLayer(index)
              },
            }))
          : []),
        ...[...items, ...pastItems].map((item) => ({
          id: `t:${item.thread.id}`,
          group: 'Threads' as const,
          label: item.question,
          ...(item.path ? { hint: item.path } : {}),
          run: () => openThread(threadTarget(item, item.gone === true)),
        })),
        ...allFiles.map((file) => {
          const cut = file.path.lastIndexOf('/')
          return {
            id: `f:${file.path}`,
            group: 'Files' as const,
            label: file.path.slice(cut + 1),
            ...(cut === -1 ? {} : { hint: file.path.slice(0, cut) }),
            run: () => pickFile(file.path),
          }
        }),
        ...repoItems,
      ]
  const layerSwitch = commitsOffered ? (
    <LayerSource
      source={layerSource}
      onPick={setSourcePick}
      stepCount={layerMode ? layerCount : null}
      commitCount={realCommits.length}
    />
  ) : null
  const paneControls: PaneControls = {
    barElsewhere: true,
    layer: commitSource ? commitBar : paneLayer,
    navHidden,
    onToggleNav: toggleNav,
    left: fileProgress.total - fileProgress.viewed,
    total: fileProgress.total,
    hunksRead: progress.viewed,
    hunksTotal: progress.total,
    hunkAt: selectedId ? hunkOrder.findIndex((h) => h.id === selectedId) + 1 : 0,
    hunkCount: hunkOrder.length,
    query: filter.query,
    onClearQuery: () => filter.setQuery(''),
    hiddenQuery: inLayers || inCommits ? 0 : filter.hiddenQuery,
    hideReviewed: filter.hideReviewed,
    onHideReviewed: filter.setHideReviewed,
    hideTests: filter.hideTests,
    onHideTests: filter.setHideTests,
    testCount: filter.testCount,
    onlyChanged: filter.onlyChanged,
    onOnlyChanged: filter.setOnlyChanged,
    changedCount: filter.changedCount,
    // In layer mode the pane is the layer, and only Hide tests reaches
    // it — so the foot of the pane counts that layer's hidden tests
    // and nothing the flat list would have hidden.
    hiddenTests: inCommits ? 0 : inLayers ? (paneLayerActive?.hidden ?? 0) : filter.hiddenTests,
    hiddenReviewed: inLayers || inCommits ? 0 : filter.hiddenReviewed,
    hiddenUnchanged: inLayers || inCommits ? 0 : filter.hiddenUnchanged,
    pinned: filter.pinned,
    onSweep: filter.unpin,
    onShowAll: filter.showAll,
    scopeLeft: filter.scope.left,
    scopeTotal: filter.scope.total,
    excludedTests: filter.scope.excludedTests,
    excludedUnchanged: filter.scope.excludedUnchanged,
    onIncludeExcluded: () => {
      if (filter.scope.excludedTests > 0) filter.setHideTests(false)
      if (filter.scope.excludedUnchanged > 0) setOnlyChanged(false)
    },
    onFinish: () => setFinishOpen(true),
    stats: data.stats,
    unsent: openComments,
    viewMode: shownMode,
    onSetViewMode: setViewMode,
    allCollapsed: collapsed.size >= data.files.length && data.files.length > 0,
    onToggleCollapseAll: () =>
      setCollapsed((prev) =>
        prev.size >= data.files.length ? new Set() : new Set(data.files.map((f) => f.path)),
      ),
  }
  // The phone's header says where you are in words: the step and its title,
  // the commit, or the changeset itself.
  const phoneWhere = (() => {
    // What is under review, by the name the agent gave it (the tab's title),
    // the pull request's, or the branch's last segment: never the repo's
    // folder, which on a worktree is a generated name.
    const name =
      data.pr?.title ??
      review?.title ??
      data.repo.branch?.slice(data.repo.branch.lastIndexOf('/') + 1) ??
      'Working tree'
    const n = data.files.length
    const size = `${n} ${n === 1 ? 'file' : 'files'} · +${data.stats.additions.toLocaleString('en-US')} −${data.stats.deletions.toLocaleString('en-US')}`
    if (commitSource && activeCommit) {
      return { kicker: commitBar?.text.split(' · ')[0] ?? 'Commit', title: activeCommit.subject }
    }
    if (inLayers && onOverview) return { kicker: 'Overview', title: name }
    if (inLayers && paneLayerActive) {
      return {
        kicker: paneLayerActive.derived
          ? 'Since your review'
          : `Step ${paneLayerActive.number} of ${layerCount}`,
        title: paneLayerActive.title,
      }
    }
    return { kicker: size, title: name }
  })()
  // The phone's progress, a hairline under its header: the layer's when
  // reading one, the changeset's hunks otherwise.
  const phoneProgress = (() => {
    const layer = paneControls.layer
    if (layer) return layer.progress
    const { hunksRead, hunksTotal, left, total } = paneControls
    if (hunksTotal !== undefined && hunksRead !== undefined && hunksTotal > 0) {
      return hunksRead / hunksTotal
    }
    return total === 0 ? 0 : (total - left) / total
  })()
  const railShut = phone ? !phoneNav : navHidden || focusMode
  const mapData: MapData = {
    files: allFiles,
    viewed,
    selectedPath,
    changed: sinceLastReview.changed,
    threads: fileThreads,
    attention: fileAttention,
    layers: resolvedLayers,
    color: mapColor,
    onColor: setMapColor,
    size: mapSize,
    onSize: setMapSize,
    onPickFile: (path) => {
      setMapOpen(null)
      pickFile(path)
    },
    onPickStep: (index) => {
      setMapOpen(null)
      setPanel('layers')
      goLayer(index)
    },
    onOpen: (color) => setMapOpen({ color }),
  }
  return (
    <ReviewContexts pr={pr} reviewers={reviewers} focus={threadFocus} phone={phone} map={mapData}>
      <div className={`layout${phone ? ' layout-phone' : ''}`}>
        <Header
          starAsk={starAsk}
          bar={<ControlsBar controls={paneControls} docked="progress" />}
          view={<ControlsBar controls={paneControls} docked="view" />}
          {...(phone
            ? {
                phone: {
                  ...phoneWhere,
                  progress: phoneProgress,
                  view: (close: () => void) => (
                    <ViewMenuItems
                      close={close}
                      layouts={false}
                      layer={paneControls.layer !== undefined}
                      done={paneControls.total - paneControls.left}
                      hideReviewed={paneControls.hideReviewed}
                      onHideReviewed={paneControls.onHideReviewed}
                      hideTests={paneControls.hideTests}
                      onHideTests={paneControls.onHideTests}
                      testCount={paneControls.testCount}
                      onlyChanged={paneControls.onlyChanged}
                      onOnlyChanged={paneControls.onOnlyChanged}
                      changedCount={paneControls.changedCount}
                      viewMode={paneControls.viewMode}
                      onSetViewMode={paneControls.onSetViewMode}
                      allCollapsed={paneControls.allCollapsed}
                      onToggleCollapseAll={paneControls.onToggleCollapseAll}
                    />
                  ),
                },
              }
            : {})}
          nav={
            phone
              ? { hidden: !phoneNav, onToggle: () => setPhoneNav((open) => !open) }
              : {
                  hidden: navHidden || focusMode,
                  onToggle: () => {
                    if (focusMode) setFocusMode(false)
                    else toggleNav()
                  },
                }
          }
          changeset={data}
          agent={{
            presence,
            reason: presenceReason,
            since: presenceSince,
            listening: agentListening,
            activity,
            onInvite: () => setInviteOpen(true),
            onAddReviewer: () => setAddReviewers({}),
            onShowReviewer: (name?: string) => openAgents(name),
            reviewersPanel: {
              open: agentsPanel !== null,
              onToggle: () => (agentsPanel === null ? openAgents() : setAgentsPanel(null)),
            },
            ...(review?.reviewerSuggested ? { reviewerSuggested: review.reviewerSuggested } : {}),
            batch: batchForBadge,
            suggestion:
              !layerMode &&
              layersRequest === null &&
              !commitAsking &&
              review?.layersSuggested &&
              !review.layersSuggested.answered
                ? {
                    reason: review.layersSuggested.reason,
                    // The chip asks by the preset the agent named, unless the
                    // reviewer has a default of their own.
                    onOutline: () =>
                      requestLayers(
                        suggestedLayers && presetDefault(presetsPref.settings) === AGENT_PICKS
                          ? { preset: suggestedLayers.preset.id }
                          : {},
                      ),
                  }
                : undefined,
            monitorOpen,
            onOpenMonitor: setMonitorOpen,
            monitorPanel: (
              <Monitor
                stillTo={batch.stillTo}
                back={batch.back}
                onOpen={(item) => {
                  setMonitorOpen(false)
                  openThread(threadTarget(item))
                }}
                onClose={() => setMonitorOpen(false)}
              />
            ),
          }}
          review={{
            openComments,
            publicDrafts,
            onFinishReview: () => setFinishOpen(true),
            onOpenPalette: () => setPaletteOpen(true),
            onOpenExplorer: () => toggleExplorer('header'),
          }}
          settings={{
            critter,
            // The callout says where auto layers went: the gear opens on them.
            onOpen: () => openSettings(autoLayersOffNote ? 'layering' : 'appearance'),
            ...(autoLayersOffNote
              ? {
                  hint: {
                    text: 'Auto layers are off for new reviews. Turn them back on in Settings, under Layer a new review.',
                    onDismiss: () => setAutoLayersOffNote(false),
                  },
                }
              : {}),
          }}
        />
        <div
          ref={bodyRef}
          className={`body${railShut ? ' nav-hidden' : ''}${railDragging ? ' rail-dragging' : ''}`}
          style={{ '--rail-w': `${railWidthRef.current}px` } as CSSProperties}
        >
          {phone && (phoneNav || agentsPanel !== null) && (
            <button
              type="button"
              className="phone-scrim"
              aria-label={phoneNav ? 'Close the navigator' : 'Close reviewer agents'}
              onClick={() => {
                setPhoneNav(false)
                setAgentsPanel(null)
              }}
            />
          )}
          {!phone && (navHidden || focusMode) && inLayers && (
            <PlanStrip
              layers={inLayers ? shownLayers : EMPTY_LAYERS}
              activeIndex={onOverview ? -1 : activeIndex}
              onPick={goLayer}
            />
          )}
          <LeftPanel
            view={panel}
            onSetView={pickPanel}
            fileCount={data.files.length}
            layerCount={layerMode ? layerCount : null}
            layersSuggested={
              review?.layersSuggested !== undefined && !review.layersSuggested.answered
            }
            threadCount={liveThreads}
            settledCount={settledThreads}
            wantsYou={wantsYou}
            threads={
              <ThreadRail
                items={items}
                pastItems={pastItems}
                pr={pr !== null}
                selectedThreadId={openThreadId}
                totalThreads={review?.threads.length ?? 0}
                onOpen={(item) => openThread(threadTarget(item, item.gone === true))}
                onResolve={reviewActions.resolve}
                onReopen={reviewActions.reopen}
                onDelete={reviewActions.remove}
                onClearAll={() => setClearOpen(true)}
              />
            }
            layers={
              <>
                {/* With layers up, the switch rides in their head row, and in
                    the commits' head row; on its own it is the row above the
                    offer. */}
                {layerSwitch && layerSource === 'steps' && !layerMode && layerSwitch}
                {layerSource === 'commits' ? (
                  <CommitRail
                    commits={commitList}
                    filesBySha={commitDiffs}
                    activeSha={activeCommit?.sha ?? null}
                    onPick={goCommit}
                    viewed={viewed}
                    threadsBySha={commitThreadsByPath}
                    messageThreads={partition.byCommit}
                    loading={commitsQuery.isLoading}
                    error={commitsQuery.error ? (commitsQuery.error as Error).message : undefined}
                    selectedPath={selectedPath}
                    onPickFile={pickFile}
                    onToggleFileViewed={toggleFileViewed}
                    onMarkCommitFiles={markCommitFiles}
                    onClearCommitFiles={clearCommitFiles}
                    layersBySha={commitLayersBySha}
                    layeredShas={layeredShas}
                    commitLayersRequest={commitLayersRequest}
                    onLayerCommit={
                      layersRequest === 'queued' || layersRequest === 'outlining' || commitAsking
                        ? undefined
                        : layerCommit
                    }
                    onLayerAll={
                      layersRequest === 'queued' || layersRequest === 'outlining' || commitAsking
                        ? undefined
                        : layerAllCommits
                    }
                    source={layerSwitch}
                    activeLayerKey={activeCommitLayer ? layerKey(activeCommitLayer) : null}
                    onPickLayer={goCommit}
                    onToggleLayerFileViewed={toggleCommitLayerFile}
                    onMarkLayerFiles={(paths, layer) => markCommitLayerFiles(paths, layer, true)}
                    onClearLayerFiles={(paths, layer) => markCommitLayerFiles(paths, layer, false)}
                  />
                ) : layerMode ? (
                  <LayerRail
                    layers={shownLayers}
                    activeIndex={activeIndex}
                    onPick={goLayer}
                    viewed={viewed}
                    guide={guide}
                    description={description}
                    overviewActive={onOverview}
                    onOpenGuide={hasOverview ? goOverview : undefined}
                    threads={fileThreads}
                    attention={fileAttention}
                    changed={sinceLastReview.changed}
                    selectedPath={selectedPath}
                    onPickFile={pickFile}
                    onToggleFileViewed={toggleLayerFile}
                    onMarkFiles={(paths, layer) => markLayerFiles(paths, layer, true)}
                    onClearFiles={(paths, layer) => markLayerFiles(paths, layer, false)}
                    onAskFile={(path) => {
                      revealFile(path)
                      setComposeFilePath(path)
                    }}
                    onRefresh={
                      agentAttached && !commitAsking ? () => requestLayers(standingAsk) : undefined
                    }
                    onRemove={() => void reviewApi.removeLayers().catch(() => {})}
                    request={agentAttached ? layersRequest : null}
                    draft={review?.layers?.draft === true}
                    preset={presetChip}
                    presets={layerPresets}
                    note={layersNote}
                    sharedBy={review?.layers?.shared?.by}
                    onAsk={agentAttached && !commitAsking ? requestLayers : undefined}
                    onOpenPresets={() => openSettings('presets')}
                    source={layerSwitch}
                  />
                ) : (
                  <LayersEmpty
                    state={layersEmptyState}
                    atOpenOff={
                      presetsPref.loaded && layersAtOpen(presetsPref.settings) === 'request'
                    }
                    {...(layersSkipped !== undefined ? { skipped: layersSkipped } : {})}
                    {...(commitAsking
                      ? {
                          waitingOn:
                            'The agent is layering commits. Ask for the steps once those layers are in.',
                        }
                      : { onOutline: (ask?: LayersAskInput) => requestLayers(ask) })}
                    onInvite={() => setInviteOpen(true)}
                    presets={layerPresets}
                    defaultPreset={presetDefault(presetsPref.settings)}
                    onManagePresets={() => openSettings('presets')}
                    suggested={suggestedLayers}
                  />
                )}
              </>
            }
            files={
              <Nav
                files={allFiles}
                viewed={viewed}
                selectedPath={selectedPath}
                onPickFile={pickFile}
                onToggleFileViewed={toggleFileViewed}
                onMarkFiles={markFilesViewed}
                onClearFiles={clearFilesViewed}
                parts={splitFileSteps}
                onAskFile={(path) => {
                  // The composer renders inside the file body, so the file must be in
                  // the rendering window first.
                  revealFile(path)
                  setComposeFilePath(path)
                }}
                threads={fileThreads}
                attention={fileAttention}
                changed={sinceLastReview.changed}
                query={filter.query}
                onQuery={filter.setQuery}
                focusTick={searchFocusTick}
                hideReviewed={filter.hideReviewed}
                onHideReviewed={filter.setHideReviewed}
                hideTests={filter.hideTests}
                onHideTests={filter.setHideTests}
                onlyChanged={onlyChanged}
                onOnlyChanged={setOnlyChanged}
              />
            }
          />
          {/* biome-ignore lint/a11y/useSemanticElements: a splitter is role=separator with aria-valuenow; an hr element cannot be one */}
          <div
            className="rail-resize"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize file list"
            aria-valuemin={RAIL_MIN}
            aria-valuemax={RAIL_MAX}
            aria-valuenow={railWidth}
            tabIndex={0}
            data-tip="Drag to resize · double-click (or Home) to reset"
            onPointerDown={beginRailResize}
            onDoubleClick={resetRailWidth}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') {
                e.preventDefault()
                commitRailWidth(railWidthRef.current - 16)
              } else if (e.key === 'ArrowRight') {
                e.preventDefault()
                commitRailWidth(railWidthRef.current + 16)
              } else if (e.key === 'Home' || e.key === 'Enter') {
                e.preventDefault()
                resetRailWidth()
              }
            }}
          />
          <ReadingPane
            {...(panel === 'layers' && layerSource !== 'commits' && !layerMode && layering
              ? {
                  cover: (
                    <LayeringOverview
                      files={data.files}
                      bare={briefCover}
                      state={layersRequest === 'queued' ? 'queued' : 'outlining'}
                      onStartFiles={() => pickPanel('files')}
                      onAskAgain={() => requestLayers(standingAsk)}
                      onStop={() => void reviewApi.removeLayers().catch(() => {})}
                      {...(presetsPref.loaded &&
                      layersFromOpen &&
                      layersAtOpen(presetsPref.settings) !== 'request'
                        ? {
                            // Off for new reviews. This one's layers are
                            // already being written and still land, on the
                            // Layers tab, while the files are up.
                            onTurnOff: () => {
                              void presetsPref.save(
                                { ...presetsPref.settings, atOpen: 'request' },
                                { atOpenFrom: 'waiting' },
                              )
                              pickPanel('files')
                              setAutoLayersOffNote(true)
                            },
                          }
                        : {})}
                    />
                  ),
                }
              : {})}
            files={visibleFiles}
            delta={delta}
            landed={landedNotice}
            sinceReview={sinceLastReview.changedHunkIds}
            hasMore={visibleCount < paneOrder.length}
            bigChangeset={bigChangeset}
            onLoadMore={loadMoreFiles}
            layer={commitSource ? commitView : layerView}
            overview={(!inCommits && inLayers && onOverview) || briefCover}
            {...(pr
              ? {
                  prOverview: {
                    // The brief is on its way while the agent reads the change
                    // for it: between its open and its first poll, and while
                    // it writes the layers the brief goes out ahead of.
                    pending: agentAttached && (presenceReason === 'arriving' || layering),
                    ...(inLayers && onOverview
                      ? {
                          start: {
                            label: shownLayers.some((l) => l.kind === 'background')
                              ? 'Read key changes'
                              : 'Start reading',
                            onRead: () => goLayer(startingLayer(shownLayers, viewed)),
                            onFiles: () => pickPanel('files'),
                            files: data.files.length,
                          },
                        }
                      : {}),
                  },
                }
              : {})}
            {...(phone && inLayers && onOverview
              ? {
                  outline: (
                    <PhoneOutline
                      steps={shownLayers.map((l) => {
                        const p = layerProgress(l, viewed)
                        return {
                          number: l.number,
                          title: l.title,
                          files: p.files,
                          done: p.doneFiles,
                        }
                      })}
                      onPick={goLayer}
                    />
                  ),
                }
              : {})}
            controls={paneControls}
            viewed={viewed}
            onToggleFileViewed={toggleViewedHere}
            onExploreFile={exploreFile}
            selectedId={selectedId}
            onSelect={setSelectedId}
            viewMode={shownMode}
            collapsed={collapsed}
            onToggleCollapsed={toggleCollapsed}
            comments={paneComments}
          />
          {agentsPanel && (
            <AgentsPanel
              key={agentsPanel.n}
              {...(agentsPanel.on !== undefined ? { focus: agentsPanel.on } : {})}
              threads={review?.threads ?? []}
              onAdd={() => setAddReviewers({})}
              onManage={() => openSettings('reviewers')}
              onOpenThread={openThreadById}
            />
          )}
        </div>
        {phone && paneControls.layer && <PhoneLayerBar layer={paneControls.layer} />}
        {mapOpen && (
          <Modal title="Changeset map" wide className="cmap-modal" onClose={() => setMapOpen(null)}>
            <ChangesetMap
              {...mapData}
              color={mapOpen.color ?? mapColor}
              onColor={(color) => {
                setMapOpen({})
                setMapColor(color)
              }}
            />
          </Modal>
        )}
        {finishOpen &&
          (data.pr ? (
            <SubmitReview
              coverage={coverage}
              presence={presence}
              onFinish={finishReview}
              onInvite={() => {
                setFinishOpen(false)
                setInviteOpen(true)
              }}
              onClose={closeFinish}
            />
          ) : (
            <FinishReview
              coverage={coverage}
              presence={presence}
              checkOff={checkOff}
              onResolve={settleThread}
              onReopen={pushBackThread}
              onFinish={finishReview}
              onInvite={() => {
                setFinishOpen(false)
                setInviteOpen(true)
              }}
              onClose={closeFinish}
            />
          ))}
        {clearOpen && (
          <ClearThreads
            total={review?.threads.length ?? 0}
            past={pastThreads.length}
            outdated={pastThreads.filter((t) => t.github?.outdated === true).length}
            onClear={clearThreads}
            onClose={() => setClearOpen(false)}
          />
        )}
        <AgentNotices
          notices={banner.notices}
          onOpen={banner.open}
          onDismiss={banner.dismiss}
          onClear={banner.clear}
          onOpenMonitor={() => setMonitorOpen(true)}
        />
        {telemetry.status && (
          <TelemetryNotice
            status={telemetry.status}
            onShown={telemetry.markShown}
            onAcknowledge={telemetry.acknowledge}
          />
        )}
        <ArtifactViewer />
        {shortcutsOpen && <Shortcuts onClose={() => setShortcutsOpen(false)} />}
        {paletteOpen && (
          <CommandPalette items={paletteItems} onClose={() => setPaletteOpen(false)} />
        )}
        {settingsOn && (
          <SettingsWindow
            section={settingsOn}
            onSection={setSettingsOn}
            onClose={() => setSettingsOn(null)}
            appearance={{ theme, onSetTheme: setTheme, critter, onSetCritter: setCritter }}
            voice={{ voice: voicePref.voice, onSave: voicePref.setVoice }}
            {...(telemetry.status
              ? { privacy: { status: telemetry.status, onSetEnabled: telemetry.setEnabled } }
              : {})}
            {...(presetsPref.loaded
              ? {
                  layering: {
                    atOpen: layersAtOpen(presetsPref.settings),
                    onSetAtOpen: (atOpen: LayersAtOpen) =>
                      void presetsPref.save(
                        { ...presetsPref.settings, atOpen },
                        { atOpenFrom: 'menu' },
                      ),
                  },
                }
              : {})}
            presets={{
              settings: presetsPref.settings,
              onSave: presetsPref.save,
              review: review
                ? {
                    ...(presetUse ? { inUse: presetUse.id } : {}),
                    agentAttached,
                    onUse: (id) => requestLayers({ preset: id }),
                  }
                : undefined,
            }}
            reviewers={{
              agentAttached: presence !== 'waiting',
              onAdd: (roles: readonly string[]) => {
                setSettingsOn(null)
                setAddReviewers({ roles })
              },
            }}
            onShowShortcuts={() => setShortcutsOpen(true)}
          />
        )}
        {addReviewers && (
          <InviteReviewer
            agentAttached={presence !== 'waiting'}
            {...(review?.reviewerSuggested ? { suggested: review.reviewerSuggested } : {})}
            {...(review?.reviewerSet ? { picked: review.reviewerSet } : {})}
            {...(addReviewers.roles !== undefined ? { preselect: addReviewers.roles } : {})}
            onManage={() => openSettings('reviewers')}
            onStarted={() => openAgents()}
            onClose={() => setAddReviewers(null)}
          />
        )}
        {inviteOpen && (
          <InviteAgent
            presence={presence}
            reason={presenceReason}
            onClose={() => setInviteOpen(false)}
          />
        )}
        <SymbolHoverLayer
          files={data?.files ?? EMPTY_FILES}
          onJump={jumpFromSymbol}
          onExplore={(t) => explore(t, t.definition ? 'definition' : 'usage')}
        />
        {explorer && (
          <Explorer
            files={data?.files ?? EMPTY_FILES}
            state={explorer}
            searching={fileSearch}
            onSearching={setFileSearch}
            onOpen={(t, how) => setExplorer((e) => openTarget(e, t, how))}
            onBack={() => setExplorer((e) => (e ? goBack(e) : e))}
            onForward={() => setExplorer((e) => (e ? goForward(e) : e))}
            onCloseTab={(key) => setExplorer((e) => (e ? closeTab(e, key) : e))}
            onClose={() => {
              setExplorer(null)
              setFileSearch(false)
            }}
            onOpenInDiff={jumpFromSymbol}
            comments={explorerComments}
          />
        )}
      </div>
    </ReviewContexts>
  )
}

/** What every thread card and rail row asks of the review, in one wrapper: the
 * pull request under review, when there is one, and the reviewer agents. */
function ReviewContexts({
  pr,
  reviewers,
  focus,
  phone,
  map,
  children,
}: {
  pr: PrInfo | null
  reviewers: Reviewers
  focus: { id: string; n: number } | null
  /** The phone layout is on: cards, composers and threads take their phone form. */
  phone: boolean
  /** What every ```changeset-map card in the review draws from. */
  map: MapData
  children: ReactNode
}) {
  return (
    <PrContext.Provider value={pr}>
      <ReviewersContext.Provider value={reviewers}>
        <ThreadFocusContext.Provider value={focus}>
          <PhoneContext.Provider value={phone}>
            <MapContext.Provider value={map}>{children}</MapContext.Provider>
          </PhoneContext.Provider>
        </ThreadFocusContext.Provider>
      </ReviewersContext.Provider>
    </PrContext.Provider>
  )
}

interface LayerViewInputs {
  resolved: readonly ResolvedLayer[]
  hunkLayers: ReadonlyMap<string, ResolvedLayer>
  onGoLayer: (index: number) => void
  count: number
  kickerPrefix?: string
  derivedSummary?: string
  openDecision: number | null
  onOpenDecision: (index: number | null) => void
  onJump: LayerView['onJump']
  knownPaths: string[]
  layerList: LayerListKind
  onPickList: (kind: LayerListKind) => void
  layerScope: LayerScopeKind
  onPickScope: (kind: LayerScopeKind) => void
}

function buildLayerView(activeLayer: ResolvedLayer, o: LayerViewInputs): LayerView {
  const notes = new Map<string, string>()
  for (const { file, note, hunks } of activeLayer.files) {
    if (note) notes.set(file.path, note)
    else if (activeLayer.kind === 'mechanical' && hunks.length > 0) {
      notes.set(file.path, `${hunks.length} ${hunks.length === 1 ? 'site' : 'sites'}`)
    }
  }
  // A file this layer holds part of: the pane shows the part and folds the
  // rest under the name of the step each hunk reads in.
  const parts = new Map<string, FilePart>()
  for (const entry of activeLayer.files) {
    if (!entry.partial) continue
    const shown = new Set(entry.hunks.map((h) => h.id))
    const elsewhere = new Map<string, ElsewhereStep>()
    for (const hunk of entry.file.hunks) {
      if (shown.has(hunk.id)) continue
      const where = o.hunkLayers.get(hunk.id)
      const index = where ? o.resolved.indexOf(where) : -1
      elsewhere.set(
        hunk.id,
        where && index !== -1
          ? { index, title: where.title, number: where.number }
          : { index: -1, title: 'another step', number: null },
      )
    }
    parts.set(entry.file.path, { shown, elsewhere })
  }
  // The layer's lines in each file, for the "lines" view: its highlight, or
  // every changed line of its hunks when it highlighted none (it owns them
  // all, so the file lights throughout rather than dim beside the others).
  const highlights = new Map<string, readonly LineRange[]>()
  if (activeLayer.files.some((e) => e.highlight)) {
    for (const { file, highlight, hunks } of activeLayer.files) {
      if (hunks.length > 0) highlights.set(file.path, highlight ?? changedLineSpans(hunks))
    }
  }
  const marks = new Map(
    activeLayer.files.filter(entryMarksLines).map((e) => [e.file.path, entryMarks(e)]),
  )
  // A pick that would show just what hunks shows is greyed: lines when the
  // agent highlighted nothing in this layer, files when no file here has
  // another layer's hunks to add.
  const scopeUnavailable: LayerScopeKind[] = [
    ...(highlights.size > 0 ? [] : (['highlights'] as const)),
    ...(parts.size > 0 ? [] : (['whole'] as const)),
  ]
  return {
    id: activeLayer.id,
    ...(parts.size > 0 ? { parts, onGoLayer: o.onGoLayer } : {}),
    ...(marks.size > 0 ? { marks } : {}),
    ...(activeLayer.decisions
      ? {
          decisions: activeLayer.decisions,
          openDecision: o.openDecision,
          onOpenDecision: o.onOpenDecision,
        }
      : {}),
    kicker: activeLayer.derived
      ? `${o.kickerPrefix ?? ''}Not in any layer`
      : `${o.kickerPrefix ?? ''}Layer ${activeLayer.number} of ${o.count}`,
    title: activeLayer.title,
    mechanical: activeLayer.kind === 'mechanical',
    background: activeLayer.kind === 'background',
    ...(activeLayer.derived
      ? {
          summary:
            o.derivedSummary ??
            'Files no layer lists, and lines no layer claims: touched after the layers were posted, or left out of them. The agent absorbs them by re-posting.',
        }
      : activeLayer.summary
        ? { summary: activeLayer.summary }
        : {}),
    missing: activeLayer.missing,
    listed: activeLayer.files.length + (activeLayer.hidden ?? 0),
    hidden: activeLayer.hidden ?? 0,
    onJump: o.onJump,
    notes,
    knownPaths: o.knownPaths,
    // One file has no order; the line would only state the obvious.
    ...(activeLayer.files.length > 1
      ? { reading: { kind: o.layerList, onPick: o.onPickList } }
      : {}),
    scope: { kind: o.layerScope, unavailable: scopeUnavailable, onPick: o.onPickScope },
    ...(highlights.size > 0 ? { highlights } : {}),
  }
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <IconSprite />
      <Review />
    </QueryClientProvider>
  )
}
