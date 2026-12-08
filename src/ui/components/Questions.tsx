import { useEffect, useRef, useState } from 'react'
import {
  type Answers,
  isSkipped,
  type Question,
  type QuestionAnswer,
  type QuestionsStatus,
  SKIPPED,
} from '../../shared/questions.js'
import { Icon } from './Icon.js'

/** One line of the agent's words: plain text, with `code` spans as code.
 * Labels and questions are a line each, so nothing else of markdown applies. */
function Inline({ text, className }: { text: string; className?: string }) {
  const parts = text.split(/`([^`]+)`/g)
  return (
    <span className={className}>
      {parts.map((part, i) =>
        // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one fixed string
        i % 2 === 1 ? <code key={i}>{part}</code> : part,
      )}
    </span>
  )
}

/** What the reviewer has chosen so far for one question. */
interface Draft {
  picked: number[]
  /** The Other row is open; its words count once there are some. */
  otherOn: boolean
  other: string
}

const blank = (): Draft => ({ picked: [], otherOn: false, other: '' })
const answered = (d: Draft): boolean => d.picked.length > 0 || (d.otherOn && d.other.trim() !== '')
const settle = (d: Draft): QuestionAnswer | null => {
  const other = d.otherOn ? d.other.trim() : ''
  if (d.picked.length === 0 && !other) return null
  return { picked: [...d.picked].sort((a, b) => a - b), ...(other ? { other } : {}) }
}

const STATUS: Record<QuestionsStatus, string> = {
  live: 'waiting for your answer',
  answered: 'answered',
  skipped: 'skipped',
  replied: 'answered in the thread',
  closed: 'closed without an answer',
  replaced: 'replaced below',
}

function Option({
  n,
  checked,
  label,
  detail,
  pick,
  onToggle,
}: {
  n: number
  checked: boolean
  label: string
  detail?: string
  pick?: boolean
  /** Absent on a card that is history: the row reads, and does nothing. */
  onToggle?: () => void
}) {
  const body = (
    <>
      <kbd className="kbd">{n}</kbd>
      <span className="ask-mark">
        <Icon name="check" size="sm" />
      </span>
      <span>
        <Inline className="ask-label" text={label} />
        {detail && <Inline className="ask-detail" text={detail} />}
      </span>
      {pick ? (
        <span className="ask-pick" title="the agent would take this one; Tab selects it">
          <Icon name="sparkle" size="sm" /> agent's pick
        </span>
      ) : (
        <span />
      )}
    </>
  )
  return onToggle ? (
    <button type="button" className="ask-opt" aria-pressed={checked} onClick={onToggle}>
      {body}
    </button>
  ) : (
    <div className="ask-opt" data-checked={checked || undefined}>
      {body}
    </div>
  )
}

/**
 * The agent's questions, live: one at a time, the way Claude's own question
 * dialog asks. The question is the head, the options are rows, Other is the
 * last row, and Skip and Next live in the card's own foot — the way out of a
 * question is part of the question. Nothing is sent before the last step.
 */
export function QuestionCard({
  questions,
  dispatches,
  focus,
  onAnswer,
}: {
  questions: readonly Question[]
  /** The answer reaches a listening agent at once: the last button says so. */
  dispatches: boolean
  /** Counts each time the reviewer goes to this thread: the card takes the
   * keys then, so 1–4 answer without a click first. */
  focus?: number
  /** One entry per question, null for one that was skipped. Rejects when the
   * server refused: the card keeps what was picked. */
  onAnswer: (answers: (QuestionAnswer | null)[]) => Promise<unknown>
}) {
  const [step, setStep] = useState(0)
  const [drafts, setDrafts] = useState<Draft[]>(() => questions.map(blank))
  const [sending, setSending] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const otherBox = useRef<HTMLTextAreaElement>(null)
  const total = questions.length
  const question = questions[Math.min(step, total - 1)]!
  const draft = drafts[step] ?? blank()
  const last = step >= total - 1
  const multi = question.multi === true
  const pick = question.pick

  useEffect(() => {
    if (focus === undefined) return
    root.current?.querySelector<HTMLElement>('.ask-opt')?.focus({ preventScroll: true })
  }, [focus])

  const change = (next: Draft) => setDrafts((all) => all.map((d, i) => (i === step ? next : d)))
  const toggle = (i: number) => {
    if (multi) {
      const has = draft.picked.includes(i)
      change({ ...draft, picked: has ? draft.picked.filter((p) => p !== i) : [...draft.picked, i] })
    } else {
      // Pick one is one: an option, or their own words.
      change({ ...draft, picked: draft.picked.includes(i) ? [] : [i], otherOn: false })
    }
  }
  const toggleOther = () => {
    const otherOn = !draft.otherOn
    change({ ...draft, otherOn, ...(otherOn && !multi ? { picked: [] } : {}) })
    if (otherOn) requestAnimationFrame(() => otherBox.current?.focus())
  }
  const submit = (all: Draft[]) => {
    setSending(true)
    onAnswer(all.map(settle))
      .catch(() => {})
      .finally(() => setSending(false))
  }
  /** On to the next question, or — after the last — the hand-over. Skipping
   * clears what was picked here: a skipped question goes back to the agent. */
  const advance = (skip: boolean) => {
    if (sending) return
    if (!skip && !answered(draft)) return
    const all = skip ? drafts.map((d, i) => (i === step ? blank() : d)) : drafts
    if (skip) setDrafts(all)
    if (!last) {
      setStep(step + 1)
      requestAnimationFrame(() =>
        root.current?.querySelector<HTMLElement>('.ask-opt')?.focus({ preventScroll: true }),
      )
      return
    }
    submit(all)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const typing = e.target === otherBox.current
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      advance(false)
      return
    }
    if (typing) {
      // The page's own shortcuts must not fire on words typed here.
      e.stopPropagation()
      if (e.key === 'Escape') toggleOther()
      return
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (/^[1-9]$/.test(e.key)) {
      const i = Number(e.key) - 1
      if (i > question.options.length) return
      e.preventDefault()
      e.stopPropagation()
      if (i === question.options.length) toggleOther()
      else toggle(i)
    } else if (
      e.key === 'Tab' &&
      !e.shiftKey &&
      pick !== undefined &&
      !draft.picked.includes(pick)
    ) {
      e.preventDefault()
      e.stopPropagation()
      toggle(pick)
    }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the options inside
    <div
      ref={root}
      className={`ask${multi ? ' ask-multi' : ''}`}
      data-testid="questions"
      onKeyDown={onKeyDown}
    >
      <div className="ask-head">
        <Icon name="sparkle" size="sm" />
        <Inline className="ask-q" text={question.q} />
        {total > 1 && (
          <span className="ask-pager">
            <button
              type="button"
              className="ask-prev"
              aria-label="previous question"
              disabled={step === 0}
              onClick={() => setStep(step - 1)}
            >
              <Icon name="chev" size="sm" />
            </button>
            <span>
              {step + 1} of {total}
            </span>
            <button
              type="button"
              className="ask-next"
              aria-label="next question"
              disabled={last}
              onClick={() => setStep(step + 1)}
            >
              <Icon name="chev" size="sm" />
            </button>
          </span>
        )}
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would restyle the card; the group is the label's */}
      <div className="ask-options" role="group" aria-label={question.q}>
        {question.options.map((o, i) => (
          <Option
            // biome-ignore lint/suspicious/noArrayIndexKey: options are a fixed list, addressed by index
            key={`${step}:${i}`}
            n={i + 1}
            checked={draft.picked.includes(i)}
            label={o.label}
            detail={o.detail}
            pick={pick === i}
            onToggle={() => toggle(i)}
          />
        ))}
        {/* Other: always the last row. Picked, it is a field, and its mark
            is the way back out of it. */}
        {draft.otherOn ? (
          <div className="ask-opt" data-checked>
            <kbd className="kbd">{question.options.length + 1}</kbd>
            <button
              type="button"
              className="ask-mark"
              aria-label="drop your own answer"
              aria-pressed
              onClick={toggleOther}
            >
              <Icon name="check" size="sm" />
            </button>
            <span>
              <span className="ask-label">Other</span>
              <textarea
                ref={otherBox}
                rows={1}
                className="ask-other-input"
                aria-label="your own answer"
                placeholder="say it in your own words…"
                value={draft.other}
                onChange={(e) => change({ ...draft, other: e.target.value })}
              />
            </span>
            <span />
          </div>
        ) : (
          <button type="button" className="ask-opt" aria-pressed={false} onClick={toggleOther}>
            <kbd className="kbd">{question.options.length + 1}</kbd>
            <span className="ask-mark">
              <Icon name="check" size="sm" />
            </span>
            <span>
              <span className="ask-label">Other</span>
              <span className="ask-detail">Say it in your own words.</span>
            </span>
            <span />
          </button>
        )}
      </div>
      <div className="ask-foot">
        <span className="ask-foot-keys">
          {multi && 'pick any · '}
          <kbd className="kbd">1</kbd>–<kbd className="kbd">{question.options.length + 1}</kbd> pick
          {pick !== undefined && (
            <>
              {' · '}
              <kbd className="kbd">Tab</kbd> agent's pick
            </>
          )}
        </span>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          title="leave this one to the agent: it decides, and says what it chose"
          disabled={sending}
          onClick={() => advance(true)}
        >
          Skip
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={sending || !answered(draft)}
          title={
            last
              ? dispatches
                ? 'answer and hand it to your agent in one go'
                : 'answer; it waits in the thread for your agent'
              : 'on to the next question; nothing is sent yet'
          }
          onClick={() => advance(false)}
        >
          {last ? (
            dispatches ? (
              <>
                <Icon name="send" size="sm" /> Answer &amp; send
              </>
            ) : (
              'Answer'
            )
          ) : (
            'Next'
          )}
          <span className="btn-kbd">⌘↵</span>
        </button>
      </div>
    </div>
  )
}

/**
 * Questions that are history: one line, so a folded thread never hides that
 * something was asked, and how it ended. The chevron unfolds what was offered,
 * with what the reviewer picked marked on it.
 */
export function QuestionsDone({
  questions,
  status,
  answers,
}: {
  questions: readonly Question[]
  status: QuestionsStatus
  /** The reply that answered them on the card, when one did. */
  answers?: Answers
}) {
  const [shown, setShown] = useState(false)
  const total = questions.length
  return (
    <div
      className={`ask ask-done${status === 'closed' || status === 'replaced' ? ' ask-unanswered' : ''}`}
      data-testid="questions-receipt"
    >
      <div className="ask-done-line">
        <button
          type="button"
          className={`thread-shut chevron${shown ? '' : ' chevron-shut'}`}
          aria-expanded={shown}
          aria-label={shown ? 'hide what was offered' : 'show what was offered'}
          onClick={() => setShown(!shown)}
        >
          <Icon name="chev" size="sm" />
        </button>
        <Icon name="sparkle" size="sm" />
        <span className="ask-done-text">
          {total === 1 ? <Inline text={questions[0]!.q} /> : `Asked ${total} questions`}{' '}
          <span className="ask-done-status">· {STATUS[status]}</span>
        </span>
      </div>
      {shown && (
        <div className="ask-done-body">
          {questions.map((q, i) => {
            const answer = answers?.items[i]
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: questions are a fixed list, addressed by index
              <div key={i} className={q.multi ? 'ask-multi' : undefined}>
                {total > 1 && <Inline className="ask-done-q" text={q.q} />}
                <div className="ask-options">
                  {q.options.map((o, j) => (
                    <Option
                      // biome-ignore lint/suspicious/noArrayIndexKey: options are a fixed list, addressed by index
                      key={j}
                      n={j + 1}
                      checked={answer?.picked.includes(j) ?? false}
                      label={o.label}
                      detail={o.detail}
                      pick={q.pick === j}
                    />
                  ))}
                  {answer?.other && (
                    <Option n={q.options.length + 1} checked label="Other" detail={answer.other} />
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/**
 * The reviewer's answer, in their own message: each choice a chip, Other as
 * their words. Several questions: one row each, the question said small.
 */
export function AnswerBody({
  questions,
  answers,
}: {
  questions: readonly Question[]
  answers: Answers
}) {
  const value = (q: Question, a: QuestionAnswer) =>
    isSkipped(a) ? (
      <span className="ask-skipped">{SKIPPED}</span>
    ) : (
      <>
        {a.picked.length > 0 && (
          <span className="ask-chose">
            {a.picked.map((i) => (
              <span key={i}>
                <Icon name="check" size="sm" />
                <Inline text={q.options[i]?.label ?? `option ${i + 1}`} />
              </span>
            ))}
          </span>
        )}
        {a.other && <span className="ask-own">{a.other}</span>}
      </>
    )
  if (questions.length === 1) {
    return (
      <div className="cmt-body ask-answer">
        {value(questions[0]!, answers.items[0] ?? { picked: [] })}
      </div>
    )
  }
  return (
    <div className="cmt-body ask-answers">
      {questions.map((q, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: questions are a fixed list, addressed by index
        <div key={i}>
          <Inline className="ask-answers-q" text={q.q} />
          {value(q, answers.items[i] ?? { picked: [] })}
        </div>
      ))}
    </div>
  )
}
