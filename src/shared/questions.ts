/**
 * Questions the agent puts to the reviewer as choices (`reply --question`,
 * `comment --question`), and the reviewer's answers. One shape, one strict
 * reader for what an agent sends, one lenient reader for what is stored.
 */
import { isHumanMessage, isPublic, type ReviewMessage, type ReviewThread } from './review.js'

/** One message asks at most this many, one at a time on the card. */
export const QUESTIONS_MAX = 4
/** A question with one option is not a question; past four it is a survey. */
export const QUESTION_OPTIONS_MIN = 2
export const QUESTION_OPTIONS_MAX = 4
export const QUESTION_TEXT_MAX = 200
export const OPTION_LABEL_MAX = 60
export const OPTION_DETAIL_MAX = 200
/** The reviewer's own words, on the Other row. */
export const ANSWER_OTHER_MAX = 2000

export interface QuestionOption {
  /** What the reviewer picks: a few words. */
  label: string
  /** What picking it means or costs, in one line. */
  detail?: string
}

export interface Question {
  q: string
  options: QuestionOption[]
  /** Pick any, not pick one. */
  multi?: true
  /** The option the agent would take, 0-based. Marked on the card, never
   * preselected; Tab takes it. */
  pick?: number
}

/** On an agent message: what it asked. Absent `outcome` on the latest such
 * message ⇒ the questions may still be live (see {@link liveQuestions}). */
export interface Questions {
  items: Question[]
  /** Stamped when the reviewer answers on the card: the reply that carries
   * the answers. A plain reply or a resolve settles them without one. */
  outcome?: { replyId: string; at: string }
}

/** The answer to one question. Nothing picked and no words ⇒ skipped: the
 * call goes back to the agent. */
export interface QuestionAnswer {
  /** 0-based option indexes, ascending. One at most unless the question is `multi`. */
  picked: number[]
  /** The Other row: the reviewer's own words. */
  other?: string
}

/** On the reviewer's message: it answers the questions of message `to`. */
export interface Answers {
  to: string
  items: QuestionAnswer[]
}

export const isSkipped = (a: QuestionAnswer): boolean => a.picked.length === 0 && !a.other

const oneLine = (value: string): string => value.replace(/\s+/g, ' ').trim()

/** An option as an agent writes it: `"label: what it costs"`, or the object. */
function parseOption(raw: unknown): QuestionOption | string {
  let label: unknown
  let detail: unknown
  if (typeof raw === 'string') {
    const cut = raw.indexOf(': ')
    label = cut === -1 ? raw : raw.slice(0, cut)
    detail = cut === -1 ? undefined : raw.slice(cut + 2)
  } else if (typeof raw === 'object' && raw !== null) {
    label = (raw as Record<string, unknown>).label
    detail = (raw as Record<string, unknown>).detail
  }
  if (typeof label !== 'string' || oneLine(label) === '') {
    return 'an option needs a label: "<label>: <what it costs>"'
  }
  const name = oneLine(label)
  if (name.length > OPTION_LABEL_MAX) {
    return `option "${name.slice(0, 24)}…" is too long: a label is a few words (${OPTION_LABEL_MAX} characters), the rest goes after ": "`
  }
  const cost = typeof detail === 'string' ? oneLine(detail).slice(0, OPTION_DETAIL_MAX) : ''
  return { label: name, ...(cost ? { detail: cost } : {}) }
}

function parseQuestion(raw: unknown, n: number): Question | string {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return `question ${n} is not an object: {"q": "…", "options": ["<label>: <what it costs>", …]}`
  }
  const v = raw as Record<string, unknown>
  if (typeof v.q !== 'string' || oneLine(v.q) === '') return `question ${n} needs "q": the question`
  const q = oneLine(v.q)
  if (q.length > QUESTION_TEXT_MAX) {
    return `question ${n} is too long: ask it in one line (${QUESTION_TEXT_MAX} characters); the background goes in --message`
  }
  if (!Array.isArray(v.options)) return `question ${n} needs "options": a list of choices`
  if (v.options.length < QUESTION_OPTIONS_MIN || v.options.length > QUESTION_OPTIONS_MAX) {
    return `question ${n} needs ${QUESTION_OPTIONS_MIN} to ${QUESTION_OPTIONS_MAX} options (it has ${v.options.length}); the reviewer always has Other for their own words`
  }
  const options: QuestionOption[] = []
  for (const o of v.options) {
    const option = parseOption(o)
    if (typeof option === 'string') return `question ${n}: ${option}`
    if (options.some((x) => x.label.toLowerCase() === option.label.toLowerCase())) {
      return `question ${n} has "${option.label}" twice`
    }
    if (option.label.toLowerCase() === 'other') {
      return `question ${n}: drop the "Other" option; the card always has one`
    }
    options.push(option)
  }
  let pick: number | undefined
  if (v.pick !== undefined && v.pick !== null) {
    if (typeof v.pick !== 'number' || !Number.isInteger(v.pick)) {
      return `question ${n}: "pick" is the number of the option you would take, from 1`
    }
    if (v.pick < 1 || v.pick > options.length) {
      return `question ${n}: "pick" is ${v.pick}, and there are ${options.length} options`
    }
    pick = v.pick - 1
  }
  return {
    q,
    options,
    ...(v.multi === true ? { multi: true as const } : {}),
    ...(pick !== undefined ? { pick } : {}),
  }
}

/**
 * What an agent sent, read strictly: every refusal says what to send instead.
 * `pick` arrives 1-based, the way the card numbers its rows, and is kept
 * 0-based. Absent or empty is no questions, not an error.
 */
export function parseQuestions(
  value: unknown,
): { ok: true; items: Question[] } | { ok: false; error: string } {
  if (value === undefined || value === null) return { ok: true, items: [] }
  if (!Array.isArray(value)) return { ok: false, error: 'questions is a list' }
  if (value.length > QUESTIONS_MAX) {
    return {
      ok: false,
      error: `one message asks at most ${QUESTIONS_MAX} questions (this has ${value.length}); ask the ones this thread is about`,
    }
  }
  const items: Question[] = []
  for (const [i, raw] of value.entries()) {
    const question = parseQuestion(raw, i + 1)
    if (typeof question === 'string') return { ok: false, error: question }
    items.push(question)
  }
  return { ok: true, items }
}

/** Stored questions, read leniently: null when they are not questions. */
export function normalizeQuestions(value: unknown): Questions | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (!Array.isArray(v.items) || v.items.length === 0) return null
  const items: Question[] = []
  for (const raw of v.items) {
    if (typeof raw !== 'object' || raw === null) return null
    const r = raw as Record<string, unknown>
    if (typeof r.q !== 'string' || !Array.isArray(r.options)) return null
    const options: QuestionOption[] = []
    for (const o of r.options) {
      if (typeof o !== 'object' || o === null) return null
      const x = o as Record<string, unknown>
      if (typeof x.label !== 'string') return null
      options.push({
        label: x.label,
        ...(typeof x.detail === 'string' && x.detail ? { detail: x.detail } : {}),
      })
    }
    if (options.length === 0) return null
    const pick =
      typeof r.pick === 'number' &&
      Number.isInteger(r.pick) &&
      r.pick >= 0 &&
      r.pick < options.length
        ? r.pick
        : undefined
    items.push({
      q: r.q,
      options,
      ...(r.multi === true ? { multi: true as const } : {}),
      ...(pick !== undefined ? { pick } : {}),
    })
  }
  const o = v.outcome as Record<string, unknown> | undefined
  const outcome =
    typeof o === 'object' && o !== null && typeof o.replyId === 'string'
      ? { replyId: o.replyId, at: typeof o.at === 'string' ? o.at : new Date().toISOString() }
      : undefined
  return { items, ...(outcome ? { outcome } : {}) }
}

/**
 * The reviewer's answers to `questions`, read from the card: one entry per
 * question, in order. A missing or empty entry is that question skipped. Null
 * when the answers do not fit the questions.
 */
export function parseAnswers(
  value: unknown,
  questions: readonly Question[],
): QuestionAnswer[] | null {
  if (!Array.isArray(value) || value.length !== questions.length) return null
  const items: QuestionAnswer[] = []
  for (const [i, raw] of value.entries()) {
    const question = questions[i]!
    if (raw === null || raw === undefined) {
      items.push({ picked: [] })
      continue
    }
    if (typeof raw !== 'object') return null
    const r = raw as Record<string, unknown>
    const list = r.picked === undefined ? [] : r.picked
    if (!Array.isArray(list)) return null
    const picked: number[] = []
    for (const p of list) {
      if (typeof p !== 'number' || !Number.isInteger(p)) return null
      if (p < 0 || p >= question.options.length) return null
      if (!picked.includes(p)) picked.push(p)
    }
    picked.sort((a, b) => a - b)
    const other = typeof r.other === 'string' ? r.other.trim().slice(0, ANSWER_OTHER_MAX) : ''
    // Pick one is one: an option, or their own words, never two answers.
    if (!question.multi && picked.length + (other ? 1 : 0) > 1) return null
    items.push({ picked, ...(other ? { other } : {}) })
  }
  return items
}

/** Stored answers, read leniently: null when they are not answers. */
export function normalizeAnswers(value: unknown): Answers | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (typeof v.to !== 'string' || !Array.isArray(v.items)) return null
  const items: QuestionAnswer[] = []
  for (const raw of v.items) {
    if (typeof raw !== 'object' || raw === null) return null
    const r = raw as Record<string, unknown>
    const picked = Array.isArray(r.picked)
      ? r.picked.filter((p): p is number => typeof p === 'number' && Number.isInteger(p) && p >= 0)
      : []
    items.push({ picked, ...(typeof r.other === 'string' && r.other ? { other: r.other } : {}) })
  }
  return { to: v.to, items }
}

/** The message's last word is a question for whoever reads it: the cue that
 * it wanted to be asked as choices. */
export function endsInQuestion(text: string): boolean {
  return /\?["'”’)*_]*$/.test(text.trimEnd())
}

const CHOICE_CUES: readonly RegExp[] = [
  // "Option A", "approach 2"
  /\b(?:option|approach|alternative)s?\s+\(?[a-d1-4]\)?(?=[\s:.,)]|$)/i,
  // a list: "a) … b) …", "1. … 2. …", one item to a line
  /(?:^|\n)\s*(?:[-*]\s+)?\(?(?:a|1)[.):]\s.+\n+\s*(?:[-*]\s+)?\(?(?:b|2)[.):]\s/i,
  // "which do you prefer?", "which one should it be?"
  /\bwhich\b[^.?\n]*\?/i,
  // "should I cap it or leave it?", "do you want X or Y?"
  /\b(?:do you|would you|should (?:i|we|it)|shall (?:i|we)|want me to)\b[^.?\n]*\bor\b[^.?\n]*\?/i,
  // "either … or …"
  /\beither\b[^.?\n]*\bor\b/i,
  // the last line is "X or Y?"
  /\bor\b[^.?\n]*\?["'”’)*_]*$/i,
]

/** The message puts a choice to its reader in prose: a question, with the
 * options named beside it. The cue that it should have been a card. Loose on
 * purpose: it only words an ack, it never refuses a message. */
export function offersChoice(text: string): boolean {
  const said = text.trimEnd()
  return said.includes('?') && CHOICE_CUES.some((cue) => cue.test(said))
}

/** How a skipped question reads, to the agent and on the card alike. */
export const SKIPPED = 'skipped: your call'

/** One question's answer as words: the labels, then the reviewer's own. */
export function answerLine(question: Question, answer: QuestionAnswer): string {
  if (isSkipped(answer)) return SKIPPED
  return [
    ...answer.picked.map((i) => question.options[i]?.label ?? `option ${i + 1}`),
    ...(answer.other ? [answer.other] : []),
  ].join('; ')
}

/**
 * The answers as the text of the reviewer's reply: what the agent's prompt
 * carries, what Copy prompt pastes, and what anything that does not know
 * about answers still reads correctly.
 */
export function answerText(
  questions: readonly Question[],
  answers: readonly QuestionAnswer[],
): string {
  if (questions.length === 1) return answerLine(questions[0]!, answers[0] ?? { picked: [] })
  return questions
    .map((q, i) => `${i + 1}. ${q.q}\n   → ${answerLine(q, answers[i] ?? { picked: [] })}`)
    .join('\n')
}

/** The questions as the agent's prompt lists them, under the message that asked. */
export function questionLines(questions: readonly Question[]): string[] {
  return questions.map((q, i) => {
    const options = q.options.map((o) => `"${o.label}"`).join(' | ')
    return `${questions.length > 1 ? `${i + 1}. ` : ''}${q.q} (pick ${q.multi ? 'any' : 'one'}: ${options})`
  })
}

/**
 * The questions the reviewer can still answer on the card: the latest agent
 * message carrying some, while nobody has answered, no human has written
 * after it, and the thread is open. A newer agent message replaces them,
 * asked again or not; a plain reply of the reviewer's settles them in words.
 */
export function liveQuestions(
  thread: Pick<ReviewThread, 'messages' | 'state' | 'audience'>,
): ReviewMessage | null {
  if (isPublic(thread) || thread.state === 'resolved') return null
  // The thread's last word, when an agent has it: the author's, or a reviewer
  // agent's in a thread it opened.
  const last = thread.messages.at(-1)
  if (!last || isHumanMessage(last)) return null
  return last.questions && last.questions.outcome === undefined ? last : null
}

/** How a message's questions ended, for the one line the card keeps. */
export type QuestionsStatus = 'live' | 'answered' | 'skipped' | 'replied' | 'closed' | 'replaced'

export function questionsStatus(
  thread: Pick<ReviewThread, 'messages' | 'state' | 'audience'>,
  message: ReviewMessage,
): QuestionsStatus {
  const outcome = message.questions?.outcome
  if (outcome) {
    const reply = thread.messages.find((m) => m.id === outcome.replyId)
    return reply?.answers?.items.every(isSkipped) ? 'skipped' : 'answered'
  }
  if (liveQuestions(thread)?.id === message.id) return 'live'
  // What came right after decides: the reviewer's own words, or an agent
  // writing again (the author's or a reviewer agent's).
  const later = thread.messages[thread.messages.findIndex((m) => m.id === message.id) + 1]
  if (!later) return 'closed'
  return isHumanMessage(later) ? 'replied' : 'replaced'
}
