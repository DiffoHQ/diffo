/**
 * How far an implementation runs: from its doc comment, through the line that
 * defines it, to the end of its body — so the explorer can show "this is the
 * function" rather than one lit line.
 *
 * Textual, like the rest of the symbol lookup: braces are counted for the
 * C-family, indentation for Python, `end` for Ruby. Strings and line comments are
 * skipped well enough for real code; a body the scan cannot close is cut at
 * `MAX_BODY` lines rather than running to the end of the file.
 */

export interface LineRange {
  /** 1-based, inclusive. */
  from: number
  to: number
}

const MAX_BODY = 600

type Style = 'brace' | 'indent' | 'end'

function styleOf(path: string): Style {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  if (ext === 'py' || ext === 'pyi') return 'indent'
  if (ext === 'rb') return 'end'
  return 'brace'
}

function indentOf(line: string): number {
  return /^\s*/.exec(line)![0].replace(/\t/g, '    ').length
}

const blank = (line: string | undefined) => line === undefined || line.trim() === ''

/** The doc comment and decorators sitting directly above `def` (1-based). */
function docStart(lines: readonly string[], def: number, style: Style): number {
  let at = def
  for (let i = def - 2; i >= 0; i--) {
    const t = lines[i]!.trim()
    const doc = style === 'brace' ? /^(\/\*\*?|\*|\*\/|\/\/|@\w)/.test(t) : /^(#|@\w)/.test(t)
    if (!doc || t === '') break
    at = i + 1
  }
  return at
}

/** What may follow the brace that closes a body: punctuation, a comment. */
const CLOSES = /^[\s;,)\]]*(\/\/.*)?$/

/** Lines that carry on the statement above them. */
const LEADS_ON = /^\s*(\||&|\.(?!\.\.)[\w$]|\?|:(?!:)|\+|=>)/

/** Lines that end mid-statement: the statement goes on below. */
const CONTINUES = /(=|=>|,|\(|\[|\||&|\?|:|\+|-|\.|\\)\s*$/

function braceEnd(lines: readonly string[], def: number): number {
  let depth = 0
  let opened = false
  let quote: string | null = null
  let blockComment = false
  const last = Math.min(lines.length, def + MAX_BODY)
  for (let n = def; n <= last; n++) {
    const line = lines[n - 1]!
    for (let i = 0; i < line.length; i++) {
      const c = line[i]!
      const next = line[i + 1]
      if (blockComment) {
        if (c === '*' && next === '/') {
          blockComment = false
          i++
        }
        continue
      }
      if (quote) {
        if (c === '\\') i++
        else if (c === quote) quote = null
        continue
      }
      if (c === '/' && next === '/') break
      if (c === '/' && next === '*') {
        blockComment = true
        i++
        continue
      }
      if (c === '"' || c === "'" || c === '`') quote = c
      else if (c === '{' || c === '(' || c === '[') {
        depth++
        if (c === '{') opened = true
      } else if (c === '}' || c === ')' || c === ']') {
        depth--
        // A brace closing back to the top ends the body only when nothing but
        // punctuation follows it: `}: { a: string } | null {` is a return type
        // still waiting for its body.
        if (depth <= 0 && opened && c === '}' && CLOSES.test(line.slice(i + 1))) return n
      } else if (c === ';' && depth === 0) return n
    }
    // A template literal runs on past the line; anything else ends with it.
    if (quote !== '`') quote = null
    // A one-line definition with no body: `type X = string`, `const a = 1`.
    if (depth <= 0 && !opened && !blockComment && !CONTINUES.test(line)) {
      const below = lines[n]
      // …unless the statement goes on below: its body's brace on the next line
      // (Allman style), or a line that leads with an operator — a union's `|`,
      // a chained `.call()`, a ternary's `?` / `:`.
      if (below === undefined || !(/^\s*\{/.test(below) || LEADS_ON.test(below))) return n
    }
  }
  return last
}

function indentEnd(lines: readonly string[], def: number): number {
  const base = indentOf(lines[def - 1]!)
  let end = def
  const last = Math.min(lines.length, def + MAX_BODY)
  let open = 0
  for (let n = def; n <= last; n++) {
    const line = lines[n - 1]!
    // The signature may wrap: keep going until its brackets close.
    if (n === def || open > 0) {
      for (const c of line) {
        if (c === '(' || c === '[' || c === '{') open++
        else if (c === ')' || c === ']' || c === '}') open--
      }
      end = n
      continue
    }
    if (blank(line)) continue
    if (indentOf(line) <= base) break
    end = n
  }
  return end
}

function rubyEnd(lines: readonly string[], def: number): number {
  const base = indentOf(lines[def - 1]!)
  const last = Math.min(lines.length, def + MAX_BODY)
  for (let n = def + 1; n <= last; n++) {
    const line = lines[n - 1]!
    if (blank(line)) continue
    if (indentOf(line) <= base) return /^\s*end\b/.test(line) ? n : n - 1
  }
  return def
}

/** The implementation around the definition on line `def` (1-based). */
export function blockRange(lines: readonly string[], def: number, path: string): LineRange {
  if (def < 1 || def > lines.length) return { from: def, to: def }
  const style = styleOf(path)
  const to =
    style === 'indent'
      ? indentEnd(lines, def)
      : style === 'end'
        ? rubyEnd(lines, def)
        : braceEnd(lines, def)
  return { from: docStart(lines, def, style), to: Math.max(def, to) }
}
