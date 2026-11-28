import { describe, expect, it } from 'vitest'
import { blockRange } from './blockRange.js'

const src = (s: string) => s.replace(/^\n/, '').split('\n')

describe('blockRange', () => {
  it('takes a TS function from its doc comment to its closing brace', () => {
    const lines = src(`
import x from 'y'

/**
 * Adds.
 */
export function add(a: number, b: number) {
  const s = '}' // not the end }
  return { a, b, s }
}

const after = 1`)
    expect(blockRange(lines, 6, 'a.ts')).toEqual({ from: 3, to: 9 })
  })

  it('does not take a return type literal for the body', () => {
    const lines = src(`
export function wordAt(
  text: string,
): { word: string; end: number } | null {
  for (const m of text) {
    if (m) return { word: m, end: 1 }
  }
  return null
}
after()`)
    expect(blockRange(lines, 1, 'a.ts')).toEqual({ from: 1, to: 8 })
  })

  it('follows a signature that wraps and a template literal', () => {
    const lines = src(`
export const make = (
  a: string,
) => {
  return \`
  }
  \`
}
next()`)
    expect(blockRange(lines, 1, 'a.ts')).toEqual({ from: 1, to: 7 })
  })

  it('ends a one-line definition on its own line', () => {
    const lines = src(`
// the kind
export type Kind = 'a' | 'b'
const other = 2`)
    expect(blockRange(lines, 2, 'a.ts')).toEqual({ from: 1, to: 2 })
  })

  it('follows a union and a chain that lead with an operator', () => {
    const lines = src(`
export type Kind =
  | 'a'
  | 'b'
const items = list
  .filter(Boolean)
  .map(String)
after()`)
    expect(blockRange(lines, 1, 'a.ts')).toEqual({ from: 1, to: 3 })
    expect(blockRange(lines, 4, 'a.ts')).toEqual({ from: 4, to: 6 })
  })

  it('runs a multi-line statement on to its semicolon or closing bracket', () => {
    const lines = src(`
const RE =
  /abc/g;
const x = [
  1,
]
done()`)
    expect(blockRange(lines, 1, 'a.js')).toEqual({ from: 1, to: 2 })
    expect(blockRange(lines, 3, 'a.js')).toEqual({ from: 3, to: 5 })
  })

  it('takes a Go body with its brace on the definition line', () => {
    const lines = src(`
// Load reads.
func Load(p string) error {
\tif p == "" {
\t\treturn nil
\t}
\treturn nil
}`)
    expect(blockRange(lines, 2, 'a.go')).toEqual({ from: 1, to: 7 })
  })

  it('takes a Python def by indentation, decorators included', () => {
    const lines = src(`
@cache
def load(path,
         mode):
    """Read it."""

    return open(path)

def other():
    pass`)
    expect(blockRange(lines, 2, 'a.py')).toEqual({ from: 1, to: 6 })
  })

  it('takes a Ruby def to its end', () => {
    const lines = src(`
  # Loads.
  def load
    1
  end
  def other; end`)
    expect(blockRange(lines, 2, 'a.rb')).toEqual({ from: 1, to: 4 })
  })

  it('stays put for a line out of range', () => {
    expect(blockRange(['a'], 5, 'a.ts')).toEqual({ from: 5, to: 5 })
  })
})
