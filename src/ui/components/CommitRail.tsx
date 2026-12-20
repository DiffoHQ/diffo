import { type ReactNode, useState } from 'react'
import type { ReviewThread } from '../../shared/review.js'
import { type CommitInfo, type FileChange, UNCOMMITTED } from '../../shared/types.js'
import type { CommitLayersRequest } from '../api.js'
import { fileMarks, isFileViewed } from '../fileMarks.js'
import { layerKey, layerLineStats, type ResolvedLayer } from '../layers.js'
import { timeAgo } from '../markdown.js'
import { Icon } from './Icon.js'
import { LayerFiles, LayerRow } from './LayerRail.js'
import { MarkBox } from './MarkBox.js'
import { FileTree, type FileTreeProps } from './Nav.js'

/**
 * The changeset as it was written: one row per commit, oldest first, read the
 * way the Layers tab reads an outline. The leading mark is the commit's
 * roll-up — every file in *its own* diff — and marks are hunk-keyed, so a hunk
 * no later commit touched is the same mark here and on the Files tab.
 */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export interface CommitProgress {
  files: number
  doneFiles: number
  marks: number
  doneMarks: number
}

export function commitProgress(
  files: readonly FileChange[],
  viewed: ReadonlySet<string>,
): CommitProgress {
  let marks = 0
  let doneMarks = 0
  let doneFiles = 0
  for (const file of files) {
    const own = fileMarks(file)
    marks += own.length
    doneMarks += own.filter((m) => viewed.has(m)).length
    if (isFileViewed(file, viewed)) doneFiles++
  }
  return { files: files.length, doneFiles, marks, doneMarks }
}

function CommitRow({
  commit,
  files,
  current,
  open,
  onToggleOpen,
  viewed,
  threadCount,
  onPick,
  onMarkFiles,
  onClearFiles,
  layering,
  layered = false,
  onLayer,
}: {
  commit: CommitInfo
  /** The commit's own diff; undefined while it loads. */
  files: readonly FileChange[] | undefined
  current: boolean
  open: boolean
  onToggleOpen: () => void
  viewed: ReadonlySet<string>
  threadCount: number
  onPick: () => void
  onMarkFiles?: (files: readonly FileChange[]) => void
  onClearFiles?: (files: readonly FileChange[]) => void
  /** Where the reviewer's ask for this commit's layers stands, if one does. */
  layering?: NonNullable<CommitLayersRequest>['request']
  /** The commit has layers already: the action asks for them again. */
  layered?: boolean
  onLayer?: () => void
}) {
  const p = files ? commitProgress(files, viewed) : null
  const allDone = p !== null && p.files > 0 && p.doneFiles === p.files
  const some = p !== null && p.doneMarks > 0
  const markable = (files ?? []).filter((f) => !isFileViewed(f, viewed))
  const pending = commit.sha === UNCOMMITTED
  const { additions, deletions } = commit.stats
  const who = [commit.short, commit.author, commit.at ? timeAgo(commit.at) : null]
    .filter(Boolean)
    .join(' · ')
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the row's own pick button is the keyboard path; this only widens the mouse target to the whole row
    // biome-ignore lint/a11y/useKeyWithClickEvents: same — the pick button inside carries the keys
    <div
      className={`row row-layer row-commit${allDone ? ' row-done' : ''}${pending ? ' row-layer-since' : ''}`}
      aria-current={current ? 'true' : undefined}
      data-commit={commit.sha}
      onClick={onPick}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: a native checkbox cannot express the roll-up's mixed state */}
      <button
        type="button"
        className="row-box"
        role="checkbox"
        aria-checked={allDone ? true : some ? 'mixed' : false}
        aria-label={
          allDone
            ? `Mark ${commit.subject} not reviewed`
            : `Mark ${plural(markable.length, 'file')} in ${commit.subject} reviewed`
        }
        data-tip={allDone ? 'Mark commit not reviewed' : 'Mark commit reviewed'}
        disabled={!files || files.length === 0 || (allDone ? !onClearFiles : !onMarkFiles)}
        onClick={(e) => {
          e.stopPropagation()
          if (!files) return
          if (allDone) onClearFiles?.(files)
          else onMarkFiles?.(markable)
        }}
      >
        <MarkBox state={allDone ? true : some ? 'mixed' : false} />
      </button>
      <button
        type="button"
        className="row-pick"
        title={commit.body ? `${commit.subject}\n\n${commit.body}` : commit.subject}
        onClick={(e) => {
          e.stopPropagation()
          onPick()
        }}
      >
        <span className="row-name">
          <span className="row-base">{commit.subject}</span>
        </span>
        <span className="ch-sub">
          {p !== null && p.doneMarks > 0 && (
            <span className="prog-track" aria-hidden="true">
              <i
                style={{
                  width: `${p.marks === 0 ? 0 : Math.round((p.doneMarks / p.marks) * 100)}%`,
                }}
              />
            </span>
          )}
          <span>
            {who && (
              <>
                <span className="commit-who">{who}</span>
                {' · '}
              </>
            )}
            {plural(commit.stats.files, 'file')}
            {(additions > 0 || deletions > 0) && (
              <>
                {' · '}
                {additions > 0 && <span className="stat-add">+{additions}</span>}
                {additions > 0 && deletions > 0 && ' '}
                {deletions > 0 && <span className="stat-del">−{deletions}</span>}
              </>
            )}
            {allDone ? ' · read' : ''}
          </span>
        </span>
      </button>
      <span className="row-right">
        <span className="row-layering" aria-live="polite">
          {layering === 'outlining' ? 'Layering…' : layering === 'queued' ? 'Asked' : ''}
        </span>
        {layering !== 'queued' && layering !== 'outlining' && onLayer && (
          <button
            type="button"
            className="row-act"
            aria-label={`${
              layering === 'stalled'
                ? 'No layers came back, ask again'
                : layered
                  ? 'Layer again'
                  : 'Layer this commit'
            }: ${commit.subject}`}
            data-tip={
              layering === 'stalled'
                ? 'No layers came back · ask again'
                : layered
                  ? 'Layer this commit again'
                  : 'Layer this commit'
            }
            onClick={(e) => {
              e.stopPropagation()
              onLayer()
            }}
          >
            <Icon name="sparkle" size="sm" />
          </button>
        )}
        {threadCount > 0 && (
          <span className="row-count" title={plural(threadCount, 'thread')}>
            <Icon name="chat" size="sm" />
            {threadCount}
          </span>
        )}
        {files && files.length > 0 && (
          <button
            type="button"
            className={`row-act ch-fold chevron${open ? '' : ' chevron-shut'}`}
            aria-expanded={open}
            aria-label={`${open ? 'Hide' : 'Show'} the files in ${commit.subject}`}
            data-tip={open ? 'Hide files' : 'Show files'}
            onClick={(e) => {
              e.stopPropagation()
              onToggleOpen()
            }}
          >
            <Icon name="chev" size="sm" />
          </button>
        )}
      </span>
    </div>
  )
}

export function CommitRail({
  commits,
  filesBySha,
  activeSha,
  onPick,
  viewed,
  threadsBySha,
  messageThreads,
  onMarkCommitFiles,
  onClearCommitFiles,
  loading = false,
  error,
  layersBySha,
  activeLayerKey,
  onPickLayer,
  onToggleLayerFileViewed,
  onMarkLayerFiles,
  onClearLayerFiles,
  commitLayersRequest = null,
  onLayerCommit,
  onLayerAll,
  layeredShas = new Set(),
  source,
  ...tree
}: {
  commits: readonly CommitInfo[]
  filesBySha: ReadonlyMap<string, FileChange[]>
  activeSha: string | null
  onPick: (sha: string) => void
  viewed: ReadonlySet<string>
  threadsBySha?: ReadonlyMap<string, Map<string, ReviewThread[]>>
  /** Threads on a commit's message, by sha; counted on that commit's row. */
  messageThreads?: ReadonlyMap<string, ReviewThread[]>
  onMarkCommitFiles?: (files: readonly FileChange[]) => void
  onClearCommitFiles?: (files: readonly FileChange[]) => void
  loading?: boolean
  error?: string
  layersBySha?: ReadonlyMap<string, readonly ResolvedLayer[]>
  activeLayerKey?: string | null
  onPickLayer?: (sha: string, key: string) => void
  onToggleLayerFileViewed?: (path: string, layer: ResolvedLayer) => void
  onMarkLayerFiles?: (paths: string[], layer: ResolvedLayer) => void
  onClearLayerFiles?: (paths: string[], layer: ResolvedLayer) => void
  commitLayersRequest?: CommitLayersRequest
  /** Asks the agent for one commit's layers; absent while it cannot be asked. */
  onLayerCommit?: (sha: string) => void
  /** Asks the agent, in one ask, for the layers of every commit that has none;
   * absent while it cannot be asked. */
  onLayerAll?: (shas?: readonly string[]) => void
  /** The commits with posted layers, as the server counts them: no diff needed. */
  layeredShas?: ReadonlySet<string>
  /** The Steps / Commits switch, at the start of the head row. */
  source?: ReactNode
} & Omit<FileTreeProps, 'files' | 'notes' | 'forceOpen' | 'viewed' | 'threads'>) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  // A layered commit opens on its layers, shut only once folded; one pill per
  // commit flips it to its plain file tree, so neither is ever stacked under
  // the other.
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set())
  const [byFiles, setByFiles] = useState<ReadonlySet<string>>(new Set())
  const flip = (set: typeof setShut, key: string) =>
    set((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const toggle = (sha: string) =>
    setOpened((prev) => {
      const next = new Set(prev)
      if (next.has(sha)) next.delete(sha)
      else next.add(sha)
      return next
    })
  const layerThreads = (sha: string, layer: ResolvedLayer) =>
    layer.files.reduce((n, f) => n + (threadsBySha?.get(sha)?.get(f.file.path)?.length ?? 0), 0)
  const threadCount = (sha: string, files: readonly FileChange[] | undefined) =>
    (files ?? []).reduce(
      (n, f) => n + (threadsBySha?.get(sha)?.get(f.path)?.length ?? 0),
      messageThreads?.get(sha)?.length ?? 0,
    )

  const unlayered = commits.filter((c) => c.stats.files > 0 && !layeredShas.has(c.sha)).length
  const stalledShas =
    commitLayersRequest?.request === 'stalled' && commitLayersRequest.shas.length > 1
      ? commitLayersRequest.shas
      : null
  const layerAll = onLayerAll !== undefined && (stalledShas !== null || unlayered >= 2)
  const head =
    source || layerAll ? (
      <div className="lr-head">
        <div className="lr-head-row">
          {source}
          {layerAll && (
            <button
              type="button"
              className="btn btn-ghost btn-sm lr-layer-all"
              aria-label={
                stalledShas
                  ? `No layers came back, ask again for ${stalledShas.length} commits`
                  : `Layer all ${unlayered} commits without layers`
              }
              data-tip={
                stalledShas
                  ? 'No layers came back · ask again'
                  : 'Ask the agent for the layers of every commit that has none'
              }
              onClick={() => (stalledShas ? onLayerAll(stalledShas) : onLayerAll())}
            >
              <Icon name="sparkle" size="sm" />
              {stalledShas ? 'Ask again' : 'Layer all'}
            </button>
          )}
        </div>
      </div>
    ) : null

  if (error) {
    return (
      <>
        {head}
        <div className="rail-empty">{error}</div>
      </>
    )
  }
  if (commits.length === 0) {
    return (
      <div className="rail-scroll">
        <div className="rail-empty">
          {loading
            ? 'reading the commits…'
            : 'No commits to step through — this review is of uncommitted changes. Open one against a branch to read it commit by commit.'}
        </div>
      </div>
    )
  }
  return (
    <>
      {head}
      <div className="rail-scroll">
        {commits.map((commit) => {
          const files = filesBySha.get(commit.sha)
          const open = opened.has(commit.sha)
          const pending = commit.sha === UNCOMMITTED
          const layers = layersBySha?.get(commit.sha)
          const hasLayers = layers !== undefined && layers.length > 0
          const rowOpen = hasLayers ? !shut.has(commit.sha) : open
          const view = hasLayers && !byFiles.has(commit.sha) ? 'layers' : 'files'
          const active = commit.sha === activeSha
          // Background layers fold into one row, as on the Steps rail; the
          // reviewer's place in one keeps it open.
          const front = (layers ?? []).flatMap((layer, index) =>
            layer.kind === 'background' ? [] : [{ layer, index }],
          )
          const background = (layers ?? []).flatMap((layer, index) =>
            layer.kind === 'background' ? [{ layer, index }] : [],
          )
          const bgKey = `${commit.sha}:background`
          const bgOpen =
            opened.has(bgKey) ||
            (active && background.some(({ layer }) => layerKey(layer) === activeLayerKey))
          const bgStats = background.reduce(
            (sum, { layer }) => {
              const st = layerLineStats(layer)
              return {
                additions: sum.additions + st.additions,
                deletions: sum.deletions + st.deletions,
              }
            },
            { additions: 0, deletions: 0 },
          )
          const renderLayer = (layer: ResolvedLayer, index: number) => {
            const key = layerKey(layer)
            const layerOpen = opened.has(`${commit.sha}:${key}`)
            return (
              <div key={key} className="ch-layer">
                <LayerRow
                  label={layer.derived ? 'Not in any layer' : undefined}
                  layer={layer}
                  index={index}
                  current={active && key === activeLayerKey}
                  open={layerOpen}
                  onToggleOpen={() => toggle(`${commit.sha}:${key}`)}
                  viewed={viewed}
                  threadCount={layerThreads(commit.sha, layer)}
                  onPick={() => onPickLayer?.(commit.sha, key)}
                  onMarkFiles={onMarkLayerFiles}
                  onClearFiles={onClearLayerFiles}
                />
                {layerOpen && layer.files.length > 0 && (
                  <div className="ch-files">
                    <LayerFiles
                      layer={layer}
                      viewed={viewed}
                      {...tree}
                      threads={threadsBySha?.get(commit.sha)}
                      selectedPath={active ? tree.selectedPath : null}
                      onPickFile={
                        tree.onPickFile
                          ? (path) => {
                              if (!active || key !== activeLayerKey) {
                                onPickLayer?.(commit.sha, key)
                              }
                              tree.onPickFile?.(path)
                            }
                          : undefined
                      }
                      onToggleFileViewed={onToggleLayerFileViewed}
                      onMarkFiles={onMarkLayerFiles}
                      onClearFiles={onClearLayerFiles}
                    />
                  </div>
                )}
              </div>
            )
          }
          return (
            <div key={commit.sha} className="ch-layer">
              {pending && <div className="rail-rule" />}
              <CommitRow
                commit={commit}
                files={files}
                current={commit.sha === activeSha}
                open={rowOpen}
                onToggleOpen={() => (hasLayers ? flip(setShut, commit.sha) : toggle(commit.sha))}
                viewed={viewed}
                threadCount={threadCount(commit.sha, files)}
                onPick={() => onPick(commit.sha)}
                onMarkFiles={onMarkCommitFiles}
                onClearFiles={onClearCommitFiles}
                layering={
                  commitLayersRequest?.shas.includes(commit.sha)
                    ? commitLayersRequest.request
                    : undefined
                }
                layered={layeredShas.has(commit.sha)}
                onLayer={
                  onLayerCommit && files && files.length > 0 && !stalledShas?.includes(commit.sha)
                    ? () => onLayerCommit(commit.sha)
                    : undefined
                }
              />
              {hasLayers && rowOpen && (
                <div className="cr-view">
                  <button
                    type="button"
                    className={`cr-view-pill${view === 'layers' ? ' cr-view-on' : ''}`}
                    aria-pressed={view === 'layers'}
                    onClick={() => view !== 'layers' && flip(setByFiles, commit.sha)}
                  >
                    {plural(
                      front.filter(({ layer }) => !layer.derived).length + background.length,
                      'layer',
                    )}
                  </button>
                  <button
                    type="button"
                    className={`cr-view-pill${view === 'files' ? ' cr-view-on' : ''}`}
                    aria-pressed={view === 'files'}
                    onClick={() => view !== 'files' && flip(setByFiles, commit.sha)}
                  >
                    {plural(files?.length ?? commit.stats.files, 'file')}
                  </button>
                </div>
              )}
              {hasLayers && rowOpen && view === 'layers' && (
                <div className="ch-steps">
                  {front.map(({ layer, index }) => renderLayer(layer, index))}
                  {background.length > 0 && (
                    <button
                      type="button"
                      className="lr-sec"
                      aria-expanded={bgOpen}
                      title="Tests, docs and wiring: open one to check something."
                      onClick={() => toggle(bgKey)}
                    >
                      <span className="lr-sec-name">Other changes</span>
                      <span className="lr-sec-n">{background.length}</span>
                      <span className="lr-sec-stat">
                        {bgStats.additions > 0 && (
                          <span className="stat-add">+{bgStats.additions.toLocaleString()}</span>
                        )}
                        {bgStats.additions > 0 && bgStats.deletions > 0 && ' '}
                        {bgStats.deletions > 0 && (
                          <span className="stat-del">−{bgStats.deletions.toLocaleString()}</span>
                        )}
                      </span>
                      <Icon
                        name="chev"
                        size="sm"
                        className={`chevron lr-sec-chev${bgOpen ? '' : ' chevron-shut'}`}
                      />
                    </button>
                  )}
                  {background.length > 0 && bgOpen && (
                    <div className="lr-bg">
                      {background.map(({ layer, index }) => renderLayer(layer, index))}
                    </div>
                  )}
                </div>
              )}
              {rowOpen && view === 'files' && files && files.length > 0 && (
                <div className="ch-files">
                  <FileTree
                    files={files}
                    viewed={viewed}
                    {...tree}
                    threads={threadsBySha?.get(commit.sha)}
                    selectedPath={commit.sha === activeSha ? tree.selectedPath : null}
                    onPickFile={
                      tree.onPickFile
                        ? (path) => {
                            if (commit.sha !== activeSha) onPick(commit.sha)
                            tree.onPickFile?.(path)
                          }
                        : undefined
                    }
                    onToggleFileViewed={
                      tree.onToggleFileViewed && commit.sha === activeSha
                        ? tree.onToggleFileViewed
                        : undefined
                    }
                    onMarkFiles={
                      onMarkCommitFiles
                        ? (paths) => onMarkCommitFiles(files.filter((f) => paths.includes(f.path)))
                        : undefined
                    }
                    onClearFiles={
                      onClearCommitFiles
                        ? (paths) => onClearCommitFiles(files.filter((f) => paths.includes(f.path)))
                        : undefined
                    }
                  />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}
