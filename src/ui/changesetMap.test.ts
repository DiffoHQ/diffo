import { describe, expect, it } from 'vitest'
import type { DiffLine, FileChange, FileStatus } from '../shared/types.js'
import {
  changeTone,
  fileWeight,
  folderShares,
  GENERATED_FACTOR,
  layoutMap,
  mapFenceColor,
  type Rect,
  squarify,
  stepByPath,
  stepHue,
} from './changesetMap.js'
import type { ResolvedLayer } from './layers.js'

let ids = 0
const hunkId = () => (++ids).toString(16).padStart(16, '0')

const lines = (kind: 'add' | 'del', n: number, text = 'x'): DiffLine[] =>
  Array.from({ length: n }, (_, i) => ({
    kind,
    oldNo: kind === 'del' ? i + 1 : null,
    newNo: kind === 'add' ? i + 1 : null,
    text,
  }))

const file = (path: string, add: number, del = 0, status: FileStatus = 'modified'): FileChange => ({
  path,
  oldPath: null,
  status,
  kind: 'text',
  staged: false,
  hunks:
    add + del === 0
      ? []
      : [
          {
            id: hunkId(),
            path,
            oldStart: 1,
            newStart: 1,
            lines: [...lines('del', del), ...lines('add', add)],
          },
        ],
})

const area = (r: Rect) => r.w * r.h
const inside = (r: Rect, box: Rect) =>
  r.x >= box.x - 1e-6 &&
  r.y >= box.y - 1e-6 &&
  r.x + r.w <= box.x + box.w + 1e-6 &&
  r.y + r.h <= box.y + box.h + 1e-6
const overlap = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

describe('squarify', () => {
  const box = { x: 0, y: 0, w: 300, h: 200 }

  it('gives each value its share of the area, inside the box, without overlap', () => {
    const values = [500, 300, 120, 60, 15, 5]
    const out = squarify(
      values.map((value, i) => ({ value, item: i })),
      box,
    )
    expect(out).toHaveLength(values.length)
    const total = values.reduce((s, v) => s + v, 0)
    for (const { item, rect } of out) {
      expect(inside(rect, box)).toBe(true)
      expect(area(rect)).toBeCloseTo((values[item]! / total) * area(box), 6)
    }
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        expect(overlap(out[i]!.rect, out[j]!.rect)).toBeLessThan(1e-6)
      }
    }
  })

  it('keeps boxes close to square', () => {
    const out = squarify(
      Array.from({ length: 12 }, (_, i) => ({ value: 10, item: i })),
      box,
    )
    for (const { rect } of out) {
      expect(Math.max(rect.w / rect.h, rect.h / rect.w)).toBeLessThan(3)
    }
  })

  it('leaves out zero values and an empty box', () => {
    expect(squarify([{ value: 0, item: 'a' }], box)).toEqual([])
    expect(squarify([{ value: 5, item: 'a' }], { x: 0, y: 0, w: 0, h: 10 })).toEqual([])
  })
})

describe('fileWeight', () => {
  it('counts every changed line by lines, and never less than one', () => {
    expect(fileWeight(file('src/a.ts', 10, 4), 'lines')).toBe(14)
    expect(fileWeight(file('img/logo.png', 0, 0), 'lines')).toBe(1)
  })

  it('by code, drops blank lines and shrinks styles, docs and lockfiles', () => {
    const blanks = file('src/a.ts', 0)
    blanks.hunks = [
      {
        id: hunkId(),
        path: 'src/a.ts',
        oldStart: 1,
        newStart: 1,
        lines: [...lines('add', 6), ...lines('add', 4, '  ')],
      },
    ]
    expect(fileWeight(blanks, 'code')).toBe(6)
    expect(fileWeight(file('src/ui/styles.css', 400), 'code')).toBe(100)
    expect(fileWeight(file('README.md', 40), 'code')).toBe(10)
    expect(fileWeight(file('pnpm-lock.yaml', 1000), 'code')).toBe(1000 * GENERATED_FACTOR)
    expect(fileWeight(file('src/parser.ts', 20), 'code')).toBe(20)
  })
})

describe('changeTone', () => {
  it('runs from new code to removed', () => {
    expect(changeTone(file('a.ts', 5, 0, 'added'))).toBe('added')
    expect(changeTone(file('a.ts', 100, 2))).toBe('added')
    expect(changeTone(file('a.ts', 80, 20))).toBe('grown')
    expect(changeTone(file('a.ts', 50, 50))).toBe('reworked')
    expect(changeTone(file('a.ts', 20, 80))).toBe('shrunk')
    expect(changeTone(file('a.ts', 0, 9))).toBe('removed')
    expect(changeTone(file('a.ts', 0, 9, 'deleted'))).toBe('removed')
    expect(changeTone(file('a.png', 0, 0))).toBe('none')
  })
})

describe('layoutMap', () => {
  const files = [
    file('CHANGELOG.md', 11, 1),
    file('src/ui/App.tsx', 182, 25),
    file('src/ui/components/Header.tsx', 252, 141),
    file('src/ui/components/PhoneSheet.tsx', 97, 0, 'added'),
    file('src/ui/phone.ts', 35, 0, 'added'),
    file('src/ui/styles.css', 903, 0),
  ]

  it('places every file once, inside the canvas, with no two overlapping', () => {
    const map = layoutMap(files, 'lines', 320, 360)
    const canvas = { x: 0, y: 0, w: 320, h: 360 }
    expect(map.tiles.map((t) => t.file.path).sort()).toEqual(files.map((f) => f.path).sort())
    for (const t of map.tiles) expect(inside(t.rect, canvas)).toBe(true)
    for (let i = 0; i < map.tiles.length; i++) {
      for (let j = i + 1; j < map.tiles.length; j++) {
        expect(overlap(map.tiles[i]!.rect, map.tiles[j]!.rect)).toBeLessThan(1e-6)
      }
    }
  })

  it('nests files in their folders, named the way the file tree names them', () => {
    const map = layoutMap(files, 'lines', 320, 360)
    const components = map.folders.find((f) => f.path === 'src/ui/components')!
    expect(map.folders.map((f) => f.name)).toContain('src/ui')
    expect(components.name).toBe('components')
    for (const t of map.tiles.filter((t) => t.file.path.startsWith('src/ui/components/'))) {
      expect(inside(t.rect, components.rect)).toBe(true)
    }
  })

  it('sizes by what the switch counts: by code, the stylesheet stops dominating', () => {
    const css = (size: 'lines' | 'code') =>
      layoutMap(files, size, 320, 360).tiles.find((t) => t.file.path.endsWith('.css'))!
    expect(area(css('code').rect)).toBeLessThan(area(css('lines').rect) / 2)
  })
})

describe('folderShares', () => {
  it('groups by the folder a file sits in directly, largest first, shares adding to one', () => {
    const rows = folderShares(
      [
        file('README.md', 10),
        file('src/ui/a.ts', 30),
        file('src/ui/components/B.tsx', 50),
        file('src/ui/components/C.tsx', 10),
      ],
      'lines',
    )
    expect(rows.map((r) => r.path)).toEqual(['src/ui/components', 'src/ui', ''])
    expect(rows[0]!.files).toHaveLength(2)
    expect(rows.reduce((s, r) => s + r.share, 0)).toBeCloseTo(1, 9)
  })
})

describe('stepByPath', () => {
  const a = file('src/a.ts', 10)
  const b = file('src/b.ts', 4)
  const layer = (
    number: number | null,
    entries: { f: FileChange; lines: number }[],
  ): ResolvedLayer => ({
    id: number === null ? null : `L${number}`,
    number,
    title: `Step ${number}`,
    files: entries.map(({ f, lines: n }) => ({
      file: f,
      hunks: [{ ...f.hunks[0]!, lines: f.hunks[0]!.lines.slice(0, n) }],
      partial: n < f.hunks[0]!.lines.length,
    })),
    missing: [],
    derived: number === null,
  })

  it('colors a split file by the step holding most of its lines', () => {
    const one = layer(1, [
      { f: a, lines: 3 },
      { f: b, lines: 4 },
    ])
    const two = layer(2, [{ f: a, lines: 7 }])
    const steps = stepByPath([one, two])
    expect(steps.get('src/a.ts')).toBe(two)
    expect(steps.get('src/b.ts')).toBe(one)
  })

  it('cycles the hues, and leaves the derived layer without one', () => {
    expect(stepHue(layer(1, []))).toBe(1)
    expect(stepHue(layer(9, []))).toBe(1)
    expect(stepHue(layer(null, []))).toBeNull()
    expect(stepHue(undefined)).toBeNull()
  })
})

describe('layoutMap — small files', () => {
  it('keeps a tiny file in a tiny folder on the map, big enough to click', () => {
    const files = [
      file('src/server/git.ts', 169, 4),
      file('src/server/parse.ts', 47, 30),
      file('src/ui/ReadingPane.tsx', 3, 1),
      file('src/server/git.test.ts', 120),
      file('CHANGELOG.md', 15),
    ]
    const map = layoutMap(files, 'lines', 300, 345)
    const tiny = map.tiles.find((t) => t.file.path === 'src/ui/ReadingPane.tsx')
    expect(tiny).toBeDefined()
    expect(tiny!.rect.w).toBeGreaterThanOrEqual(8)
    expect(tiny!.rect.h).toBeGreaterThanOrEqual(8)
  })
})

describe('the changeset-map fence', () => {
  it('reads a color, and ignores what it does not know', () => {
    expect(mapFenceColor('')).toBeUndefined()
    expect(mapFenceColor('color: steps')).toBe('steps')
    expect(mapFenceColor('  Color = Review ')).toBe('review')
    expect(mapFenceColor('color: purple\nsize: big')).toBeUndefined()
  })
})
