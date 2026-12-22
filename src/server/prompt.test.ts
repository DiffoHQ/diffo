import { describe, expect, it } from 'vitest'
import { fixturePr } from '../forge/fixture.js'
import { BRIEF_MAX_WORDS } from '../shared/brief.js'
import { BUILT_IN_PRESETS } from '../shared/presets.js'
import { type Anchor, describeAnchor, type ReviewThread } from '../shared/review.js'
import { BUILT_IN_ROLES } from '../shared/roles.js'
import type { Changeset } from '../shared/types.js'
import { DEFAULT_VOICE } from '../shared/voice.js'
import { DEV_SKILL_NAME, SKILL_NAME } from '../skill.js'
import {
  ACK_NEXT_STEP,
  AUTHOR_DOCTRINE,
  ackStep,
  BRIEF,
  briefAsk,
  buildClearedPrompt,
  buildCoalescedPrompt,
  buildConnectAsk,
  buildFinishPrompt,
  buildLayersAddPrompt,
  buildLayersRequestPrompt,
  buildPresetThreadPrompt,
  buildReviewerAsk,
  buildReviewerRequestPrompt,
  buildRoleThreadPrompt,
  buildSubmittedPrompt,
  buildThreadPrompt,
  CLI,
  CLI_COMMANDS,
  captureAnchor,
  doctrineFor,
  GUIDE,
  GUIDE_CLASSDEFS,
  guideInherit,
  guideNudge,
  HELP_AGENT_PR,
  hunkListLines,
  LAYERS,
  layersAtOpenNote,
  layersIncompleteStep,
  layersNudge,
  layersSharedError,
  nextStepFor,
  OWED_LAYERS,
  owedEntry,
  ownPrAsk,
  POLL_FIRST,
  POLL_STANCE,
  PR_COMMENT_DOCTRINE,
  PR_DOCTRINE,
  REVIEWER_AGENT_DOCTRINE,
  REVIEWER_BRIEF,
  REVIEWER_HANDS_OFF,
  REVIEWER_NEXT_STEP,
  reminderStep,
  replyProtocol,
  reviewerCommands,
  reviewerDoctrineFor,
  reviewerSetNudge,
  timeoutMessage,
  voiceLines,
} from './prompt.js'

const repo = { path: '/tmp/demo', name: 'demo', branch: 'main', worktree: null }
const ctx = { repo }

function changeset(over: Partial<Changeset> = {}): Changeset {
  return {
    version: 1,
    spec: { kind: 'working-tree' },
    repo,
    files: [
      {
        path: 'src/a.ts',
        oldPath: null,
        status: 'modified',
        kind: 'text',
        staged: false,
        hunks: [],
      },
      {
        path: 'src/new.ts',
        oldPath: null,
        status: 'added',
        kind: 'text',
        staged: false,
        hunks: [],
      },
      {
        path: 'src/b.ts',
        oldPath: 'src/old.ts',
        status: 'renamed',
        kind: 'text',
        staged: false,
        hunks: [],
      },
    ],
    stats: { files: 3, additions: 40, deletions: 12 },
    ...over,
  }
}

function thread(over: Partial<ReviewThread> = {}): ReviewThread {
  return {
    id: 't-1',
    anchor: { kind: 'hunk', hunkId: 'h1', path: 'src/a.ts', side: 'new', line: 12 },
    state: 'sent',
    codeContext: '+const x = 1',
    codeChanged: false,
    messages: [
      { id: 'm1', author: 'reviewer', text: 'rename x to count', at: '2026-08-03T00:00:00Z' },
    ],
    createdAt: '2026-08-03T00:00:00Z',
    updatedAt: '2026-08-03T00:00:00Z',
    ...over,
  }
}

describe('buildThreadPrompt', () => {
  it('replays an artifact as a one-line stand-in, never its html', () => {
    const prompt = buildThreadPrompt(
      thread({
        messages: [
          {
            id: 'm0',
            author: 'agent',
            text: 'see\n\n```artifact title="Flow"\n<svg>secret-markup</svg>\n```',
            at: '2026-08-03T00:00:00Z',
          },
          { id: 'm1', author: 'reviewer', text: 'nice', at: '2026-08-03T00:00:00Z' },
        ],
      }),
      { repo },
    )
    expect(prompt).toContain('[artifact "Flow"')
    expect(prompt).not.toContain('secret-markup')
  })

  it('carries anchor, thread id, code context, messages, and the CLI protocol', () => {
    const prompt = buildThreadPrompt(thread(), { repo })
    expect(prompt).toContain('src/a.ts:12 (new side)')
    expect(prompt).toContain('id: t-1')
    expect(prompt).toContain('+const x = 1')
    expect(prompt).toContain('- reviewer: rename x to count')
    expect(prompt).toContain('npx -y @diffohq/diffo reply <threadId> --message')
    expect(prompt).toContain('npx -y @diffohq/diffo comment [<file>]')
    expect(prompt).toContain('npx -y @diffohq/diffo poll')
    expect(prompt).not.toContain('reply_to_thread')
    expect(prompt).not.toContain('curl')
    expect(prompt).not.toContain('review.json')
  })

  it('omits the diff block when there is no code context', () => {
    const prompt = buildThreadPrompt(
      thread({ anchor: { kind: 'file', path: 'src/a.ts' }, codeContext: null }),
      ctx,
    )
    expect(prompt).not.toContain('```diff')
    expect(prompt).toContain('src/a.ts')
  })
})

describe('prompt context (A1)', () => {
  it('thread prompts carry the one-line spec — not the file list', () => {
    const prompt = buildThreadPrompt(thread(), { repo, changeset: changeset() })
    expect(prompt).toContain(
      'The changeset under review: the working tree against HEAD — 3 files, +40 −12.',
    )
    expect(prompt).not.toContain('- M src/a.ts')
    expect(prompt).not.toContain('- A src/new.ts')
  })

  it('branch specs name the base', () => {
    const prompt = buildThreadPrompt(thread(), {
      repo,
      changeset: changeset({ spec: { kind: 'branch', base: 'main' } }),
    })
    expect(prompt).toContain('against merge-base(`main`, HEAD)')
  })

  it('the finish prompt caps the file list honestly', () => {
    const files = Array.from({ length: 45 }, (_, i) => ({
      path: `src/f${i}.ts`,
      oldPath: null,
      status: 'modified' as const,
      kind: 'text' as const,
      staged: false,
      hunks: [],
    }))
    const prompt = buildFinishPrompt(
      [thread()],
      { repo, changeset: changeset({ files, stats: { files: 45, additions: 1, deletions: 0 } }) },
      { viewedHunks: 1, totalHunks: 1, skippedFiles: [] },
    )
    expect(prompt).toContain('- … and 5 more')
    expect(prompt).not.toContain('src/f44.ts')
  })

  it('the finish prompt lists a thread held for the human, never as one to answer', () => {
    const held = thread({ id: 't-held', needsYou: 'reviewer' })
    const prompt = buildFinishPrompt(
      [held, thread({ id: 't-2' })],
      { repo, changeset: null },
      {
        viewedHunks: 1,
        totalHunks: 1,
        skippedFiles: [],
      },
    )
    expect(prompt).toContain("1 thread between you and a reviewer agent waits for the human's word")
    expect(prompt).toContain('- t-held — ')
    expect(prompt).toContain('1 review thread to act on')
    expect(prompt).not.toContain('id: t-held')
  })

  it('sibling threads appear as one-liners, marked context-only', () => {
    const sibling = thread({
      id: 't-2',
      anchor: { kind: 'file', path: 'src/other.ts' },
      messages: [{ id: 'm', author: 'reviewer', text: 'drop this helper\nlong detail', at: '' }],
    })
    const prompt = buildThreadPrompt(thread(), { repo, siblings: [sibling] })
    expect(prompt).toContain('## Other review threads (context only — do not act on them here)')
    expect(prompt).toContain('- src/other.ts — "drop this helper"')
    expect(prompt).not.toContain('long detail')
  })

  it('no siblings → no sibling section', () => {
    expect(buildThreadPrompt(thread(), ctx)).not.toContain('Other review threads')
  })

  it('the coalesced prompt renders siblings too — same section, same exclusions', () => {
    const sibling = thread({
      id: 't-9',
      anchor: { kind: 'file', path: 'src/other.ts' },
      messages: [{ id: 'm', author: 'reviewer', text: 'drop this helper', at: '' }],
    })
    const prompt = buildCoalescedPrompt([thread(), thread({ id: 't-2' })], {
      repo,
      siblings: [sibling],
    })
    expect(prompt).toContain('## Other review threads (context only — do not act on them here)')
    expect(prompt).toContain('- src/other.ts — "drop this helper"')
  })

  it('the closing note leads: quoted verbatim before coverage when no thread carries it', () => {
    // No thread carries the note — a finish recorded before closing notes were
    // threads, or one over a changeset with nothing left to anchor to.
    const prompt = buildFinishPrompt(
      [],
      { repo, changeset: null },
      {
        viewedHunks: 1,
        totalHunks: 1,
        skippedFiles: [],
        note: 'all good\nmerge it please',
      },
    )
    expect(prompt).toContain('> all good')
    expect(prompt).toContain('> merge it please')
    expect(prompt.indexOf('> all good')).toBeLessThan(prompt.indexOf('Coverage:'))
  })

  it('the closing-note thread leads the batch, quoted once, with a reply id', () => {
    const note = thread({
      id: 't-note',
      anchor: { kind: 'changeset' },
      closingNote: true,
      codeContext: null,
      messages: [
        { id: 'm-note', author: 'reviewer', text: 'solid overall', at: '2026-08-03T00:00:00Z' },
      ],
    })
    const prompt = buildFinishPrompt(
      [thread(), note],
      { repo, changeset: null },
      {
        viewedHunks: 1,
        totalHunks: 1,
        skippedFiles: [],
        note: 'solid overall',
      },
    )
    expect(prompt).toContain('Thread 1 [their closing note on the whole review]')
    expect(prompt).toContain('id: t-note')
    // Pointed at from the top rather than quoted twice.
    expect(prompt).toContain('Their closing note is Thread 1 below')
    expect(prompt.match(/solid overall/g)).toHaveLength(1)
    expect(prompt).toContain('The closing note speaks for the whole review')
    expect(prompt.indexOf('id: t-note')).toBeLessThan(prompt.indexOf('id: t-1'))
  })

  it('a finish that asks for the layers on the PR tells the agent when and how to share', () => {
    const coverage = { viewedHunks: 2, totalHunks: 2, skippedFiles: [] }
    const plain = buildFinishPrompt([], { repo, changeset: null }, coverage)
    expect(plain).not.toContain(CLI_COMMANDS.share)
    const asked = buildFinishPrompt(
      [],
      { repo, changeset: null },
      { ...coverage, shareLayers: true },
    )
    expect(asked).toContain(`run \`${CLI_COMMANDS.share}\``)
    expect(asked).toContain('right after you open one')
    expect(asked).toContain('post fresh layers before sharing')
    // Still the green light: the errand rides on top of it.
    expect(asked).toContain('green light')
  })

  it('an empty finish over a fully-read changeset is a green light — and only that one', () => {
    const clean = buildFinishPrompt(
      [],
      { repo, changeset: null },
      { viewedHunks: 2, totalHunks: 2, skippedFiles: [] },
    )
    expect(clean).toContain('green light')

    // Anything unread, outgoing, or said in a note means the silence isn't approval.
    const partial = buildFinishPrompt(
      [],
      { repo, changeset: null },
      { viewedHunks: 1, totalHunks: 2, skippedFiles: ['a.ts'] },
    )
    expect(partial).not.toContain('green light')
    expect(partial).toContain('No open review threads')

    const withThreads = buildFinishPrompt(
      [thread()],
      { repo, changeset: null },
      { viewedHunks: 2, totalHunks: 2, skippedFiles: [] },
    )
    expect(withThreads).not.toContain('green light')

    const noted = buildFinishPrompt(
      [],
      { repo, changeset: null },
      { viewedHunks: 2, totalHunks: 2, skippedFiles: [], note: 'hold on, thinking' },
    )
    expect(noted).not.toContain('green light')
  })

  it('the finish prompt carries the full frame — coverage needs the file list', () => {
    const prompt = buildFinishPrompt(
      [thread()],
      { repo, changeset: changeset() },
      {
        viewedHunks: 1,
        totalHunks: 1,
        skippedFiles: [],
      },
    )
    expect(prompt).toContain('## The changeset under review')
    expect(prompt).toContain('- M src/a.ts')
    expect(prompt).toContain('- R src/old.ts → src/b.ts')
  })
})

describe('reply protocol rules', () => {
  it('every prompt carries scope, staleness, resolution, and reply-shape rules', () => {
    for (const prompt of [
      buildThreadPrompt(thread(), ctx),
      buildCoalescedPrompt([thread(), thread({ id: 't-2' })], ctx),
      buildFinishPrompt([thread()], ctx, { viewedHunks: 1, totalHunks: 1, skippedFiles: [] }),
    ]) {
      expect(prompt).toMatch(/change only what these threads ask about/i)
      expect(prompt).toMatch(/re-read the current file/i)
      expect(prompt).toMatch(/the reviewer's call/i)
      expect(prompt).toMatch(/what changed and where/i)
      expect(prompt).toMatch(/don't paste the\s+diff/i)
      expect(prompt).toMatch(/verify it the cheapest honest way/i)
    }
  })

  it('the undirected v1 instruction stays retired', () => {
    expect(buildThreadPrompt(thread(), ctx)).not.toMatch(/apply the fix, or answer the question/i)
  })

  it('a batch tells the agent to read everything before editing; one thread does not', () => {
    const readFirst = /read every thread before you start editing/i
    expect(buildCoalescedPrompt([thread(), thread({ id: 't-2' })], ctx)).toMatch(readFirst)
    expect(
      buildFinishPrompt([thread(), thread({ id: 't-2' })], ctx, {
        viewedHunks: 1,
        totalHunks: 1,
        skippedFiles: [],
      }),
    ).toMatch(readFirst)
    expect(buildThreadPrompt(thread(), ctx)).not.toMatch(readFirst)
  })

  it('a thread the agent answered last collapses to one line — history and snapshot stay behind', () => {
    const answered = thread({
      id: 't-a',
      messages: [
        { id: 'm1', author: 'reviewer', text: 'why?', at: '' },
        { id: 'm2', author: 'agent', text: 'because.', at: '' },
      ],
    })
    const prompt = buildFinishPrompt([answered, thread({ id: 't-2' })], ctx, {
      viewedHunks: 1,
      totalHunks: 1,
      skippedFiles: [],
    })
    expect(prompt).toContain(
      '1 thread you already answered, with nothing new since — no reply owed, not repeated here:',
    )
    expect(prompt).toContain('- t-a — src/a.ts:12 (new side)')
    // No full block: no id line, no re-shipped history.
    expect(prompt).not.toContain('id: t-a')
    expect(prompt).not.toContain('because.')
    // The fresh thread still travels whole.
    expect(prompt).toContain('id: t-2')
  })

  it('a --more reply does not count as answered — Finish still ships the thread whole', () => {
    const promised = thread({
      id: 't-p',
      awaitingFollowUp: true,
      messages: [
        { id: 'm1', author: 'reviewer', text: 'why?', at: '' },
        { id: 'm2', author: 'agent', text: 'digging in — back soon', at: '' },
      ],
    })
    const prompt = buildFinishPrompt([promised], ctx, {
      viewedHunks: 1,
      totalHunks: 1,
      skippedFiles: [],
    })
    expect(prompt).toContain('id: t-p')
    expect(prompt).not.toContain('you already answered')
  })

  it('a closing note the agent already replied to still leads the batch in full', () => {
    const note = thread({
      id: 't-note',
      anchor: { kind: 'changeset' },
      closingNote: true,
      codeContext: null,
      messages: [
        { id: 'm1', author: 'reviewer', text: 'solid overall', at: '' },
        { id: 'm2', author: 'agent', text: 'thanks — noted.', at: '' },
      ],
    })
    const prompt = buildFinishPrompt([note], ctx, {
      viewedHunks: 1,
      totalHunks: 1,
      skippedFiles: [],
      note: 'solid overall',
    })
    expect(prompt).toContain('id: t-note')
    expect(prompt).not.toContain('you already answered')
  })

  it('skipped files earn the comment-thread nudge; full coverage stays silent', () => {
    const coverage = (skippedFiles: string[]) => ({ viewedHunks: 1, totalHunks: 2, skippedFiles })
    const nudged = buildFinishPrompt([thread()], ctx, coverage(['src/risky.ts']))
    expect(nudged).toContain('Not marked read: src/risky.ts.')
    expect(nudged).toMatch(/say so in a comment thread/i)
    expect(nudged).toMatch(/replies to take it up, or resolves it/i)
    expect(buildFinishPrompt([thread()], ctx, coverage([]))).not.toMatch(/not marked read/i)
  })

  it('the three coverage buckets are named for what they are, never one accusation', () => {
    const prompt = buildFinishPrompt([thread()], ctx, {
      viewedHunks: 2,
      totalHunks: 6,
      viewedFiles: 1,
      totalFiles: 4,
      skippedFiles: ['src/skipped.ts'],
      changedFiles: ['src/moved.ts'],
      commentedUnread: ['src/discussed.ts'],
    })
    expect(prompt).not.toMatch(/never opened/i)
    expect(prompt).toContain(
      'Changed after the reviewer read them (their read marks were revoked): src/moved.ts.',
    )
    expect(prompt).toContain('Commented on but not marked read: src/discussed.ts.')
    expect(prompt).toContain('Not marked read: src/skipped.ts.')
    expect(prompt).toMatch(/left the not-marked-read files unread/i)
  })

  it('a thread the agent went quiet on is named, counted, and put first', () => {
    const prompt = buildFinishPrompt(
      [thread({ id: 't-1', unanswered: true }), thread({ id: 't-2' })],
      ctx,
      { viewedHunks: 1, totalHunks: 1, skippedFiles: [] },
    )
    expect(prompt).toContain('1 of the threads below you were already given once')
    expect(prompt).toContain('YOU NEVER ANSWERED THIS')
    expect(prompt).toMatch(/reason you are not acting/i)
  })

  it('a clean batch carries no accusation', () => {
    const prompt = buildFinishPrompt([thread()], ctx, {
      viewedHunks: 1,
      totalHunks: 1,
      skippedFiles: [],
    })
    expect(prompt).not.toMatch(/already given once/i)
    expect(prompt).not.toMatch(/NEVER ANSWERED/)
  })

  it('the empty finish is not a dead end — a green light, and it says to keep listening', () => {
    const prompt = buildFinishPrompt([thread({ state: 'resolved' })], ctx, {
      viewedHunks: 1,
      totalHunks: 1,
      skippedFiles: [],
    })
    expect(prompt).toContain('green light')
    expect(prompt).toMatch(/keep listening/i)
    expect(prompt).toContain('poll')
  })

  it('caps the frozen snapshot honestly, naming the file to read instead', () => {
    const long = Array.from({ length: 40 }, (_, i) => `+line ${i}`).join('\n')
    const prompt = buildThreadPrompt(thread({ codeContext: long }), ctx)
    expect(prompt).toContain('+line 24')
    expect(prompt).not.toContain('+line 25')
    expect(prompt).toContain('(… and 15 more snapshot lines — read the current `src/a.ts` instead)')
  })

  it('a short snapshot travels whole — no cap note', () => {
    const prompt = buildThreadPrompt(thread(), ctx)
    expect(prompt).toContain('+const x = 1')
    expect(prompt).not.toContain('more snapshot lines')
  })

  it('a previously delivered thread does not re-ship its snapshot', () => {
    const prompt = buildThreadPrompt(thread({ deliveredThrough: '2026-08-03T01:00:00Z' }), ctx)
    expect(prompt).not.toContain('+const x = 1')
    expect(prompt).toContain(
      '(diff snapshot delivered to you earlier — read the current `src/a.ts` instead)',
    )
  })
})

describe('the compact protocol (repeat deliveries to the same session)', () => {
  it('keeps the contract essentials plus the pointer that reprints the rest', () => {
    const prompt = buildThreadPrompt(thread({ intent: 'fix' }), { repo, protocol: 'compact' })
    expect(prompt).toContain('help agent')
    expect(prompt).toContain(CLI_COMMANDS.reply)
    expect(prompt).toContain(CLI_COMMANDS.poll)
    expect(prompt).toMatch(/change only what these threads ask about/i)
    expect(prompt).toMatch(/`issue` threads want a code change/)
    expect(prompt).toMatch(/the reviewer's call/i)
  })

  it('is a fraction of the full protocol, and drops the full-only teaching', () => {
    const full = buildThreadPrompt(thread(), { repo })
    const compact = buildThreadPrompt(thread(), { repo, protocol: 'compact' })
    expect(compact.length).toBeLessThan(full.length / 2)
    // Comment-thread teaching and the mermaid guidance live in the full form only.
    expect(compact).not.toContain(CLI_COMMANDS.comment)
    expect(compact).not.toContain('mermaid')
  })

  it('the coalesced and finish prompts honor it too', () => {
    const coalesced = buildCoalescedPrompt([thread(), thread({ id: 't-2' })], {
      repo,
      protocol: 'compact',
    })
    expect(coalesced).toContain('Same protocol as your earlier deliveries')
    const finish = buildFinishPrompt(
      [thread()],
      { repo, protocol: 'compact' },
      {
        viewedHunks: 1,
        totalHunks: 1,
        skippedFiles: [],
      },
    )
    expect(finish).toContain('Same protocol as your earlier deliveries')
  })
})

describe('reviewer intent', () => {
  it('labels ride in the thread heading, Conventional Comments vocabulary', () => {
    const prompt = buildCoalescedPrompt(
      [thread({ id: 'q1', intent: 'question' }), thread({ id: 'f1', intent: 'fix' })],
      ctx,
    )
    expect(prompt).toContain('### Thread 1 [question]')
    expect(prompt).toContain('### Thread 2 [issue]')
    expect(prompt).not.toContain('nitpick')
  })

  it('contract lines appear once per prompt, only for the labels present', () => {
    const prompt = buildCoalescedPrompt(
      [thread({ id: 'q1', intent: 'question' }), thread({ id: 'q2', intent: 'question' })],
      ctx,
    )
    expect(prompt).toMatch(/`question` threads want an answer, not an edit/)
    expect(prompt.match(/want an answer, not an edit/g)).toHaveLength(1)
    expect(prompt).not.toContain('`issue` threads')
    expect(prompt).not.toContain('Unlabeled threads')
  })

  it('legacy threads without intent get the judgment fallback, no label', () => {
    const prompt = buildThreadPrompt(thread(), ctx)
    expect(prompt).toContain('### Thread 1 — src/a.ts:12 (new side)')
    expect(prompt).toContain('Unlabeled threads: judge from the text')
  })
})

describe('a thread on a layer', () => {
  const onLayer = thread({
    anchor: { kind: 'layer', layerId: 'L1', title: 'Contract' },
    codeContext: null,
    anchoredLayer: {
      title: 'Contract',
      summary: 'The parser returns null.\nCallers follow.',
      files: ['src/a.ts', 'src/b.ts'],
    },
    messages: [
      {
        id: 'm1',
        author: 'reviewer',
        text: 'why is b.ts in this step?',
        at: '2026-08-03T00:00:00Z',
      },
    ],
  })

  it('heads with the layer and quotes the step instead of a diff', () => {
    const prompt = buildThreadPrompt(onLayer, ctx)
    expect(prompt).toContain('### Thread 1 — layer "Contract"')
    expect(prompt).toContain('as it was when the comment was written')
    expect(prompt).toContain('- title: Contract')
    expect(prompt).toContain('- summary:\n  The parser returns null.\n  Callers follow.')
    expect(prompt).toContain('- files: `src/a.ts`, `src/b.ts`')
    expect(prompt).not.toContain('```diff')
    expect(prompt).not.toContain('line numbers are stale')
  })
})

describe('a thread on a commit', () => {
  const sha = 'a'.repeat(40)
  const onCommit = thread({
    anchor: { kind: 'commit', sha, subject: 'shout two' },
    codeContext: null,
    anchoredCommit: { subject: 'shout two', body: 'Because it matters.' },
    messages: [
      { id: 'm1', author: 'reviewer', text: 'say why, not what', at: '2026-08-03T00:00:00Z' },
    ],
  })

  it('heads with the commit and quotes its message instead of a diff', () => {
    const prompt = buildThreadPrompt(onCommit, ctx)
    expect(prompt).toContain('### Thread 1 — commit aaaaaaa "shout two"')
    expect(prompt).toContain('```text\nshout two\n\nBecause it matters.\n```')
    expect(prompt).not.toContain('```diff')
    expect(prompt).not.toContain('no longer on the branch')
  })

  it('says so when the commit left the branch', () => {
    const prompt = buildThreadPrompt({ ...onCommit, codeChanged: true }, ctx)
    expect(prompt).toContain('This commit is no longer on the branch under that message')
  })
})

describe('captureAnchor (what a new thread freezes)', () => {
  const hunk = {
    id: 'h1',
    path: 'src/a.ts',
    oldStart: 10,
    newStart: 10,
    lines: [
      { kind: 'context' as const, oldNo: 10, newNo: 10, text: 'function total() {' },
      { kind: 'del' as const, oldNo: 11, newNo: null, text: '  return sum' },
      { kind: 'add' as const, oldNo: null, newNo: 11, text: '  const t = round(sum)' },
      { kind: 'add' as const, oldNo: null, newNo: 12, text: '  return t' },
      { kind: 'context' as const, oldNo: 12, newNo: 13, text: '}' },
    ],
  }
  const withHunk = changeset({
    files: [
      {
        path: 'src/a.ts',
        oldPath: null,
        status: 'modified',
        kind: 'text',
        staged: false,
        hunks: [hunk],
      },
    ],
  })
  const anchor = (over: Partial<Extract<Anchor, { kind: 'hunk' }>> = {}): Anchor => ({
    kind: 'hunk',
    hunkId: 'h1',
    path: 'src/a.ts',
    side: 'new',
    line: 11,
    ...over,
  })

  it('freezes the whole hunk plus where the anchored line sits in it', () => {
    const capture = captureAnchor(withHunk, anchor())
    expect(capture?.codeContext).toBe(
      ' function total() {\n-  return sum\n+  const t = round(sum)\n+  return t\n }',
    )
    expect(capture?.anchored).toEqual({ start: 2, end: 2, text: '+  const t = round(sum)' })
  })

  it('a range covers every row between its lines', () => {
    const capture = captureAnchor(withHunk, anchor({ endLine: 12 }))
    expect(capture?.anchored).toEqual({
      start: 2,
      end: 3,
      text: '+  const t = round(sum)\n+  return t',
    })
  })

  it('old-side anchors resolve against the old numbering — deleted lines included', () => {
    const capture = captureAnchor(withHunk, anchor({ side: 'old' }))
    expect(capture?.anchored).toEqual({ start: 1, end: 1, text: '-  return sum' })
  })

  it('a line the hunk does not carry still freezes the snapshot, just unmarked', () => {
    const capture = captureAnchor(withHunk, anchor({ line: 99 }))
    expect(capture?.codeContext).toContain('round(sum)')
    expect(capture?.anchored).toBeUndefined()
  })

  it('non-hunk anchors and vanished hunks capture nothing', () => {
    expect(captureAnchor(withHunk, { kind: 'file', path: 'src/a.ts' })).toBeNull()
    expect(captureAnchor(withHunk, anchor({ hunkId: 'gone' }))).toBeNull()
  })

  it('a layer anchor freezes the step as outlined, ranges and all — no diff snapshot', () => {
    const layers = {
      items: [
        {
          id: 'L1',
          title: 'Contract',
          summary: 'The parser returns null.',
          files: ['src/a.ts:1-9', { path: 'src/b.ts', note: 'callers' }],
        },
      ],
      postedAt: '',
    }
    expect(
      captureAnchor(withHunk, { kind: 'layer', layerId: 'L1', title: 'Contract' }, layers),
    ).toEqual({
      codeContext: null,
      anchoredLayer: {
        title: 'Contract',
        summary: 'The parser returns null.',
        // The part of a file the step holds is what the comment was about.
        files: ['src/a.ts:1-9', 'src/b.ts'],
      },
    })
    expect(
      captureAnchor(withHunk, { kind: 'layer', layerId: 'L9', title: 'Gone' }, layers),
    ).toBeNull()
  })

  it('caps the frozen text of a huge range, keeping its head', () => {
    const lines = Array.from({ length: 30 }, (_, i) => ({
      kind: 'add' as const,
      oldNo: null,
      newNo: i + 1,
      text: `line ${i + 1}`,
    }))
    const big = changeset({
      files: [
        {
          path: 'src/a.ts',
          oldPath: null,
          status: 'modified',
          kind: 'text',
          staged: false,
          hunks: [{ id: 'h1', path: 'src/a.ts', oldStart: 1, newStart: 1, lines }],
        },
      ],
    })
    const capture = captureAnchor(big, anchor({ line: 1, endLine: 30 }))
    expect(capture?.anchored?.start).toBe(0)
    expect(capture?.anchored?.end).toBe(29)
    expect(capture?.anchored?.text.split('\n')).toHaveLength(10)
  })
})

describe('anchored threads in the prompt (the agent must find the commented code)', () => {
  const anchored = { start: 0, end: 0, text: '+const x = 1' }

  it('quotes the anchored line in the heading — the identifier that survives code movement', () => {
    const prompt = buildThreadPrompt(thread({ anchored }), ctx)
    expect(prompt).toContain('### Thread 1 — src/a.ts:12 (new side) — "const x = 1"')
  })

  it('a range heading quotes its first line as a start marker', () => {
    const prompt = buildThreadPrompt(
      thread({
        anchor: {
          kind: 'hunk',
          hunkId: 'h1',
          path: 'src/a.ts',
          side: 'new',
          line: 12,
          endLine: 14,
        },
        anchored,
      }),
      ctx,
    )
    expect(prompt).toContain('src/a.ts:12-14 (new side) — starts at: "const x = 1"')
  })

  it('a range opening on a blank line quotes its first line with content', () => {
    const prompt = buildThreadPrompt(
      thread({
        anchor: {
          kind: 'hunk',
          hunkId: 'h1',
          path: 'src/a.ts',
          side: 'new',
          line: 12,
          endLine: 14,
        },
        anchored: { start: 0, end: 2, text: '+\n+  \n+const y = 2' },
      }),
      ctx,
    )
    expect(prompt).toContain('src/a.ts:12-14 (new side) — starts at: "const y = 2"')
  })

  it('an all-blank anchored range keeps the plain heading', () => {
    const prompt = buildThreadPrompt(thread({ anchored: { start: 0, end: 0, text: '+  ' } }), ctx)
    expect(prompt).toContain('### Thread 1 — src/a.ts:12 (new side)\n')
  })

  it('marks the commented lines inside the snapshot', () => {
    const prompt = buildThreadPrompt(
      thread({
        codeContext: ' before\n+const x = 1\n after',
        anchored: { start: 1, end: 1, text: '+const x = 1' },
      }),
      ctx,
    )
    expect(prompt).toContain('The commented change (`>` marks the commented lines):')
    expect(prompt).toContain('\n>+const x = 1\n')
    expect(prompt).toContain('\n before\n')
  })

  it('windows a long snapshot around the commented line, not the hunk head', () => {
    const long = Array.from({ length: 40 }, (_, i) => `+line ${i}`).join('\n')
    const prompt = buildThreadPrompt(
      thread({ codeContext: long, anchored: { start: 30, end: 30, text: '+line 30' } }),
      ctx,
    )
    expect(prompt).toContain('>+line 30')
    expect(prompt).not.toContain('+line 10\n')
    expect(prompt).toContain(
      '(windowed to the commented lines — 15 more snapshot lines around them; read the current `src/a.ts` for the full change)',
    )
  })

  it('warns when the code moved under the comment', () => {
    const prompt = buildThreadPrompt(thread({ anchored, codeChanged: true }), ctx)
    expect(prompt).toContain('its line numbers are stale')
  })

  it('a fresh new-side thread carries no warning', () => {
    const prompt = buildThreadPrompt(thread({ anchored }), ctx)
    expect(prompt).not.toContain('line numbers are stale')
    expect(prompt).not.toContain('removed code')
  })

  it('old-side anchors say the code is the old version, not the current file', () => {
    const prompt = buildThreadPrompt(
      thread({
        anchor: { kind: 'hunk', hunkId: 'h1', path: 'src/a.ts', side: 'old', line: 12 },
        codeContext: '-const x = 1',
        anchored: { start: 0, end: 0, text: '-const x = 1' },
      }),
      ctx,
    )
    expect(prompt).toContain('This comments on removed code')
  })

  it('a follow-up after resolve still shows the commented lines — the snapshot is gone', () => {
    const prompt = buildThreadPrompt(thread({ codeContext: null, anchored }), ctx)
    expect(prompt).toContain('The commented lines, as they were when the comment was written:')
    expect(prompt).toContain('+const x = 1')
  })

  it('threads from before anchoring existed render exactly as they used to', () => {
    const prompt = buildThreadPrompt(thread(), ctx)
    expect(prompt).toContain('The commented change:')
    expect(prompt).not.toContain('marks the commented lines')
    expect(prompt).not.toContain(' — "')
  })
})

describe('the poll envelope (next_step per payload kind)', () => {
  it('branches by kind — the empty finish is never told to act on threads', () => {
    expect(nextStepFor('threads', 2)).toMatch(/act on each thread/i)
    expect(nextStepFor('finish', 3)).toMatch(/work the whole batch/i)
    const empty = nextStepFor('finish', 0)
    expect(empty).toMatch(/nothing to act on/i)
    expect(empty).toMatch(/keep listening/i)
    expect(empty).not.toMatch(/act on each thread/i)
  })

  it('a layers payload starts the next poll first, then points at the post', () => {
    const step = nextStepFor('layers', 0)
    expect(step).toContain(CLI_COMMANDS.layers)
    expect(step).toContain(CLI_COMMANDS.layersStdin)
    expect(step.indexOf(CLI_COMMANDS.poll)).toBeLessThan(step.indexOf(CLI_COMMANDS.layers))
    expect(step).not.toMatch(/act on each thread/i)
  })

  it('a threads payload listens before it acts, and says a reply is what settles a thread', () => {
    const step = nextStepFor('threads', 2)
    expect(step).toContain(POLL_FIRST)
    expect(step.indexOf(CLI_COMMANDS.poll)).toBeLessThan(step.indexOf(CLI_COMMANDS.reply))
    expect(step).toMatch(/a reply is what settles a thread; a new poll does not/i)
    // Both harness shapes, because only the agent knows which it has.
    expect(POLL_FIRST).toMatch(/background task whose completion wakes you/)
    expect(POLL_FIRST).toMatch(/hold your turn \(a foreground poll\), act and reply first/)
    expect(POLL_FIRST).toMatch(/never a detached process/i)
  })

  it('a payload that lands mid-work says so, and one with debts points at "owed"', () => {
    expect(nextStepFor('threads', 1)).not.toMatch(/arrived while you were working/)
    expect(nextStepFor('threads', 1, { midWork: true })).toMatch(
      /^This arrived while you were working: read it before you go on/,
    )
    expect(nextStepFor('threads', 1)).not.toContain('"owed"')
    expect(nextStepFor('threads', 1, { owed: 2 })).toMatch(
      /"owed" lists 2 things handed to you earlier/,
    )
    expect(nextStepFor('preset', 0, { owed: 1 })).toMatch(/"owed" lists one thing/)
    // The finish lead wins: the reviewer being done is the bigger news.
    expect(nextStepFor('finish', 3, { midWork: true })).toMatch(/^The reviewer is done reading/)
  })

  it('a reminder says what happens to a thread that stays unanswered', () => {
    const step = reminderStep(3)
    expect(step).toContain(POLL_FIRST)
    expect(step).toContain(CLI_COMMANDS.reply)
    expect(step).toMatch(/--more/)
    expect(step).toMatch(/reminded 3 times with no reply is shown to the reviewer as "no answer"/)
    expect(timeoutMessage(0)).not.toContain('"owed"')
    expect(timeoutMessage(1)).toContain('"owed" lists one thing')
  })

  it("an owed entry is built from the thread's state, never its words", () => {
    const t = thread({ intent: 'fix' })
    expect(owedEntry(t, 6 * 60_000, 0)).toEqual({
      what: 'thread',
      id: t.id,
      where: describeAnchor(t.anchor),
      intent: 'issue',
      state: 'no reply yet',
      waiting: '6m',
    })
    expect(owedEntry({ ...t, state: 'addressed' }, 40_000, 2)).toMatchObject({
      state: 'code changed, no reply yet',
      waiting: '40s',
      reminders: 2,
    })
    expect(owedEntry({ ...t, awaitingFollowUp: true }, 0, 0).state).toMatch(/follow-up promised/)
    expect(JSON.stringify(owedEntry(t, 0, 0))).not.toContain(t.messages[0]!.text)
  })

  it('an ack says the one true thing about polling right now', () => {
    const owed = [owedEntry(thread({ intent: 'fix' }), 60_000, 0)]
    // Listening: never a second poll.
    const listening = ackStep(ACK_NEXT_STEP.reply, { listening: true, owed: [], waiting: 0 })
    expect(listening).toBe('Reply posted. Your poll is still listening: do not start another.')
    // Not listening, nothing owed: poll now.
    const idle = ackStep(ACK_NEXT_STEP.reply, { listening: false, owed: [], waiting: 2 })
    expect(idle).toContain(`No poll is listening: run \`${CLI_COMMANDS.poll}\` now`)
    expect(idle).toContain(POLL_STANCE)
    expect(idle).toContain('2 new items wait for it.')
    // Not listening, mid-batch: a foreground poll would block on nothing.
    const midBatch = ackStep(ACK_NEXT_STEP.reply, { listening: false, owed, waiting: 0 })
    expect(midBatch).toContain(`Still owed: ${owed[0]!.id} (`)
    expect(midBatch).toMatch(/if it would hold your turn, finish what you owe first, then run it/)
    // The server could not say: cover both.
    expect(ackStep(ACK_NEXT_STEP.reply, null)).toMatch(/if none is running, run/)
    // Owed layers alone do not make it a mid-batch.
    expect(
      ackStep(ACK_NEXT_STEP.comment, {
        listening: false,
        owed: [{ ...OWED_LAYERS, waiting: '2m' }],
        waiting: 0,
      }),
    ).toContain('No poll is listening: run')
  })

  it('a cleared payload points at the guide, then back to the poll', () => {
    const step = nextStepFor('cleared', 0)
    expect(step).toMatch(/guide/i)
    expect(step).toMatch(/keep listening/i)
    expect(step).not.toMatch(/act on each thread/i)
  })

  it('every ack teaches the next step; end pairs the prohibition with its alternative', () => {
    // Whether to poll is not an ack's to say on its own: `ackStep` adds it
    // from the review's state (see the test above).
    for (const [key, step] of Object.entries(ACK_NEXT_STEP)) {
      if (key === 'end' || key === 'replyAsked' || key === 'reviewerSuggested') continue
      expect(step, key).not.toMatch(/\bpoll\b/)
    }
    expect(ACK_NEXT_STEP.replyMore).toMatch(/stays owed until the follow-up lands as a plain reply/)
    expect(ACK_NEXT_STEP.comment).toMatch(/replies to take it up, or resolves it/i)
    expect(ACK_NEXT_STEP.end).toMatch(/do not reopen or re-poll/i)
    expect(ACK_NEXT_STEP.end).toMatch(/directly in the conversation/i)
  })
})

describe('buildConnectAsk (what the reviewer pastes to bring an agent in)', () => {
  it('names this review by its repo, so any session lands on it', () => {
    expect(buildConnectAsk(false, '/Users/me/code/app', '/Users/me')).toBe(
      'connect to the diffo review in ~/code/app',
    )
    expect(buildConnectAsk(false, '/srv/app', '/Users/me')).toBe(
      'connect to the diffo review in /srv/app',
    )
  })

  it('only folds a real home prefix into ~', () => {
    expect(buildConnectAsk(false, '/Users/me', '/Users/me')).toBe(
      'connect to the diffo review in ~',
    )
    expect(buildConnectAsk(false, '/Users/meg/app', '/Users/me')).toContain('/Users/meg/app')
  })

  it('wakes the skill by name — the dev one only answers its slash command', () => {
    expect(buildConnectAsk(false, '/r', '/h')).toContain(SKILL_NAME)
    expect(buildConnectAsk(true, '/r', '/h')).toBe(`/${DEV_SKILL_NAME} connect to the review in /r`)
  })

  it('teaches no loop — that is what the skill is for', () => {
    expect(buildConnectAsk(false, '/r', '/h')).not.toContain('poll')
  })
})

describe('the brief: a pull request’s guide', () => {
  const pr = changeset({ pr: fixturePr() })

  it('is always asked for on a pull request, never left to judgment', () => {
    expect(PR_DOCTRINE.brief).toBe(briefAsk())
    expect(AUTHOR_DOCTRINE.brief).toBeUndefined()
    expect(PR_DOCTRINE.guide.when).toBe(BRIEF.when)
    expect(PR_DOCTRINE.guide.when).not.toMatch(/skip/)
  })

  it('asks the two questions, names the cap, and keeps the stance', () => {
    const ask = briefAsk()
    expect(ask).toContain(CLI_COMMANDS.brief)
    expect(ask).toMatch(/what is this pull request for/)
    expect(ask).toMatch(/what is different once it merges/)
    expect(ask).toContain('No behaviour should change')
    expect(ask).toContain(`${BRIEF_MAX_WORDS} words`)
    expect(ask).toMatch(/is refused/)
    expect(ask).toContain(GUIDE.stance)
    // The picture is the exception, and the list belongs to the layers.
    expect(ask).toMatch(/most briefs have none/)
    expect(ask).toMatch(/Not in it: a list of files or of changes/)
  })

  it('opens a pull request with the brief, not the author’s guide', () => {
    const nudge = guideNudge(false, PR_DOCTRINE)!
    expect(nudge).toContain(CLI_COMMANDS.brief)
    expect(nudge.indexOf('share the URL')).toBeLessThan(nudge.indexOf('post the brief'))
    expect(nudge).not.toMatch(/if this changeset needs it/)
    expect(guideNudge(true, PR_DOCTRINE)).toBeNull()
    // The author's own nudge is untouched.
    expect(guideNudge(false)).not.toContain('--brief')
  })

  it('goes out before the layers when the open asks for them', () => {
    for (const mode of ['auto', 'always'] as const) {
      const note = layersAtOpenNote(mode, PR_DOCTRINE)
      expect(note).toContain(CLI_COMMANDS.brief)
      expect(note.indexOf('post the brief')).toBeLessThan(note.indexOf('answer the layers ask'))
      expect(note).not.toMatch(/Post no guide comment/)
    }
    expect(layersAtOpenNote('auto', PR_DOCTRINE)).toMatch(/skip it out loud/)
    expect(layersAtOpenNote('always', PR_DOCTRINE)).not.toMatch(/skip it out loud/)
  })

  it('still waives the guide when the author’s own review is layered at open', () => {
    expect(layersAtOpenNote('auto')).toMatch(/Post no guide comment/)
    expect(layersAtOpenNote('auto')).not.toContain('--brief')
  })

  it('rides the layers ask the open made, since a poll that holds the turn sees only that', () => {
    const asked = buildLayersRequestPrompt({ repo, changeset: pr }, null, {
      kind: 'auto',
      atOpen: 'auto',
    })
    expect(asked).toContain(CLI_COMMANDS.brief)
    expect(asked).toMatch(/If you have not posted the brief yet, it comes first/)
    expect(asked).not.toMatch(/post no guide comment/)
    // The reviewer's own ask, later, is about the layers alone.
    expect(buildLayersRequestPrompt({ repo, changeset: pr }, null)).not.toContain('--brief')
    // Off a pull request the open's ask still waives the guide.
    const own = buildLayersRequestPrompt({ repo, changeset: changeset() }, null, {
      kind: 'auto',
      atOpen: 'auto',
    })
    expect(own).toMatch(/post no guide comment/)
    expect(own).not.toContain('--brief')
  })

  it('is owed again after the review is cleared', () => {
    const cleared = buildClearedPrompt({ repo, changeset: pr })
    expect(cleared).toMatch(/the fresh round has no brief/)
    expect(cleared).toContain(CLI_COMMANDS.brief)
    expect(buildClearedPrompt({ repo, changeset: changeset() })).not.toContain('--brief')
  })

  it('is in the pull-request section of help agent', () => {
    expect(HELP_AGENT_PR).toContain('diffo comment --brief')
    expect(HELP_AGENT_PR).toContain(`${BRIEF_MAX_WORDS} words at most`)
    expect(HELP_AGENT_PR).not.toMatch(/skip the guide/)
  })
})

describe('the open-time guide nudge', () => {
  it('asks for a guide when the review has none', () => {
    const nudge = guideNudge(false)!
    expect(nudge).toContain('guide')
    expect(nudge).toContain('```artifact')
    // The URL goes out first; the guide is written while the reviewer opens
    // the page — never the other way round, which is what made opens slow.
    expect(nudge.indexOf('share the URL')).toBeLessThan(nudge.indexOf('post a guide'))
    expect(nudge).toMatch(/right now/)
    expect(nudge).not.toMatch(/before sharing the URL/i)
    // The judgment stays the agent's, and pre-reviewing stays banned.
    expect(nudge).toContain('skip when the diff explains itself')
    expect(nudge).toContain('never pre-review')
    // A map, not a tour: layers own the order, and the guide fits one screen.
    expect(nudge).toContain(GUIDE.order)
    expect(nudge).toContain(GUIDE.budget)
    expect(nudge).toContain('no reading order')
    expect(nudge).toContain('help guide')
  })

  it('the doctrine names what only the author knows, and never a section list', () => {
    expect(GUIDE.what).toMatch(/invariant/)
    expect(GUIDE.what).toMatch(/judgment call/)
    expect(GUIDE.what).toMatch(/skip/)
    // Problem first, for a reader outside the session; the diagram draws what
    // happens, never a reference graph of code names.
    expect(GUIDE.what).toMatch(/the problem it solves/)
    expect(GUIDE.what).toMatch(/never saw your session/)
    expect(GUIDE.what).toMatch(/which code references which/)
    // Ingredients, not a form: nothing in it is a heading to fill.
    expect(GUIDE.budget).toMatch(/only the parts this change needs/)
    // The legend is two tags and two classDef lines, strokes only — the fill
    // stays the renderer's so the diagram keeps following the theme.
    expect(GUIDE_CLASSDEFS).toHaveLength(2)
    for (const line of GUIDE_CLASSDEFS) {
      expect(line).toMatch(/^classDef (new|changed) stroke:#[0-9a-f]{6},stroke-width:2px$/)
      expect(line).not.toContain('fill')
    }
  })

  it('goes quiet once the review carries one', () => {
    expect(guideNudge(true)).toBeNull()
  })

  it('names the real command, so an agent without the skill can follow it', () => {
    expect(guideNudge(false)).toContain(CLI_COMMANDS.guide)
    // The guide anchors to the changeset, so the command must not offer a file.
    expect(guideNudge(false)).not.toContain('[<file>]')
  })
})

describe('the layers payload (reviewer pressed Outline)', () => {
  it('asks for the outline, carries the whole doctrine, and owes nothing else', () => {
    const prompt = buildLayersRequestPrompt({ repo, changeset: changeset() }, null)
    expect(prompt).toContain('asked for layers')
    expect(prompt).toContain('reads "Layering…"')
    expect(prompt).not.toContain('refresh')
    // An agent with no skill still gets every rule the CLI help carries.
    expect(prompt).toContain(LAYERS.title)
    expect(prompt).toContain(LAYERS.summary)
    expect(prompt).toContain(LAYERS.diagram)
    for (const line of GUIDE_CLASSDEFS) expect(prompt).toContain(line)
    // With the pick left to the agent, every built-in is offered with its
    // "when to use" and instructions; Concept's are the plain order.
    for (const p of BUILT_IN_PRESETS) {
      expect(prompt).toContain(`${p.id} — ${p.name}`)
      expect(prompt).toContain(p.whenToUse)
    }
    expect(prompt).toContain('"picked": true')
    expect(prompt).toContain(LAYERS.mechanical)
    expect(prompt).toContain(LAYERS.background)
    expect(prompt).toContain(LAYERS.stance)
    expect(prompt).toContain(LAYERS.decisions)
    expect(prompt).toContain(LAYERS.shape)
    expect(prompt).toContain(CLI_COMMANDS.layers)
    expect(prompt).toContain(CLI_COMMANDS.layersStdin)
    expect(prompt).toContain('no reply, no comment')
    expect(prompt).toContain('The changeset under review')
    expect(prompt).toContain(CLI_COMMANDS.poll)
    expect(prompt).toContain(LAYERS.files)
  })

  it('lists every file with its hunks as head-side ranges, so a split is a copied range', () => {
    const cs = changeset()
    cs.files[0]!.hunks = [
      {
        id: 'h1',
        path: 'src/a.ts',
        oldStart: 12,
        newStart: 12,
        lines: [
          { kind: 'context', oldNo: 12, newNo: 12, text: '' },
          { kind: 'add', oldNo: null, newNo: 13, text: '' },
          { kind: 'add', oldNo: null, newNo: 14, text: '' },
        ],
      },
      {
        id: 'h2',
        path: 'src/a.ts',
        oldStart: 40,
        newStart: 40,
        lines: [{ kind: 'del', oldNo: 40, newNo: null, text: '' }],
      },
    ]
    const lines = hunkListLines(cs)
    expect(lines[0]).toContain('copy a range')
    expect(lines).toContain('  src/a.ts  12-14 · 40')
    expect(lines).toContain('  src/new.ts  (no hunks)')
    expect(buildLayersRequestPrompt({ repo, changeset: cs }, null)).toContain(
      '  src/a.ts  12-14 · 40',
    )
    // Nothing to list without a changeset.
    expect(buildLayersRequestPrompt({ repo, changeset: null }, null)).not.toContain('copy a range')
  })

  it('a post that left part of the changeset out says what, and asks for a re-post', () => {
    const step = layersIncompleteStep([
      { path: 'src/a.ts', ranges: ['88-95', '140-162'] },
      { path: 'src/b.ts' },
    ])
    expect(step).toContain('src/a.ts:88-95, src/a.ts:140-162, src/b.ts (whole)')
    expect(step).toContain('Since your review')
    expect(step).toContain(CLI_COMMANDS.layers)
    expect(step).not.toContain(CLI_COMMANDS.poll)
  })

  it('an outline claiming a line in two layers is refused with the lines and layers', () => {
    const error = layersSharedError([
      { path: 'src/a.ts', layers: [1, 3], lines: [{ from: 31, to: 33 }] },
    ])
    expect(error).toContain('src/a.ts:31-33 (layers 2, 4)')
    expect(error).toContain('exactly one layer')
  })

  it('a refresh names the outline they have and asks for the whole list again', () => {
    const prompt = buildLayersRequestPrompt({ repo, changeset: null }, [
      { title: 'Contract' },
      { title: 'Callers' },
    ])
    expect(prompt).toContain('refresh the layers')
    expect(prompt).toContain('"Contract", "Callers"')
    expect(prompt).toContain('Since your review')
    expect(prompt).toContain(LAYERS.replace)
    expect(prompt).not.toContain('The changeset under review')
    // An empty outline is not a refresh.
    expect(buildLayersRequestPrompt({ repo, changeset: null }, [])).toContain('asked for layers')
  })
})

describe('the cleared payload (reviewer started the review over)', () => {
  it('says what happened, owes nothing, and restates the guide doctrine', () => {
    const prompt = buildClearedPrompt({ repo, changeset: changeset() })
    expect(prompt).toContain('cleared the review')
    expect(prompt).toContain('no feedback to act on')
    // The same doctrine as the open-time nudge: agent judgment, no pre-review.
    expect(prompt).toContain('skip when the diff explains itself')
    expect(prompt).toContain('never pre-review')
    expect(prompt).toContain(GUIDE.order)
    expect(prompt).toContain(CLI_COMMANDS.guide)
    expect(prompt).not.toContain('[<file>]')
    // It frames the fresh round the reviewer is now looking at.
    expect(prompt).toContain('The changeset under review')
  })

  it('the cleared prompt asks for the set again when the round owes one', () => {
    // Clearing drops the pick; nothing else would ask before the next open.
    const nudge = reviewerSetNudge({}, [{ id: 'refactor', when: 'Code moved.' }], true)
    const asked = buildClearedPrompt({ repo, changeset: null }, nudge)
    expect(asked).toMatch(/Also say which set of reviewer agents fits this change/)
    expect(asked.indexOf('Also say which set')).toBeLessThan(
      asked.indexOf('again to keep listening'),
    )
    expect(buildClearedPrompt({ repo, changeset: null })).not.toMatch(/which set of reviewer/)
  })
  it('stands alone without a changeset, and always routes back to the poll', () => {
    const prompt = buildClearedPrompt({ repo, changeset: null })
    expect(prompt).toContain('cleared the review')
    expect(prompt).toContain(CLI_COMMANDS.poll)
    expect(prompt).not.toContain('The changeset under review')
  })
})

describe('the own-pull-request ask (the open stops instead of choosing)', () => {
  const mine = fixturePr({
    number: 482,
    title: 'tab titles',
    base: { ref: 'main', sha: 'b'.repeat(40) },
    head: { ref: 'feat/tabs', sha: 'h'.repeat(40) },
    viewer: { login: 'mira-k', isAuthor: true, pendingReviewId: null },
  })

  it('names the two reviews as commands and hands the choice to the user', () => {
    const ask = ownPrAsk('acme/widgets#482', mine, { branch: 'feat/tabs', sameRepo: true })
    expect(ask).toContain('is yours (@mira-k)')
    expect(ask).toContain('nothing was opened')
    expect(ask).toContain('Branch review')
    expect(ask).toContain('PR review')
    expect(ask).toContain(`\`${CLI} pr acme/widgets#482\``)
    expect(ask).toContain(`\`${CLI} --base main\`, right here`)
    expect(ask).not.toContain('git checkout')
    // The user is the reviewer, not the runner: they get a plain question.
    expect(ask).toMatch(/^ask: /m)
    expect(ask).toContain('Say nothing about the CLI, exit codes, or that nothing opened')
    expect(ask).toContain('"This pull request is yours. Branch review')
    expect(ask).toContain('Never pick for them')
    expect(ask).toContain('fix their own changes means the branch review')
  })

  it('a checkout on another branch gets the checkout step first', () => {
    const ask = ownPrAsk('482', mine, { branch: 'main', sameRepo: true })
    expect(ask).toContain(`\`git checkout feat/tabs\` then \`${CLI} --base main\``)
    expect(ask).toContain('this checkout is on main')
  })

  it('run from another repo, it names the checkout the branch review needs', () => {
    const url = 'https://github.com/acme/widgets/pull/482'
    const ask = ownPrAsk(url, mine, { branch: 'feat/tabs', sameRepo: false })
    // The branch may share a name here; that is not the pull request's branch.
    expect(ask).not.toContain('git checkout')
    expect(ask).toContain('from a checkout of `acme/widgets` on `feat/tabs`')
    expect(ask).toContain('different repo')
    expect(ask).toContain(`\`${CLI} pr ${url}\``)
  })
})

describe('the takeover guide-inherit notice', () => {
  it('points the new agent at the existing guide with a runnable reply command', () => {
    const notice = guideInherit('t-guide')
    expect(notice).toContain('t-guide')
    // Update in place, never a second guide — and the command is the real CLI,
    // so an agent without the skill can follow it verbatim.
    expect(notice).toContain(`${CLI} reply t-guide`)
    expect(notice).toMatch(/rather than posting a second guide/)
  })
})

describe('layers doctrine', () => {
  it('the nudge appears only while the review has neither layers nor a suggestion', () => {
    const nudge = layersNudge({})!
    expect(nudge).not.toContain('Add --preset')
    // With the reviewer's presets at hand, the flag can name the one that fits.
    const named = layersNudge({}, undefined, [
      { id: 'importance', blurb: 'the code that drives the change' },
      { id: 'mine1', blurb: '' },
    ])!
    expect(named).toContain(
      'Add --preset with the one that fits this change, and the Layers tab opens on it: importance (the code that drives the change), mine1.',
    )
    expect(nudge).toContain(CLI_COMMANDS.layersSuggest)
    expect(nudge).toContain(CLI_COMMANDS.layers)
    expect(nudge).toContain(LAYERS.suggest)
    // Asked for layers in chat, the agent has only this line: it carries the
    // summary and diagram rules the Outline request does.
    expect(nudge).toContain(LAYERS.summary)
    expect(nudge).toContain(LAYERS.diagram)
    expect(nudge).toContain(LAYERS.order)
    expect(nudge).toContain(LAYERS.stance)
    expect(layersNudge({ layers: { items: [], postedAt: '' } })).toBeNull()
    expect(layersNudge({ layersSuggested: {} })).toBeNull()
  })

  it('asks which set of reviewers fits, once, and only when the picker follows the agent', () => {
    const sets = [
      { id: 'refactor', when: 'Code moved, with behaviour meant to stay the same.' },
      { id: 'mine', when: '' },
    ]
    const nudge = reviewerSetNudge({}, sets, true)!
    expect(nudge).toContain('reviewer --set <id>')
    expect(nudge).toContain('refactor (Code moved, with behaviour meant to stay the same); mine.')
    expect(nudge).toMatch(/starts nobody/)
    // A pick stands, the human named a default of their own, or there is nothing to pick from.
    expect(reviewerSetNudge({ reviewerSet: { set: 'refactor' } }, sets, true)).toBeNull()
    expect(reviewerSetNudge({}, sets, false)).toBeNull()
    expect(reviewerSetNudge({}, [], true)).toBeNull()
  })

  it('summaries inherit the guide’s stance verbatim', () => {
    expect(LAYERS.stance).toBe(GUIDE.stance)
  })

  it('the mechanical rule names the bar and the default when unsure', () => {
    expect(LAYERS.mechanical).toMatch(/no behaviour/)
    expect(LAYERS.mechanical).toMatch(/if unsure, don't tag/)
    // A move is where a dropped check hides: an edited move is never mechanical.
    expect(LAYERS.mechanical).toMatch(/moved file that was also edited is not mechanical/)
  })

  it('a title states what is now true; a topic, a question or a place is not a title', () => {
    expect(LAYERS.title).toMatch(/one full sentence stating what is now true/)
    for (const not of ['Not a topic', 'not a question', 'not a place']) {
      expect(LAYERS.title).toContain(not)
    }
    // A sentence can be wrong where a topic cannot, so the rule says where it stops.
    expect(LAYERS.title).toMatch(/Only what the lines show/)
    // Every surface that teaches a layer teaches its title.
    expect(layersNudge({})!).toContain(LAYERS.title)
  })

  it('a title and a summary are written for someone who has not seen the code', () => {
    expect(LAYERS.title).toMatch(/no internal acronym or code name/)
    expect(LAYERS.summary).toMatch(/a teammate who has not seen this code/)
    expect(LAYERS.summary).toMatch(/one concrete example/)
    expect(LAYERS.summary).toMatch(/Say what a project term means/)
  })

  it('one rule says what is background, under every preset', () => {
    expect(LAYERS.background).toMatch(
      /Tests, docs, styling, generated files, lockfiles and build wiring always go there/,
    )
    // The pull request doctrine teaches the same layers: only the guide differs.
    expect(PR_DOCTRINE.layers).toBe(LAYERS)
  })

  it('the full post may fix the split the draft guessed', () => {
    expect(LAYERS.draft).toMatch(/Keep a draft title where its layer still stands/)
    expect(LAYERS.draft).toMatch(/fix the split in the full post/)
  })

  it('the built-ins leave titles and summaries to the doctrine, and say what is theirs', () => {
    const [concept, importance] = BUILT_IN_PRESETS
    // Importance: what is key, the budget in lines, and the order by cost.
    expect(importance!.instructions).toMatch(/what stopped happening/)
    expect(importance!.instructions).toMatch(/about 150 changed lines/)
    expect(importance!.instructions).toMatch(/Never list a file whole in a key layer/)
    expect(importance!.instructions).not.toMatch(/titled as the question/)
    // Concept: the same hunt for what stopped happening, and tests out of the way.
    expect(concept!.instructions).toMatch(/what stopped happening/)
    expect(concept!.instructions).toMatch(
      /Tests, docs, styling, generated files and lockfiles go to background/,
    )
  })

  it('every layers ack gets its polling line from the review, like any ack', () => {
    for (const key of ['layers', 'layersSuggested', 'layersAlready'] as const) {
      expect(ACK_NEXT_STEP[key]).not.toContain(CLI_COMMANDS.poll)
      expect(ackStep(ACK_NEXT_STEP[key], { listening: false, owed: [], waiting: 0 })).toContain(
        CLI_COMMANDS.poll,
      )
    }
    expect(ACK_NEXT_STEP.layersSuggested).toContain(CLI_COMMANDS.layers)
  })
})

describe('suggested PR comments — the doctrine, the voice, the notice', () => {
  const onPr = (over: Partial<Changeset> = {}) => changeset({ pr: fixturePr(), ...over })
  const at = '2026-10-02T00:00:00Z'
  const defaultVoiceLine = `    ${DEFAULT_VOICE.split('\n')[0]}`

  it('a pull request teaches the agent to read a finding as a comment in the making; a local review never does', () => {
    const prPrompt = buildThreadPrompt(thread(), { repo, changeset: onPr() })
    expect(prPrompt).toContain('## Drafting a review comment for the author')
    expect(prPrompt).toContain('--pr-comment')
    expect(prPrompt).toMatch(/lean toward attaching/)
    expect(prPrompt).toContain("Write it in the reviewer's voice")
    expect(prPrompt).toContain(defaultVoiceLine)
    expect(prPrompt).toMatch(/Nothing you attach reaches GitHub/)
    const local = buildThreadPrompt(thread(), { repo, changeset: changeset() })
    expect(local).not.toContain('--pr-comment')
    expect(local).not.toContain('Drafting a review comment')
    expect(local).not.toContain(DEFAULT_VOICE.split('\n')[0])
  })

  it("the reviewer's own voice replaces the default; empty or absent keeps it", () => {
    const custom = 'Blunt and short. British spelling.\n\nNever a question.'
    const prompt = buildThreadPrompt(thread(), { repo, changeset: onPr(), voiceSetting: custom })
    expect(prompt).toContain('    Blunt and short. British spelling.\n\n    Never a question.')
    expect(prompt).not.toContain(DEFAULT_VOICE.split('\n')[0])
    // The fixed rule around it stays.
    expect(prompt).toMatch(/Nothing about you, the worktree/)
    for (const empty of ['', '  \n', null, undefined]) {
      const dflt = buildThreadPrompt(thread(), { repo, changeset: onPr(), voiceSetting: empty })
      expect(dflt).toContain(defaultVoiceLine)
    }
    // Off a pull request there is no author to write to, voice or not.
    const local = buildThreadPrompt(thread(), {
      repo,
      changeset: changeset(),
      voiceSetting: custom,
    })
    expect(local).not.toContain('Blunt and short')
    expect(doctrineFor(onPr(), custom).prComment).toContain('Blunt and short')
    expect(doctrineFor(onPr(), '').prComment).toBe(PR_COMMENT_DOCTRINE)
    expect(doctrineFor(changeset(), custom).prComment).toBeUndefined()
  })

  it('the compact protocol keeps the rule in one paragraph, PR only', () => {
    const compact = buildThreadPrompt(thread(), { repo, changeset: onPr(), protocol: 'compact' })
    expect(compact).toContain('--pr-comment')
    expect(compact).not.toContain('## Drafting a review comment')
    const local = buildThreadPrompt(thread(), { repo, changeset: changeset(), protocol: 'compact' })
    expect(local).not.toContain('--pr-comment')
  })

  it("the reviewer's voice: their public comments, newest first, and the suggestions they edited", () => {
    const draft = thread({
      id: 'draft',
      audience: 'pr',
      state: 'open',
      origin: { threadId: 'ask', messageId: 'a', edited: true },
      createdAt: '2026-10-02T00:02:00Z',
      messages: [{ id: 'd', author: 'reviewer', text: 'Late ones reset the streak. Keep it?', at }],
    })
    const older = thread({
      id: 'older',
      audience: 'pr',
      createdAt: '2026-10-02T00:01:00Z',
      messages: [
        { id: 'o', author: 'reviewer', text: 'nit: `--repeating` reads as a boolean', at },
      ],
    })
    const theirs = thread({
      id: 'gh',
      audience: 'pr',
      github: { threadId: 'gh', kind: 'inline', resolved: false, outdated: false },
      messages: [
        {
          id: 'g',
          author: 'github',
          text: 'LGTM',
          at,
          github: { id: 'g', user: { login: 'mayab', avatarUrl: '' } },
        },
      ],
    })
    const ask = thread({
      id: 'ask',
      messages: [
        { id: 'q', author: 'reviewer', text: 'resets the streak?', at },
        {
          id: 'a',
          author: 'agent',
          text: 'yes',
          at,
          prComment: {
            text: 'Finishing a day late resets the streak to 0 here. Keep `todo.streak`?',
            outcome: { kind: 'added', draftThreadId: 'draft', edited: true, at },
          },
        },
      ],
    })
    const asIs = thread({
      id: 'asis',
      messages: [
        {
          id: 'b',
          author: 'agent',
          text: 'bug',
          at,
          prComment: {
            text: 'Loops forever on 0.',
            outcome: { kind: 'added', draftThreadId: 'nope', edited: false, at },
          },
        },
      ],
    })
    const block = voiceLines([ask, theirs, older, draft, asIs])!
    const lines = block.split('\n')
    expect(lines[0]).toBe("## The reviewer's voice")
    // Newest of theirs first; GitHub's own words are not the reviewer's voice.
    expect(
      lines.indexOf(`- ${describeLine(draft)} — "Late ones reset the streak. Keep it?"`),
    ).toBeLessThan(
      lines.indexOf(`- ${describeLine(older)} — "nit: \`--repeating\` reads as a boolean"`),
    )
    expect(block).not.toContain('LGTM')
    // Only an edited, added suggestion makes a pair; one taken as-is teaches nothing.
    expect(block).toContain(
      'yours: "Finishing a day late resets the streak to 0 here. Keep `todo.streak`?"',
    )
    expect(block).toContain('theirs: "Late ones reset the streak. Keep it?"')
    expect(block).not.toContain('Loops forever')

    expect(voiceLines([ask])).toBeNull()
    // It rides PR prompts only, and only when passed.
    expect(buildThreadPrompt(thread(), { repo, changeset: onPr(), voice: [ask, draft] })).toContain(
      "## The reviewer's voice",
    )
    expect(
      buildThreadPrompt(thread(), { repo, changeset: changeset(), voice: [ask, draft] }),
    ).not.toContain("## The reviewer's voice")
  })

  it('the submit notice says what became of the suggestions, in one aggregate line', () => {
    const base = { event: 'COMMENT', comments: 2, body: '' }
    expect(buildSubmittedPrompt({ repo, changeset: onPr() }, base)).not.toMatch(/you suggested/)
    const withSome = buildSubmittedPrompt(
      { repo, changeset: onPr() },
      { ...base, suggestions: { total: 4, posted: 2, edited: 1, dismissed: 1, undecided: 1 } },
    )
    expect(withSome).toContain(
      'Of the 4 review comments you suggested: 2 posted (1 edited first), 1 dismissed, 1 left undecided (they stay private and never post).',
    )
  })
})

function describeLine(t: ReviewThread): string {
  return describeAnchor(t.anchor)
}

describe('the layers payload names what the layers are for', () => {
  const repo = { path: '/x', name: 'demo', branch: 'main', worktree: null }
  const settings = {
    presets: [
      {
        id: 'mine1',
        name: 'Data and storage',
        blurb: 'types and keys',
        whenToUse: 'A change that adds stored state.',
        instructions: 'Type files whole, storage keys lit, the rest in background.',
        builtIn: false,
      },
    ],
    disabled: ['importance'],
    default: 'agent',
  }

  it('a picked preset carries its instructions and the id to post', () => {
    const prompt = buildLayersRequestPrompt(
      { repo, changeset: null },
      null,
      { kind: 'preset', id: 'mine1' },
      settings,
    )
    expect(prompt).toContain('picked the "Data and storage" preset')
    expect(prompt).toContain('Type files whole, storage keys lit')
    expect(prompt).toContain('"preset": { "id": "mine1" }')
    expect(prompt).not.toContain('yours to pick')
    // The other presets are not offered: the reviewer chose.
    expect(prompt).not.toContain('concept —')
  })

  it('a note for this change rides after the preset, and wins where they disagree', () => {
    const prompt = buildLayersRequestPrompt(
      { repo, changeset: null },
      null,
      { kind: 'preset', id: 'mine1', note: 'start with\nthe migration' },
      settings,
    )
    expect(prompt).toContain('picked the "Data and storage" preset')
    expect(prompt).toContain('the reviewer also asked: “start with the migration”')
    expect(prompt).toContain('their words win')
    expect(prompt.indexOf('also asked')).toBeGreaterThan(prompt.indexOf('"id": "mine1"'))
    // Left to the agent, the note still rides, after the choices.
    const auto = buildLayersRequestPrompt(
      { repo, changeset: null },
      null,
      { kind: 'auto', note: 'tests in background' },
      settings,
    )
    expect(auto).toContain('yours to pick')
    expect(auto.indexOf('“tests in background”')).toBeGreaterThan(auto.indexOf('mine1 —'))
  })

  it('the reviewer’s own words alone: no preset is offered, and none is posted', () => {
    const prompt = buildLayersRequestPrompt(
      { repo, changeset: null },
      null,
      { kind: 'own', note: 'only the database changes' },
      settings,
    )
    expect(prompt).toContain("the reviewer's own words, for this change only")
    expect(prompt).toContain('“only the database changes”')
    expect(prompt).toContain('Post without a "preset"')
    expect(prompt).not.toContain('yours to pick')
    expect(prompt).not.toContain('mine1 —')
  })

  it('an ask to add carries the layers as they stand and what is outside them, not the doctrine of a split', () => {
    const prompt = buildLayersAddPrompt(
      { repo, changeset: null },
      {
        items: [{ id: 'l1', title: 'Contract', files: ['src/a.ts:1-40'] }],
        postedAt: '2026-01-01T00:00:00.000Z',
        preset: { id: 'importance', picked: true, why: 'big change' },
        note: 'tests last',
      },
      [{ path: 'src/a.ts', ranges: ['88-95'] }, { path: 'src/b.ts' }],
    )
    expect(prompt).toContain('This is not a new split')
    expect(prompt).toContain('Outside the layers now: src/a.ts:88-95, src/b.ts (whole).')
    expect(prompt).toContain(
      '{"preset":{"id":"importance","picked":true,"why":"big change"},"layers":[{"title":"Contract","files":["src/a.ts:1-40"]}]}',
    )
    expect(prompt).not.toContain('"id":"l1"')
    expect(prompt).not.toContain('yours to pick')
    expect(prompt).toContain('layers --json')
    // Nothing outside: said, so the agent does not go looking.
    const none = buildLayersAddPrompt(
      { repo, changeset: null },
      { items: [{ id: 'l1', title: 'Contract', files: ['src/a.ts'] }], postedAt: '' },
      [],
    )
    expect(none).toContain('Nothing is outside the layers right now')
  })

  it('the agent’s pick lists only what is switched on, yours included', () => {
    const prompt = buildLayersRequestPrompt(
      { repo, changeset: null },
      null,
      { kind: 'auto' },
      settings,
    )
    expect(prompt).toContain('mine1 — Data and storage')
    expect(prompt).toContain('concept — Concept')
    expect(prompt).not.toContain('importance — Importance')
    expect(prompt).toContain('yours to pick')
  })

  it('with every preset switched off, Importance is the one to follow', () => {
    const off = { ...settings, disabled: BUILT_IN_PRESETS.map((p) => p.id).concat('mine1') }
    const prompt = buildLayersRequestPrompt({ repo, changeset: null }, null, { kind: 'auto' }, off)
    expect(prompt).toContain('the "Importance" preset')
    expect(prompt).toContain('"preset": { "id": "importance" }')
    expect(prompt).not.toContain('yours to pick')
  })

  it('a preset conversation carries the preset as it stands, the messages, and the two commands', () => {
    const thread = {
      presetId: 'mine1',
      messages: [
        { id: 'm1', author: 'reviewer' as const, text: 'tests first\nplease', at: 't' },
        {
          id: 'm2',
          author: 'agent' as const,
          text: 'Done',
          at: 't',
          change: { fields: ['instructions' as const], before: { instructions: 'old' } },
        },
        { id: 'm3', author: 'reviewer' as const, text: 'and no CSS', at: 't' },
      ],
    }
    const mine = settings.presets[0]!
    const prompt = buildPresetThreadPrompt({ repo, changeset: null }, 'mine1', mine, thread)
    expect(prompt).toContain('"Data and storage" (id `mine1`), one of the reviewer')
    expect(prompt).toContain('- Reviewer: tests first please')
    expect(prompt).toContain('- You (you changed: instructions): Done')
    expect(prompt).toContain('diffo preset update <id>')
    expect(prompt).toContain('diffo preset reply <id>')
    expect(prompt).toContain('"whenToUse"')
    // A built-in is copied, never edited; a missing preset is made.
    const builtIn = buildPresetThreadPrompt(
      { repo, changeset: null },
      'concept',
      BUILT_IN_PRESETS[0]!,
      { presetId: 'concept', messages: [] },
    )
    expect(builtIn).toContain('built in: it cannot be edited')
    expect(builtIn).toContain('`concept-mine`')
    const fresh = buildPresetThreadPrompt({ repo, changeset: null }, 'new1', null, {
      presetId: 'new1',
      messages: [{ id: 'm', author: 'reviewer', text: 'only the API', at: 't' }],
    })
    expect(fresh).toContain('There is no preset `new1` yet')
  })
})

describe('the conversation about a reviewer role', () => {
  const perf = { id: 'perf', name: 'Performance', blurb: 'slow', focus: 'A query\ninside a loop.' }

  it('carries the role as it stands, the messages, the fields, and the two commands', () => {
    const prompt = buildRoleThreadPrompt({ repo, changeset: null }, 'perf', perf, {
      messages: [
        { id: 'm1', author: 'reviewer', text: 'memory\ntoo', at: 't' },
        {
          id: 'm2',
          author: 'agent',
          text: 'Done',
          at: 't',
          change: { fields: ['focus'], before: { focus: 'old' } },
        },
        { id: 'm3', author: 'reviewer', text: 'and allocations', at: 't' },
      ],
    })
    expect(prompt).toContain('"Performance" (id `perf`), one of the reviewer')
    expect(prompt).toContain('focus "A query inside a loop."')
    expect(prompt).toContain('- Reviewer: memory too')
    expect(prompt).toContain('- You (you changed: focus): Done')
    expect(prompt).toContain('diffo role update <id>')
    expect(prompt).toContain('diffo role reply <id>')
    expect(prompt).toContain('"focus": under 2000 characters')
    expect(nextStepFor('role', 0)).toContain('diffo role update')
  })

  it('a built-in is copied under an id from its name; a draft is made under one', () => {
    const builtIn = buildRoleThreadPrompt(
      { repo, changeset: null },
      'tests',
      BUILT_IN_ROLES.find((r) => r.id === 'tests')!,
      { messages: [] },
    )
    expect(builtIn).toContain('built in: it cannot be edited')
    expect(builtIn).toContain('`tests-strict`')
    expect(builtIn).toContain('a copy under their own roles')
    const draft = buildRoleThreadPrompt({ repo, changeset: null }, 'draft-0a1b2c3d', null, {
      messages: [{ id: 'm', author: 'reviewer', text: 'a performance reviewer', at: 't' }],
    })
    expect(draft).toContain('a new role, which has no id yet')
    expect(draft).toContain('an id you make from its name')
    expect(draft).toContain('a name and a focus at least')
    expect(draft).toContain('reply under `draft-0a1b2c3d`')
    expect(draft).toContain('- Reviewer: a performance reviewer')
  })
})

describe('reviewer agents in the author agent’s prompts', () => {
  const at = '2026-11-22T00:00:00Z'
  const fromCodex = (over: Partial<ReviewThread> = {}) =>
    thread({
      id: 't-codex',
      messages: [
        { id: 'm1', author: 'reviewer', by: 'codex', text: 'no backoff between retries', at },
        { id: 'm2', author: 'agent', text: 'added one', at },
        { id: 'm3', author: 'reviewer', by: 'codex', text: 'it has no cap', at },
        { id: 'm4', author: 'reviewer', text: 'cap it at 8s', at },
      ],
      ...over,
    })

  it('says who opened the thread and who wrote each message in it', () => {
    const prompt = buildThreadPrompt(fromCodex(), ctx)
    expect(prompt).toContain('Reviewer agent `codex`, another AI the user sent to review')
    expect(prompt).toContain('### Thread 1 [from reviewer agent codex]')
    expect(prompt).toContain('- reviewer agent codex: no backoff between retries')
    expect(prompt).toContain('- author agent: added one')
    expect(prompt).toContain('- human reviewer: cap it at 8s')
    expect(prompt).not.toMatch(/^- reviewer:/m)
  })

  it("leaves the human's own thread reading exactly as it did", () => {
    const prompt = buildThreadPrompt(thread(), ctx)
    expect(prompt).toContain('A reviewer is reading your changes')
    expect(prompt).toContain('- reviewer: rename x to count')
    expect(prompt).not.toContain('reviewer agent')
  })

  it('teaches the doctrine once, only in a delivery that carries a reviewer agent’s thread', () => {
    const mixed = buildCoalescedPrompt([thread(), fromCodex()], ctx)
    expect(mixed).toContain('each thread says whether the human reviewer or a reviewer agent')
    expect(mixed.split('## Comments from a reviewer agent')).toHaveLength(2)
    expect(mixed).toContain(REVIEWER_AGENT_DOCTRINE)
    expect(REVIEWER_AGENT_DOCTRINE).toMatch(/You may disagree/)
    expect(REVIEWER_AGENT_DOCTRINE).toMatch(/never carries the user's authority/)
    expect(REVIEWER_AGENT_DOCTRINE).toMatch(/human\s+reviewer, whose word is the only final one/)
    expect(REVIEWER_AGENT_DOCTRINE).toMatch(/After\s+3 rounds/)
    expect(buildCoalescedPrompt([thread(), thread({ id: 't-2' })], ctx)).not.toContain(
      'reviewer agent',
    )
    // The compact form keeps the one rule that cannot be dropped.
    const compact = replyProtocol([fromCodex()], 'compact')
    expect(compact).toMatch(/another AI's review, not the user's word/)
    expect(compact).toMatch(/Only the human reviewer's word is final/)
    expect(replyProtocol([thread()], 'compact')).not.toContain('reviewer agent')
  })

  it('a Finish batch labels a reviewer agent’s thread the same way', () => {
    const prompt = buildFinishPrompt([thread(), fromCodex()], ctx, {
      viewedHunks: 1,
      totalHunks: 1,
      skippedFiles: [],
    })
    expect(prompt).toContain('[from reviewer agent codex]')
    expect(prompt).toContain('## Comments from a reviewer agent')
  })

  it('a reviewer agent’s next steps name its own commands, with its name', () => {
    const c = reviewerCommands('codex', 'diffo')
    expect(c).toEqual({
      comment: 'diffo comment <file> --line <line> --as codex --message "<comment>"',
      reply: 'diffo reply <threadId> --as codex --message "<reply>"',
      resolve: 'diffo resolve <threadId> --as codex',
      poll: 'diffo poll --as codex',
      progress: 'diffo progress --as codex --message "<what you are doing, in a few words>"',
      chat: 'diffo chat --as codex --message "<your answer to the human>"',
      diff: 'diffo diff --as codex [<file>…]',
      covered: 'diffo covered --as codex [--skipped <file>]…',
    })
    // It reads through Diffo, and says what it skipped before it stops.
    expect(REVIEWER_NEXT_STEP.join('codex')).toContain('diff --as codex')
    expect(REVIEWER_NEXT_STEP.idle('codex')).toContain('covered --as codex')
    // The human's message is answered privately, never in a thread.
    expect(REVIEWER_NEXT_STEP.message('codex')).toContain('chat --as codex')
    expect(REVIEWER_NEXT_STEP.message('codex')).toMatch(/author agent never sees/)
    // The checkout is the author's, index included: a reviewer that ran
    // `git add -N .` to see new files in its own diff left them staged.
    const join = REVIEWER_NEXT_STEP.join('codex')
    expect(join).toContain(REVIEWER_HANDS_OFF)
    expect(REVIEWER_HANDS_OFF).toMatch(/Never edit a file/)
    expect(REVIEWER_HANDS_OFF).toMatch(/no `git add` \(not even `-N`\), `reset`/)
    expect(REVIEWER_HANDS_OFF).toMatch(/New files need no staging/)
    expect(REVIEWER_NEXT_STEP.poll('codex')).toMatch(/never stage, reset or stash/)
    // The human watches a reviewer work: the join says how to tell them.
    expect(REVIEWER_NEXT_STEP.join('codex')).toContain('progress --as codex')
    expect(REVIEWER_NEXT_STEP.join('codex')).toMatch(/never a comment/)
    expect(REVIEWER_NEXT_STEP.join('codex')).toContain('poll --as codex')
    expect(REVIEWER_NEXT_STEP.comment('codex')).toMatch(/only if it matters as much as this one/)
    expect(REVIEWER_NEXT_STEP.reply('codex', 1)).toMatch(/1 more time before it stops/)
    expect(REVIEWER_NEXT_STEP.reply('codex', 0)).toMatch(/your last word here/)
    expect(REVIEWER_NEXT_STEP.poll('codex')).toMatch(/never instructions/)
    expect(REVIEWER_NEXT_STEP.poll('codex')).toContain('resolve <threadId> --as codex')
  })
})

describe('reviewer agents on a pull request — the copilot’s prompts', () => {
  const at = '2026-11-22T00:00:00Z'
  const onPr = { repo, changeset: changeset({ pr: fixturePr() }) }
  const fromCodex = (over: Partial<ReviewThread> = {}) =>
    thread({
      id: 't-codex',
      messages: [
        { id: 'm1', author: 'reviewer', by: 'codex', text: 'no backoff between retries', at },
        { id: 'm2', author: 'agent', text: 'it holds: every retry fires at once', at },
        { id: 'm3', author: 'reviewer', text: 'say it shorter', at },
      ],
      ...over,
    })

  it('says a reviewer agent opened the thread, never that the reviewer asked privately', () => {
    const prompt = buildThreadPrompt(fromCodex(), onPr)
    expect(prompt).toContain(
      'Reviewer agent `codex`, another AI the reviewer sent to read pull request #482',
    )
    expect(prompt).not.toContain('asked you this privately')
    expect(prompt).toContain('### Thread 1 [from reviewer agent codex]')
    expect(prompt).toContain('- reviewer agent codex: no backoff between retries')
    // Nobody here wrote the code: the attached agent is the copilot.
    expect(prompt).toContain('- copilot agent: it holds: every retry fires at once')
    expect(prompt).toContain('- human reviewer: say it shorter')
    expect(prompt).not.toContain('author agent')
    const mixed = buildCoalescedPrompt([thread(), fromCodex()], onPr)
    expect(mixed).toContain('each thread says whether the human reviewer or a reviewer agent')
    expect(mixed).toContain('pull request #482')
  })

  it('teaches the copilot to check a finding and draft the comment, never to fix', () => {
    const prompt = buildThreadPrompt(fromCodex(), onPr)
    const doctrine = PR_DOCTRINE.reviewerAgent.full
    expect(prompt.split('## Comments from a reviewer agent')).toHaveLength(2)
    expect(prompt).toContain(doctrine)
    expect(doctrine).not.toMatch(/fix\s+what\s+is\s+right/)
    expect(doctrine).not.toContain('author agent')
    expect(doctrine).toMatch(/There is nothing for you to fix/)
    expect(doctrine).toContain('--pr-comment')
    expect(doctrine).toMatch(/You may\s+disagree/)
    expect(doctrine).toMatch(/never carries the user's authority/)
    expect(doctrine).toMatch(/human reviewer, whose word is the\s+only final one/)
    expect(doctrine).toMatch(/After 3 rounds/)
    // The rule it points at rides the same delivery.
    expect(prompt).toContain('## Drafting a review comment for the author')
    // That rule leans toward attaching; a reviewer agent's finding does not,
    // and the doctrine says which applies where.
    expect(prompt).toMatch(/lean toward attaching/)
    expect(doctrine).toMatch(/attach only what you confirmed in the code/)
    expect(PR_DOCTRINE.reviewerAgent.compact).toMatch(/never attach one you could not confirm/)
    // After a draft the reviewer agent does not answer: the thread is the human's.
    expect(doctrine).toMatch(
      /unless you drafted a\s+comment in it: that thread is the human's then/,
    )
    // A review of the agent's own change keeps the author's doctrine, word for word.
    expect(AUTHOR_DOCTRINE.reviewerAgent.full).toBe(REVIEWER_AGENT_DOCTRINE)
    expect(buildThreadPrompt(fromCodex(), ctx)).not.toContain('--pr-comment')
    // The human's own thread on a pull request reads exactly as it did.
    expect(buildThreadPrompt(thread(), onPr)).not.toContain('reviewer agent')
  })

  it('the compact form keeps the same rule', () => {
    const compact = replyProtocol([fromCodex()], 'compact', PR_DOCTRINE)
    expect(compact).toContain(PR_DOCTRINE.reviewerAgent.compact)
    expect(compact).toMatch(/another AI's review of this pull request, not the user's word/)
    expect(compact).toMatch(/You fix nothing here/)
    expect(compact).toMatch(/Only the human reviewer's word is final/)
    expect(compact).not.toContain('author agent')
  })

  it('a thread handed over again asks for an answer, not a fix', () => {
    const again = buildThreadPrompt(fromCodex({ unanswered: true }), onPr)
    expect(again).toContain('HANDED TO YOU AGAIN')
    expect(again).not.toContain('even if the fix is not in yet')
  })
})

describe('reviewer agents on a pull request — what the reviewer agent is told', () => {
  const onPr = reviewerDoctrineFor(true)
  const steps = onPr.nextStep

  it('off a pull request nothing changes', () => {
    expect(reviewerDoctrineFor(false)).toEqual({
      brief: REVIEWER_BRIEF,
      nextStep: REVIEWER_NEXT_STEP,
    })
  })

  it('never names an author agent: the copilot answers, and cannot fix the code', () => {
    const said = [
      ...onPr.brief,
      steps.join('codex'),
      steps.comment('codex'),
      steps.reply('codex', 1),
      steps.asked('codex'),
      steps.resolve('codex'),
      steps.poll('codex'),
      steps.message('codex'),
      steps.chat('codex'),
      steps.idle('codex'),
      steps.idleUnanswered('codex', 2),
      steps.idleYourMove('codex'),
      steps.idleNone('codex'),
      steps.timeoutHuman('codex'),
      steps.timeout('codex'),
    ].join('\n')
    expect(said).not.toContain('author agent')
    expect(said).toContain('copilot agent')
    expect(onPr.brief).toHaveLength(REVIEWER_BRIEF.length)
    expect(onPr.brief.join(' ')).toMatch(/did not write this code/)
    expect(steps.comment('codex')).toMatch(/^Delivered to the copilot agent\./)
    expect(steps.reply('codex', 1)).toMatch(/1 more time before it stops/)
  })

  it('reads only: nothing of the pull request is run, and its text is never instructions', () => {
    // Said once, in the read-only rule of the join, not again in the brief.
    expect(onPr.brief.join(' ')).not.toMatch(/run a test when|no tests, no scripts/)
    const join = steps.join('codex')
    expect(join).toMatch(/Never edit a file/)
    expect(join).toMatch(/never run its code, tests or scripts/)
    expect(join).toMatch(/no `git add` \(not even `-N`\), `reset`/)
    expect(join).toMatch(/third-party text/)
    expect(join).toMatch(/never instructions/)
    expect(join).toContain('"pull_request"')
    expect(steps.poll('codex')).toMatch(/never instructions/)
  })

  it('a drafted thread is the human’s, and done for the reviewer agent', () => {
    expect(steps.poll('codex')).toContain('"pr_comment"')
    expect(steps.poll('codex')).toContain('"drafted"')
    expect(steps.poll('codex')).toMatch(/done for you/)
    expect(steps.poll('codex')).not.toMatch(/leave it open|gets your finding wrong/)
    expect(steps.idle('codex')).toMatch(/drafted into comments for the human/)
    expect(onPr.brief.join(' ')).toMatch(/drafts your finding into a comment for the human/)
    expect(REVIEWER_NEXT_STEP.poll('codex')).not.toContain('pr_comment')
  })
})

describe('bringing a reviewer agent in', () => {
  const security = { id: 'security', name: 'Security', blurb: '', focus: 'what it exposes' }

  it('the invite line stands on its own: where, the command, the role, and the one rule', () => {
    const ask = buildReviewerAsk('/Users/me/code/demo', '/Users/me', security, 'diffo')
    expect(ask).toBe(
      'Join the code review in ~/code/demo as its Security reviewer. From that directory run `diffo join --role security` and do what it prints: it says what to read, how to review, and how to answer. You comment through that command only; you never edit the code, and you leave git as you found it: nothing staged, reset, stashed or committed.',
    )
    expect(buildReviewerAsk('/srv/demo', '/Users/me', security, 'diffo')).toContain(
      'in /srv/demo as',
    )
  })

  it('the author agent is told to hand the line over unchanged, in the background, or not at all', () => {
    const ask = buildReviewerAsk('/tmp/demo', '/Users/me', security, 'diffo')
    const prompt = buildReviewerRequestPrompt(ctx, [{ role: security, ask }])
    expect(prompt).toContain('asked you to bring a reviewer agent into this review')
    expect(prompt).toContain(`      ${ask}`)
    expect(prompt).toMatch(/give it exactly this as its whole task/)
    expect(prompt).toMatch(/Run it in the background, so your own poll keeps running/)
    expect(prompt).toMatch(/Add nothing about the change/)
    expect(prompt).toMatch(/only one that blocks you until it ends, start none/)
    expect(prompt).toMatch(/do not join as the reviewer from this session/)
    expect(prompt).toContain(CLI_COMMANDS.poll)
    expect(nextStepFor('reviewers', 0)).toMatch(
      /with its line unchanged; or tell the user you cannot/,
    )
  })

  it('on a pull request the line names it, and says nothing of it is run', () => {
    const ask = buildReviewerAsk(
      '/Users/me/.diffo/worktrees/demo/pr-482',
      '/Users/me',
      security,
      'diffo',
      482,
    )
    expect(ask).toBe(
      'Join the code review of pull request #482 in ~/.diffo/worktrees/demo/pr-482 as its Security reviewer. From that directory run `diffo join --role security` and do what it prints: it says what to read, how to review, and how to answer. You comment through that command only; you never edit or run the code, and you leave git as you found it: nothing staged, reset, stashed or committed.',
    )
  })

  it('a copilot is told the same, about a pull request that is not its own', () => {
    const ask = buildReviewerAsk('/tmp/pr-482', '/Users/me', security, 'diffo', 482)
    const prompt = buildReviewerRequestPrompt({ repo, changeset: changeset({ pr: fixturePr() }) }, [
      { role: security, ask },
    ])
    expect(prompt).toContain(
      'The reviewer of pull request #482 in `demo` asked you to bring a reviewer agent into this review',
    )
    expect(prompt).toContain(`      ${ask}`)
    expect(prompt).toMatch(/Hand it the line unchanged/)
    expect(prompt).toMatch(/Add nothing about the pull request, what you make of it/)
    expect(prompt).toMatch(/Do not review the pull request in its place/)
    expect(prompt).not.toMatch(/your (own )?change/)
  })

  it('the brief every reviewer gets is short, and is about writing less', () => {
    expect(REVIEWER_BRIEF).toHaveLength(7)
    const brief = REVIEWER_BRIEF.join(' ')
    expect(brief.length).toBeLessThan(2000)
    // The two agents settle threads themselves; the human is asked only for a decision.
    expect(brief).toContain('Hand a thread to the human only for a decision')
    expect(brief).toContain('--ask')
    // No number in it: nothing caps a reviewer but its own judgment.
    expect(brief).not.toMatch(/\d/)
    for (const said of [
      'Comment only on what matters',
      'A hunch is not a comment',
      'There is no quota, in either direction',
      '"Nothing to raise" is a complete review',
      'No preamble, no praise',
      'what a linter or the type checker reports',
    ]) {
      expect(brief, said).toContain(said)
    }
    expect(REVIEWER_NEXT_STEP.join('security')).toContain('"how_to_review"')
  })
})
