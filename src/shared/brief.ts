/**
 * The brief: the agent's two or three sentences at the head of a pull
 * request's Overview — what the pull request is for, and what is different
 * once it merges. It is the guide comment of a pull request, marked as such
 * (`ReviewThread.brief`), so the review holds exactly one and a re-post
 * replaces it.
 *
 * The cap is on prose alone. A fenced block — the one artifact a brief may
 * carry, or a diagram — is a picture, and its markup is not words anyone reads.
 */

/** The most words of prose a brief may hold. */
export const BRIEF_MAX_WORDS = 60

// A fence runs to its closing line, or to the end of the text when it has none.
const FENCE = /^(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n\1[ \t]*(?=\n|$)|(?![\s\S]))/gm

/** The brief's prose: its text with every fenced block taken out. */
export function briefProse(text: string): string {
  return text.replace(FENCE, '').trim()
}

/** How many words of prose a brief holds. A word is a run of non-space
 * characters with a letter or a digit in it, so a lone dash or bullet is not one. */
export function briefWords(text: string): number {
  return briefProse(text)
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length
}

/** Why a brief is refused, or null when it may post. */
export function briefProblem(text: string): string | null {
  const words = briefWords(text)
  if (words === 0) return 'a brief needs a sentence of prose: a picture alone orients nobody'
  if (words > BRIEF_MAX_WORDS)
    return `a brief is ${BRIEF_MAX_WORDS} words of prose at most, and this one has ${words}: cut it to what the pull request is for and what is different once it merges — do not split it into a second comment`
  return null
}
