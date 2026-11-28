/**
 * A file's type at a glance, the way an IDE's project tree shows it. Languages
 * an IDE marks with a lettered square keep one (TS, JS, PY…); the rest get a
 * drawn glyph — React's atom, JSON's braces, Markdown's mark, a gear for
 * configuration, a page for plain text. Colours are each language's own.
 */

export type FileGlyph =
  | { kind: 'badge'; label: string; bg: string; fg: string }
  | {
      kind: 'react' | 'braces' | 'markdown' | 'hash' | 'image' | 'gear' | 'doc' | 'tag' | 'terminal'
      color: string
    }

const W = '#ffffff'
const D = '#1f1d1a'

const badge = (label: string, bg: string, fg = W): FileGlyph => ({ kind: 'badge', label, bg, fg })
const glyph = (kind: Exclude<FileGlyph['kind'], 'badge'>, color: string): FileGlyph =>
  ({ kind, color }) as FileGlyph

const REACT = glyph('react', '#1ea7d6')
const CONFIG = glyph('gear', '#8a8f98')
const IMAGE = glyph('image', '#8a6fb0')
const SHELL = glyph('terminal', '#3e8e41')

const BY_EXT: Record<string, FileGlyph> = {
  ts: badge('TS', '#3178c6'),
  mts: badge('TS', '#3178c6'),
  cts: badge('TS', '#3178c6'),
  tsx: REACT,
  jsx: REACT,
  js: badge('JS', '#e8c41c', D),
  mjs: badge('JS', '#e8c41c', D),
  cjs: badge('JS', '#e8c41c', D),
  json: glyph('braces', '#d98c1f'),
  md: glyph('markdown', '#5b7da8'),
  mdx: glyph('markdown', '#5b7da8'),
  css: glyph('hash', '#7952b3'),
  scss: glyph('hash', '#c6538c'),
  html: glyph('tag', '#e44d26'),
  xml: glyph('tag', '#e8833a'),
  svg: glyph('tag', '#e8a33d'),
  vue: badge('V', '#3fa877'),
  svelte: badge('S', '#ff3e00'),
  py: badge('PY', '#3572a5'),
  go: badge('GO', '#00a7d0'),
  rs: badge('RS', '#c4573a'),
  java: badge('J', '#b07219'),
  kt: badge('K', '#7f52ff'),
  rb: badge('RB', '#cc342d'),
  php: badge('P', '#777bb4'),
  c: badge('C', '#555d6b'),
  h: badge('H', '#555d6b'),
  cpp: badge('C+', '#00599c'),
  cs: badge('C#', '#68217a'),
  swift: badge('SW', '#f05138'),
  sql: badge('DB', '#d18b00'),
  sh: SHELL,
  bash: SHELL,
  zsh: SHELL,
  yml: CONFIG,
  yaml: CONFIG,
  toml: CONFIG,
  ini: CONFIG,
  lock: CONFIG,
  env: CONFIG,
  png: IMAGE,
  jpg: IMAGE,
  jpeg: IMAGE,
  gif: IMAGE,
  webp: IMAGE,
  ico: IMAGE,
}

const BY_NAME: Record<string, FileGlyph> = {
  dockerfile: badge('D', '#2496ed'),
  makefile: SHELL,
}

const PLAIN = glyph('doc', '#8a8f98')

export function fileGlyph(path: string): FileGlyph {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  const byName = BY_NAME[name]
  if (byName) return byName
  // Dotfiles are configuration: .gitignore, .editorconfig, .nvmrc…
  if (name.startsWith('.') && name.indexOf('.', 1) === -1) return CONFIG
  const dot = name.lastIndexOf('.')
  return (dot === -1 ? null : BY_EXT[name.slice(dot + 1)]) ?? PLAIN
}

const LANG_NAMES: Record<string, string> = {
  ts: 'TypeScript',
  mts: 'TypeScript',
  cts: 'TypeScript',
  tsx: 'TypeScript JSX',
  js: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  jsx: 'JavaScript JSX',
  json: 'JSON',
  md: 'Markdown',
  mdx: 'MDX',
  css: 'CSS',
  scss: 'SCSS',
  html: 'HTML',
  vue: 'Vue',
  svelte: 'Svelte',
  py: 'Python',
  go: 'Go',
  rs: 'Rust',
  java: 'Java',
  kt: 'Kotlin',
  rb: 'Ruby',
  php: 'PHP',
  c: 'C',
  h: 'C header',
  cpp: 'C++',
  cs: 'C#',
  swift: 'Swift',
  sh: 'Shell',
  bash: 'Shell',
  zsh: 'Shell',
  yml: 'YAML',
  yaml: 'YAML',
  toml: 'TOML',
  sql: 'SQL',
  svg: 'SVG',
}

/** The language's name for the status bar; plain text when it has none. */
export function languageName(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  if (name === 'dockerfile') return 'Dockerfile'
  const dot = name.lastIndexOf('.')
  return (dot > 0 ? LANG_NAMES[name.slice(dot + 1)] : undefined) ?? 'Plain text'
}
