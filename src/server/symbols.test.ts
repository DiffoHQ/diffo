import { describe, expect, it } from 'vitest'
import {
  buildLookup,
  classifyLine,
  type Definition,
  importedFrom,
  inScope,
  parseGrep,
  rankDefinitions,
  reachableDefinitions,
  type SymbolHit,
} from './symbols.js'

const kind = (path: string, text: string, word: string) => classifyLine(path, text, word)?.kind

describe('classifyLine', () => {
  it.each([
    ['a.ts', 'export function wordAt(text: string) {', 'function'],
    ['a.ts', 'export async function* wordAt() {', 'function'],
    ['a.ts', 'export class wordAt {', 'class'],
    ['a.ts', 'interface wordAt<T> {', 'interface'],
    ['a.ts', 'export type wordAt = string', 'type'],
    ['a.ts', 'const wordAt = (x) => x', 'const'],
    ['a.ts', 'let wordAt: number = 1', 'let'],
    ['a.ts', '  async wordAt(a: string, b: number): Promise<void> {', null],
    ['a.ts', '  wordAt: (x: number) => x * 2,', null],
    ['m.py', 'def wordAt(self, x):', 'def'],
    ['m.py', '    async def wordAt():', 'def'],
    ['m.py', 'class wordAt(Base):', 'class'],
    ['m.py', 'wordAt: int = 3', null],
    ['m.go', 'func wordAt(x int) int {', 'func'],
    ['m.go', 'func (s *Server) wordAt() {', 'func'],
    ['m.go', 'type wordAt struct {', 'type'],
    ['m.rs', 'pub fn wordAt(x: u8) -> u8 {', 'fn'],
    ['m.rs', 'pub(crate) struct wordAt {', 'struct'],
    ['A.java', '  public static int wordAt(String s) {', null],
    ['A.kt', 'fun wordAt(x: Int): Int {', 'fun'],
    ['a.rb', '  def self.wordAt', 'def'],
    ['a.php', 'public function wordAt($x) {', 'function'],
    ['a.c', 'static int wordAt(const char *s)', null],
    ['a.h', '#define wordAt(x) ((x) + 1)', 'define'],
    ['a.cpp', 'int Parser::wordAt(int x) {', null],
    ['Makefile', 'function wordAt', 'function'],
  ])('%s: %s is a definition', (path, text, k) => {
    expect(classifyLine(path, text, 'wordAt')).toEqual({ kind: k })
  })

  it.each([
    ['a.ts', 'const hit = wordAt(text, offset)'],
    ['a.ts', 'import { wordAt } from "./usages.js"'],
    ['a.ts', '  if (wordAt(x)) {'],
    ['a.ts', '// function wordAt is old'],
    ['a.ts', 'return wordAt(x)'],
    ['m.py', 'x = wordAt(1)'],
    ['m.py', 'if wordAt == 3:'],
    ['m.go', '\tv := wordAt(1)'],
    ['A.java', '    return wordAt(s);'],
    ['a.c', '  return wordAt(s);'],
    ['a.c', '  if (wordAt(s)) {'],
  ])('%s: %s is a usage', (path, text) => {
    expect(classifyLine(path, text, 'wordAt')).toBeNull()
  })

  it('matches the whole name only, and names with $ or W in them', () => {
    expect(kind('a.ts', 'function wordAtEnd() {', 'wordAt')).toBeUndefined()
    expect(kind('a.ts', 'const $el = 1', '$el')).toBe('const')
    expect(kind('a.ts', 'function Widget() {', 'Widget')).toBe('function')
    expect(kind('a.ts', 'function WordWrap() {', 'Wrap')).toBeUndefined()
  })
})

describe('parseGrep', () => {
  it('reads path, line, column and text, stripping a tree prefix', () => {
    const out = 'HEAD:src/a.ts\x0037\x0017\x00export function wordAt(\nHEAD:b.ts\x002\x001\x00x\n'
    expect(parseGrep(out, 'HEAD')).toEqual([
      { path: 'src/a.ts', line: 37, col: 16, text: 'export function wordAt(' },
      { path: 'b.ts', line: 2, col: 0, text: 'x' },
    ])
    expect(parseGrep('a.ts\x001\x005\x00let x\n', null)[0]!.path).toBe('a.ts')
  })
})

describe('importedFrom', () => {
  it('resolves a relative JS/TS import of the name, extension dropped', () => {
    const src = [
      "import { other } from './other.js'",
      "import { type Side, wordAt } from '../usages.js'",
      "import React from 'react'",
    ].join('\n')
    expect(importedFrom('src/ui/components/Card.tsx', src, 'wordAt')).toEqual(['src/ui/usages'])
    expect(importedFrom('src/ui/components/Card.tsx', src, 'React')).toEqual([])
  })

  it('reads multi-line imports and re-exports', () => {
    const src = "import {\n  a,\n  wordAt,\n} from './u'\nexport { thing } from './t'"
    expect(importedFrom('x/y.ts', src, 'wordAt')).toEqual(['x/u'])
    expect(importedFrom('x/y.ts', src, 'thing')).toEqual(['x/t'])
  })

  it('resolves Python relative and absolute imports', () => {
    const src = 'from .util import load, save\nfrom pkg.core import wordAt\n'
    expect(importedFrom('pkg/app/main.py', src, 'save')).toEqual(['pkg/app/util'])
    expect(importedFrom('pkg/app/main.py', src, 'wordAt')).toEqual(['pkg/core'])
  })
})

const def = (path: string, line = 1): Definition => ({ path, line, col: 0, text: '', kind: null })

describe('rankDefinitions', () => {
  it('puts the imported module first, then this file, then its folder, tests last', () => {
    const ranked = rankDefinitions(
      [
        def('src/x/a.test.ts'),
        def('lib/far.ts'),
        def('src/ui/sibling.ts'),
        def('src/ui/Card.tsx'),
        def('src/shared/usages.ts'),
        def('src/ui/usages.ts'),
      ],
      'src/ui/Card.tsx',
      ['src/ui/usages'],
    )
    expect(ranked.map((d) => d.path)).toEqual([
      'src/ui/usages.ts',
      'src/ui/Card.tsx',
      'src/ui/sibling.ts',
      'lib/far.ts',
      'src/shared/usages.ts',
      'src/x/a.test.ts',
    ])
  })

  it('matches an index file and a python package for a module stem', () => {
    const ranked = rankDefinitions(
      [def('z.ts'), def('src/u/index.ts'), def('app/pkg/core/__init__.py')],
      null,
      ['src/u', 'pkg/core'],
    )
    expect(ranked.map((d) => d.path)).toEqual([
      'src/u/index.ts',
      'app/pkg/core/__init__.py',
      'z.ts',
    ])
  })
})

describe('buildLookup', () => {
  it('splits definitions from usages and counts usages past the cap', () => {
    const hits: SymbolHit[] = [
      { path: 'a.ts', line: 1, col: 16, text: 'export function load() {' },
      { path: 'b.ts', line: 4, col: 2, text: '  load()' },
      { path: 'c.ts', line: 9, col: 0, text: 'load()' },
    ]
    const res = buildLookup('load', hits, 'b.ts', "import { load } from './a'")
    expect(res.definitions.map((d) => [d.path, d.kind])).toEqual([['a.ts', 'function']])
    expect(res.usages.map((u) => u.path)).toEqual(['b.ts', 'c.ts'])
    expect(res.total).toBe(2)
  })
})

describe('reachableDefinitions', () => {
  const d = (path: string, line: number, text: string, kind: string | null): Definition => ({
    path,
    line,
    col: 0,
    text,
    kind,
  })

  it('drops a local variable in another file, keeps top-level and exported ones', () => {
    const defs = [
      d('a.ts', 5, '    const kind = meta.kind', 'const'),
      d('b.ts', 1, 'export const kind = 1', 'const'),
      d('c.ts', 9, '  function kind() {', 'function'),
    ]
    const { keep, dropped } = reachableDefinitions(defs, 'x.ts', 3, [])
    expect(keep.map((k) => k.path)).toEqual(['b.ts', 'c.ts'])
    expect(dropped.map((k) => k.path)).toEqual(['a.ts'])
  })

  it('lets a local shadow everything, but only inside its own block', () => {
    const src = [
      'function load() {}', // 1
      'function setup() {', // 2
      '  const load = readConfig()', // 3
      '  load.go()', // 4
      '}', // 5
      'function run() {', // 6
      '  load()', // 7
      '}', // 8
    ]
    const defs = [
      d('x.ts', 1, 'function load() {}', 'function'),
      d('x.ts', 3, '  const load = readConfig()', 'const'),
      d('far.ts', 1, 'export function load() {', 'function'),
    ]
    // Inside setup(): its own const.
    expect(reachableDefinitions(defs, 'x.ts', 4, src).keep.map((k) => k.line)).toEqual([3])
    // In run(): setup's const is out of scope; the functions remain.
    const inRun = reachableDefinitions(defs, 'x.ts', 7, src).keep
    expect(inRun.map((k) => `${k.path}:${k.line}`)).toEqual(['x.ts:1', 'far.ts:1'])
    expect(rankDefinitions(inRun, 'x.ts', [], 7)[0]).toMatchObject({ path: 'x.ts', line: 1 })
  })

  it('drops other languages when the hovered one has a match', () => {
    const defs = [
      d('src/lib.rs', 3, 'fn parse(s: &str) {', 'fn'),
      d('src/parse.ts', 1, 'export function parse() {', 'function'),
    ]
    expect(reachableDefinitions(defs, 'src/app.ts', 1, []).keep.map((k) => k.path)).toEqual([
      'src/parse.ts',
    ])
    // No same-language match: keep what there is.
    expect(reachableDefinitions([defs[0]!], 'src/app.ts', 1, []).keep).toHaveLength(1)
  })
})

describe('inScope', () => {
  it('ends a block where a line steps out to the left', () => {
    const src = ['def f():', '    x = 1', '', '    return x', 'def g():', '    x']
    expect(inScope(src, 2, 4)).toBe(true)
    expect(inScope(src, 2, 6)).toBe(false)
    expect(inScope(src, 4, 2)).toBe(false)
  })
})

describe('buildLookup with a line', () => {
  it('answers with the one definition the name means, the rest as usages', () => {
    const hits: SymbolHit[] = [
      { path: 'a.ts', line: 5, col: 10, text: '    const kind = meta.kind' },
      { path: 'x.ts', line: 7, col: 8, text: '  const kind = f()' },
      { path: 'x.ts', line: 9, col: 2, text: '  kind.go()' },
    ]
    const src = ['function f() {', '', '', '', '', '', '  const kind = f()', '', '  kind.go()', '}']
    const res = buildLookup('kind', hits, 'x.ts', src.join('\n'), 9)
    expect(res.definitions.map((x) => `${x.path}:${x.line}`)).toEqual(['x.ts:7'])
    expect(res.usages.map((u) => `${u.path}:${u.line}`)).toEqual(['a.ts:5', 'x.ts:9'])
    expect(res.total).toBe(2)
  })
})

describe('buildLookup boundaries', () => {
  it('does not count `$load` or `load$` as `load`, as git -w would', () => {
    const hits: SymbolHit[] = [
      { path: 'a.ts', line: 1, col: 1, text: '$load()' },
      { path: 'a.ts', line: 2, col: 0, text: 'load$ = 1' },
      { path: 'a.ts', line: 3, col: 4, text: 'x = load()' },
    ]
    const res = buildLookup('load', hits, null, null, null, true)
    expect(res.usages.map((u) => u.line)).toEqual([3])
    expect(res.truncated).toBe(true)
  })
})
