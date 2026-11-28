/**
 * The wire shape of `GET /api/symbol`: where a name is defined and used across
 * the whole repository. The search itself is `src/server/symbols.ts`.
 */

export interface SymbolHit {
  path: string
  /** 1-based. */
  line: number
  /** 0-based column of the name in `text`. */
  col: number
  /** The line, cut to a few hundred characters. */
  text: string
}

export interface Definition extends SymbolHit {
  /** The keyword that makes it a definition — `function`, `class`, `def`… — when
   * there is one; a method or an assignment has none. */
  kind: string | null
}

export interface SymbolLookup {
  word: string
  /** Ranked, likeliest first. */
  definitions: Definition[]
  /** Every other line that mentions the name. Capped; `total` is the uncapped count. */
  usages: SymbolHit[]
  total: number
  /** The search stopped early — a name used everywhere: `total` is a floor. */
  truncated?: boolean
}

/** An identifier in any of the languages searched; anything else is refused
 * before it reaches git. `$` is legal in JS. */
export const SYMBOL_WORD = /^[A-Za-z_$][\w$]{0,127}$/
