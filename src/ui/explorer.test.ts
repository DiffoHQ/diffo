import { describe, expect, it } from 'vitest'
import {
  ancestors,
  buildTree,
  changedDirs,
  closeTab,
  currentOf,
  type ExploreTarget,
  filterPaths,
  formatHash,
  goBack,
  goForward,
  openTarget,
  parseHash,
  placeLabel,
  type TreeDir,
  tabKey,
} from './explorer.js'
import { fileGlyph, languageName } from './fileIcons.js'

const at = (
  path: string,
  line: number | null = null,
  definition: string | null = null,
): ExploreTarget => ({
  path,
  side: 'head',
  rev: null,
  line,
  definition,
})

describe('placeLabel', () => {
  it('names a place by its file, and line when it has one', () => {
    expect(placeLabel(at('src/a.ts', 3))).toBe('a.ts:3')
    expect(placeLabel(at('src/a.ts'))).toBe('a.ts')
  })
})

describe('hash', () => {
  it('round-trips a path and line', () => {
    const hash = formatHash(at('src/my file.ts', 42))
    expect(hash).toBe('#explore=src/my%20file.ts:42')
    expect(parseHash(hash)).toEqual(at('src/my file.ts', 42))
    expect(parseHash('#explore=README.md')).toEqual(at('README.md'))
  })

  it('ignores other hashes and refuses climbing out', () => {
    expect(parseHash('#thread=4')).toBeNull()
    expect(parseHash('')).toBeNull()
    expect(parseHash('#explore=../../etc/passwd')).toBeNull()
    expect(parseHash('#explore=%E0%A4%A')).toBeNull()
  })
})

describe('buildTree', () => {
  it('nests folders first, folds single-folder chains', () => {
    const tree = buildTree([
      'README.md',
      'src/server/a.ts',
      'src/server/b.ts',
      'src/ui/c.tsx',
      'docs/x/y/z.md',
    ])
    const names = (d: TreeDir): unknown =>
      d.children.map((c) => (c.kind === 'dir' ? { [c.name]: names(c) } : c.name))
    expect(names(tree)).toEqual([
      { 'docs/x/y': ['z.md'] },
      { src: [{ server: ['a.ts', 'b.ts'] }, { ui: ['c.tsx'] }] },
      'README.md',
    ])
    const docs = tree.children[0] as TreeDir
    expect(docs.path).toBe('docs/x/y')
  })

  it('lists the folders above a path, and the folders holding changes', () => {
    expect(ancestors('src/ui/a.ts')).toEqual(['src', 'src/ui'])
    expect(ancestors('a.ts')).toEqual([])
    expect([...changedDirs(['src/ui/a.ts', 'b.ts'])]).toEqual(['src', 'src/ui'])
  })
})

describe('filterPaths', () => {
  it('ranks a file-name hit above a folder hit, shorter first', () => {
    const paths = [
      'src/symbols/index.ts',
      'src/ui/symbols.ts',
      'src/server/symbols.test.ts',
      'x.ts',
    ]
    expect(filterPaths(paths, 'symbols')).toEqual([
      'src/ui/symbols.ts',
      'src/server/symbols.test.ts',
      'src/symbols/index.ts',
    ])
    expect(filterPaths(paths, 'ui sym')).toEqual(['src/ui/symbols.ts'])
    expect(filterPaths(paths, '  ')).toEqual([])
  })
})

describe('tabs and navigation', () => {
  it('opens one tab per file, new ones right of the current, updating a revisited file', () => {
    let s = openTarget(null, at('a.ts'))
    s = openTarget(s, at('b.ts'))
    s = openTarget(s, at('a.ts', 9))
    s = openTarget(s, at('c.ts'))
    expect(s.tabs.map((t) => `${t.path}:${t.line}`)).toEqual(['a.ts:9', 'c.ts:null', 'b.ts:null'])
    expect(currentOf(s)?.path).toBe('c.ts')
  })

  it('remembers jumps, not switches, and goes back to where the reviewer came from', () => {
    let s = openTarget(null, at('a.ts', 5), 'switch')
    s = openTarget(s, at('b.ts'), 'switch')
    s = openTarget(s, at('c.ts', 9, 'load'))
    expect(s.back.map((t) => t.path)).toEqual(['b.ts'])
    s = goBack(s)
    expect(currentOf(s)?.path).toBe('b.ts')
    expect(goBack(s)).toBe(s)
    s = goForward(s)
    expect(currentOf(s)).toMatchObject({ path: 'c.ts', line: 9, definition: 'load' })
    // A new jump forgets what was ahead.
    s = goBack(s)
    s = openTarget(s, at('d.ts', 1, 'x'))
    expect(s.forward).toEqual([])
  })

  it('closing the shown tab shows its neighbour; going back reopens a closed file', () => {
    let s = openTarget(openTarget(null, at('a.ts')), at('b.ts', 3, 'load'))
    s = closeTab(s, tabKey(at('a.ts')))
    expect(s.tabs.map((t) => t.path)).toEqual(['b.ts'])
    s = goBack(s)
    expect(currentOf(s)?.path).toBe('a.ts')
    expect(s.tabs.map((t) => t.path)).toEqual(['b.ts', 'a.ts'])
    s = closeTab(closeTab(s, tabKey(at('a.ts'))), tabKey(at('b.ts')))
    expect(currentOf(s)).toBeNull()
  })
})

describe('fileGlyph', () => {
  it('knows a language by extension and a few files by name', () => {
    expect(fileGlyph('src/a.ts')).toMatchObject({ kind: 'badge', label: 'TS' })
    expect(fileGlyph('src/A.tsx').kind).toBe('react')
    expect(fileGlyph('package.json').kind).toBe('braces')
    expect(fileGlyph('.gitignore').kind).toBe('gear')
    expect(fileGlyph('LICENSE').kind).toBe('doc')
    expect(languageName('src/a.tsx')).toBe('TypeScript JSX')
    expect(languageName('.editorconfig')).toBe('Plain text')
  })
})
