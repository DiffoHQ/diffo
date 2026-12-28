import type { ThemedToken } from 'shiki/core'
import { describe, expect, it } from 'vitest'
import {
  type LineTokens,
  langForPath,
  patchLineKind,
  symbolRuns,
  tokenizeInSlices,
  tokenizeLines,
} from './highlight.js'

function token(parts: [string, string][]): ThemedToken {
  return {
    content: parts.map(([c]) => c).join(''),
    offset: 0,
    explanation: parts.map(([content, scopes]) => ({
      content,
      scopes: scopes.split(' ').map((scopeName) => ({ scopeName })),
    })),
  }
}

describe('symbolRuns', () => {
  it('cuts a merged token so the name is kept and its punctuation is not', () => {
    const t = token([
      [' ', 'source.tsx meta.import.tsx'],
      ['{', 'source.tsx meta.import.tsx punctuation.definition.block.tsx'],
      [' ', 'source.tsx meta.import.tsx'],
      ['isSymbolToken', 'source.tsx meta.import.tsx variable.other.readwrite.alias.tsx'],
      [',', 'source.tsx punctuation.separator.comma.tsx'],
      [' ', 'source.tsx'],
    ])
    expect(symbolRuns(t)).toEqual([
      { content: ' ', sym: true },
      { content: '{', sym: false },
      { content: ' isSymbolToken', sym: true },
      { content: ',', sym: false },
      { content: ' ', sym: true },
    ])
  })

  it('rules out comments, strings, keywords and literals wherever the scope sits', () => {
    expect(symbolRuns(token([['// note', 'source.ts comment.line.double-slash.ts']]))).toEqual([
      { content: '// note', sym: false },
    ])
    expect(symbolRuns(token([["'nosym'", 'source.ts string.quoted.single.ts']]))[0]!.sym).toBe(
      false,
    )
    expect(symbolRuns(token([['return', 'source.ts keyword.control.flow.ts']]))[0]!.sym).toBe(false)
    expect(symbolRuns(token([['const', 'source.ts storage.type.ts']]))[0]!.sym).toBe(false)
    expect(
      symbolRuns(token([['undefined', 'source.ts constant.language.undefined.ts']]))[0]!.sym,
    ).toBe(false)
    expect(
      symbolRuns(token([['self', 'source.python variable.language.special.self.python']]))[0]!.sym,
    ).toBe(false)
    expect(
      symbolRuns(token([['load', 'source.ts meta.function-call.ts entity.name.function.ts']]))[0]!
        .sym,
    ).toBe(true)
  })

  it('leaves prose alone: anything rooted in a text.* grammar', () => {
    expect(
      symbolRuns(token([['Rest the pointer', 'text.html.markdown meta.paragraph.markdown']]))[0]!
        .sym,
    ).toBe(false)
    expect(
      symbolRuns(
        token([['div', 'text.html.basic meta.tag.block.any.html entity.name.tag.html']]),
      )[0]!.sym,
    ).toBe(false)
  })

  it('treats a token without scopes as one hoverable run', () => {
    const plain: ThemedToken = { content: 'anything at all', offset: 0 }
    expect(symbolRuns(plain)).toEqual([{ content: 'anything at all', sym: true }])
  })
})

describe('langForPath', () => {
  it('maps C++, Objective-C and GN sources', () => {
    expect(langForPath('base/files/file_path.cc')).toBe('cpp')
    expect(langForPath('base/files/file_path.h')).toBe('cpp')
    expect(langForPath('chrome/browser/mac/bridge.mm')).toBe('objective-cpp')
    expect(langForPath('ui/base/cocoa/view.m')).toBe('objective-c')
    expect(langForPath('components/foo/BUILD.gn')).toBe('gn')
    expect(langForPath('build/config/features.gni')).toBe('gn')
    expect(langForPath('components/foo/proto/msg.proto')).toBe('proto')
  })
})

describe('tokenizeLines', () => {
  it('colours Julia sources', async () => {
    const tokens = await tokenizeLines(['# a comment', 'f(x) = x + 1'], 'src/Foo.jl', false)
    expect(tokens?.[0]?.[0]?.explanation?.[0]?.scopes.at(-1)?.scopeName).toMatch(/comment/)
    expect(new Set(tokens?.[1]?.map((t) => t.color)).size).toBeGreaterThan(1)
  })
})

describe('patchLineKind', () => {
  const patch = (target: string) => [
    `diff --git a/${target} b/${target}`,
    `--- a/${target}`,
    `+++ b/${target}`,
    '@@ -1,2 +1,2 @@',
    ' int a = 1;',
    '-int b = 2;',
    '+int b = 3;',
  ]
  const kinds = ['null', 'del', 'add', 'null', 'null', 'del', 'add']

  it('marks a patch line added or deleted when its code is in the target language', async () => {
    const tokens = await tokenizeLines(patch('x.cc'), 'patches/x.cc.patch', false)
    expect(tokens!.map((t) => String(patchLineKind(t)))).toEqual(kinds)
  })

  it('marks them the same when the patch reads in the diff grammar alone', async () => {
    const tokens = await tokenizeLines(patch('x.def'), 'patches/x.def.patch', true)
    expect(tokens!.map((t) => String(patchLineKind(t)))).toEqual(kinds)
  })

  it('leaves lines of other files alone', async () => {
    const tokens = await tokenizeLines(['-1', '+1'], 'src/a.ts', false)
    expect(tokens!.map(patchLineKind)).toEqual([null, null])
  })
})

describe('tokenizeInSlices', () => {
  const lines = [
    'const a = 1',
    '/* a comment that',
    '   crosses a slice edge',
    '   and ends here */',
    'const s = `a template',
    'string`',
    'function f() { return a }',
  ]

  it('colours a file sliced exactly as in one go, across slice edges', async () => {
    // A token's offset is into the code it was cut from — the slice, not the
    // file — and nothing reads it: compare what is drawn.
    const drawn = (tokens: LineTokens[] | null) =>
      tokens?.map((line) =>
        line.map((t) => ({ content: t.content, color: t.color, explanation: t.explanation })),
      )
    const whole = await tokenizeLines(lines, 'a.ts', false)
    let sliced: LineTokens[] | null = null
    await tokenizeInSlices(
      lines,
      'a.ts',
      false,
      (t) => (sliced = t),
      new AbortController().signal,
      2,
    )
    expect(drawn(sliced)).toEqual(drawn(whole))
    expect(drawn(whole)?.[2]?.[0]?.explanation?.[0]?.scopes.at(-1)?.scopeName).toMatch(/^comment/)
  })

  it('stops when aborted', async () => {
    const stop = new AbortController()
    const seen: number[] = []
    await tokenizeInSlices(
      lines,
      'a.ts',
      false,
      (t) => {
        seen.push(t.length)
        stop.abort()
      },
      stop.signal,
      2,
    )
    expect(seen).toEqual([2])
  })
})
