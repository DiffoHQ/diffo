import { describe, expect, it } from 'vitest'
import { BRIEF_MAX_WORDS, briefProblem, briefProse, briefWords } from './brief.js'

const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ')

describe('the brief’s word count', () => {
  it('counts words of prose', () => {
    expect(briefWords('Finishing a day after midnight reset the streak.')).toBe(8)
  })

  it('does not count a dash or a bullet as a word', () => {
    expect(briefWords('- one — two')).toBe(2)
  })

  it('leaves a fenced block out, whatever its length', () => {
    const text = `Two words.\n\n\`\`\`artifact title="t" size=m\n<p>${words(200)}</p>\n\`\`\`\n`
    expect(briefWords(text)).toBe(2)
    expect(briefProse(text)).toBe('Two words.')
  })

  it('leaves out an unclosed fence to the end', () => {
    expect(briefWords(`One.\n\n\`\`\`mermaid\nflowchart LR\n  a --> b`)).toBe(1)
  })

  it('counts prose on both sides of a fence', () => {
    expect(briefWords('Before it.\n\n```\ncode here\n```\n\nAfter it.')).toBe(4)
  })
})

describe('whether a brief may post', () => {
  it('takes one at the cap', () => {
    expect(briefProblem(words(BRIEF_MAX_WORDS))).toBeNull()
  })

  it('refuses one over the cap, with the count', () => {
    expect(briefProblem(words(BRIEF_MAX_WORDS + 1))).toMatch(
      new RegExp(`${BRIEF_MAX_WORDS} words.*has ${BRIEF_MAX_WORDS + 1}`),
    )
  })

  it('refuses a picture with no prose', () => {
    expect(briefProblem('```artifact title="t" size=m\n<p>x</p>\n```')).toMatch(/needs a sentence/)
  })
})
