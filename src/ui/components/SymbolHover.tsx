import { useQueryClient } from '@tanstack/react-query'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { Definition, SymbolHit, SymbolLookup } from '../../shared/symbols.js'
import type { FileChange } from '../../shared/types.js'
import { blockRange } from '../blockRange.js'
import type { ExploreTarget } from '../explorer.js'
import { type LineTokens, tokenizeLines } from '../highlight.js'
import { useDarkMode } from '../hooks.js'
import { HoverPolicy } from '../hoverPolicy.js'
import { isTypingTarget } from '../keyboard.js'
import {
  fetchSymbol,
  groupRepoHits,
  inDiff,
  repoCount,
  type SymbolQuery,
  splitPath,
  symbolQueryKey,
  useRepoFile,
  useSymbol,
} from '../symbols.js'
import { noteExplorer } from '../telemetry.js'
import {
  countUsages,
  findUsages,
  isSymbolWord,
  type Side,
  type Usage,
  type UsageGroup,
  wordAt,
} from '../usages.js'
import { Icon } from './Icon.js'

const HIGHLIGHT_NAME = 'sym-occ'
/** How long a plain click in the explorer waits for a second one. */
const DOUBLE_CLICK_MS = 260

/** The name under the pointer and where it was found. */
interface Target {
  word: string
  side: Side
  path: string
  /** The listed commit whose diff the name was read in, if one. */
  rev: string | null
  /** The hunk holding the line; empty for a line in the explorer. */
  hunkId: string
  /** Line number on `side`; null for an expanded context line the hunk has no record of. */
  line: number | null
  cell: Element
  start: number
  end: number
}

export interface JumpTarget {
  path: string
  side: Side
  line: number
}

export type Scope = 'change' | 'repo'

/** How many lines of an implementation the card shows before "N more". */
export const PREVIEW_LINES = 10

/** The first lines of a definition's implementation, as the card shows them. */
export interface ImplPreview {
  /** The line number of the first row — the definition's own line. */
  from: number
  /** Dedented, so a method deep in a class reads from the left edge. */
  lines: string[]
  tokens: LineTokens[] | null
  /** Lines of the implementation past the ones shown. */
  more: number
}

/** Which lines the card previews: from the definition's line to the end of its
 * body (blockRange), at most `PREVIEW_LINES`, with how many are left over. */
export function previewOf(
  lines: readonly string[],
  def: number,
  path: string,
): { from: number; lines: string[]; more: number; dedent: number } | null {
  if (def < 1 || def > lines.length) return null
  const { to } = blockRange(lines, def, path)
  const last = Math.min(to, def + PREVIEW_LINES - 1)
  const shown = lines.slice(def - 1, last)
  const indents = shown.filter((l) => l.trim() !== '').map((l) => /^[ \t]*/.exec(l)![0].length)
  const dedent = indents.length > 0 ? Math.min(...indents) : 0
  return {
    from: def,
    lines: shown.map((l) => l.slice(Math.min(dedent, /^[ \t]*/.exec(l)![0].length))),
    more: Math.max(0, to - last),
    dedent,
  }
}

/** Drop the first `n` characters of a tokenized line — the dedent. */
function dropLead(tokens: LineTokens, n: number): LineTokens {
  const out: LineTokens = []
  let left = n
  for (const t of tokens) {
    if (left >= t.content.length) {
      left -= t.content.length
      continue
    }
    out.push(left > 0 ? { ...t, content: t.content.slice(left) } : t)
    left = 0
  }
  return out
}

/**
 * Rest on a name — in the diff or in the file explorer — and one card answers both
 * questions a reviewer has about it: what is it (its definition, anywhere in the
 * repo), and where is it used (in this change, or in the whole repo). Every line
 * in it is a way there: a line the diff shows jumps to the diff, where it can be
 * commented on; any other opens read-only in the explorer. ⌘-click (Ctrl-click)
 * on a name skips the card and goes straight to its definition.
 *
 * One document-level listener for the whole page, like the tooltip layer: the
 * rows carry no handlers and never re-render for a hover. The word under the
 * pointer is read off the cell's text with the caret API, so wrapped lines,
 * intraline splits and un-scoped tokens all resolve to the same identifier.
 */
export function SymbolHoverLayer({
  files,
  onJump,
  onExplore,
}: {
  files: readonly FileChange[]
  onJump: (target: JumpTarget) => void
  onExplore: (target: ExploreTarget) => void
}) {
  const [shown, setShown] = useState<Target | null>(null)
  const [scope, setScope] = useState<Scope>('change')
  const card = useRef<HTMLDivElement>(null)
  /** The listener effect's dismiss, so a jump picked in the card can close it. */
  const hideRef = useRef<() => void>(() => {})
  const fileByHunk = useMemo(() => {
    const map = new Map<string, { path: string; rev: string | null }>()
    for (const f of files)
      for (const h of f.hunks) map.set(h.id, { path: f.path, rev: f.rev ?? null })
    return map
  }, [files])
  const lookup = useRef(fileByHunk)
  lookup.current = fileByHunk

  const query = useMemo<SymbolQuery | null>(() => (shown ? queryFor(shown) : null), [shown])
  const repo = useSymbol(query)
  const queryClient = useQueryClient()

  // The implementation preview: the likeliest definition's file, read through
  // the same cache the explorer uses, so opening it next is instant.
  const topDef = repo.data?.definitions[0]
  const previewAt =
    shown && topDef && !isAt(topDef, shown)
      ? { path: topDef.path, side: shown.side, rev: shown.rev, line: topDef.line }
      : null
  const defFile = useRepoFile(previewAt)
  const defLines = defFile.data?.kind === 'text' ? defFile.data.lines : null
  const previewPath = previewAt?.path ?? null
  const previewLine = previewAt?.line ?? null
  const basePreview = useMemo(
    () =>
      defLines && previewPath !== null && previewLine !== null
        ? previewOf(defLines, previewLine, previewPath)
        : null,
    [defLines, previewPath, previewLine],
  )
  const dark = useDarkMode()
  const previewKey = basePreview ? `${previewPath}:${basePreview.from}:${dark}` : ''
  const [previewTokens, setPreviewTokens] = useState<{
    key: string
    tokens: LineTokens[]
  } | null>(null)
  useEffect(() => {
    if (!basePreview || !defLines || previewPath === null) return
    let live = true
    const raw = defLines.slice(
      basePreview.from - 1,
      basePreview.from - 1 + basePreview.lines.length,
    )
    void tokenizeLines(raw, previewPath, dark).then((t) => {
      if (live && t) {
        setPreviewTokens({ key: previewKey, tokens: t.map((l) => dropLead(l, basePreview.dedent)) })
      }
    })
    return () => {
      live = false
    }
  }, [basePreview, defLines, previewPath, dark, previewKey])
  const preview: ImplPreview | null = basePreview
    ? {
        from: basePreview.from,
        lines: basePreview.lines,
        more: basePreview.more,
        tokens: previewTokens?.key === previewKey ? previewTokens.tokens : null,
      }
    : null

  // Where a pick goes: the diff when the diff shows that line, the explorer
  // otherwise. A definition opens on its whole implementation.
  const goTo = useRef<
    (t: Target, hit: { path: string; line: number }, definition: boolean) => void
  >(() => {})
  goTo.current = (t, hit, definition) => {
    hideRef.current()
    if (definition) noteExplorer({ definition: true })
    // From the diff, a line the diff shows is a jump into it. From the explorer
    // the reviewer is navigating code, so every pick stays in the explorer.
    if (t.hunkId !== '' && inDiff(files, hit.path, t.side, hit.line)) {
      onJump({ path: hit.path, side: t.side, line: hit.line })
    } else {
      onExplore({
        path: hit.path,
        side: t.side,
        rev: t.rev,
        line: hit.line,
        definition: definition ? t.word : null,
      })
    }
  }
  const open = useCallback(
    (hit: { path: string; line: number }, definition: boolean) => {
      if (shown) goTo.current(shown, hit, definition)
    },
    [shown],
  )
  // ⌘-click: the definition, no card. Fetched through the same cache the card reads.
  const definitionOf = useRef(async (_t: Target) => {})
  definitionOf.current = async (t) => {
    const q = queryFor(t)
    try {
      const found = await queryClient.fetchQuery({
        queryKey: symbolQueryKey(q),
        queryFn: ({ signal }) => fetchSymbol(q, signal),
        staleTime: 15_000,
      })
      const top = found.definitions[0]
      if (top && !isAt(top, t)) goTo.current(t, top, true)
    } catch {
      // Nothing to go to; the click simply does nothing.
    }
  }
  /** What Space does while the card is up: open the likeliest definition. */
  const primary = useMemo(() => {
    const top = repo.data?.definitions[0]
    if (!top || !shown || isAt(top, shown)) return null
    return () => open(top, true)
  }, [repo.data, shown, open])
  const keys = useRef({
    primary,
    toggle: () => setScope((s) => (s === 'change' ? 'repo' : 'change')),
  })
  keys.current.primary = primary
  const shownRef = useRef(false)
  shownRef.current = shown !== null

  useEffect(() => {
    // The rules — when to open, stay, close — live in HoverPolicy; this effect
    // only translates DOM events into its four verbs.
    const policy = new HoverPolicy<Target>({
      same: (a, b) => a.cell === b.cell && a.start === b.start && a.word === b.word,
      show: (t) => {
        light(t.word, t.side)
        setScope('change')
        setShown(t)
      },
      hide: () => {
        unlight()
        setShown(null)
      },
    })
    const inCard = (node: EventTarget | null) =>
      card.current !== null && node instanceof Node && card.current.contains(node)

    const onMove = (e: MouseEvent) => {
      if (inCard(e.target)) {
        policy.inCard()
        return
      }
      const el = e.target instanceof Element ? e.target : null
      const t = el ? targetAt(el, e.clientX, e.clientY, lookup.current) : null
      // A name you can click through reads as a link: always in the explorer,
      // with ⌘ held in the diff.
      if (t && (t.hunkId === '' || e.metaKey || e.ctrlKey)) linkOn(t)
      else linkOff()
      if (t) policy.over(t)
      else policy.away()
    }
    const dismiss = () => policy.dismiss()
    const onKey = (e: KeyboardEvent) => {
      if (!shownRef.current) return
      if (e.key === 'Escape') {
        // One layer per Escape: the card closes, an explorer under it stays.
        e.stopImmediatePropagation()
        dismiss()
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return
      // Space on a focused button presses it; Tab moves focus. The card only
      // takes them when nothing focusable has the keyboard.
      if (
        e.target instanceof Element &&
        e.target.closest(
          'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        )
      ) {
        return
      }
      if (e.key === ' ' && keys.current.primary) {
        e.preventDefault()
        e.stopImmediatePropagation()
        keys.current.primary()
      } else if (e.key === 'Tab') {
        e.preventDefault()
        e.stopImmediatePropagation()
        keys.current.toggle()
      }
    }
    const onDown = (e: MouseEvent) => {
      if (!inCard(e.target)) dismiss()
    }
    // ⌘-click goes to the definition anywhere; in the explorer a plain click
    // does — but never one that ends a text selection or a double-click.
    // A plain click waits out the double-click interval: a second click means
    // the reviewer is selecting the word, not following it.
    let pendingClick: ReturnType<typeof setTimeout> | undefined
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || inCard(e.target)) return
      if (e.detail > 1) {
        clearTimeout(pendingClick)
        return
      }
      const el = e.target instanceof Element ? e.target : null
      const t = el ? targetAt(el, e.clientX, e.clientY, lookup.current) : null
      if (!t) return
      if (e.metaKey || e.ctrlKey) {
        e.preventDefault()
        e.stopPropagation()
        void definitionOf.current(t)
        return
      }
      const plain =
        t.hunkId === '' && (window.getSelection()?.isCollapsed ?? true) && !e.shiftKey && !e.altKey
      if (!plain) return
      clearTimeout(pendingClick)
      pendingClick = setTimeout(() => {
        if (window.getSelection()?.isCollapsed ?? true) void definitionOf.current(t)
      }, DOUBLE_CLICK_MS)
    }
    // The page moving under the card closes it; the card's own list scrolling,
    // by wheel or by a clicked row being brought into view, is the card's business.
    const onScroll = (e: Event) => {
      if (!inCard(e.target)) dismiss()
    }

    hideRef.current = dismiss
    document.addEventListener('mousemove', onMove, true)
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('scroll', onScroll, true)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      dismiss()
      document.removeEventListener('mousemove', onMove, true)
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('click', onClick, true)
      clearTimeout(pendingClick)
      linkOff()
      document.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [])

  const groups = useMemo(
    () => (shown ? findUsages(files, shown.word, shown.side) : []),
    [files, shown],
  )
  const changed = useMemo(() => new Set(files.map((f) => f.path)), [files])

  // Placed by hand after measuring, like the tooltip: above the name when there is
  // room, else below, and never off the side of the window. Measured again when
  // the repo answer lands or the scope flips — the card's height changes with both.
  // biome-ignore lint/correctness/useExhaustiveDependencies: repo.status and scope change the card's height, which this measures
  useLayoutEffect(() => {
    const node = card.current
    if (!node || !shown) return
    const anchor = rangeOver(shown.cell, shown.start, shown.end)?.getBoundingClientRect()
    if (!anchor) return
    const w = node.offsetWidth
    const h = node.offsetHeight
    const x = Math.max(8, Math.min(anchor.left - 10, window.innerWidth - w - 8))
    const above = anchor.top - h - 4
    const y = above >= 8 ? above : Math.min(anchor.bottom + 4, window.innerHeight - h - 8)
    node.style.left = `${Math.round(x)}px`
    node.style.top = `${Math.round(y)}px`
    // Which edge faces the name; an invisible bridge grows from it (styles.css).
    node.dataset.place = above >= 8 ? 'above' : 'below'
    node.classList.add('sym-card-on')
  }, [shown, repo.status, scope, basePreview])

  if (!shown) return null
  return (
    <div
      ref={card}
      className="sym-card"
      role="dialog"
      aria-label={`${shown.word}: definition and usages`}
    >
      <SymbolCard
        key={`${shown.side}:${shown.word}:${shown.path}`}
        word={shown.word}
        side={shown.side}
        groups={groups}
        here={
          shown.line === null ? null : { path: shown.path, hunkId: shown.hunkId, line: shown.line }
        }
        repo={{ status: repo.status, data: repo.data }}
        changed={changed}
        scope={scope}
        onScope={setScope}
        isInDiff={(path, line) => shown.hunkId !== '' && inDiff(files, path, shown.side, line)}
        onOpen={open}
        preview={preview}
      />
    </div>
  )
}

function queryFor(t: Target): SymbolQuery {
  return { word: t.word, side: t.side, from: t.path, rev: t.rev, line: t.line }
}

function isAt(
  hit: { path: string; line: number },
  t: { path: string; line: number | null },
): boolean {
  return hit.path === t.path && hit.line === t.line
}

/**
 * The card's face — a pure function of its props, so it can be tested on its own.
 *
 *   head        the name, and what kind of thing it is
 *   definition  where it is defined — anywhere in the repo — one click away
 *   scope       In this change | Whole repo, each with its count
 *   list        one row per file with a count, the lines only when opened: a
 *               reviewer mid-read wants the shape of the answer first
 */
export function SymbolCard({
  word,
  side,
  groups,
  here,
  repo,
  changed,
  scope,
  onScope,
  isInDiff,
  onOpen,
  preview = null,
}: {
  word: string
  side: Side
  /** Usages in the changeset, found in the browser. */
  groups: readonly UsageGroup[]
  /** The line the reviewer is looking at, when it has a number. */
  here: { path: string; hunkId: string; line: number } | null
  /** The whole-repo lookup, as it stands. */
  repo: { status: 'pending' | 'error' | 'success'; data: SymbolLookup | undefined }
  /** Paths in the changeset. */
  changed: ReadonlySet<string>
  scope: Scope
  onScope: (scope: Scope) => void
  /** Whether a line is a row of the diff (a jump) rather than only in the repo (explore). */
  isInDiff: (path: string, line: number) => boolean
  onOpen: (hit: { path: string; line: number }, definition: boolean) => void
  /** The definition's first lines, once its file is read. */
  preview?: ImplPreview | null
}) {
  const total = countUsages(groups)
  const hereInChange =
    here === null
      ? 0
      : groups.reduce((n, g) => n + g.usages.filter((u) => isHere(u, here)).length, 0)
  const others = total - hereInChange
  const definitions = repo.data?.definitions ?? []
  const kind = definitions[0]?.kind ?? null
  const repoGroups = useMemo(
    () => (repo.data ? groupRepoHits(repo.data, changed) : []),
    [repo.data, changed],
  )
  const top = definitions[0]
  const primaryLabel =
    top && !(here && isAt(top, here)) ? (isInDiff(top.path, top.line) ? 'jump' : 'open') : null
  return (
    <>
      <div className="sym-card-head">
        <code className="sym-card-word">{word}</code>
        {kind && <span className="sym-card-kind">{kind}</span>}
        {side === 'base' && <span className="sym-card-side">before</span>}
      </div>
      <DefinitionBlock
        status={repo.status}
        definitions={definitions}
        here={here}
        isInDiff={isInDiff}
        onOpen={onOpen}
        preview={preview}
      />
      <div className="sym-scope" role="tablist" aria-label="Where to look">
        <button
          type="button"
          role="tab"
          aria-selected={scope === 'change'}
          className="sym-scope-tab"
          onClick={() => onScope('change')}
        >
          In this change <span className="sym-scope-n">{others}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={scope === 'repo'}
          className="sym-scope-tab"
          onClick={() => onScope('repo')}
        >
          Whole repo{' '}
          <span className="sym-scope-n">
            {repo.data
              ? `${repoCount(repo.data)}${repo.data.truncated ? '+' : ''}`
              : repo.status === 'error'
                ? '–'
                : '…'}
          </span>
        </button>
      </div>
      {scope === 'change' ? (
        others === 0 && total === 0 ? (
          <div className="sym-card-empty">Nowhere else in this change.</div>
        ) : others === 0 ? (
          <div className="sym-card-empty">Only here in this change.</div>
        ) : (
          <ChangeList groups={groups} here={here} onOpen={onOpen} />
        )
      ) : repo.status === 'pending' ? (
        <div className="sym-card-empty">Searching the repository…</div>
      ) : repo.status === 'error' || !repo.data ? (
        <div className="sym-card-empty">Couldn’t search the repository.</div>
      ) : repoGroups.length === 0 ? (
        <div className="sym-card-empty">Nowhere in the repository.</div>
      ) : (
        <RepoList
          groups={repoGroups}
          here={here}
          shown={repo.data.usages.length + repo.data.definitions.length}
          total={repoCount(repo.data)}
          more={repo.data.truncated === true}
          isInDiff={isInDiff}
          onOpen={onOpen}
        />
      )}
      <div className="sym-card-foot">
        {primaryLabel && (
          <span>
            <kbd className="kbd">space</kbd>{' '}
            {primaryLabel === 'jump' ? 'jump to definition' : 'open definition'}
          </span>
        )}
        <span>
          <kbd className="kbd">tab</kbd> {scope === 'change' ? 'whole repo' : 'this change'}
        </span>
      </div>
    </>
  )
}

function DefinitionBlock({
  status,
  definitions,
  here,
  isInDiff,
  onOpen,
  preview,
}: {
  status: 'pending' | 'error' | 'success'
  definitions: readonly Definition[]
  here: { path: string; line: number } | null
  isInDiff: (path: string, line: number) => boolean
  onOpen: (hit: { path: string; line: number }, definition: boolean) => void
  preview: ImplPreview | null
}) {
  if (status === 'pending') {
    return (
      <div className="sym-def sym-def-quiet" aria-busy="true">
        <span className="sym-def-spin" aria-hidden="true" />
        Finding the definition…
      </div>
    )
  }
  if (status === 'error') {
    return <div className="sym-def sym-def-quiet">Couldn’t search the repository.</div>
  }
  const top = definitions[0]
  if (!top)
    return <div className="sym-def sym-def-quiet">No definition found in the repository.</div>
  const atHere = here !== null && isAt(top, here)
  const { name, dir } = splitPath(top.path)
  return (
    <div className="sym-def-wrap">
      {atHere ? (
        <div className="sym-def sym-def-here">
          <span className="sym-def-loc">
            <Icon name="fn" size="sm" />
            Defined here
          </span>
        </div>
      ) : (
        <button
          type="button"
          className="sym-def"
          onClick={() => onOpen(top, true)}
          title={`${top.path}:${top.line}`}
        >
          <span className="sym-def-loc">
            <Icon name="fn" size="sm" />
            <span className="sym-def-label">Defined in</span>
            <span className="sym-card-name">{name}</span>
            <span className="sym-def-ln">:{top.line}</span>
            {dir && <span className="sym-card-dir">{dir}</span>}
            <span className="sym-def-act">
              <Icon name={isInDiff(top.path, top.line) ? 'arrow' : 'eye'} size="sm" />
              {isInDiff(top.path, top.line) ? 'Jump' : 'Open'}
            </span>
          </span>
          {preview ? (
            <span className="sym-pv">
              {preview.lines.map((line, i) => {
                const n = preview.from + i
                const tokens = preview.tokens?.[i]
                return (
                  <span key={n} className={`sym-pv-line${n === top.line ? ' sym-pv-def' : ''}`}>
                    <span className="sym-pv-ln">{n}</span>
                    <span className="sym-pv-src">
                      {tokens
                        ? tokens.map((t, j) => (
                            <span
                              // biome-ignore lint/suspicious/noArrayIndexKey: tokens of one line — position is the identity
                              key={j}
                              style={t.color ? { color: t.color } : undefined}
                            >
                              {t.content}
                            </span>
                          ))
                        : line || ' '}
                    </span>
                  </span>
                )
              })}
              {preview.more > 0 && (
                <span className="sym-pv-more">
                  {preview.more} more {preview.more === 1 ? 'line' : 'lines'} ·{' '}
                  <span className="sym-pv-open">open to read it all</span>
                </span>
              )}
            </span>
          ) : (
            <span className="sym-def-code">
              <Preview usage={top} />
            </span>
          )}
        </button>
      )}
    </div>
  )
}

/** The changeset's own usages, found in the browser — the list this card has
 * always had. Every row is a line of the diff. */
function ChangeList({
  groups,
  here,
  onOpen,
}: {
  groups: readonly UsageGroup[]
  here: { hunkId: string; line: number } | null
  onOpen: (hit: { path: string; line: number }, definition: boolean) => void
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() =>
    groups.length === 1 ? new Set([groups[0]!.path]) : new Set(),
  )
  const toggle = (path: string) => setOpen((prev) => flip(prev, path))
  return (
    <div className="sym-card-list">
      {groups.map((g) => {
        const expanded = open.has(g.path)
        const hereCount = here ? g.usages.filter((u) => isHere(u, here)).length : 0
        return (
          <div key={g.path} className="sym-card-file">
            <FileRow
              path={g.path}
              expanded={expanded}
              onToggle={() => toggle(g.path)}
              count={
                <>
                  {g.usages.length - hereCount}
                  {hereCount > 0 && <span className="sym-card-n-here"> + here</span>}
                </>
              }
            />
            {expanded &&
              g.usages.map((u) => {
                const current = here !== null && isHere(u, here)
                return (
                  <button
                    key={`${u.hunkId}:${u.line}`}
                    type="button"
                    className={`sym-card-row${current ? ' sym-card-here' : ''}`}
                    aria-current={current ? 'location' : undefined}
                    onClick={() => onOpen(u, false)}
                  >
                    <span className="sym-card-ln">{u.line}</span>
                    <Preview usage={u} />
                    <Icon name="arrow" size="xs" className="sym-card-go" />
                  </button>
                )
              })}
          </div>
        )
      })}
    </div>
  )
}

/** Every mention in the repo, from the server. Files under review come first and
 * say so; a line the diff shows jumps there, any other opens in the explorer. */
function RepoList({
  groups,
  here,
  shown,
  total,
  more = false,
  isInDiff,
  onOpen,
}: {
  more?: boolean
  groups: ReturnType<typeof groupRepoHits>
  here: { path: string; line: number } | null
  shown: number
  total: number
  isInDiff: (path: string, line: number) => boolean
  onOpen: (hit: { path: string; line: number }, definition: boolean) => void
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() =>
    groups.length === 1 ? new Set([groups[0]!.path]) : new Set(),
  )
  const toggle = (path: string) => setOpen((prev) => flip(prev, path))
  return (
    <div className="sym-card-list">
      {groups.map((g) => {
        const expanded = open.has(g.path)
        return (
          <div key={g.path} className="sym-card-file">
            <FileRow
              path={g.path}
              expanded={expanded}
              onToggle={() => toggle(g.path)}
              tag={g.inChange ? 'in review' : null}
              count={g.hits.length}
            />
            {expanded &&
              g.hits.map((hit) => {
                const current = here !== null && isAt(hit, here)
                const jump = isInDiff(hit.path, hit.line)
                return (
                  <button
                    key={hit.line}
                    type="button"
                    className={`sym-card-row${current ? ' sym-card-here' : ''}`}
                    aria-current={current ? 'location' : undefined}
                    title={jump ? 'Jump to it in the diff' : 'Open it in the explorer'}
                    onClick={() => onOpen(hit, false)}
                  >
                    <span className="sym-card-ln">{hit.line}</span>
                    <Preview usage={hit} />
                    <Icon name={jump ? 'arrow' : 'eye'} size="xs" className="sym-card-go" />
                  </button>
                )
              })}
          </div>
        )
      })}
      {(total > shown || more) && (
        <div className="sym-card-cap">
          Showing {shown} of {total}
          {more ? '+ — a name used all over the repo' : ''}
        </div>
      )}
    </div>
  )
}

function FileRow({
  path,
  expanded,
  onToggle,
  count,
  tag = null,
}: {
  path: string
  expanded: boolean
  onToggle: () => void
  count: ReactNode
  tag?: string | null
}) {
  const { name, dir } = splitPath(path)
  return (
    <button
      type="button"
      className="sym-card-path"
      aria-expanded={expanded}
      title={path}
      onClick={onToggle}
    >
      <Icon name="chev" size="sm" />
      <span className="sym-card-name">{name}</span>
      {dir && <span className="sym-card-dir">{dir}</span>}
      {tag && <span className="sym-card-tag">{tag}</span>}
      <span className="sym-card-n">{count}</span>
    </button>
  )
}

function flip(prev: ReadonlySet<string>, path: string): ReadonlySet<string> {
  const next = new Set(prev)
  if (!next.delete(path)) next.add(path)
  return next
}

function isHere(u: Usage, here: { hunkId: string; line: number }): boolean {
  return u.hunkId === here.hunkId && u.line === here.line
}

/** How far before the match a preview starts: enough context to place it, little
 * enough that the match itself is never pushed out of a clipped row. */
const LEAD = 28

/** The line, trimmed, with the name lit — and re-anchored on the match when the
 * line runs long to the left. */
function Preview({ usage }: { usage: Pick<SymbolHit, 'text' | 'col'> }) {
  const text = usage.text
  let from = text.search(/\S|$/)
  let ellipsis = false
  if (usage.col - from > LEAD) {
    from = text.lastIndexOf(' ', usage.col - LEAD + 8) + 1
    if (from <= 0 || usage.col - from > LEAD * 2) from = usage.col - LEAD
    ellipsis = true
  }
  const before = text.slice(from, usage.col)
  const hit = text.slice(usage.col, usage.col + wordLength(text, usage.col))
  const after = text.slice(usage.col + hit.length)
  return (
    <span className="sym-card-code">
      {ellipsis && <span className="sym-card-ellipsis">…</span>}
      {before}
      <mark>{hit}</mark>
      {after}
    </span>
  )
}

function wordLength(text: string, col: number): number {
  const w = wordAt(text, col)
  return w && w.start === col ? w.end - col : 0
}

/* ---------- pointer → name ---------- */

function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  if (doc.caretPositionFromPoint) {
    const p = doc.caretPositionFromPoint(x, y)
    return p ? { node: p.offsetNode, offset: p.offset } : null
  }
  if (doc.caretRangeFromPoint) {
    const r = doc.caretRangeFromPoint(x, y)
    return r ? { node: r.startContainer, offset: r.startOffset } : null
  }
  return null
}

function textNodes(root: Node): Text[] {
  const out: Text[] = []
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) out.push(n as Text)
  return out
}

/** A DOM range over `[start, end)` of the cell's flattened text. */
function rangeOver(cell: Element, start: number, end: number): Range | null {
  const range = document.createRange()
  let at = 0
  let open = false
  for (const node of textNodes(cell)) {
    const len = node.data.length
    if (!open && start < at + len) {
      range.setStart(node, start - at)
      open = true
    }
    if (open && end <= at + len) {
      range.setEnd(node, end - at)
      return range
    }
    at += len
  }
  return null
}

function targetAt(
  el: Element,
  x: number,
  y: number,
  fileByHunk: ReadonlyMap<string, { path: string; rev: string | null }>,
): Target | null {
  const cell = el.closest?.('td[data-side]')
  if (!(cell instanceof HTMLElement)) return null
  if (el.closest('.nosym')) return null
  const caret = caretAt(x, y)
  if (!caret || caret.node.nodeType !== Node.TEXT_NODE || !cell.contains(caret.node)) return null
  // Flatten to the cell's text: a name split across highlight spans is one name.
  let offset = caret.offset
  for (const node of textNodes(cell)) {
    if (node === caret.node) break
    offset += node.data.length
  }
  const text = cell.textContent ?? ''
  const hit = wordAt(text, offset)
  if (!hit || !isSymbolWord(hit.word)) return null
  // The caret snaps to the nearest gap; insist the pointer is really on the glyphs.
  const box = rangeOver(cell, hit.start, hit.end)?.getBoundingClientRect()
  if (!box || x < box.left - 1 || x > box.right + 1 || y < box.top - 1 || y > box.bottom + 1)
    return null
  // A diff row names its hunk; an explorer row names its file.
  let place: { path: string; rev: string | null; hunkId: string } | null = null
  const pane = cell.closest('[data-explore-path]')
  if (pane instanceof HTMLElement) {
    place = {
      path: pane.dataset.explorePath ?? '',
      rev: pane.dataset.exploreRev || null,
      hunkId: '',
    }
  } else {
    const hunkId = cell.closest('[data-hunk-id]')?.getAttribute('data-hunk-id')
    const file = hunkId ? fileByHunk.get(hunkId) : undefined
    if (hunkId && file) place = { ...file, hunkId }
  }
  if (!place?.path) return null
  const side: Side = cell.dataset.side === 'base' ? 'base' : 'head'
  const ln = Number(side === 'base' ? cell.dataset.old : cell.dataset.new)
  return {
    word: hit.word,
    side,
    ...place,
    line: Number.isFinite(ln) && ln > 0 ? ln : null,
    cell,
    start: hit.start,
    end: hit.end,
  }
}

/* ---------- occurrences in view ---------- */

type HighlightRegistry = {
  highlights?: { set(name: string, h: unknown): void; delete(name: string): void }
}
declare const Highlight: { new (...ranges: Range[]): { add(r: Range): void } } | undefined

/** Light every visible occurrence with the CSS Custom Highlight API — no DOM
 * mutation, so React never notices. Browsers without it simply get the card. */
function light(word: string, side: Side): void {
  const registry = (globalThis.CSS as unknown as HighlightRegistry | undefined)?.highlights
  if (!registry || typeof Highlight === 'undefined') return
  const re = new RegExp(`(?<![\\w$])${word.replace(/[$\\]/g, '\\$&')}(?![\\w$])`, 'g')
  const marks = new Highlight()
  const vh = window.innerHeight
  // A cell is on a side when it has a line number there: a unified context line
  // is both base and head code, and lights up for either.
  const onSide = side === 'base' ? 'td[data-old]' : 'td[data-new]'
  for (const table of document.querySelectorAll('.hunk-lines, .ex-lines')) {
    const r = table.getBoundingClientRect()
    if (r.bottom < 0 || r.top > vh) continue
    for (const cell of visibleCells(table, onSide, vh)) {
      const text = cell.textContent
      if (!text) continue
      for (const m of text.matchAll(re)) {
        const range = rangeOver(cell, m.index, m.index + m[0].length)
        if (range) marks.add(range)
      }
    }
  }
  registry.set(HIGHLIGHT_NAME, marks)
}

/** The table's cells on the screen. A whole file in the explorer is thousands of
 * rows: find the first visible one by bisection, then walk until off-screen. */
function visibleCells(table: Element, selector: string, vh: number): Element[] {
  const cells = [...table.querySelectorAll(selector)]
  if (cells.length < 200) return cells
  let lo = 0
  let hi = cells.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (cells[mid]!.getBoundingClientRect().bottom < 0) lo = mid + 1
    else hi = mid
  }
  const out: Element[] = []
  for (let i = lo; i < cells.length; i++) {
    if (cells[i]!.getBoundingClientRect().top > vh) break
    out.push(cells[i]!)
  }
  return out
}

function unlight(): void {
  ;(globalThis.CSS as unknown as HighlightRegistry | undefined)?.highlights?.delete(HIGHLIGHT_NAME)
}

const LINK_NAME = 'sym-link'

/** Underline the name under the pointer as a link, and give it the hand. */
function linkOn(t: Target): void {
  document.documentElement.classList.add('sym-linking')
  const registry = (globalThis.CSS as unknown as HighlightRegistry | undefined)?.highlights
  if (!registry || typeof Highlight === 'undefined') return
  const range = rangeOver(t.cell, t.start, t.end)
  if (range) registry.set(LINK_NAME, new Highlight(range))
}

function linkOff(): void {
  document.documentElement.classList.remove('sym-linking')
  ;(globalThis.CSS as unknown as HighlightRegistry | undefined)?.highlights?.delete(LINK_NAME)
}
