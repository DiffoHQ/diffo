// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReviewThread } from '../../shared/review.js'
import type { FileChange, Hunk } from '../../shared/types.js'
import { ReviewersContext } from '../actors.js'
import { partitionThreads } from '../reviewPlacement.js'
import { ReadingPane } from './ReadingPane.js'
import {
  CommentBox,
  formatAgentDuration,
  type ReviewActions,
  ThreadCard,
  ThreadFocusContext,
} from './Threads.js'

vi.mock('../highlight.js', () => ({
  tokenizeLines: async () => null,
  langForPath: () => null,
  patchLineKind: () => null,
}))

afterEach(cleanup)

function actions(over: Partial<ReviewActions> = {}): ReviewActions {
  return {
    create: vi.fn(async () => thread()),
    reply: vi.fn(async () => {}),
    send: vi.fn(async () => ({ delivered: false, copied: true, prompt: 'THE PROMPT' })),
    resolve: vi.fn(async () => {}),
    reopen: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    ...over,
  }
}

function openReply(placeholder = 'reply…') {
  fireEvent.click(document.querySelector('.thread-reply-stub')!)
  return screen.getByPlaceholderText(placeholder) as HTMLTextAreaElement
}

function thread(over: Partial<ReviewThread> = {}): ReviewThread {
  return {
    id: 't-1',
    anchor: { kind: 'hunk', hunkId: 'hunk-1', path: 'src/b.ts', side: 'new', line: 2 },
    state: 'open',
    codeContext: '+const added = 2',
    codeChanged: false,
    messages: [
      { id: 'm1', author: 'reviewer', text: 'why this?', at: '2026-08-03T00:00:00Z' },
      { id: 'm2', author: 'agent', text: 'because Y', at: '2026-08-03T00:01:00Z' },
    ],
    createdAt: '2026-08-03T00:00:00Z',
    updatedAt: '2026-08-03T00:01:00Z',
    ...over,
  }
}

const FILE: FileChange = {
  path: 'src/b.ts',
  oldPath: null,
  status: 'modified',
  kind: 'text',
  staged: false,
  hunks: [
    {
      id: 'hunk-1',
      path: 'src/b.ts',
      oldStart: 1,
      newStart: 1,
      lines: [
        { kind: 'context', oldNo: 1, newNo: 1, text: 'const keep = true' },
        { kind: 'del', oldNo: 2, newNo: null, text: 'const removed = 1' },
        { kind: 'add', oldNo: null, newNo: 2, text: 'const added = 2' },
      ],
    } satisfies Hunk,
  ],
}

function pane(threads: ReviewThread[], acts = actions()) {
  return render(
    <ReadingPane
      files={[FILE]}
      comments={{ partition: partitionThreads([FILE], threads), actions: acts }}
    />,
  )
}

describe('ThreadCard', () => {
  it('a delivered thread says where the feedback is, and its dots move', () => {
    const { unmount } = render(<ThreadCard thread={thread()} actions={actions()} working />)
    expect(screen.getByText(/with the agent/)).toBeTruthy()
    expect(document.querySelector('.thread-message-pending .pending-dots-live')).toBeTruthy()
    unmount()
    render(<ThreadCard thread={thread()} actions={actions()} />)
    expect(screen.queryByText(/with the agent/)).toBeNull()
    expect(document.querySelector('.thread-message-pending')).toBeNull()
  })

  it('the typing indicator sits after what the agent has — raced comments stay below it', () => {
    render(
      <ThreadCard
        thread={thread({
          state: 'sent',
          deliveredThrough: '2026-08-03T00:02:00Z',
          messages: [
            { id: 'm1', author: 'reviewer', text: 'why this?', at: '2026-08-03T00:00:00Z' },
            { id: 'm2', author: 'agent', text: 'because Y', at: '2026-08-03T00:01:00Z' },
            { id: 'm3', author: 'reviewer', text: 'raced in', at: '2026-08-03T00:03:00Z' },
          ],
        })}
        actions={actions()}
        working
      />,
    )
    const rows = [
      ...document.querySelectorAll(
        '.thread-messages > .cmt, .thread-messages .thread-message-pending',
      ),
    ]
    const texts = rows.map((r) => r.textContent ?? '')
    const pendingIdx = rows.findIndex((r) => r.classList.contains('thread-message-pending'))
    const racedIdx = texts.findIndex((t) => t.includes('raced in'))
    expect(pendingIdx).toBeGreaterThan(-1)
    expect(racedIdx).toBeGreaterThan(-1)
    expect(pendingIdx).toBeLessThan(racedIdx)
  })

  it('without a hand-over marker the indicator keeps its old place at the end', () => {
    render(
      <ThreadCard
        thread={thread({
          state: 'sent',
          messages: [
            { id: 'm1', author: 'reviewer', text: 'why this?', at: '2026-08-03T00:00:00Z' },
            { id: 'm2', author: 'reviewer', text: 'second', at: '2026-08-03T00:03:00Z' },
          ],
        })}
        actions={actions()}
        working
      />,
    )
    const rows = [...document.querySelectorAll('.thread-messages > *')]
    expect(rows.at(-1)!.classList.contains('thread-message-pending')).toBe(true)
  })

  it('a queued thread names its place in line', () => {
    const { unmount } = render(
      <ThreadCard thread={thread({ state: 'sent' })} actions={actions()} queuePosition={2} />,
    )
    expect(screen.getByText('queued, #2 in line')).toBeTruthy()
    expect(document.querySelector('.pending-dots')).toBeTruthy()
    expect(document.querySelector('.pending-dots-live')).toBeNull()
    unmount()
    render(<ThreadCard thread={thread({ state: 'sent' })} actions={actions()} queuePosition={1} />)
    expect(screen.getByText('queued, next in line')).toBeTruthy()
  })

  it('held outranks queued, a re-queued follow-up is still over there', () => {
    render(
      <ThreadCard
        thread={thread({ state: 'sent' })}
        actions={actions()}
        working
        queuePosition={1}
      />,
    )
    expect(screen.getByText(/with the agent/)).toBeTruthy()
    expect(screen.queryByText(/queued/)).toBeNull()
  })

  it('a thread the agent walked away from says so, and that it goes back to the agent', () => {
    render(<ThreadCard thread={thread({ state: 'sent', unanswered: true })} actions={actions()} />)
    expect(screen.getByText(/no answer yet, it goes back to the agent/)).toBeTruthy()
    expect(
      screen.getByText(/keeps going back to the agent until it answers or dismisses it/),
    ).toBeTruthy()
    expect(document.querySelector('.pending-dots')).toBeNull()
  })

  it('an agent reply that dismissed the thread says so beside its time', () => {
    render(
      <ThreadCard
        thread={thread({
          state: 'sent',
          messages: [
            { id: 'm1', author: 'reviewer', text: 'nice naming', at: '2026-08-03T00:00:00Z' },
            {
              id: 'm2',
              author: 'agent',
              text: 'praise, nothing to act on',
              at: '2026-08-03T00:01:00Z',
              dismissed: true,
            },
          ],
        })}
        actions={actions()}
      />,
    )
    expect(document.querySelector('.cmt-dismissed')!.textContent).toContain('dismissed')
    expect(screen.getByText('praise, nothing to act on')).toBeTruthy()
  })

  it('re-sending an unanswered thread puts it back in line, not in the dead end', () => {
    render(
      <ThreadCard
        thread={thread({ state: 'sent', unanswered: true })}
        actions={actions()}
        queuePosition={1}
      />,
    )
    expect(screen.getByText('queued, next in line')).toBeTruthy()
    expect(screen.queryByText(/no answer/)).toBeNull()
  })

  it('renders the thread with state chip and reply box', () => {
    render(<ThreadCard thread={thread()} actions={actions()} />)
    expect(screen.getByText('why this?')).toBeTruthy()
    expect(screen.getByText('because Y')).toBeTruthy()
    expect(screen.getByText('Draft')).toBeTruthy()
    expect(openReply()).toBeTruthy()
    expect(screen.getByText('You')).toBeTruthy()
    expect(screen.queryByText('reviewer')).toBeNull()
    expect(screen.getByText('Agent')).toBeTruthy()
  })

  it('the reply box stays collapsed until asked for', () => {
    render(<ThreadCard thread={thread()} actions={actions()} />)
    expect(screen.queryByPlaceholderText('reply…')).toBeNull()
    expect(document.querySelector('.thread-reply-stub')).toBeTruthy()
    openReply()
    expect(screen.getByPlaceholderText('reply…')).toBeTruthy()
  })

  it('deletes a thread from the inline trash button — no menu to open first', () => {
    const acts = actions()
    render(<ThreadCard thread={thread()} actions={acts} />)
    fireEvent.click(screen.getByLabelText('delete this thread'))
    expect(acts.remove).toHaveBeenCalledWith('t-1')
  })

  it('offers no Delete when the action is unavailable', () => {
    render(<ThreadCard thread={thread()} actions={actions({ remove: undefined })} />)
    expect(screen.queryByLabelText('delete this thread')).toBeNull()
  })

  it('a sent thread without an agent reply says it is waiting, with a re-copy button', () => {
    const acts = actions()
    render(
      <ThreadCard
        thread={thread({
          state: 'sent',
          messages: [{ id: 'm1', author: 'reviewer', text: 'why?', at: '' }],
        })}
        actions={acts}
      />,
    )
    expect(screen.getByText(/waiting on your agent/)).toBeTruthy()
    fireEvent.click(screen.getByText('Copy prompt'))
    expect(acts.send).toHaveBeenCalledWith('t-1')
  })

  it('the waiting hint disappears once the agent replies', () => {
    render(<ThreadCard thread={thread({ state: 'sent' })} actions={actions()} />)
    expect(screen.queryByText(/waiting on your agent/)).toBeNull()
  })

  it('a held reply says so, and offers the Send that releases it', () => {
    const acts = actions()
    const held = thread({
      state: 'sent',
      withheld: true,
      messages: [
        { id: 'm1', author: 'reviewer', text: 'why this?', at: '2026-08-03T00:00:00Z' },
        { id: 'm2', author: 'agent', text: 'because Y', at: '2026-08-03T00:01:00Z' },
        { id: 'm3', author: 'reviewer', text: 'second thought', at: '2026-08-03T00:02:00Z' },
      ],
    })
    render(<ThreadCard thread={held} actions={acts} />)
    expect(screen.getByText('Draft')).toBeTruthy()
    expect(screen.queryByText('Sent')).toBeNull()
    expect(screen.getByText(/your reply is held here/)).toBeTruthy()
    fireEvent.click(screen.getByText('Send'))
    expect(acts.send).toHaveBeenCalledWith('t-1')
  })

  it('a held reply is not "waiting on your agent"', () => {
    render(<ThreadCard thread={thread({ state: 'sent', withheld: true })} actions={actions()} />)
    expect(screen.queryByText(/waiting on your agent/)).toBeNull()
  })

  it('send marks copied; resolve and reopen call through', async () => {
    const acts = actions()
    const { rerender } = render(<ThreadCard thread={thread()} actions={acts} />)
    fireEvent.click(screen.getByText('Send'))
    expect(acts.send).toHaveBeenCalledWith('t-1')
    expect(await screen.findByText(/prompt copied/)).toBeTruthy()

    fireEvent.click(screen.getByText('Resolve'))
    expect(acts.resolve).toHaveBeenCalledWith('t-1')
    expect(screen.queryAllByText('Resolve')).toHaveLength(1)

    rerender(<ThreadCard thread={thread({ state: 'resolved' })} actions={acts} />)
    fireEvent.click(screen.getByTitle('expand this resolved thread'))
    fireEvent.click(screen.getByText('Reopen'))
    expect(acts.reopen).toHaveBeenCalledWith('t-1')
  })

  it('a folded resolved thread carries Reopen on the row you can still see', () => {
    const acts = actions()
    render(<ThreadCard thread={thread({ state: 'resolved' })} actions={acts} />)
    // Collapsed to its summary line: the foot that normally holds Reopen is gone.
    expect(document.querySelector('.thread-foot')).toBeNull()
    fireEvent.click(screen.getByText('Reopen'))
    expect(acts.reopen).toHaveBeenCalledWith('t-1')

    // And the same when it is the chevron doing the folding, not the resolved state.
    fireEvent.click(screen.getByTitle('expand this resolved thread'))
    fireEvent.click(screen.getByLabelText('collapse this thread'))
    expect(document.querySelector('.thread-head')!.textContent).toContain('Reopen')
  })

  it('never claims a copy that did not happen — and hands over the prompt', async () => {
    const acts = actions({
      send: vi.fn(async () => ({ delivered: false, copied: false, prompt: 'THE PROMPT' })),
    })
    render(<ThreadCard thread={thread()} actions={acts} />)
    fireEvent.click(screen.getByText('Send'))
    expect(await screen.findByText(/couldn't reach the clipboard/)).toBeTruthy()
    expect(screen.getByText('THE PROMPT')).toBeTruthy()
    expect(screen.queryByText(/prompt copied/)).toBeNull()
  })

  it('a delivered send shows neither the copied badge nor the fallback', async () => {
    const acts = actions({ send: vi.fn(async () => ({ delivered: true })) })
    render(<ThreadCard thread={thread()} actions={acts} />)
    fireEvent.click(screen.getByText('Send'))
    await waitFor(() => expect(acts.send).toHaveBeenCalled())
    expect(screen.queryByText(/prompt copied/)).toBeNull()
    expect(screen.queryByText(/couldn't reach the clipboard/)).toBeNull()
  })

  it('a closing note is badged as one, and waits on the agent like any thread', () => {
    render(
      <ThreadCard
        thread={thread({
          anchor: { kind: 'changeset' },
          state: 'sent',
          closingNote: true,
          codeContext: null,
          messages: [
            { id: 'm1', author: 'reviewer', text: 'solid overall', at: '2026-08-03T00:00:00Z' },
          ],
        })}
        actions={actions()}
      />,
    )
    expect(screen.getByText('closing note')).toBeTruthy()
    expect(screen.getByText('solid overall')).toBeTruthy()
    // Sent, so it is the agent's move — no Send button left on it.
    expect(screen.queryByText('Send')).toBeNull()
  })

  it('a resolved thread collapses to one line, and expands on click', () => {
    render(
      <ThreadCard thread={thread({ state: 'resolved', codeChanged: true })} actions={actions()} />,
    )
    expect(document.querySelector('.thread-collapsed')).toBeTruthy()
    expect(screen.getByText('Resolved')).toBeTruthy()
    expect(screen.getByText('why this?')).toBeTruthy()
    expect(screen.queryByText('because Y')).toBeNull()
    expect(screen.queryByText('Send')).toBeNull()

    fireEvent.click(screen.getByTitle('expand this resolved thread'))
    expect(screen.getByText('because Y')).toBeTruthy()
    expect(screen.getByText('code changed since this comment')).toBeTruthy()
    expect(screen.queryByPlaceholderText('reply…')).toBeNull()
    expect(document.querySelector('.thread-reply-stub')).toBeNull()
  })

  it('a closed thread you go to opens in full, again on each visit', () => {
    const closed = thread({ state: 'resolved' })
    const at = (focus: { id: string; n: number } | null) => (
      <ThreadFocusContext.Provider value={focus}>
        <ThreadCard thread={closed} actions={actions()} />
      </ThreadFocusContext.Provider>
    )
    const { rerender } = render(at(null))
    expect(document.querySelector('.thread-collapsed')).toBeTruthy()
    rerender(at({ id: closed.id, n: 1 }))
    expect(document.querySelector('.thread-collapsed')).toBeNull()
    expect(screen.getByText('because Y')).toBeTruthy()
    fireEvent.click(screen.getByText('Collapse'))
    expect(document.querySelector('.thread-collapsed')).toBeTruthy()
    rerender(at({ id: closed.id, n: 2 }))
    expect(document.querySelector('.thread-collapsed')).toBeNull()
    // Going to another thread leaves this one as it is.
    rerender(at({ id: 'other', n: 3 }))
    expect(document.querySelector('.thread-collapsed')).toBeNull()
  })

  it('a collapsed thread shows only the first line of a long body', () => {
    // A bot's review comment runs to paragraphs; the collapsed summary is one
    // nowrap line, and a whole body there would set the diff table's width.
    const body =
      '\n### Update cards show untitled fallback\n\n**Medium Severity**\n\n<!-- x -->\nThe card uses `args.title`.'
    render(
      <ThreadCard
        thread={thread({
          state: 'resolved',
          messages: [{ id: 'm1', author: 'reviewer', text: body, at: '2026-08-03T00:00:00Z' }],
        })}
        actions={actions()}
      />,
    )
    const text = document.querySelector('.thread-collapsed-text')
    expect(text?.textContent).toBe('Update cards show untitled fallback')
  })

  it('a folded open thread peeks only the first line, for the same reason', () => {
    const body =
      '\n### Update cards show untitled fallback\n\n**Medium Severity**\n\nThe card uses `args.title`.'
    render(
      <ThreadCard
        thread={thread({
          messages: [{ id: 'm1', author: 'reviewer', text: body, at: '2026-08-03T00:00:00Z' }],
        })}
        actions={actions()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'collapse this thread' }))
    expect(document.querySelector('.thread-shut-peek')!.textContent).toBe(
      'Update cards show untitled fallback',
    )
  })

  it('reply sends the text and clears the box once it has landed', async () => {
    const acts = actions()
    render(<ThreadCard thread={thread()} actions={acts} />)
    const box = openReply()
    fireEvent.change(box, { target: { value: 'more detail please' } })
    fireEvent.click(screen.getByText('Reply'))
    expect(acts.reply).toHaveBeenCalledWith('t-1', 'more detail please', true)
    await waitFor(() => expect(box.value).toBe(''))
  })

  it('the composer sits in the foot — writing adds Reply beside Resolve and Send', () => {
    render(<ThreadCard thread={thread()} actions={actions()} />)
    const box = openReply()
    expect(box.closest('.thread-foot')).toBeTruthy()
    expect(screen.queryByText('Reply')).toBeNull()
    fireEvent.change(box, { target: { value: 'and rename it' } })
    const foot = document.querySelector('.thread-foot')!
    expect(foot.contains(screen.getByText('Reply'))).toBe(true)
    expect(foot.contains(screen.getByText('Resolve'))).toBe(true)
    expect(foot.contains(screen.getByText('Send'))).toBe(true)
    expect(screen.queryByText('Reply & send')).toBeNull()
  })

  it('folds the frozen snapshot behind a named toggle — thread first, code on demand', () => {
    const long = Array.from({ length: 9 }, (_, i) => `line ${i + 1}`).join('\n')
    render(<ThreadCard thread={thread({ codeContext: long })} actions={actions()} showContext />)
    expect(document.querySelector('.thread-context')).toBeNull()
    expect(screen.getByText('9 lines')).toBeTruthy()
    fireEvent.click(screen.getByText('the commented change'))
    const pre = document.querySelector('.thread-context')!
    expect(pre.textContent).toContain('line 1')
    expect(pre.textContent).toContain('line 9')
    fireEvent.click(screen.getByText('the commented change'))
    expect(document.querySelector('.thread-context')).toBeNull()
  })

  it('tints the snapshot lines like the diff they quote', () => {
    render(
      <ThreadCard
        thread={thread({ codeContext: ' context\n+added\n-removed' })}
        actions={actions()}
        showContext
      />,
    )
    fireEvent.click(screen.getByText('the commented change'))
    expect(document.querySelector('.ctx-add')!.textContent).toBe('+added')
    expect(document.querySelector('.ctx-del')!.textContent).toBe('-removed')
    const context = [...document.querySelectorAll('.ctx-line')].find(
      (l) => l.textContent === ' context',
    )!
    expect(context.className).toBe('ctx-line')
  })

  it('typing a reply leaves rendered message DOM alone — a diagram must not re-render per keystroke', () => {
    render(<ThreadCard thread={thread({ state: 'sent' })} actions={actions()} agentConnected />)
    const body = document.querySelector('.thread-message-agent .cmt-body')!
    // Stand-in for the mermaid pass upgrading a fence: an external DOM mutation
    // that React knows nothing about. It must survive keystrokes in the composer.
    const figure = document.createElement('div')
    figure.className = 'mermaid-figure'
    body.appendChild(figure)

    const box = openReply()
    for (const value of ['w', 'wh', 'why', 'why?']) {
      fireEvent.change(box, { target: { value } })
    }
    expect(document.contains(figure)).toBe(true)
  })

  it('with links, a file named in a message is a jump into the review — the guide is a map', () => {
    const onJump = vi.fn()
    render(
      <ThreadCard
        thread={thread({
          anchor: { kind: 'changeset' },
          messages: [
            {
              id: 'g1',
              author: 'agent',
              text: 'Start at `b.ts:2`, then `src/b.ts`. Not `zzz.ts`.',
              at: '2026-08-03T00:00:00Z',
            },
          ],
        })}
        actions={actions()}
        links={{ paths: ['src/b.ts'], onJump }}
      />,
    )
    const links = Array.from(document.querySelectorAll('.cmt-body a'))
    expect(links.map((a) => a.textContent)).toEqual(['b.ts:2', 'src/b.ts'])
    fireEvent.click(links[0]!.querySelector('code')!)
    expect(onJump).toHaveBeenCalledWith('src/b.ts', 2)
    fireEvent.click(links[1]!)
    expect(onJump).toHaveBeenLastCalledWith('src/b.ts', null)
    // The unknown file stays plain code.
    expect(document.querySelector('.cmt-body')!.textContent).toContain('zzz.ts')
  })

  it('without links a message body is left exactly as written', () => {
    render(
      <ThreadCard
        thread={thread({
          messages: [
            { id: 'g1', author: 'agent', text: 'see `src/b.ts`', at: '2026-08-03T00:00:00Z' },
          ],
        })}
        actions={actions()}
      />,
    )
    expect(document.querySelector('.cmt-body a')).toBeNull()
  })

  it('an agent reply shows how long the run took', () => {
    render(
      <ThreadCard
        thread={thread({
          messages: [
            { id: 'm1', author: 'reviewer', text: 'why?', at: '' },
            { id: 'm2', author: 'agent', text: 'because', at: '', durationMs: 65_000 },
          ],
        })}
        actions={actions()}
      />,
    )
    expect(screen.getByText('answered in 1m 05s')).toBeTruthy()
  })

  it('an answer over an hour reads in hours', () => {
    expect(formatAgentDuration(591 * 60_000 + 35_000)).toBe('9h 51m')
  })
})

describe('ThreadCard with an attached agent', () => {
  const sent = () =>
    thread({ state: 'sent', messages: [{ id: 'm1', author: 'reviewer', text: 'why?', at: '' }] })

  it('a sent thread shows no manual paste hint — the poll carries it', () => {
    render(<ThreadCard thread={sent()} actions={actions()} agentConnected />)
    expect(screen.queryByText(/waiting on your agent/)).toBeNull()
    expect(screen.queryByText(/paste the copied prompt/)).toBeNull()
    expect(screen.queryByText('Copy prompt')).toBeNull()
  })

  it('Reply & send hands the follow-up over in the one click', () => {
    const acts = actions()
    render(<ThreadCard thread={thread({ state: 'sent' })} actions={acts} agentConnected />)
    const box = openReply()
    fireEvent.change(box, { target: { value: 'and one more thing' } })
    fireEvent.click(screen.getByText('Reply & send'))
    expect(acts.reply).toHaveBeenCalledWith('t-1', 'and one more thing', true)
    expect(acts.send).not.toHaveBeenCalled()
  })

  it("replying to the agent's own comment is Reply & send — one click takes it up", () => {
    const acts = actions()
    const fromAgent = thread({
      messages: [{ id: 'm1', author: 'agent', text: 'consider renaming this', at: '' }],
    })
    render(<ThreadCard thread={fromAgent} actions={acts} agentConnected />)
    // The head already reads "Agent comment …"; no chip repeats it.
    expect(screen.queryByText('From the agent')).toBeNull()
    expect(screen.queryByText('Send')).toBeNull()
    const box = openReply()
    fireEvent.change(box, { target: { value: 'good call, do it' } })
    fireEvent.click(screen.getByText('Reply & send'))
    expect(acts.reply).toHaveBeenCalledWith('t-1', 'good call, do it', true)
    expect(acts.send).not.toHaveBeenCalled()
  })

  it('the ghost Reply beside it still holds the follow-up back', () => {
    const acts = actions()
    render(<ThreadCard thread={thread({ state: 'sent' })} actions={acts} agentConnected />)
    const box = openReply()
    fireEvent.change(box, { target: { value: 'thinking out loud' } })
    fireEvent.click(screen.getByText('Reply'))
    expect(acts.reply).toHaveBeenCalledWith('t-1', 'thinking out loud', false)
    expect(acts.send).not.toHaveBeenCalled()
  })

  describe('the agent’s offered reply', () => {
    const offered = () =>
      thread({
        state: 'open',
        messages: [
          {
            id: 'm1',
            author: 'agent',
            text: 'I can fold these two guards. Want that?',
            at: '2026-08-03T00:00:00Z',
            suggestedReply: 'yes, fold them',
          },
        ],
      })

    it('shows on the collapsed stub, marked as the agent’s, then as ghost text in the box', () => {
      render(<ThreadCard thread={offered()} actions={actions()} agentConnected />)
      const stub = document.querySelector('.thread-reply-stub')!
      expect(stub.textContent).toContain('yes, fold them')
      expect(stub.querySelector('.thread-offer-icon')).toBeTruthy()
      expect(screen.getByText('Use')).toBeTruthy()
      const box = openReply('yes, fold them')
      expect(box.value).toBe('')
      expect(box.classList.contains('thread-input-ghost')).toBe(true)
      expect(document.querySelector('.thread-ghost-icon')).toBeTruthy()
      // Typed words are the reviewer's: the agent's glyph leaves with the ghost.
      fireEvent.change(box, { target: { value: 'n' } })
      expect(document.querySelector('.thread-ghost-icon')).toBeNull()
    })

    it('Use takes it straight into the box, ready to send — nothing sent yet', () => {
      const acts = actions()
      render(<ThreadCard thread={offered()} actions={acts} agentConnected />)
      fireEvent.click(screen.getByText('Use'))
      const box = screen.getByPlaceholderText('reply…') as HTMLTextAreaElement
      expect(box.value).toBe('yes, fold them')
      expect(acts.reply).not.toHaveBeenCalled()
      expect(screen.getByText('Reply & send')).toBeTruthy()
    })

    it('the Tab chip answers a click as well', () => {
      render(<ThreadCard thread={offered()} actions={actions()} agentConnected />)
      const box = openReply('yes, fold them')
      fireEvent.click(document.querySelector('.thread-ghost-hint')!)
      expect(box.value).toBe('yes, fold them')
    })

    it('Tab takes it into the box — nothing is sent until the reviewer says so', () => {
      const acts = actions()
      render(<ThreadCard thread={offered()} actions={acts} agentConnected />)
      const box = openReply('yes, fold them')
      fireEvent.keyDown(box, { key: 'Tab' })
      expect(box.value).toBe('yes, fold them')
      expect(acts.reply).not.toHaveBeenCalled()
      expect(box.classList.contains('thread-input-ghost')).toBe(false)
      expect(document.querySelector('.thread-ghost-hint')).toBeNull()
      fireEvent.keyDown(box, { key: 'Enter', metaKey: true })
      expect(acts.reply).toHaveBeenCalledWith('t-1', 'yes, fold them', true)
    })

    it('→ takes it too; Shift+Tab and typing do not', () => {
      render(<ThreadCard thread={offered()} actions={actions()} agentConnected />)
      const box = openReply('yes, fold them')
      fireEvent.keyDown(box, { key: 'Tab', shiftKey: true })
      expect(box.value).toBe('')
      fireEvent.change(box, { target: { value: 'n' } })
      expect(box.classList.contains('thread-input-ghost')).toBe(false)
      fireEvent.keyDown(box, { key: 'Tab' })
      expect(box.value).toBe('n')
      fireEvent.change(box, { target: { value: '' } })
      fireEvent.keyDown(box, { key: 'ArrowRight' })
      expect(box.value).toBe('yes, fold them')
    })

    it('is withdrawn once the reviewer has the last word', () => {
      const t = offered()
      t.messages.push({ id: 'm2', author: 'reviewer', text: 'no', at: '2026-08-03T00:01:00Z' })
      render(<ThreadCard thread={t} actions={actions()} agentConnected />)
      expect(document.querySelector('.thread-reply-stub')!.textContent).toBe('Reply…')
      openReply()
    })
  })

  it('⌘↵ runs the primary — the reply goes straight to the agent', () => {
    const acts = actions()
    render(<ThreadCard thread={thread({ state: 'sent' })} actions={acts} agentConnected />)
    const box = openReply()
    fireEvent.change(box, { target: { value: 'sent along' } })
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true })
    expect(acts.reply).toHaveBeenCalledWith('t-1', 'sent along', true)
  })

  it('an open thread writes the reply straight in — there is nothing to withhold from', () => {
    const acts = actions()
    render(<ThreadCard thread={thread({ state: 'open' })} actions={acts} agentConnected />)
    const box = openReply()
    fireEvent.change(box, { target: { value: 'note to self' } })
    fireEvent.click(screen.getByText('Reply'))
    expect(acts.reply).toHaveBeenCalledWith('t-1', 'note to self', true)
  })

  it('Send says where the thread goes when an agent is attached', () => {
    render(<ThreadCard thread={thread()} actions={actions()} agentConnected />)
    expect(screen.getByTitle('send this thread to your agent')).toBeTruthy()
  })
})

describe('ThreadCard editing a message', () => {
  const pencil = () => screen.getByRole('button', { name: 'edit this message' })
  const editor = () => screen.getByLabelText('edit your message') as HTMLTextAreaElement
  const withEdit = (over: Partial<ReviewActions> = {}) =>
    actions({ edit: vi.fn(async () => {}), ...over })

  it('offers the pencil on your messages only, and never on a resolved thread', () => {
    const { rerender } = render(<ThreadCard thread={thread()} actions={withEdit()} />)
    expect(screen.getAllByRole('button', { name: 'edit this message' })).toHaveLength(1)
    rerender(<ThreadCard thread={thread({ state: 'resolved' })} actions={withEdit()} />)
    fireEvent.click(screen.getByTitle('expand this resolved thread'))
    expect(screen.queryByRole('button', { name: 'edit this message' })).toBeNull()
  })

  it('offers no pencil when the action is unavailable', () => {
    render(<ThreadCard thread={thread()} actions={actions()} />)
    expect(screen.queryByRole('button', { name: 'edit this message' })).toBeNull()
  })

  it('editing an answered message strikes through what the rewind will cut, and says so', () => {
    const { container } = render(
      <ThreadCard thread={thread({ state: 'sent' })} actions={withEdit()} agentConnected />,
    )
    fireEvent.click(pencil())
    expect(editor().value).toBe('why this?')
    const cut = container.querySelectorAll('.thread-message-cut')
    expect(cut).toHaveLength(1)
    expect(cut[0]!.textContent).toContain('because Y')
    // The cut is a place, not a sentence: one line where the thread splits,
    // and no reply bar competing with the editor.
    expect(container.querySelector('.cmt-cut')!.textContent).toBe(
      'Saving removes the message below · the agent answers again',
    )
    expect(container.querySelector('.thread-foot')).toBeNull()
  })

  it('Save & resend hands the rewrite back; the ghost Save holds it', () => {
    const acts = withEdit()
    render(<ThreadCard thread={thread({ state: 'sent' })} actions={acts} agentConnected />)
    fireEvent.click(pencil())
    fireEvent.change(editor(), { target: { value: 'why this, really?' } })
    fireEvent.click(screen.getByText('Save & resend'))
    expect(acts.edit).toHaveBeenCalledWith('t-1', 'm1', 'why this, really?', true)

    cleanup()
    const held = withEdit()
    render(<ThreadCard thread={thread({ state: 'sent' })} actions={held} agentConnected />)
    fireEvent.click(pencil())
    fireEvent.change(editor(), { target: { value: 'why this, really?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(held.edit).toHaveBeenCalledWith('t-1', 'm1', 'why this, really?', false)
  })

  it('a draft nobody answered is plain Save, with nothing to warn about', () => {
    const acts = withEdit()
    const draft = thread({
      messages: [{ id: 'm1', author: 'reviewer', text: 'rename ths', at: '' }],
    })
    const { container } = render(<ThreadCard thread={draft} actions={acts} agentConnected />)
    fireEvent.click(pencil())
    expect(container.querySelector('.cmt-cut')).toBeNull()
    expect(screen.queryByText('Save & resend')).toBeNull()
    fireEvent.change(editor(), { target: { value: 'rename this' } })
    fireEvent.keyDown(editor(), { key: 'Enter', metaKey: true })
    expect(acts.edit).toHaveBeenCalledWith('t-1', 'm1', 'rename this', true)
  })

  it('Escape and an unchanged save both leave without a request', () => {
    const acts = withEdit()
    render(<ThreadCard thread={thread()} actions={acts} />)
    fireEvent.click(pencil())
    fireEvent.change(editor(), { target: { value: 'something else' } })
    fireEvent.keyDown(editor(), { key: 'Escape' })
    expect(screen.queryByLabelText('edit your message')).toBeNull()
    expect(screen.getByText('why this?')).toBeTruthy()

    fireEvent.click(pencil())
    fireEvent.click(screen.getByRole('button', { name: /^Save/ }))
    expect(screen.queryByLabelText('edit your message')).toBeNull()
    expect(acts.edit).not.toHaveBeenCalled()
  })

  it('while the agent is answering the pencil says why, and does nothing', () => {
    render(<ThreadCard thread={thread({ state: 'sent' })} actions={withEdit()} working />)
    expect(pencil().getAttribute('aria-disabled')).toBe('true')
    expect(pencil().getAttribute('data-tip')).toContain('the agent is answering')
    fireEvent.click(pencil())
    expect(screen.queryByLabelText('edit your message')).toBeNull()
  })

  it("a refused save shows the server's reason and keeps the draft", async () => {
    const acts = withEdit({
      edit: vi.fn(async () => {
        throw new Error('the agent is answering this thread — edit after it replies')
      }),
    })
    render(<ThreadCard thread={thread()} actions={acts} />)
    fireEvent.click(pencil())
    fireEvent.change(editor(), { target: { value: 'why, really?' } })
    fireEvent.keyDown(editor(), { key: 'Enter', metaKey: true })
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('edit after it replies'),
    )
    expect(editor().value).toBe('why, really?')
  })

  it('a message the agent saw before the edit is marked edited', () => {
    const edited = thread({
      messages: [
        { id: 'm1', author: 'reviewer', text: 'why?', at: '', editedAt: '2026-08-03T00:05:00Z' },
      ],
    })
    const { container } = render(<ThreadCard thread={edited} actions={withEdit()} />)
    expect(container.querySelector('.cmt-when')!.textContent).toContain('· edited')
  })
})

describe('CommentBox', () => {
  const box = () => screen.getByPlaceholderText('say…')
  const openFormatting = () => fireEvent.click(screen.getByLabelText('Formatting and preview'))

  it('submits trimmed-nonempty text, cancels on escape', () => {
    const onSubmit = vi.fn()
    const onCancel = vi.fn()
    render(
      <CommentBox
        title="Comment on x.ts"
        placeholder="say…"
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    )
    const button = screen.getByText('Add comment') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.change(box(), { target: { value: 'a comment' } })
    fireEvent.click(button)
    expect(onSubmit).toHaveBeenCalledWith('a comment', false, undefined)
    fireEvent.keyDown(box(), { key: 'Escape' })
    expect(onCancel).toHaveBeenCalled()
  })

  it('a cited decision rides ahead of the words on every way out: Add comment and Send to agent', () => {
    const onSubmit = vi.fn()
    const onSend = vi.fn()
    const citing = { label: 'decision', text: 'Caches parsed dates per request' }
    const { unmount } = render(
      <CommentBox
        title="t"
        placeholder="say…"
        citing={citing}
        onSubmit={onSubmit}
        onSend={onSend}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByText('Caches parsed dates per request').className).toBe('cbox-cite-text')
    fireEvent.change(box(), { target: { value: 'why per request?' } })
    fireEvent.click(screen.getByText('Add comment'))
    expect(onSubmit).toHaveBeenCalledWith(
      '> decision: Caches parsed dates per request\n\nwhy per request?',
      false,
      undefined,
    )
    fireEvent.click(screen.getByText('Send to agent'))
    expect(onSend).toHaveBeenCalledWith(
      '> decision: Caches parsed dates per request\n\nwhy per request?',
      false,
      undefined,
    )
    unmount()
  })

  it('closes from the header X and from the footer Close', () => {
    const onCancel = vi.fn()
    render(<CommentBox title="t" placeholder="say…" onSubmit={vi.fn()} onCancel={onCancel} />)
    fireEvent.click(screen.getByLabelText('Close'))
    fireEvent.click(screen.getByText('Close'))
    expect(onCancel).toHaveBeenCalledTimes(2)
  })

  it('opens with no toolbar and no tabs — Aa buys them back', () => {
    const { container } = render(
      <CommentBox title="t" placeholder="say…" onSubmit={vi.fn()} onCancel={vi.fn()} />,
    )
    expect(container.querySelector('.cbox-mdbar')).toBeNull()
    expect(container.querySelector('.cbox-tabs')).toBeNull()
    openFormatting()
    expect(container.querySelector('.cbox-mdbar')).toBeTruthy()
    expect(screen.getByText('Preview')).toBeTruthy()
    fireEvent.click(screen.getByText('Preview'))
    openFormatting()
    expect(container.querySelector('.cbox-mdbar')).toBeNull()
    expect(box()).toBeTruthy()
  })

  it('the openers leave once you have started — they exist to start you', () => {
    render(<CommentBox title="t" placeholder="say…" onSubmit={vi.fn()} onCancel={vi.fn()} />)
    expect(screen.getByText('Clean up the comments')).toBeTruthy()
    fireEvent.change(box(), { target: { value: 'this hunk' } })
    expect(screen.queryByText('Clean up the comments')).toBeNull()
  })

  it('switches to Preview, which renders the real textarea content', () => {
    render(<CommentBox title="t" placeholder="say…" onSubmit={vi.fn()} onCancel={vi.fn()} />)
    fireEvent.change(box(), { target: { value: 'use `formatAgentDuration` **here**' } })
    openFormatting()
    fireEvent.click(screen.getByText('Preview'))
    const preview = document.querySelector('.cbox-preview')!
    expect(preview.querySelector('code')!.textContent).toBe('formatAgentDuration')
    expect(preview.querySelector('strong')!.textContent).toBe('here')
    expect(screen.queryByPlaceholderText('say…')).toBeNull()
  })

  it('says so rather than showing an empty preview', () => {
    render(<CommentBox title="t" placeholder="say…" onSubmit={vi.fn()} onCancel={vi.fn()} />)
    openFormatting()
    fireEvent.click(screen.getByText('Preview'))
    expect(screen.getByText('Nothing to preview yet.')).toBeTruthy()
  })

  it('an opener fills the box instead of sending blind', () => {
    const onSend = vi.fn()
    render(
      <CommentBox
        title="t"
        placeholder="say…"
        onSubmit={vi.fn()}
        onSend={onSend}
        onCancel={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByText('Simplify this'))
    expect((box() as HTMLTextAreaElement).value).toBe(
      'Simplify this. Same behavior, less code, no new abstractions.',
    )
    expect(onSend).not.toHaveBeenCalled()
  })

  it('widening the scope is reported to the caller, which owns the anchor', () => {
    const onSend = vi.fn()
    render(
      <CommentBox
        title="t"
        placeholder="say…"
        scope={{ label: 'useViewed.ts:8', canWiden: true }}
        onSubmit={vi.fn()}
        onSend={onSend}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByText('useViewed.ts:8')).toBeTruthy()
    fireEvent.change(box(), { target: { value: 'why?' } })
    fireEvent.click(screen.getByText('+ whole changeset'))
    expect(screen.getByText('the whole changeset')).toBeTruthy()
    fireEvent.click(screen.getByText('Send to agent'))
    expect(onSend).toHaveBeenCalledWith('why?', true, undefined)
  })

  it('offers no widening on a changeset note — it already sees everything', () => {
    render(
      <CommentBox
        title="t"
        placeholder="say…"
        scope={{ label: 'the whole changeset', canWiden: false }}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.queryByText('+ whole changeset')).toBeNull()
  })

  it('the markdown toolbar wraps the selection', () => {
    render(<CommentBox title="t" placeholder="say…" onSubmit={vi.fn()} onCancel={vi.fn()} />)
    openFormatting()
    const area = box() as HTMLTextAreaElement
    fireEvent.change(area, { target: { value: 'make it bold' } })
    area.setSelectionRange(8, 12)
    fireEvent.click(screen.getByLabelText('Bold'))
    expect((box() as HTMLTextAreaElement).value).toBe('make it **bold**')
  })

  it('a list prefixes whole lines, not the middle of a word', () => {
    render(<CommentBox title="t" placeholder="say…" onSubmit={vi.fn()} onCancel={vi.fn()} />)
    openFormatting()
    const area = box() as HTMLTextAreaElement
    fireEvent.change(area, { target: { value: 'one\ntwo' } })
    area.setSelectionRange(1, 5)
    fireEvent.click(screen.getByLabelText('Bulleted list'))
    expect((box() as HTMLTextAreaElement).value).toBe('- one\n- two')
  })

  it('⌘↵ takes the primary action — adding the comment, even with an agent to ask', () => {
    const onSend = vi.fn()
    const onSubmit = vi.fn()
    render(
      <CommentBox
        title="t"
        placeholder="say…"
        onSubmit={onSubmit}
        onSend={onSend}
        onCancel={vi.fn()}
      />,
    )
    fireEvent.change(box(), { target: { value: 'go' } })
    fireEvent.keyDown(box(), { key: 'Enter', metaKey: true })
    expect(onSubmit).toHaveBeenCalledWith('go', false, undefined)
    expect(onSend).not.toHaveBeenCalled()
  })

  it('intent starts on "Agent decides", visibly; a segment picks one, the last segment lets go', () => {
    const onSubmit = vi.fn()
    render(<CommentBox title="t" placeholder="say…" onSubmit={onSubmit} onCancel={vi.fn()} />)
    expect(screen.getByText('Change')).toBeTruthy()
    expect(screen.queryByText('Nit')).toBeNull()
    expect(document.querySelector('.cbox-intent-chip[aria-checked="true"]')!.textContent).toBe(
      'Agent decides',
    )
    fireEvent.click(screen.getByText('Question'))
    expect(document.querySelector('.cbox-intent-chip[aria-checked="true"]')!.textContent).toBe(
      'Question',
    )
    fireEvent.change(box(), { target: { value: 'why a set?' } })
    fireEvent.click(screen.getByText('Add comment'))
    expect(onSubmit).toHaveBeenCalledWith('why a set?', false, 'question')

    fireEvent.click(screen.getByText('Agent decides'))
    fireEvent.change(box(), { target: { value: 'and this one, you decide' } })
    fireEvent.click(screen.getByText('Add comment'))
    expect(onSubmit).toHaveBeenCalledWith('and this one, you decide', false, undefined)
  })

  it('an addressed Change reads Addressed; an addressed Question reads Answered', () => {
    const { unmount } = render(
      <ThreadCard thread={thread({ state: 'addressed', intent: 'fix' })} actions={actions()} />,
    )
    expect(screen.getByText('Addressed')).toBeTruthy()
    unmount()
    render(<ThreadCard thread={thread({ state: 'addressed' })} actions={actions()} />)
    expect(screen.getByText('Answered')).toBeTruthy()
  })

  it('the card wears the kind the reviewer picked; an unlabeled thread wears nothing', () => {
    const { unmount } = render(
      <ThreadCard thread={thread({ intent: 'question' })} actions={actions()} />,
    )
    expect(document.querySelector('.thread-badge-kind')!.textContent).toBe('Question')
    unmount()
    render(<ThreadCard thread={thread()} actions={actions()} />)
    expect(document.querySelector('.thread-badge-kind')).toBeNull()
  })

  it('an opener fills a whole sentence and picks its kind — a question stays a question', () => {
    const onSubmit = vi.fn()
    render(<CommentBox title="t" placeholder="say…" onSubmit={onSubmit} onCancel={vi.fn()} />)
    fireEvent.click(screen.getByText('Explain this'))
    expect(document.querySelector('.cbox-intent-chip[aria-checked="true"]')!.textContent).toBe(
      'Question',
    )
    fireEvent.click(screen.getByText('Add comment'))
    expect(onSubmit).toHaveBeenCalledWith(
      'Explain what this does and why it’s needed.',
      false,
      'question',
    )
  })

  it('a command opener asks for a change, and the words stay editable', () => {
    const onSubmit = vi.fn()
    render(<CommentBox title="t" placeholder="say…" onSubmit={onSubmit} onCancel={vi.fn()} />)
    fireEvent.click(screen.getByText('Clean up the comments'))
    expect(document.querySelector('.cbox-intent-chip[aria-checked="true"]')!.textContent).toBe(
      'Change',
    )
    fireEvent.change(box(), { target: { value: 'Remove the comments in migrate() only.' } })
    fireEvent.click(screen.getByText('Add comment'))
    expect(onSubmit).toHaveBeenCalledWith('Remove the comments in migrate() only.', false, 'fix')
  })

  it('Add comment is the primary button; Send to agent is the second choice', () => {
    render(
      <CommentBox
        title="t"
        placeholder="say…"
        onSubmit={vi.fn()}
        onSend={vi.fn()}
        onCancel={vi.fn()}
      />,
    )
    expect(screen.getByText('Add comment').className).toContain('btn-primary')
    expect(screen.getByText('Send to agent').className).not.toContain('btn-primary')
  })
})

describe('markdown bodies', () => {
  it('renders a comment as markdown instead of showing its syntax', () => {
    render(
      <ThreadCard
        thread={thread({
          messages: [
            { id: 'm1', author: 'agent', text: 'Fixed in `Threads.tsx`:\n\n- one\n- two', at: '' },
          ],
        })}
        actions={actions()}
      />,
    )
    const body = document.querySelector('.cmt-body')!
    expect(body.querySelector('code')!.textContent).toBe('Threads.tsx')
    expect(body.querySelectorAll('li')).toHaveLength(2)
    expect(body.textContent).not.toContain('`')
  })

  it('strips anything that could run, and defangs surviving links', () => {
    render(
      <ThreadCard
        thread={thread({
          messages: [
            {
              id: 'm1',
              author: 'agent',
              text: '<img src=x onerror="alert(1)"> [docs](https://example.com)',
              at: '',
            },
          ],
        })}
        actions={actions()}
      />,
    )
    const body = document.querySelector('.cmt-body')!
    expect(body.querySelector('img')).toBeNull()
    expect(body.innerHTML).not.toContain('onerror')
    const link = body.querySelector('a')!
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    expect(link.getAttribute('target')).toBe('_blank')
  })
})

describe('inline placement in the reading pane', () => {
  it('renders a hunk thread in a thread row right after its anchored line', () => {
    const { container } = pane([thread()])
    const rows = [...container.querySelectorAll('.hunk tbody tr')]
    const anchoredIdx = rows.findIndex((r) => r.textContent?.includes('const added = 2'))
    expect(rows[anchoredIdx + 1]!.className).toContain('thread-row')
    expect(rows[anchoredIdx + 1]!.textContent).toContain('why this?')
  })

  it('an edited hunk keeps its thread on the line, badged as changed', () => {
    // The agent rewrote the hunk, so its content-addressed id rotated out from under
    // the anchor. Line 2 is still there: that is where the comment belongs.
    const orphan = thread({
      id: 't-orphan',
      anchor: { kind: 'hunk', hunkId: 'rotated-away', path: 'src/b.ts', side: 'new', line: 2 },
      codeChanged: true,
    })
    const { container } = pane([orphan])
    expect(container.querySelector('.file-threads')).toBeNull()
    const rows = [...container.querySelectorAll('.hunk tbody tr')]
    const anchoredIdx = rows.findIndex((r) => r.textContent?.includes('const added = 2'))
    expect(rows[anchoredIdx + 1]!.className).toContain('thread-row')
    expect(rows[anchoredIdx + 1]!.textContent).toContain('code changed since this comment')
  })

  it('renders file-level threads (and truly homeless orphans) above the hunks with context', () => {
    const orphan = thread({
      id: 't-orphan',
      // Line 40 is in no hunk of this diff — nothing left to sit next to.
      anchor: { kind: 'hunk', hunkId: 'rotated-away', path: 'src/b.ts', side: 'new', line: 40 },
      codeChanged: true,
    })
    const { container } = pane([orphan])
    const fileThreads = container.querySelector('.file-threads')!
    expect(fileThreads.textContent).toContain('why this?')
    fireEvent.click(fileThreads.querySelector('.thread-context-toggle')!)
    expect(fileThreads.querySelector('.thread-context')!.textContent).toContain('+const added = 2')
    expect(container.querySelector('.file-comment-btn .ghb-badge')!.textContent).toBe('1')
  })

  it('changeset notes start open under their count, and fold on click', () => {
    const note = thread({ id: 't-note', anchor: { kind: 'changeset' }, codeContext: null })
    const { container } = pane([note])
    const section = container.querySelector('.changeset-strip')!
    expect(section.textContent).toContain('On the changeset')
    expect(section.querySelector('.strip-n')!.textContent).toBe('1')
    expect(section.textContent).toContain('why this?')

    fireEvent.click(section.querySelector('.strip-head')!)
    expect(section.textContent).not.toContain('why this?')
  })

  it('counts the notes in the strip head', () => {
    const notes = [
      thread({ id: 'n1', anchor: { kind: 'changeset' }, codeContext: null }),
      thread({ id: 'n2', anchor: { kind: 'changeset' }, codeContext: null }),
    ]
    const { container } = pane(notes)
    expect(container.querySelector('.changeset-strip .strip-n')!.textContent).toBe('2')
  })

  it('the strip offers a new-note button that opens the changeset composer', () => {
    const note = thread({ id: 't-note', anchor: { kind: 'changeset' }, codeContext: null })
    const onOpen = vi.fn()
    const { container } = render(
      <ReadingPane
        files={[FILE]}
        comments={{
          partition: partitionThreads([FILE], [note]),
          actions: actions(),
          onOpenChangesetComposer: onOpen,
        }}
      />,
    )
    expect(container.querySelector('.strip-add')).toBeTruthy()
    fireEvent.click(screen.getByText('+ Note on the changeset'))
    expect(onOpen).toHaveBeenCalled()
  })

  it('the notes section is forced open while the changeset composer is up', () => {
    const note = thread({ id: 't-note', anchor: { kind: 'changeset' }, codeContext: null })
    const { container } = render(
      <ReadingPane
        files={[FILE]}
        comments={{
          partition: partitionThreads([FILE], [note]),
          actions: actions(),
          changesetComposerOpen: true,
        }}
      />,
    )
    const section = container.querySelector('.changeset-strip')!
    // Folding the strip cannot hide a composer someone is typing into.
    fireEvent.click(section.querySelector('.strip-head')!)
    expect(section.textContent).toContain('why this?')
    expect(section.querySelector('.thread-composer')).toBeTruthy()
  })

  it('clicking a line comment button opens the composer for that line', () => {
    const acts = actions()
    const { container } = pane([], acts)
    const addRow = [...container.querySelectorAll('.hunk tbody tr')].find((r) =>
      r.textContent?.includes('const added = 2'),
    )!
    fireEvent.click(addRow.querySelector('.line-comment-btn')!)
    const box = container.querySelector('.thread-composer textarea')!
    fireEvent.change(box, { target: { value: 'rename this' } })
    fireEvent.click(screen.getByText('Add comment'))
    expect(acts.create).toHaveBeenCalledWith(
      { kind: 'hunk', hunkId: 'hunk-1', path: 'src/b.ts', side: 'new', line: 2 },
      'rename this',
      undefined,
    )
  })
})

describe('threads the changeset left behind', () => {
  const gone = thread({
    id: 't-gone',
    anchor: { kind: 'hunk', hunkId: 'dead-hunk', path: 'src/deleted.ts', side: 'new', line: 52 },
    state: 'addressed',
  })

  it('a thread whose file left the diff still has a card to read the answer in', () => {
    const { container } = render(
      <ReadingPane
        files={[FILE]}
        comments={{ partition: partitionThreads([FILE], []), past: [gone], actions: actions() }}
      />,
    )
    const section = container.querySelector('.past-threads')!
    expect(section.textContent).toContain('1 thread whose code left the changeset')
    // Folded until asked for: a leftover must not push the diff down the pane.
    expect(section.querySelector('[data-thread-id="t-gone"]')).toBeNull()

    fireEvent.click(section.querySelector('.file-header')!)
    const card = section.querySelector('[data-thread-id="t-gone"]')!
    expect(card.textContent).toContain('because Y')
    expect(card.querySelector('.thread-where')!.textContent).toBe('src/deleted.ts:52')
    expect(card.querySelector('.thread-where-gone')).toBeTruthy()
    expect(card.textContent).toContain('the commented change')
  })

  it('a thread whose layer left the outline names the layer, and shows no diff', () => {
    const dropped = thread({
      id: 't-layer-gone',
      anchor: { kind: 'layer', layerId: 'L9', title: 'Callers' },
      codeContext: null,
      anchoredLayer: { title: 'Callers', files: ['src/b.ts'] },
      state: 'addressed',
    })
    const { container } = render(
      <ReadingPane
        files={[FILE]}
        comments={{ partition: partitionThreads([FILE], []), past: [dropped], actions: actions() }}
      />,
    )
    const section = container.querySelector('.past-threads')!
    expect(section.textContent).toContain('1 thread whose layer is gone')
    fireEvent.click(section.querySelector('.file-header')!)
    expect(section.textContent).toContain(
      'is gone: the agent re-posted the layers without its title',
    )
    const card = section.querySelector('[data-thread-id="t-layer-gone"]')!
    expect(card.querySelector('.thread-where')!.textContent).toBe('Layer “Callers”')
    expect(card.querySelector('.thread-where-gone')).toBeTruthy()
    expect(card.querySelector('.thread-context')).toBeNull()
  })

  it('a GitHub thread whose line went outdated says so, not that the file left', () => {
    const outdated = thread({
      id: 't-outdated',
      audience: 'pr',
      state: 'sent',
      github: { threadId: 'x', kind: 'inline', resolved: false, outdated: true },
    })
    const { container } = render(
      <ReadingPane
        files={[FILE]}
        comments={{ partition: partitionThreads([FILE], []), past: [outdated], actions: actions() }}
      />,
    )
    const section = container.querySelector('.past-threads')!
    fireEvent.click(section.querySelector('.file-header')!)
    const hint = section.querySelector('.past-hint')!.textContent!
    expect(hint).toContain('outdated on GitHub: the line it hangs off left the diff')
    expect(hint).not.toContain('reverted, deleted, or stashed')
    const where = section.querySelector('[data-thread-id="t-outdated"] .thread-where')!
    expect(where.getAttribute('title')).toBe('outdated on GitHub: the line left the diff')
  })

  it('the rail can open one — the reveal tick unfolds the section', () => {
    const comments = {
      partition: partitionThreads([FILE], []),
      past: [gone],
      actions: actions(),
    }
    const { container, rerender } = render(<ReadingPane files={[FILE]} comments={comments} />)
    expect(container.querySelector('[data-thread-id="t-gone"]')).toBeNull()
    rerender(<ReadingPane files={[FILE]} comments={{ ...comments, revealPastTick: 1 }} />)
    expect(container.querySelector('[data-thread-id="t-gone"]')).toBeTruthy()
  })

  it('no section at all when the changeset has left nothing behind', () => {
    const { container } = pane([])
    expect(container.querySelector('.past-threads')).toBeNull()
  })
})

describe('a held reply on a departed thread', () => {
  const held = thread({
    id: 't-gone',
    anchor: { kind: 'hunk', hunkId: 'dead-hunk', path: 'src/deleted.ts', side: 'new', line: 52 },
    state: 'addressed',
    withheld: true,
  })

  it('points at Send, never at a finish batch that is scoped to the changeset', () => {
    render(<ThreadCard thread={held} actions={actions()} gone />)
    expect(screen.getByText(/Send hands it over; Finish review will not/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Send/ })).toBeTruthy()
  })

  it('a thread still in the diff keeps the promise the batch can keep', () => {
    render(<ThreadCard thread={held} actions={actions()} />)
    expect(screen.getByText(/Finish review takes it with the batch/)).toBeTruthy()
  })
})

describe('ThreadCard — reviewer agents', () => {
  const at = '2026-11-22T00:00:00Z'
  const fromCodex = (over: Partial<ReviewThread> = {}) =>
    thread({
      state: 'sent',
      messages: [
        { id: 'm1', author: 'reviewer', by: 'codex', text: 'no backoff between retries', at },
        { id: 'm2', author: 'agent', text: 'added one', at },
      ],
      ...over,
    })
  const card = (t: ReviewThread, act = actions()) =>
    render(
      <ReviewersContext.Provider
        value={{ seats: ['codex'], hues: new Map([['codex', 1]]), states: new Map() }}
      >
        <ThreadCard thread={t} actions={act} />
      </ReviewersContext.Provider>,
    )
  const names = () => [...document.querySelectorAll('.cmt-who')].map((n) => n.textContent)

  it('names who wrote each message and who started the thread', () => {
    card(
      fromCodex({
        messages: [
          { id: 'm1', author: 'reviewer', by: 'codex', text: 'no backoff', at },
          { id: 'm2', author: 'agent', text: 'added one', at },
          { id: 'm3', author: 'reviewer', text: 'cap it too', at },
        ],
      }),
    )
    expect(names()).toEqual(['codex', 'Author agent', 'You'])
    const who = document.querySelector('.cmt-who-rev')!
    expect(who.className).toContain('actor-rev-1')
    expect(document.querySelector('.avatar-rev')!.textContent).toBe('C')
    expect(document.querySelector('.cmt-role')!.textContent).toBe('reviewer agent')
    expect(document.querySelector('.thread-where')!.textContent).toBe('codex’s comment on line 2')
  })

  it("names the reviewer agent's role beside it", () => {
    render(
      <ReviewersContext.Provider
        value={{
          seats: ['codex'],
          hues: new Map([['codex', 1]]),
          states: new Map(),
          roleNames: new Map([['codex', 'Code comments']]),
        }}
      >
        <ThreadCard thread={fromCodex()} actions={actions()} />
      </ReviewersContext.Provider>,
    )
    expect(document.querySelector('.cmt-role')!.textContent).toBe('Code comments reviewer agent')
  })

  it("leaves your own thread's bylines as they were", () => {
    render(<ThreadCard thread={thread()} actions={actions()} />)
    expect(names()).toEqual(['You', 'Agent'])
    expect(document.querySelector('.cmt-role')).toBeNull()
  })

  it('says whose move it is while the agents talk', () => {
    card(fromCodex())
    expect(document.querySelector('.chip')!.textContent).toBe('With codex')
    cleanup()
    card(
      fromCodex({
        messages: [{ id: 'm1', author: 'reviewer', by: 'codex', text: 'no backoff', at }],
      }),
    )
    expect(document.querySelector('.chip')!.textContent).toBe('With the agent')
    // No prompt was copied for a reviewer agent's comment: nothing to paste.
    expect(document.querySelector('.thread-hint')).toBeNull()
  })

  it("a reviewer agent's comment the author walked away from says so, and what you can do", () => {
    card(
      fromCodex({
        unanswered: true,
        messages: [{ id: 'm1', author: 'reviewer', by: 'codex', text: 'no backoff', at }],
      }),
    )
    // Not "With the agent": nobody is working on it.
    expect(document.querySelector('.chip')!.textContent).toBe('No answer')
    expect(screen.getByText(/no answer yet, it goes back to the agent/)).toBeTruthy()
    expect(screen.getByText(/keeps going back to the agent.*codex's point can go/)).toBeTruthy()
  })

  it('a stopped thread asks for you, and your reply or resolve is how it moves', () => {
    const act = actions()
    card(fromCodex({ needsYou: 'rounds' }), act)
    expect(document.querySelector('.thread-badge-needs')!.textContent).toBe('needs you · 3 rounds')
    expect(document.querySelector('.chip')).toBeNull()
    expect(document.querySelector('.thread-hint')!.textContent).toMatch(
      /codex and the agent could not settle this in 3 rounds/,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }))
    expect(act.resolve).toHaveBeenCalledWith('t-1')
  })

  it('a thread a reviewer agent closed says so', () => {
    card(fromCodex({ state: 'resolved', resolvedBy: 'codex' }))
    // Collapsed, the line itself says it; opened, a badge does.
    expect(document.querySelector('.chip')!.textContent).toBe('Closed by codex')
    fireEvent.click(document.querySelector('.thread-collapsed-summary')!)
    expect(document.body.textContent).toContain('closed by codex')
  })

  it("only your own messages can be edited, never a reviewer agent's", () => {
    card(
      fromCodex({
        messages: [
          { id: 'm1', author: 'reviewer', by: 'codex', text: 'no backoff', at },
          { id: 'm2', author: 'reviewer', text: 'agreed', at },
        ],
      }),
      actions({ edit: vi.fn(async () => {}) }),
    )
    expect(document.querySelectorAll('.cmt-edit')).toHaveLength(1)
  })
})

describe('ThreadCard — the agent asks with choices', () => {
  const WHERE = {
    q: 'Where does a job go?',
    options: [
      { label: 'Dead-letter table', detail: 'A row in `failed_jobs`.' },
      { label: 'Park and retry' },
    ],
    pick: 0,
  }
  const TESTS = {
    q: 'Which paths get a test?',
    multi: true as const,
    options: [{ label: 'Empty input' }, { label: 'Depth 32' }],
  }
  const asking = (items: (typeof WHERE | typeof TESTS)[], over: Partial<ReviewThread> = {}) =>
    thread({
      state: 'sent',
      messages: [
        { id: 'm1', author: 'reviewer', text: 'this loses the job', at: '2026-08-03T00:00:00Z' },
        {
          id: 'm2',
          author: 'agent',
          text: 'two ways',
          at: '2026-08-03T00:01:00Z',
          questions: { items },
        },
      ],
      ...over,
    })
  const option = (label: string) => screen.getByText(label).closest('.ask-opt') as HTMLElement

  it('the card is the question: options, Other, Skip and the button that sends', async () => {
    const answer = vi.fn(async () => {})
    render(<ThreadCard thread={asking([WHERE])} actions={actions({ answer })} agentConnected />)
    expect(screen.getByText('needs your decision')).toBeTruthy()
    expect(screen.queryByText('Sent')).toBeNull()
    expect(screen.getByText('Where does a job go?')).toBeTruthy()
    expect(screen.getByText("agent's pick")).toBeTruthy()
    // Nothing is preselected, and nothing can be sent before a choice.
    const send = screen.getByText('Answer & send').closest('button')!
    expect(send.disabled).toBe(true)
    fireEvent.click(option('Park and retry'))
    expect(option('Park and retry').getAttribute('aria-pressed')).toBe('true')
    // Pick one is one.
    fireEvent.click(option('Dead-letter table'))
    expect(option('Park and retry').getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(send)
    await waitFor(() => expect(answer).toHaveBeenCalledWith('t-1', 'm2', [{ picked: [0] }]))
  })

  it('keys answer it: a number picks, Tab takes the agent’s pick, ⌘↵ sends', async () => {
    const answer = vi.fn(async () => {})
    render(<ThreadCard thread={asking([WHERE])} actions={actions({ answer })} agentConnected />)
    const card = screen.getByTestId('questions')
    fireEvent.keyDown(option('Dead-letter table'), { key: '2' })
    expect(option('Park and retry').getAttribute('aria-pressed')).toBe('true')
    fireEvent.keyDown(card, { key: 'Tab' })
    expect(option('Dead-letter table').getAttribute('aria-pressed')).toBe('true')
    fireEvent.keyDown(card, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(answer).toHaveBeenCalledWith('t-1', 'm2', [{ picked: [0] }]))
  })

  it('several questions step one at a time; Skip hands one back, Other is their words', async () => {
    const answer = vi.fn(async () => {})
    render(<ThreadCard thread={asking([TESTS, WHERE])} actions={actions({ answer })} />)
    expect(screen.getByText('1 of 2')).toBeTruthy()
    fireEvent.click(option('Empty input'))
    fireEvent.click(option('Depth 32'))
    fireEvent.click(option('Other'))
    fireEvent.change(screen.getByLabelText('your own answer'), { target: { value: 'and NaN' } })
    fireEvent.click(screen.getByText('Next'))
    expect(answer).not.toHaveBeenCalled()
    expect(screen.getByText('2 of 2')).toBeTruthy()
    // No agent attached: the last button answers, it does not claim to send.
    expect(screen.queryByText('Answer & send')).toBeNull()
    fireEvent.click(screen.getByText('Skip'))
    await waitFor(() =>
      expect(answer).toHaveBeenCalledWith('t-1', 'm2', [
        { picked: [0, 1], other: 'and NaN' },
        null,
      ]),
    )
  })

  it('answered: a one-line receipt on the agent’s message, the choices on yours', () => {
    const answered = asking([WHERE])
    answered.messages[1]!.questions!.outcome = { replyId: 'm3', at: '2026-08-03T00:02:00Z' }
    answered.messages.push({
      id: 'm3',
      author: 'reviewer',
      text: 'Park and retry',
      at: '2026-08-03T00:02:00Z',
      answers: { to: 'm2', items: [{ picked: [1] }] },
    })
    render(<ThreadCard thread={answered} actions={actions({ answer: vi.fn() })} />)
    expect(screen.queryByTestId('questions')).toBeNull()
    expect(screen.getByTestId('questions-receipt').textContent).toContain('· answered')
    expect(screen.queryByText('needs your decision')).toBeNull()
    expect(document.querySelector('.ask-chose')!.textContent).toBe('Park and retry')
    // Unfolded, the receipt shows what was offered with the choice marked.
    fireEvent.click(screen.getByLabelText('show what was offered'))
    const rows = [...document.querySelectorAll('.ask-done .ask-opt')]
    expect(rows.map((r) => r.hasAttribute('data-checked'))).toEqual([false, true])
  })

  it('a plain reply or a resolve closes the card without an answer', () => {
    const replied = asking([WHERE])
    replied.messages.push({ id: 'm3', author: 'reviewer', text: 'neither', at: '' })
    const { unmount } = render(
      <ThreadCard thread={replied} actions={actions({ answer: vi.fn() })} />,
    )
    expect(screen.getByTestId('questions-receipt').textContent).toContain('answered in the thread')
    unmount()
    render(
      <ThreadCard
        thread={asking([WHERE], { state: 'resolved' })}
        actions={actions({ answer: vi.fn() })}
      />,
    )
    fireEvent.click(screen.getByTitle('expand this resolved thread'))
    expect(screen.getByTestId('questions-receipt').textContent).toContain(
      'closed without an answer',
    )
  })
})
