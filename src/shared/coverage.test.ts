import { describe, expect, it } from 'vitest'
import { coverageGate } from './coverage.js'
import type { FileChange } from './types.js'

const file = (path: string, changed: number, over: Partial<FileChange> = {}): FileChange => ({
  path,
  oldPath: null,
  status: 'modified',
  kind: 'text',
  staged: false,
  hunks: [
    {
      id: `${path}-h`,
      path,
      oldStart: 1,
      newStart: 1,
      lines: Array.from({ length: changed }, (_, i) => ({
        kind: 'add' as const,
        oldNo: null,
        newNo: i + 1,
        text: 'x',
      })),
    },
  ],
  ...over,
})

describe('coverageGate', () => {
  // Six code files, 600 changed lines: a large change, so 80% is the bar.
  const big = [
    file('src/a.ts', 300),
    file('src/b.ts', 120),
    file('src/c.ts', 60),
    file('src/d.ts', 60),
    file('src/e.ts', 30),
    file('src/f.ts', 30),
  ]

  it('counts changed lines, not files', () => {
    // Five of six files, but the 300-line one unread: 50%.
    const gate = coverageGate(big, ['src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts', 'src/f.ts'], [])
    expect(gate).toMatchObject({ lines: 600, read: 300, share: 0.5, bar: 0.8, met: false })
    expect(gate.unread).toEqual([{ path: 'src/a.ts', lines: 300 }])
    // The three biggest, 480 of 600 lines: 80%, enough; two, 420, are not.
    expect(coverageGate(big, ['src/a.ts', 'src/b.ts', 'src/c.ts'], []).met).toBe(true)
    expect(coverageGate(big, ['src/a.ts', 'src/b.ts'], []).met).toBe(false)
  })

  it('a file named as skipped is unread, fetched or not', () => {
    const all = big.map((f) => f.path)
    expect(coverageGate(big, all, []).met).toBe(true)
    expect(coverageGate(big, all, ['src/a.ts']).met).toBe(false)
  })

  it('a small change needs every line', () => {
    const small = [file('src/a.ts', 100), file('src/b.ts', 5)]
    expect(coverageGate(small, ['src/a.ts'], [])).toMatchObject({ bar: 1, met: false })
    expect(coverageGate(small, ['src/a.ts', 'src/b.ts'], []).met).toBe(true)
  })

  it('leaves tests, docs, lock files and what has no text diff out', () => {
    const files = [
      file('src/a.ts', 10),
      file('src/a.test.ts', 400),
      file('docs/guide.md', 400),
      file('pnpm-lock.yaml', 900),
      file('logo.png', 0, { kind: 'image', hunks: [] }),
      file('src/huge.ts', 5, { tooLarge: true }),
    ]
    const gate = coverageGate(files, ['src/a.ts'], [])
    expect(gate).toMatchObject({ lines: 10, read: 10, met: true, unread: [] })
  })

  it('no code at all is nothing to fall short of', () => {
    expect(coverageGate([file('README.md', 40)], [], [])).toMatchObject({ share: 1, met: true })
  })
})
