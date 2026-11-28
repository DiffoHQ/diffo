import { describe, expect, it } from 'vitest'
import type { SymbolLookup } from '../shared/symbols.js'
import type { FileChange } from '../shared/types.js'
import { groupRepoHits, inDiff, repoCount, splitPath } from './symbols.js'

const file = {
  path: 'a.ts',
  kind: 'text',
  hunks: [
    {
      id: 'h1',
      lines: [
        { kind: 'ctx', oldNo: 9, newNo: 10, text: '' },
        { kind: 'del', oldNo: 10, newNo: null, text: '' },
        { kind: 'add', oldNo: null, newNo: 11, text: '' },
      ],
    },
  ],
} as unknown as FileChange

describe('inDiff', () => {
  it('knows a line by its number on the side asked', () => {
    expect(inDiff([file], 'a.ts', 'head', 11)).toBe(true)
    expect(inDiff([file], 'a.ts', 'base', 10)).toBe(true)
    expect(inDiff([file], 'a.ts', 'head', 12)).toBe(false)
    expect(inDiff([file], 'b.ts', 'head', 11)).toBe(false)
  })
})

describe('groupRepoHits', () => {
  it('groups by file: changed first, then code, then prose; lines in order', () => {
    const lookup: SymbolLookup = {
      word: 'x',
      definitions: [{ path: 'z/def.ts', line: 3, col: 0, text: '', kind: null }],
      usages: [
        { path: 'b.ts', line: 9, col: 0, text: '' },
        { path: 'a.ts', line: 2, col: 0, text: '' },
        { path: 'b.ts', line: 1, col: 0, text: '' },
        { path: 'README.md', line: 4, col: 0, text: '' },
      ],
      total: 4,
    }
    const groups = groupRepoHits(lookup, new Set(['b.ts']))
    expect(groups.map((g) => [g.path, g.inChange, g.hits.map((h) => h.line)])).toEqual([
      ['b.ts', true, [1, 9]],
      ['a.ts', false, [2]],
      ['z/def.ts', false, [3]],
      ['README.md', false, [4]],
    ])
    expect(repoCount(lookup)).toBe(5)
  })
})

describe('splitPath', () => {
  it('splits name from folder', () => {
    expect(splitPath('a/b/c.ts')).toEqual({ name: 'c.ts', dir: 'a/b' })
    expect(splitPath('c.ts')).toEqual({ name: 'c.ts', dir: '' })
  })
})
