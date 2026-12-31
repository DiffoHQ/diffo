import type { HunkAnchor } from '../shared/anchors.js'
import type { PatchLineOrigin, PatchSide } from '../shared/patch-view.js'
import type { DiffLine, FileChange } from '../shared/types.js'

export function patchCommentCoordinates(file: FileChange, origins: PatchLineOrigin[]) {
  const key = (side: PatchSide, line: number | null) => `${side}:${line}`
  const byPatch = new Map(
    origins.map((origin) => [key(origin.patchSide, origin.patchLine), origin]),
  )
  const bySource = new Map<string, HunkAnchor>()
  for (const hunk of file.hunks) {
    for (const row of hunk.lines) {
      for (const side of ['old', 'new'] as const) {
        const line = side === 'old' ? row.oldNo : row.newNo
        if (line === null) continue
        const origin = byPatch.get(key(side, line))
        if (!origin) continue
        const source = key(origin.sourceSide, origin.sourceLine)
        const previous = bySource.get(source)
        if (!previous || (previous.side === 'old' && side === 'new')) {
          bySource.set(source, { kind: 'hunk', path: file.path, hunkId: hunk.id, side, line })
        }
      }
    }
  }

  function sourceRange(anchor: HunkAnchor) {
    const first = byPatch.get(key(anchor.side, anchor.line))
    const last =
      anchor.endLine === undefined ? undefined : byPatch.get(key(anchor.side, anchor.endLine))
    const start = first ?? last
    if (!start) return null
    return {
      side: start.sourceSide,
      line: start.sourceLine,
      endLine:
        first && last?.sourceSide === first.sourceSide && last.sourceLine > first.sourceLine
          ? last.sourceLine
          : undefined,
    }
  }

  function lineAnchor(line: DiffLine): HunkAnchor | undefined {
    return bySource.get(key('new', line.newNo)) ?? bySource.get(key('old', line.oldNo))
  }

  function commentRange(lines: DiffLine[], from: number, to: number) {
    const firstIndex = Math.min(from, to)
    const firstRow = lines[firstIndex]
    if (!firstRow) return null
    const start = lineAnchor(firstRow)
    if (!start) return null
    let lastIndex = firstIndex
    let endLine = start.line
    for (let i = firstIndex + 1; i <= Math.max(from, to) && i < lines.length; i++) {
      const next = lineAnchor(lines[i]!)
      if (!next || next.hunkId !== start.hunkId || next.side !== start.side) break
      if (next.line < endLine) break
      lastIndex = i
      endLine = next.line
    }
    const anchor = endLine > start.line ? { ...start, endLine } : start
    return { anchor, firstIndex, lastIndex }
  }

  return { sourceRange, commentRange }
}

/** A patch header has no source row. A uniquely named changed declaration can
 * give that discussion a nearby display location without changing its anchor. */
export function relatedSourceLine(file: FileChange, text: string): number | undefined {
  const names = new Set(Array.from(text.matchAll(/`([A-Za-z_]\w*)`/g), (match) => match[1]))
  if (names.size === 0) return undefined
  const found: number[] = []
  for (const hunk of file.hunks) {
    for (const row of hunk.lines) {
      if (row.kind !== 'add' || row.newNo === null) continue
      const declaration =
        /^(?!(?:return|co_return|throw)\b)(?:[\w:<>,*&]+[ \t]+)+([A-Za-z_]\w*)\s*\(/.exec(
          row.text.trimStart(),
        )
      if (declaration && names.has(declaration[1])) found.push(row.newNo)
    }
  }
  return found.length === 1 ? found[0] : undefined
}
