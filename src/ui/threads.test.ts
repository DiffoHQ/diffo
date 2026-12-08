import { describe, expect, it } from 'vitest'
import type { Anchor, ReviewMessage, ReviewThread } from '../shared/review.js'
import {
  agentActivity,
  byFile,
  bySection,
  byTurn,
  firstLine,
  holdsAttention,
  involves,
  isUnsent,
  needsYou,
  shortAnchor,
  threadItems,
  threadOutcome,
  threadTurn,
  unsettledCount,
  yourTurnCount,
} from './threads.js'

function msg(author: 'reviewer' | 'agent', text = 'x', over: Partial<ReviewMessage> = {}) {
  return { id: `m-${Math.random()}`, author, text, at: '2026-08-08T00:00:00Z', ...over }
}

function thread(over: Partial<ReviewThread> = {}): ReviewThread {
  return {
    id: 't-1',
    anchor: { kind: 'hunk', hunkId: 'h', path: 'src/a.ts', side: 'new', line: 12 } as Anchor,
    state: 'sent',
    codeContext: null,
    codeChanged: false,
    messages: [msg('reviewer', 'why this?')],
    createdAt: '2026-08-08T00:00:00Z',
    updatedAt: '2026-08-08T00:00:00Z',
    ...over,
  }
}

describe('isUnsent', () => {
  it('counts an unsent note and a held reply alike', () => {
    expect(isUnsent(thread({ state: 'open' }))).toBe(true)
    expect(isUnsent(thread({ state: 'sent', withheld: true }))).toBe(true)
    expect(isUnsent(thread({ state: 'addressed', withheld: true }))).toBe(true)
  })

  it('a handed-over thread owes nothing', () => {
    expect(isUnsent(thread({ state: 'sent' }))).toBe(false)
    expect(isUnsent(thread({ state: 'addressed' }))).toBe(false)
    expect(isUnsent(thread({ state: 'resolved' }))).toBe(false)
  })

  it('a public thread is never unsent — a GitHub draft is pending for the PR, not the agent', () => {
    expect(isUnsent(thread({ state: 'open', audience: 'pr' }))).toBe(false)
    expect(isUnsent(thread({ state: 'sent', withheld: true, audience: 'pr' }))).toBe(false)
  })

  it('survives an agent reply landing after the held one', () => {
    const t = thread({
      state: 'addressed',
      withheld: true,
      messages: [msg('reviewer'), msg('reviewer', 'held'), msg('agent', 'answering the first')],
    })
    expect(threadTurn(t)).toBe('yours')
    expect(isUnsent(t)).toBe(true)
  })
})

describe('threadTurn — the agent asks with choices', () => {
  const questions = { items: [{ q: 'A or B?', options: [{ label: 'A' }, { label: 'B' }] }] }

  it('open questions are your turn, even on a comment of the agent’s you never took up', () => {
    const opened = thread({ state: 'open', messages: [msg('agent', 'which?', { questions })] })
    expect(threadTurn(opened)).toBe('yours')
    expect(needsYou(threadItems([opened]))).toHaveLength(1)
    // Without them it is the agent speaking, not a decision waiting on you.
    expect(threadTurn(thread({ state: 'open', messages: [msg('agent')] }))).toBe('proposed')
  })

  it('answered in the thread, they wait on nobody', () => {
    const replied = thread({ messages: [msg('agent', 'which?', { questions }), msg('reviewer')] })
    expect(threadTurn(replied)).toBe('agent')
    expect(needsYou(threadItems([replied]))).toHaveLength(0)
  })
})

describe('threadTurn — a reply you kept', () => {
  it('a withheld reply is Not sent, never "waiting on the agent"', () => {
    const held = thread({
      state: 'sent',
      withheld: true,
      messages: [msg('reviewer', 'q'), msg('agent', 'a'), msg('reviewer', 'kept back')],
    })
    expect(threadTurn(held)).toBe('note')
  })

  it('the same thread without the flag still waits on the agent', () => {
    const sent = thread({
      state: 'sent',
      messages: [msg('reviewer', 'q'), msg('agent', 'a'), msg('reviewer', 'sent it')],
    })
    expect(threadTurn(sent)).toBe('agent')
  })

  it('resolving outranks it — a settled thread is settled', () => {
    expect(threadTurn(thread({ state: 'resolved', withheld: true }))).toBe('resolved')
  })

  it('an answer you have not read outranks a reply you have not sent', () => {
    const both = thread({
      state: 'sent',
      withheld: true,
      messages: [msg('reviewer', 'q'), msg('reviewer', 'kept back'), msg('agent', 'answer')],
    })
    expect(threadTurn(both)).toBe('yours')
  })
})

describe('threadTurn', () => {
  it('the agent spoke last on a sent thread → your turn', () => {
    expect(threadTurn(thread({ messages: [msg('reviewer'), msg('agent')] }))).toBe('yours')
    expect(
      threadTurn(thread({ state: 'addressed', messages: [msg('reviewer'), msg('agent')] })),
    ).toBe('yours')
  })

  it('you spoke last on a sent thread → waiting on the agent', () => {
    expect(threadTurn(thread())).toBe('agent')
    expect(threadTurn(thread({ messages: [msg('reviewer'), msg('agent'), msg('reviewer')] }))).toBe(
      'agent',
    )
  })

  it('once the agent concluded the batch, waiting stops being honest', () => {
    expect(threadTurn(thread({ unanswered: true }))).toBe('unanswered')
  })

  it('a silent code edit is still an answer — that one comes back to you', () => {
    expect(threadTurn(thread({ state: 'addressed', unanswered: true }))).toBe('yours')
  })

  it('a resolved thread is settled, whatever the agent did or did not do', () => {
    expect(threadTurn(thread({ state: 'resolved', unanswered: true }))).toBe('resolved')
  })

  it('never sent → a note, which waits on nobody', () => {
    expect(threadTurn(thread({ state: 'open' }))).toBe('note')
  })

  it('resolved outranks whoever spoke last — settled is settled', () => {
    expect(
      threadTurn(thread({ state: 'resolved', messages: [msg('reviewer'), msg('agent')] })),
    ).toBe('resolved')
  })

  it('is derived, so nothing about *reading* can change it', () => {
    const t = thread({ messages: [msg('reviewer'), msg('agent')] })
    expect(threadTurn(t)).toBe('yours')
    expect(threadTurn({ ...t, codeChanged: true })).toBe('yours')
    expect(threadTurn(structuredClone(t))).toBe('yours')
  })
})

describe('threadTurn — a promised follow-up', () => {
  const promised = () =>
    thread({
      awaitingFollowUp: true,
      messages: [msg('reviewer', 'why?'), msg('agent', 'digging in — back soon')],
    })

  it('an interim reply is a promise, not an answer — still waiting on the agent', () => {
    expect(threadTurn(promised())).toBe('agent')
    expect(threadOutcome(promised())).toBe('waiting')
  })

  it('the plain follow-up hands the turn back', () => {
    const t = { ...promised(), messages: [...promised().messages, msg('agent', 'found it')] }
    const { awaitingFollowUp: _settled, ...done } = t
    expect(threadTurn(done)).toBe('yours')
    expect(threadOutcome(done)).toBe('answered')
  })

  it('resolved outranks the promise — settled is settled', () => {
    expect(threadTurn({ ...promised(), state: 'resolved' })).toBe('resolved')
  })

  it('a promise that got no follow-up reads no answer, and stays one', () => {
    expect(threadTurn({ ...promised(), unanswered: true })).toBe('unanswered')
  })
})

describe('threads', () => {
  it('carries what a row needs to be recognised without opening the diff', () => {
    const [item] = threadItems([
      thread({
        messages: [
          msg('reviewer', 'Why does median use sort()?\nsecond line'),
          msg('agent', 'Good catch — added a comparator.\nmore detail', { durationMs: 6800 }),
        ],
      }),
    ])
    expect(item!.question).toBe('Why does median use sort()?')
    expect(item!.answer).toBe('Good catch — added a comparator.')
    expect(item!.anchor).toBe('src/a.ts:12')
    expect(item!.path).toBe('src/a.ts')
    expect(item!.durationMs).toBe(6800)
    expect(item!.turn).toBe('yours')
  })

  it('describes file and changeset anchors honestly', () => {
    const [file] = threadItems([thread({ anchor: { kind: 'file', path: 'src/b.ts' } })])
    expect(file!.anchor).toBe('src/b.ts')
    expect(file!.path).toBe('src/b.ts')

    const [note] = threadItems([thread({ anchor: { kind: 'changeset' } })])
    expect(note!.anchor).toBeNull()
    expect(note!.path).toBeNull()
  })

  it('has no answer until the agent has actually spoken', () => {
    const [item] = threadItems([thread()])
    expect(item!.answer).toBeNull()
    expect(item!.durationMs).toBeUndefined()
  })

  it('carries the queue place for a send waiting in line', () => {
    const queued = new Map([['t-1', 2]])
    const [item] = threadItems([thread()], new Set(), queued)
    expect(item!.queued).toBe(2)
    expect(item!.working).toBeUndefined()
  })

  it('working outranks queued — a re-queued follow-up reads as "on it"', () => {
    const [item] = threadItems([thread()], new Set(['t-1']), new Map([['t-1', 1]]))
    expect(item!.working).toBe(true)
    expect(item!.queued).toBeUndefined()
  })

  it('carries GitHub\'s "outdated" as its own reason, apart from a departed file', () => {
    const gh = (outdated: boolean) =>
      thread({
        audience: 'pr',
        github: { threadId: 'x', kind: 'inline', resolved: false, outdated },
      })
    expect(threadItems([gh(true)])[0]!.outdated).toBe(true)
    expect(threadItems([gh(false)])[0]!.outdated).toBeUndefined()
    expect(threadItems([thread()])[0]!.outdated).toBeUndefined()
  })
})

describe('byTurn', () => {
  const items = threadItems([
    thread({ id: 'a', state: 'open', updatedAt: '2026-08-08T00:00:01Z' }),
    thread({
      id: 'b',
      messages: [msg('reviewer'), msg('agent')],
      updatedAt: '2026-08-08T00:00:02Z',
    }),
    thread({
      id: 'c',
      messages: [msg('reviewer'), msg('agent')],
      updatedAt: '2026-08-08T00:00:09Z',
    }),
    thread({ id: 'd', updatedAt: '2026-08-08T00:00:03Z' }),
    thread({ id: 'e', state: 'resolved', updatedAt: '2026-08-08T00:00:04Z' }),
  ])

  it('groups in section order and puts the newest first inside each', () => {
    const groups = byTurn(items)
    expect([...groups.keys()]).toEqual(['yours', 'agent', 'note', 'resolved'])
    expect(groups.get('yours')!.map((i) => i.thread.id)).toEqual(['c', 'b'])
  })

  it('omits empty sections — an empty group is noise', () => {
    const groups = byTurn(threadItems([thread({ state: 'open' })]))
    expect([...groups.keys()]).toEqual(['note'])
  })

  it('every thread lands in exactly one section', () => {
    const groups = byTurn(items)
    const placed = [...groups.values()]
      .flat()
      .map((i) => i.thread.id)
      .sort()
    expect(placed).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('counts what wants you', () => {
    expect(yourTurnCount(items)).toBe(2)
  })
})

describe('byFile / holdsAttention', () => {
  const items = threadItems([
    thread({ id: 'a', anchor: { kind: 'file', path: 'src/a.ts' }, state: 'resolved' }),
    thread({ id: 'b', anchor: { kind: 'file', path: 'src/a.ts' }, state: 'open' }),
    thread({ id: 'c', anchor: { kind: 'changeset' } }),
  ])

  it('groups by file and leaves changeset notes out', () => {
    const map = byFile(items)
    expect(map.get('src/a.ts')!.map((i) => i.thread.id)).toEqual(['a', 'b'])
    expect([...map.keys()]).toEqual(['src/a.ts'])
  })

  it('a resolved thread or a note does not hold a file open', () => {
    expect(holdsAttention(byFile(items).get('src/a.ts'))).toBe(false)
    expect(holdsAttention(undefined)).toBe(false)
  })

  it('an answered or awaiting thread does hold it open', () => {
    const answered = threadItems([
      thread({ anchor: { kind: 'file', path: 'x' }, messages: [msg('reviewer'), msg('agent')] }),
    ])
    expect(holdsAttention(answered)).toBe(true)
    const waiting = threadItems([thread({ anchor: { kind: 'file', path: 'x' } })])
    expect(holdsAttention(waiting)).toBe(true)
  })
})

describe('threadOutcome', () => {
  it('reply plus a rewritten hunk is a fix', () => {
    expect(
      threadOutcome(thread({ state: 'addressed', messages: [msg('reviewer'), msg('agent')] })),
    ).toBe('fixed')
  })

  it('a reply with the code untouched answered a question', () => {
    expect(threadOutcome(thread({ messages: [msg('reviewer'), msg('agent')] }))).toBe('answered')
  })

  it('a rewritten hunk with no reply is a silent change, not an answer', () => {
    expect(threadOutcome(thread({ state: 'addressed' }))).toBe('changed')
  })

  it('nothing back, batch concluded → no answer; nothing back, still out → waiting', () => {
    expect(threadOutcome(thread({ unanswered: true }))).toBe('no-answer')
    expect(threadOutcome(thread())).toBe('waiting')
  })

  it('notes and settled threads have no outcome to report', () => {
    expect(threadOutcome(thread({ state: 'open' }))).toBeNull()
    expect(threadOutcome(thread({ state: 'resolved' }))).toBeNull()
  })

  it('rides along on the thread rows', () => {
    const [item] = threadItems([thread({ unanswered: true })])
    expect(item!.outcome).toBe('no-answer')
    expect(item!.turn).toBe('unanswered')
  })
})

describe('yourTurnCount', () => {
  it('counts the dead ends too — they need a decision as much as an answer does', () => {
    const items = threadItems([
      thread({ id: 'a', messages: [msg('reviewer'), msg('agent')] }),
      thread({ id: 'b', unanswered: true }),
      thread({ id: 'c' }),
      thread({ id: 'd', state: 'open' }),
    ])
    expect(yourTurnCount(items)).toBe(2)
  })
})

describe('unsettledCount', () => {
  it('counts every conversation still going, and no settled one', () => {
    const items = threadItems([
      thread({ id: 'a', messages: [msg('reviewer'), msg('agent')] }),
      thread({ id: 'b', unanswered: true }),
      thread({ id: 'c' }),
      thread({ id: 'd', state: 'open' }),
      thread({ id: 'e', state: 'resolved' }),
      thread({ id: 'f', state: 'resolved' }),
    ])
    expect(unsettledCount(items)).toBe(4)
  })
})

describe('agent-voice threads', () => {
  const agentThread = (over: Partial<ReviewThread> = {}) =>
    thread({
      state: 'open',
      messages: [msg('agent', 'start with review.ts — the rest is plumbing')],
      ...over,
    })

  it('a fresh agent thread is From the agent, never an unsent draft of yours', () => {
    expect(threadTurn(agentThread())).toBe('proposed')
    expect(isUnsent(agentThread())).toBe(false)
    expect(yourTurnCount(threadItems([agentThread()]))).toBe(0)
  })

  it('a reviewer reply makes it count — Not sent, with Send to hand it over', () => {
    const engaged = agentThread({
      messages: [msg('agent', 'note'), msg('reviewer', 'expand on that?')],
    })
    expect(threadTurn(engaged)).toBe('note')
    expect(isUnsent(engaged)).toBe(true)
  })

  it('once the reviewer replies in, it walks the normal conversation turns', () => {
    const replied = agentThread({
      state: 'sent',
      messages: [msg('agent', 'note'), msg('reviewer', 'expand on that?')],
    })
    expect(threadTurn(replied)).toBe('agent')

    const answered = agentThread({
      state: 'sent',
      messages: [msg('agent', 'note'), msg('reviewer', 'expand?'), msg('agent', 'sure —')],
    })
    expect(threadTurn(answered)).toBe('yours')

    expect(threadTurn(agentThread({ state: 'resolved' }))).toBe('resolved')
  })
})

describe('shortAnchor', () => {
  it('keeps the basename and the line, drops the directory', () => {
    expect(shortAnchor('src/server/db.ts:42')).toBe('db.ts:42')
    expect(shortAnchor('src/server/db.ts:42-45')).toBe('db.ts:42-45')
  })

  it('a file-level anchor is just the basename', () => {
    expect(shortAnchor('src/ui/App.tsx')).toBe('App.tsx')
  })

  it('a changeset thread has no path to shorten', () => {
    expect(shortAnchor(null)).toBe('the changeset')
  })
})

describe('agentActivity', () => {
  const sent = (id: string, path: string | null, working = false) =>
    threadItems(
      [
        thread({
          id,
          state: 'sent',
          anchor: path
            ? ({ kind: 'hunk', hunkId: 'h', path, side: 'new', line: 42 } as Anchor)
            : ({ kind: 'changeset' } as Anchor),
        }),
      ],
      working ? new Set([id]) : new Set(),
    )[0]!

  it('names the thread the agent holds, at chip length', () => {
    const items = [sent('t-1', 'src/server/db.ts', true), sent('t-2', 'src/ui/api.ts')]
    expect(agentActivity(items, null)).toBe('working on db.ts:42')
  })

  it('a held changeset thread still reads as work', () => {
    expect(agentActivity([sent('t-1', null, true)], null)).toBe('working on the changeset')
  })

  it('between replies, the last answer carries the label', () => {
    expect(agentActivity([sent('t-2', 'src/ui/api.ts')], 'db.ts:42')).toBe('answered db.ts:42')
  })

  it('freshly delivered, before any work signal, it counts the batch', () => {
    const items = [sent('t-1', 'src/a.ts'), sent('t-2', 'src/b.ts')]
    expect(agentActivity(items, null)).toBe('picked up 2 comments')
    expect(agentActivity([sent('t-1', 'src/a.ts')], null)).toBe('picked up 1 comment')
  })

  it('nothing specific to say → null, and the static label stands', () => {
    expect(agentActivity([], null)).toBeNull()
  })

  it('current work outranks the last answer', () => {
    expect(agentActivity([sent('t-1', 'src/ui/api.ts', true)], 'db.ts:42')).toBe(
      'working on api.ts:42',
    )
  })
})

describe('involves', () => {
  const at = '2026-09-24T10:00:00Z'
  let n = 0
  const said = (text: string, login: string): ReviewMessage => ({
    id: `g${++n}`,
    author: 'github',
    text,
    at,
    github: { id: `c${n}`, user: { login, avatarUrl: '' } },
  })
  const wrote = (text: string): ReviewMessage => ({ id: `r${++n}`, author: 'reviewer', text, at })
  const thread = (messages: ReviewMessage[]): ReviewThread => ({
    id: 't',
    anchor: { kind: 'changeset' },
    state: 'open',
    codeContext: null,
    codeChanged: false,
    messages,
    createdAt: at,
    updatedAt: at,
    audience: 'pr',
    github: { threadId: 't', kind: 'comment', resolved: false, outdated: false },
  })

  it('is yours when you wrote in it here, spoke in it on GitHub, or are @mentioned', () => {
    expect(involves(thread([said('CI passed', 'ci-bot')]), 'reviewer-x')).toBe(false)
    expect(involves(thread([said('CI passed', 'ci-bot'), wrote('rerun?')]), 'reviewer-x')).toBe(
      true,
    )
    expect(involves(thread([said('looks off', 'reviewer-x')]), 'reviewer-x')).toBe(true)
    expect(involves(thread([said('@reviewer-x thoughts?', 'sam')]), 'reviewer-x')).toBe(true)
    // A login that merely prefixes another is not a mention of you.
    expect(involves(thread([said('@reviewer-xy thoughts?', 'sam')]), 'reviewer-x')).toBe(false)
  })

  it('without a login, only your own words count', () => {
    expect(involves(thread([said('@reviewer-x?', 'sam')]), null)).toBe(false)
    expect(involves(thread([wrote('mine')]), null)).toBe(true)
  })
})

describe('firstLine', () => {
  it('skips blank lines and takes the first with text', () => {
    expect(firstLine('\n\n  hello there\nsecond')).toBe('hello there')
  })

  it('is plain text: a preview drops the marks nothing will render', () => {
    expect(firstLine('### Update cards')).toBe('Update cards')
    expect(firstLine('**Diffo 2.0, first slice.** The review `screen`')).toBe(
      'Diffo 2.0, first slice. The review screen',
    )
    expect(firstLine('- a list item')).toBe('a list item')
    expect(firstLine('> quoted')).toBe('quoted')
  })

  it('leaves arithmetic and globs alone', () => {
    expect(firstLine('2 * 3 is 6, and src/*.ts')).toBe('2 * 3 is 6, and src/*.ts')
  })
})

describe('threads between a reviewer agent and the author agent', () => {
  const codex = (text = 'this leaks') => msg('reviewer', text, { by: 'codex' })
  const turnOf = (over: Partial<ReviewThread>) => threadTurn(thread(over))

  it("waits on the agent after the reviewer agent's word, and on that reviewer after the answer", () => {
    expect(turnOf({ messages: [codex()] })).toBe('agent')
    expect(turnOf({ messages: [codex(), msg('agent')] })).toBe('reviewer')
    expect(turnOf({ messages: [codex(), msg('agent'), codex()] })).toBe('agent')
    // A promised follow-up still holds the agent's turn.
    expect(turnOf({ messages: [codex(), msg('agent')], awaitingFollowUp: true })).toBe('agent')
  })

  it('is your turn once the rounds run out, and once you step in and are answered', () => {
    expect(turnOf({ messages: [codex(), msg('agent')], needsYou: 'rounds' })).toBe('yours')
    expect(turnOf({ messages: [codex(), msg('agent'), msg('reviewer')] })).toBe('agent')
    expect(turnOf({ messages: [codex(), msg('agent'), msg('reviewer'), msg('agent')] })).toBe(
      'yours',
    )
    expect(turnOf({ messages: [codex(), msg('agent')], state: 'resolved' })).toBe('resolved')
  })

  it('on a pull request an answer with a suggested comment is yours, decided or not', () => {
    const drafted = msg('agent', 'it holds', { prComment: { text: 'This leaks.' } })
    expect(turnOf({ messages: [codex(), drafted] })).toBe('yours')
    // Decided, it is still yours: the reviewer agent is done with it.
    const dismissed = msg('agent', 'it holds', {
      prComment: {
        text: 'This leaks.',
        outcome: { kind: 'dismissed', at: '2026-08-08T00:00:00Z' },
      },
    })
    expect(turnOf({ messages: [codex(), dismissed] })).toBe('yours')
  })

  it("leaves your own threads' turns as they were", () => {
    expect(turnOf({ messages: [msg('reviewer'), msg('agent')] })).toBe('yours')
    expect(turnOf({ messages: [msg('reviewer')] })).toBe('agent')
  })

  it('"Needs you" is what the agents could not settle, and nothing settled', () => {
    const items = threadItems([
      thread({ id: 'stopped', messages: [codex(), msg('agent')], needsYou: 'rounds' }),
      thread({ id: 'talking', messages: [codex(), msg('agent')] }),
      thread({ id: 'mine', messages: [msg('reviewer'), msg('agent')] }),
    ])
    expect(needsYou(items).map((i) => i.thread.id)).toEqual(['stopped'])
    // It counts toward your turn like any thread waiting on you.
    expect(yourTurnCount(items)).toBe(2)
    expect([...bySection(items).keys()]).toEqual(['yours', 'reviewer'])
  })
})
