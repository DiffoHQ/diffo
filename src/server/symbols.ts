import { dirname, posix } from 'node:path'
import type { Definition, SymbolHit, SymbolLookup } from '../shared/symbols.js'

/**
 * Where a name is defined, and where it is used, across the whole repository —
 * not just the changeset.
 *
 * Plain code, on purpose, like the in-change usages search (`src/ui/usages.ts`):
 * one `git grep -w` for the name, then every matching line is classified by a
 * handful of definition patterns for its file's language. No parser, no language
 * server, nothing installed — so it answers in tens of milliseconds, in any
 * language, and is honest about doubt: two plausible definitions come back as two
 * candidates, ranked, never as one confident wrong answer.
 *
 * Ranking uses what the hovered file itself says: a name it imports is looked
 * for first in the module it imports it from.
 */

export type { Definition, SymbolHit, SymbolLookup } from '../shared/symbols.js'
export { SYMBOL_WORD } from '../shared/symbols.js'

export const MAX_DEFINITIONS = 20
export const MAX_USAGES = 400
const MAX_TEXT = 300

/* ---------- git grep output ---------- */

/**
 * Parse `git grep -n -z --column` output — `path\0line\0col\0text` per line.
 * Searching a tree prefixes every path with `<ref>:`; `ref` strips it.
 */
export function parseGrep(out: string | readonly string[], ref: string | null): SymbolHit[] {
  const hits: SymbolHit[] = []
  const prefix = ref ? `${ref}:` : null
  for (const row of typeof out === 'string' ? out.split('\n') : out) {
    if (!row) continue
    const parts = row.split('\0')
    if (parts.length < 4) continue
    let path = parts[0]!
    if (prefix && path.startsWith(prefix)) path = path.slice(prefix.length)
    const line = Number(parts[1])
    const col = Number(parts[2]) - 1
    // A NUL inside the line itself would split it further; it is still one line.
    const text = parts.slice(3).join('\0')
    if (!Number.isFinite(line) || !Number.isFinite(col)) continue
    hits.push({ path, line, col: Math.max(0, col), text: text.slice(0, MAX_TEXT) })
  }
  return hits
}

/* ---------- what a definition looks like ---------- */

type Family = 'js' | 'py' | 'go' | 'rust' | 'jvm' | 'ruby' | 'php' | 'c' | 'other'

const FAMILY_BY_EXT: Record<string, Family> = {
  ts: 'js',
  tsx: 'js',
  mts: 'js',
  cts: 'js',
  js: 'js',
  jsx: 'js',
  mjs: 'js',
  cjs: 'js',
  vue: 'js',
  svelte: 'js',
  py: 'py',
  pyi: 'py',
  go: 'go',
  rs: 'rust',
  java: 'jvm',
  kt: 'jvm',
  kts: 'jvm',
  scala: 'jvm',
  cs: 'jvm',
  swift: 'jvm',
  dart: 'jvm',
  rb: 'ruby',
  php: 'php',
  c: 'c',
  h: 'c',
  cc: 'c',
  cpp: 'c',
  cxx: 'c',
  hpp: 'c',
  hh: 'c',
  m: 'c',
  mm: 'c',
}

function familyOf(path: string): Family {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const dot = name.lastIndexOf('.')
  return dot === -1 ? 'other' : (FAMILY_BY_EXT[name.slice(dot + 1)] ?? 'other')
}

/** `W` stands for the name; each pattern's first group, when it has one, is the
 * kind. Built per lookup, since the name is part of the pattern. */
const PATTERNS: Record<Family, string[]> = {
  js: [
    String.raw`\b(function)\s*\*?\s*W\b`,
    String.raw`\b(class|interface|type|enum|namespace|module)\s+W\b`,
    String.raw`\b(const|let|var)\s+W\s*[=:]`,
    // A class or object method: `  async W(a, b) {` / `W<T>(x): R {`
    String.raw`^\s*(?:(?:public|private|protected|static|async|readonly|override|abstract|get|set)\s+)*\*?W\s*(?:<[^>]*>)?\s*\([^;]*\)\s*(?::[^=;]*)?\{\s*$`,
    // An object property holding a function: `W: (x) => …`, `W = async function`
    String.raw`^\s*W\s*[:=]\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]*)?=>|[A-Za-z_$][\w$]*\s*=>)`,
  ],
  py: [
    String.raw`^\s*(?:async\s+)?(def)\s+W\b`,
    String.raw`^\s*(class)\s+W\b`,
    String.raw`^W\s*(?::[^=]+)?=(?!=)`,
  ],
  go: [
    String.raw`^(func)\s+(?:\([^)]*\)\s*)?W\b`,
    String.raw`^\s*(type)\s+W\b`,
    String.raw`^\s*(var|const)\s+W\b`,
  ],
  rust: [
    String.raw`\b(fn|struct|enum|trait|type|mod|const|static|union)\s+W\b`,
    String.raw`\b(macro_rules)!\s*W\b`,
  ],
  jvm: [
    String.raw`\b(class|interface|enum|record|struct|object|trait|protocol|extension|typealias)\s+W\b`,
    String.raw`\b(fun|func|def)\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?W\b`,
    String.raw`\b(val|var|let)\s+W\b`,
    // A Java/C#-style method: modifiers, a return type, the name, `(`, no `;`.
    String.raw`^\s*(?:(?:public|private|protected|internal|static|final|abstract|override|virtual|async|synchronized|sealed|open)\s+)+[\w<>\[\],.?]+\s+W\s*\([^;]*$`,
  ],
  ruby: [String.raw`^\s*(def)\s+(?:self\.)?W\b`, String.raw`^\s*(class|module)\s+W\b`],
  php: [String.raw`\b(function)\s+&?W\b`, String.raw`\b(class|interface|trait|enum)\s+W\b`],
  c: [
    String.raw`^\s*#\s*(define)\s+W\b`,
    String.raw`\b(struct|class|enum|union|namespace)\s+W\b`,
    String.raw`\b(typedef)\b.*\bW\s*;`,
    // A function definition: a type, then the name at the call, no `;` after.
    String.raw`^(?!\s*(?:return|if|while|for|switch|else|case|do|sizeof|delete|new)\b)[\w\s*&:<>,]*[\w*&>]\s+[*&]*(?:[\w:]+::)?W\s*\([^;]*$`,
  ],
  other: [String.raw`\b(function|def|func|fn|class|struct|interface|type|enum|trait|module)\s+W\b`],
}

function escapeWord(word: string): string {
  return word.replace(/\$/g, '\\$')
}

const compiled = new Map<string, RegExp[]>()

function patternsFor(family: Family, word: string): RegExp[] {
  const key = `${family}\0${word}`
  let res = compiled.get(key)
  if (!res) {
    const w = escapeWord(word)
    // `\b` is wrong around `$`; spell the boundary out for the name itself. One
    // pass, so a name holding a `W` is never substituted into twice.
    res = PATTERNS[family].map(
      (p) => new RegExp(p.replace(/W(\\b)?/g, (_, b) => (b ? `${w}(?![\\w$])` : w))),
    )
    if (compiled.size > 500) compiled.clear()
    compiled.set(key, res)
  }
  return res
}

/** Whether a line defines `word`, and with which keyword. Comments never do. */
export function classifyLine(
  path: string,
  text: string,
  word: string,
): { kind: string | null } | null {
  const trimmed = text.trimStart()
  if (/^(\/\/|\/\*|\*|#(?!\s*define)|--|;)/.test(trimmed)) return null
  for (const re of patternsFor(familyOf(path), word)) {
    const m = re.exec(text)
    if (m) return { kind: m[1] ?? null }
  }
  return null
}

/* ---------- what the hovered file imports ---------- */

/**
 * The modules the hovered file takes `word` from, as repo-relative path stems
 * (no extension): a definition in one of these is the likeliest one. JS/TS and
 * Python say it in an import line; other languages rank by directory instead.
 */
export function importedFrom(fromPath: string, source: string, word: string): string[] {
  const family = familyOf(fromPath)
  const dir = dirname(fromPath)
  const stems: string[] = []
  const named = new RegExp(`(?<![\\w$])${escapeWord(word)}(?![\\w$])`)
  if (family === 'js') {
    const re =
      /(?:import|export)\s+(?:type\s+)?([^'";]*?)\s+from\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g
    for (const m of source.matchAll(re)) {
      const spec = m[2] ?? m[3]
      if (!spec?.startsWith('.')) continue
      // A `require` carries no names on its own line we can trust; take it only
      // when the name sits on the same statement.
      const bindings = m[1] ?? source.slice(Math.max(0, m.index - 120), m.index)
      if (!named.test(bindings)) continue
      stems.push(stripJsExt(posix.normalize(posix.join(dir, spec))))
    }
  } else if (family === 'py') {
    for (const m of source.matchAll(/^\s*from\s+([.\w]+)\s+import\s+([^\n]+)/gm)) {
      if (!named.test(m[2]!)) continue
      stems.push(pythonModule(dir, m[1]!))
    }
  }
  return stems
}

function stripJsExt(p: string): string {
  return p.replace(/\.(?:[mc]?[jt]sx?)$/, '')
}

function pythonModule(dir: string, mod: string): string {
  const dots = /^\.*/.exec(mod)![0].length
  const rest = mod.slice(dots).replace(/\./g, '/')
  if (dots === 0) return rest
  let base = dir
  for (let i = 1; i < dots; i++) base = dirname(base)
  return posix.normalize(rest ? posix.join(base, rest) : base)
}

/** Whether `path` is the module `stem` names: `a/b` is `a/b.ts`, `a/b/index.ts`,
 * `a/b.py`, `a/b/__init__.py`. A Python absolute import may be rooted under a
 * source folder, so a suffix match counts too. */
function isModule(path: string, stem: string): boolean {
  const noExt = path.replace(/\.[^./]+$/, '')
  if (noExt === stem || noExt === `${stem}/index` || noExt === `${stem}/__init__`) return true
  return noExt.endsWith(`/${stem}`) || noExt.endsWith(`/${stem}/__init__`)
}

/* ---------- ranking ---------- */

const TESTISH =
  /(^|\/)(__tests__|tests?|spec|fixtures?|__mocks__)\/|\.(test|spec)\.[^/]+$|_test\.go$/

export function rankDefinitions(
  defs: readonly Definition[],
  fromPath: string | null,
  imported: readonly string[],
  fromLine: number | null = null,
): Definition[] {
  const fromDir = fromPath ? dirname(fromPath) : null
  const score = (d: Definition) => {
    let s: number
    if (imported.some((stem) => isModule(d.path, stem))) s = 0
    else if (d.path === fromPath) s = 1
    else if (fromDir !== null && dirname(d.path) === fromDir) s = 2
    else s = 3
    // A declaration file or a test re-states a name; the real body ranks first.
    if (TESTISH.test(d.path) || d.path.endsWith('.d.ts')) s += 4
    return s
  }
  // Within the hovered file, the nearest definition above the line first.
  const near = (d: Definition) =>
    d.path !== fromPath || fromLine === null
      ? 0
      : d.line <= fromLine
        ? fromLine - d.line
        : 1_000_000 + d.line
  return defs
    .map((d, at) => ({ d, at, s: score(d), n: near(d) }))
    .sort((a, b) => a.s - b.s || a.n - b.n || a.d.path.length - b.d.path.length || a.at - b.at)
    .map((x) => x.d)
}

/** Keywords that declare a variable. Indented, that is a local of some
 * function — visible only inside the block it is declared in. */
const LOCAL_KINDS = new Set(['const', 'let', 'var', 'val'])

function indentOf(line: string): number {
  return /^[ \t]*/.exec(line)![0].replace(/\t/g, '    ').length
}

/** Whether line `at` (1-based) is still inside the block that line `decl`
 * opened at its indentation: no line between them steps out to the left. */
export function inScope(lines: readonly string[], decl: number, at: number): boolean {
  if (decl > at || decl < 1 || at > lines.length) return false
  const depth = indentOf(lines[decl - 1]!)
  for (let n = decl + 1; n <= at; n++) {
    const line = lines[n - 1]!
    if (line.trim() !== '' && indentOf(line) < depth) return false
  }
  return true
}

/**
 * Which of the matched definitions the hovered name can actually mean.
 *
 *   a local      an indented `const`/`let`/`var` is a function's own variable:
 *                it counts only in the hovered file, and only while the hovered
 *                line is still inside its block — then it shadows everything
 *   the rest     functions, classes, types, top-level bindings, anywhere;
 *                when the hovered file's language has any, other languages'
 *                same-named definitions are noise and go
 *
 * What is dropped is still a mention: it goes back to the usages.
 */
export function reachableDefinitions(
  defs: readonly Definition[],
  fromPath: string | null,
  fromLine: number | null,
  fromLines: readonly string[] | null,
): { keep: Definition[]; dropped: Definition[] } {
  const isLocal = (d: Definition) =>
    /^\s/.test(d.text) && d.kind !== null && LOCAL_KINDS.has(d.kind)
  const visible = defs.filter(
    (d) =>
      isLocal(d) &&
      d.path === fromPath &&
      fromLine !== null &&
      fromLines !== null &&
      inScope(fromLines, d.line, fromLine),
  )
  let keep: Definition[]
  if (visible.length > 0) {
    keep = [visible.reduce((a, b) => (b.line > a.line ? b : a))]
  } else {
    keep = defs.filter((d) => !isLocal(d))
    const family = fromPath ? familyOf(fromPath) : null
    if (family && family !== 'other' && keep.some((d) => familyOf(d.path) === family)) {
      keep = keep.filter((d) => familyOf(d.path) === family)
    }
  }
  return { keep, dropped: defs.filter((d) => !keep.includes(d)) }
}

/** Split grep hits into definitions and usages, then rank and cap. Pure — the
 * git call lives in the caller. */
export function buildLookup(
  word: string,
  hits: readonly SymbolHit[],
  fromPath: string | null,
  fromSource: string | null,
  fromLine: number | null = null,
  truncated = false,
): SymbolLookup {
  // git's `-w` takes `$` as a word boundary; a JS identifier does not.
  const exact = new RegExp(`(?<![\\w$])${escapeWord(word)}(?![\\w$])`)
  const matched: Definition[] = []
  const usages: SymbolHit[] = []
  for (const hit of hits) {
    const m = exact.exec(hit.text)
    if (!m) continue
    const at = { ...hit, col: m.index }
    const def = classifyLine(at.path, at.text, word)
    if (def) matched.push({ ...at, ...def })
    else usages.push(at)
  }
  const imported = fromPath && fromSource ? importedFrom(fromPath, fromSource, word) : []
  const fromLines = fromSource === null ? null : fromSource.split('\n')
  const { keep, dropped } = reachableDefinitions(matched, fromPath, fromLine, fromLines)
  for (const { kind: _, ...hit } of dropped) usages.push(hit)
  usages.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line))
  return {
    word,
    definitions: rankDefinitions(keep, fromPath, imported, fromLine).slice(0, MAX_DEFINITIONS),
    usages: usages.slice(0, MAX_USAGES),
    total: usages.length,
    ...(truncated ? { truncated: true } : {}),
  }
}
