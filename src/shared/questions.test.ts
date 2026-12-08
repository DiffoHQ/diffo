import { describe, expect, it } from 'vitest'
import {
  answerText,
  endsInQuestion,
  liveQuestions,
  normalizeQuestions,
  offersChoice,
  parseAnswers,
  parseQuestions,
  type Question,
  questionLines,
  questionsStatus,
} from './questions.js'
import type { ReviewMessage, ReviewThread } from './review.js'

const WHERE: Question = {
  q: 'Where does a job go?',
  options: [
    { label: 'Dead-letter table', detail: 'A row in failed_jobs.' },
    { label: 'Park and retry' },
  ],
  pick: 0,
}
const TESTS: Question = {
  q: 'Which paths get a test?',
  multi: true,
  options: [{ label: 'Empty input' }, { label: 'Unterminated string' }, { label: 'Depth 32' }],
}

const at = '2026-12-08T00:00:00Z'
const you = (id: string, over: Partial<ReviewMessage> = {}): ReviewMessage => ({
  id,
  author: 'reviewer',
  text: 'x',
  at,
  ...over,
})
const agent = (id: string, over: Partial<ReviewMessage> = {}): ReviewMessage => ({
  id,
  author: 'agent',
  text: 'x',
  at,
  ...over,
})
const thread = (
  messages: ReviewMessage[],
  over: Partial<ReviewThread> = {},
): Pick<ReviewThread, 'messages' | 'state' | 'audience'> => ({ state: 'sent', messages, ...over })

describe('parseQuestions', () => {
  it('reads "label: cost" strings and objects, and keeps the pick 0-based', () => {
    const read = parseQuestions([
      {
        q: '  Where does a job go?  ',
        options: ['Dead-letter table: A row in failed_jobs.', { label: 'Park and retry' }],
        pick: 1,
      },
      { q: 'Which paths get a test?', options: ['Empty input', 'Depth 32'], multi: true },
    ])
    expect(read).toEqual({
      ok: true,
      items: [
        WHERE,
        {
          q: 'Which paths get a test?',
          multi: true,
          options: [{ label: 'Empty input' }, { label: 'Depth 32' }],
        },
      ],
    })
  })

  it('nothing asked is no questions, not an error', () => {
    expect(parseQuestions(undefined)).toEqual({ ok: true, items: [] })
    expect(parseQuestions([])).toEqual({ ok: true, items: [] })
  })

  it('refuses what a card cannot show, and says what to send instead', () => {
    const bad = (value: unknown) => {
      const read = parseQuestions(value)
      return read.ok ? null : read.error
    }
    expect(bad('q?')).toMatch(/list/)
    expect(bad([{ options: ['a', 'b'] }])).toMatch(/needs "q"/)
    expect(bad([{ q: 'x?', options: ['only one'] }])).toMatch(/2 to 4 options/)
    expect(bad([{ q: 'x?', options: ['a', 'b', 'c', 'd', 'e'] }])).toMatch(/2 to 4 options/)
    expect(bad([{ q: 'x?', options: ['a', 'A'] }])).toMatch(/twice/)
    expect(bad([{ q: 'x?', options: ['a', 'Other'] }])).toMatch(/always has one/)
    expect(bad([{ q: 'x?', options: ['a', 'b'], pick: 3 }])).toMatch(/there are 2 options/)
    expect(bad([{ q: 'x?', options: ['a', 'b'], pick: 0 }])).toMatch(/there are 2 options/)
    expect(bad([{ q: 'x?', options: ['a', 'x'.repeat(61)] }])).toMatch(/a label is a few words/)
    expect(bad(Array.from({ length: 5 }, () => ({ q: 'x?', options: ['a', 'b'] })))).toMatch(
      /at most 4 questions/,
    )
  })
})

describe('parseAnswers', () => {
  it('one entry per question; null or empty is that question skipped', () => {
    expect(parseAnswers([{ picked: [1] }, null], [WHERE, TESTS])).toEqual([
      { picked: [1] },
      { picked: [] },
    ])
    expect(
      parseAnswers([{ other: ' fail the batch ' }, { picked: [2, 0, 2] }], [WHERE, TESTS]),
    ).toEqual([{ picked: [], other: 'fail the batch' }, { picked: [0, 2] }])
  })

  it('refuses answers that do not fit the questions', () => {
    expect(parseAnswers([{ picked: [0] }], [WHERE, TESTS])).toBeNull()
    expect(parseAnswers([{ picked: [2] }], [WHERE])).toBeNull()
    // Pick one is one: two options, or an option and their own words, is two.
    expect(parseAnswers([{ picked: [0, 1] }], [WHERE])).toBeNull()
    expect(parseAnswers([{ picked: [0], other: 'and this' }], [WHERE])).toBeNull()
    expect(parseAnswers([{ picked: [0], other: 'and this' }], [TESTS])).toEqual([
      { picked: [0], other: 'and this' },
    ])
  })
})

describe('what the agent reads', () => {
  it('one question answers in a line; several are numbered with their questions', () => {
    expect(answerText([WHERE], [{ picked: [0] }])).toBe('Dead-letter table')
    expect(answerText([WHERE], [{ picked: [] }])).toBe('skipped: your call')
    expect(
      answerText([WHERE, TESTS], [{ picked: [], other: 'fail the batch' }, { picked: [0, 2] }]),
    ).toBe(
      '1. Where does a job go?\n   → fail the batch\n2. Which paths get a test?\n   → Empty input; Depth 32',
    )
  })

  it('lists what was asked under the message that asked it', () => {
    expect(questionLines([WHERE])).toEqual([
      'Where does a job go? (pick one: "Dead-letter table" | "Park and retry")',
    ])
    expect(questionLines([WHERE, TESTS])[1]).toBe(
      '2. Which paths get a test? (pick any: "Empty input" | "Unterminated string" | "Depth 32")',
    )
  })

  it('knows a message that ends in a question', () => {
    expect(endsInQuestion('Client or queue?')).toBe(true)
    expect(endsInQuestion('Want **that**?\n')).toBe(true)
    expect(endsInQuestion('Is it "done"?"')).toBe(true)
    expect(endsInQuestion('Why? Because the guard is gone.')).toBe(false)
  })

  it('knows a message that puts options to its reader in prose', () => {
    expect(offersChoice('Client or queue?')).toBe(true)
    expect(offersChoice('Should I cap the delay or leave it unbounded?')).toBe(true)
    expect(offersChoice('Two ways to go.\n1. Cap at 5s\n2. No cap\nYour call?')).toBe(true)
    expect(offersChoice('Option A keeps the table; option B drops it. Thoughts?')).toBe(true)
    expect(offersChoice('It could go either in the client or in the queue. Preference?')).toBe(true)
    expect(offersChoice('Which of the two do you want?\n')).toBe(true)
    // A yes or no, a report, and options with no question are not a choice put to anyone.
    expect(offersChoice('Want me to extract this?')).toBe(false)
    expect(offersChoice('Why? Because the guard is gone.')).toBe(false)
    expect(offersChoice('Fixed in retry.js:4, either path now awaits or throws.')).toBe(false)
  })
})

describe('liveQuestions and how they end', () => {
  const asked = agent('q', { questions: { items: [WHERE] } })

  it('live while the agent has the last word and the thread is open', () => {
    const t = thread([you('a'), asked])
    expect(liveQuestions(t)?.id).toBe('q')
    expect(questionsStatus(t, asked)).toBe('live')
    // A reviewer agent asks the same way, in a thread it opened.
    const theirs = you('rq', { by: 'codex', questions: { items: [WHERE] } })
    const between = thread([you('o', { by: 'codex' }), agent('a'), theirs])
    expect(liveQuestions(between)?.id).toBe('rq')
    expect(questionsStatus(between, theirs)).toBe('live')
    // Whichever agent wrote last holds the card: a later word of the other's replaces it.
    expect(liveQuestions(thread([asked, you('r', { by: 'codex' })]))).toBeNull()
  })

  it('answered on the card, or skipped whole', () => {
    const stamped = agent('q', { questions: { items: [WHERE], outcome: { replyId: 'r', at } } })
    const picked = you('r', { answers: { to: 'q', items: [{ picked: [1] }] } })
    expect(liveQuestions(thread([stamped, picked]))).toBeNull()
    expect(questionsStatus(thread([stamped, picked]), stamped)).toBe('answered')
    const skipped = you('r', { answers: { to: 'q', items: [{ picked: [] }] } })
    expect(questionsStatus(thread([stamped, skipped]), stamped)).toBe('skipped')
  })

  it('a plain reply, a resolve, or a newer agent message settles them without a card', () => {
    expect(questionsStatus(thread([asked, you('r')]), asked)).toBe('replied')
    expect(questionsStatus(thread([asked], { state: 'resolved' }), asked)).toBe('closed')
    const again = agent('q2', { questions: { items: [TESTS] } })
    const t = thread([asked, again])
    expect(questionsStatus(t, asked)).toBe('replaced')
    expect(liveQuestions(t)?.id).toBe('q2')
    // Never on a comment that is headed for GitHub.
    expect(liveQuestions(thread([asked], { audience: 'pr' }))).toBeNull()
  })
})

describe('normalizeQuestions', () => {
  it('reads what was stored and drops what is not questions', () => {
    const stored = { items: [WHERE], outcome: { replyId: 'r', at } }
    expect(normalizeQuestions(JSON.parse(JSON.stringify(stored)))).toEqual(stored)
    expect(normalizeQuestions({ items: [] })).toBeNull()
    expect(normalizeQuestions({ items: [{ q: 'x?', options: 'a' }] })).toBeNull()
    expect(normalizeQuestions({ items: [{ ...WHERE, pick: 9 }] })?.items[0]?.pick).toBeUndefined()
  })
})
