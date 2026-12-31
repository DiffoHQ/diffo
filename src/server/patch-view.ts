import { applyPatch, createTwoFilesPatch, parsePatch, type StructuredPatch } from 'diff'
import type { PatchLineOrigin, PatchViewResult } from '../shared/patch-view.js'
import { parsePatch as parseDiff } from './parse.js'

type ReadFile = (path: string) => string | null
const MAX_BYTES = 512 * 1024
const chromium = 'https://raw.githubusercontent.com/chromium/chromium'
const chromiumGit = 'https://chromium.googlesource.com'
const dependencies: Record<string, readonly [string, string]> = {
  boringssl_patches: ['boringssl_revision', 'https://boringssl.googlesource.com/boringssl'],
  catapult_patches: ['catapult_revision', `${chromiumGit}/catapult`],
  depot_tools_patches: ['src/third_party/depot_tools', `${chromiumGit}/chromium/tools/depot_tools`],
  devtools_frontend_patches: [
    'devtools_frontend_revision',
    `${chromiumGit}/devtools/devtools-frontend`,
  ],
  ffmpeg_patches: ['ffmpeg_revision', `${chromiumGit}/chromium/third_party/ffmpeg`],
  quiche_patches: ['quiche_revision', 'https://quiche.googlesource.com/quiche'],
  v8_patches: ['v8_revision', `${chromiumGit}/v8/v8`],
  webrtc_patches: ['src/third_party/webrtc', 'https://webrtc.googlesource.com/src'],
}

export function patchText(bytes: Buffer | null): string | null {
  if (bytes === null) return null
  if (bytes.length > MAX_BYTES || bytes.includes(0))
    throw new Error('Patch View requires a small text file')
  return bytes.toString('utf8')
}

function parseSourcePatch(text: string | null): StructuredPatch | undefined {
  if (text === null) return undefined
  const [patch, ...others] = parsePatch(text)
  if (!patch?.oldFileName || !patch.newFileName || !patch.hunks.length || others.length) {
    throw new Error('Patch View requires a text patch for one source file')
  }
  return patch
}

function sourcePath(name: string | undefined): string | null {
  if (!name || name === '/dev/null') return null
  const path = name.replace(/^[ab]\//, '')
  if (
    /(^|\/)\.{0,2}(\/|$)/.test(path) ||
    path.includes('\\') ||
    [...path].some((character) => character.charCodeAt(0) < 32)
  )
    throw new Error('Invalid source path in patch')
  return path
}

function apply(
  source: string,
  patch: StructuredPatch | undefined,
  options?: Parameters<typeof applyPatch>[2],
): string {
  if (!patch) return source
  const result = applyPatch(source, patch, options)
  if (result === false)
    throw new Error('The patch does not apply to the source at its pinned revision')
  return result
}

/** Track which physical patch lines produced the reconstructed rows. jsdiff
 * compares a hunk's preimage in order with fuzz disabled, even when it has
 * to move the hunk away from the position in its header. */
function applyWithOrigins(source: string, text: string | null, patch: StructuredPatch | undefined) {
  if (text === null || !patch)
    return { source, result: source, lines: [], survivingLine: (line: number) => line }

  const expected = patch.hunks.filter((hunk) => hunk.oldLines > 0)
  const starts: number[] = []
  let matched = 0
  const result = apply(source, patch, {
    compareLine(number, line, _operation, expectedLine) {
      if (line !== expectedLine) {
        matched = 0
        return false
      }
      if (++matched === expected[starts.length]?.oldLines) {
        starts.push(number - matched + 1)
        matched = 0
      }
      return true
    },
  })

  const headers = text
    .split('\n')
    .flatMap((line, index) => (/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(line) ? [index + 1] : []))
  const rows: { patchLine: number; oldLine: number | null; newLine: number | null }[] = []
  const deleted = new Set<number>()
  const inserted = new Map<number, number>()
  let offset = 0
  let delta = 0
  let startIndex = 0
  for (const [index, hunk] of patch.hunks.entries()) {
    const headerLine = headers[index]
    if (headerLine === undefined) break
    let oldLine = hunk.oldStart + offset
    if (hunk.oldLines > 0) {
      const start = starts[startIndex++]
      // An origin is optional, but it must never point to a guessed line.
      if (start === undefined) return { source, result, lines: [], survivingLine: () => undefined }
      oldLine = start
    }
    offset = oldLine - hunk.oldStart
    let newLine = oldLine + delta
    for (const [rowIndex, row] of hunk.lines.entries()) {
      const patchLine = headerLine + rowIndex + 1
      if (row.startsWith('\\')) continue
      const added = row.startsWith('+')
      const removed = row.startsWith('-')
      if (added) inserted.set(oldLine, (inserted.get(oldLine) ?? 0) + 1)
      if (removed) deleted.add(oldLine)
      rows.push({
        patchLine,
        oldLine: added ? null : oldLine++,
        newLine: removed ? null : newLine++,
      })
    }
    delta += hunk.newLines - hunk.oldLines
  }

  const survivors = new Map<number, number>()
  let current = 0
  const count = source.split('\n').length
  for (let line = 1; line <= count; line++) {
    current += inserted.get(line) ?? 0
    if (!deleted.has(line)) survivors.set(line, ++current)
  }
  return { source, result, lines: rows, survivingLine: (line: number) => survivors.get(line) }
}

export async function buildPatchView(
  path: string,
  readBase: ReadFile,
  readHead: ReadFile,
  signal: AbortSignal,
  oldPath = path,
): Promise<PatchViewResult> {
  const baseText = readBase(oldPath)
  const headText = readHead(path)
  const basePatch = parseSourcePatch(baseText)
  const headPatch = parseSourcePatch(headText)
  const patch = headPatch ?? basePatch
  if (!patch) throw new Error('The patch is missing on both sides of the changeset')
  const target = sourcePath(patch.newFileName) ?? sourcePath(patch.oldFileName)
  if (!target) throw new Error('The patch does not name a source file')

  const downloads = new Map<string, Promise<string | null>>()
  const get = (url: string) => {
    let result = downloads.get(url)
    if (!result) {
      result = (async () => {
        const response = await fetch(url, {
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        })
        if (response.status === 404) return null
        if (!response.ok) throw new Error(`Upstream source request failed (${response.status})`)
        const size = Number(response.headers.get('content-length'))
        if (size > MAX_BYTES * 2) throw new Error('Upstream source is too large for Patch View')
        const content = await response.text()
        return url.endsWith('?format=TEXT')
          ? patchText(Buffer.from(content, 'base64'))
          : patchText(Buffer.from(content))
      })()
      downloads.set(url, result)
    }
    return result
  }

  async function readSource(
    read: ReadFile,
    patchPath: string,
    side: StructuredPatch | undefined,
    text: string | null,
  ) {
    const source = sourcePath((side ?? patch)?.oldFileName)
    let original = ''
    if (source) {
      const deps = read('DEPS') ?? ''
      const pin =
        /['"]chromium_sha['"]\s*:\s*['"]([a-f\d]{40})['"]/.exec(deps)?.[1] ??
        /['"]chromium_version['"]\s*:\s*['"]([\d.]+)['"]/.exec(deps)?.[1]
      const directory = patchPath.split('/')[0] ?? ''
      const dep = Object.hasOwn(dependencies, directory) ? dependencies[directory] : undefined
      const encoded = source.split('/').map(encodeURIComponent).join('/')
      let contents: string | null
      if (dep) {
        if (!pin) throw new Error('Could not determine the upstream Chromium revision')
        const pins = await get(`${chromium}/${pin}/DEPS`)
        const rev = new RegExp(
          `['"]${dep[0]}['"]\\s*:\\s*(?:\\{\\s*['"]url['"]\\s*:\\s*)?(?:[^\\n]*@)?['"+\\s]*([a-f0-9]{40})['"]`,
        ).exec(pins ?? '')?.[1]
        if (!rev) throw new Error(`Could not determine the ${dep[0]} pin`)
        contents = await get(`${dep[1]}/+/${rev}/${encoded}?format=TEXT`)
      } else if (pin && /^(?:auto)?patches\//.test(patchPath)) {
        contents = await get(`${chromium}/${pin}/${encoded}`)
      } else {
        contents = read(source)
      }
      if (contents === null && side) throw new Error('The upstream source file is unavailable')
      original = contents ?? ''
    }
    if (patchPath.startsWith('patches/')) {
      original = apply(original, parseSourcePatch(read(`auto${patchPath}`)))
    }
    return applyWithOrigins(original, text, side)
  }

  const [base, head] = await Promise.all([
    readSource(readBase, oldPath, basePatch, baseText),
    readSource(readHead, path, headPatch, headText),
  ])
  const diff = createTwoFilesPatch('source', 'source', base.result, head.result, '', '', {
    context: 3,
    timeout: 3000,
  })
  if (diff === undefined) throw new Error('The patched source diff took too long')
  const file = parseDiff(`diff --git a/source b/source\n${diff}`)[0]
  const headLines = head.result ? head.result.replace(/\n$/, '').split('\n') : []
  if (!file) throw new Error('Could not read the patched source diff')
  file.path = target
  file.newLineCount = headLines.length
  for (const hunk of file.hunks) {
    hunk.path = target
    hunk.id = `patch-preview-${hunk.id}`
  }
  const origins: PatchLineOrigin[] = []
  for (const patchSide of ['old', 'new'] as const) {
    const otherSide = patchSide === 'old' ? 'new' : 'old'
    const [own, other] = patchSide === 'old' ? [base, head] : [head, base]
    for (const { patchLine, oldLine, newLine } of own.lines) {
      if (newLine !== null) {
        origins.push({ patchSide, patchLine, sourceSide: patchSide, sourceLine: newLine })
      } else if (oldLine !== null && own.source === other.source) {
        const sourceLine = other.survivingLine(oldLine)
        if (sourceLine !== undefined)
          origins.push({ patchSide, patchLine, sourceSide: otherSide, sourceLine })
      }
    }
  }
  return { file, headLines, origins }
}
