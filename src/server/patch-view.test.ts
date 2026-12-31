import { describe, expect, it } from 'vitest'
import { buildPatchView } from './patch-view.js'

const signal = new AbortController().signal
const patch = (value: string) =>
  `--- a/config.txt\n+++ b/config.txt\n@@ -1 +1 @@\n-old\n+${value}\n`

describe('Patch View source reconstruction', () => {
  it('compares the source after each patch, without displaying the patch syntax', async () => {
    const read = (value: string) => (path: string) => {
      if (path === 'config.patch') return patch(value)
      return path === 'config.txt' ? 'old\nshared context\n' : null
    }
    const result = await buildPatchView('config.patch', read('before'), read('after'), signal)
    expect(result.file.path).toBe('config.txt')
    expect(result.file.hunks[0]?.lines.map(({ kind, text }) => [kind, text])).toEqual([
      ['del', 'before'],
      ['add', 'after'],
      ['context', 'shared context'],
    ])
  })

  it('uses empty source for a patch which creates an upstream file', async () => {
    const read = (value: string) => (path: string) =>
      path === 'new.patch'
        ? `diff --git a/new.txt b/new.txt\nnew file mode 100644\n--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1 @@\n+${value}\n`
        : null
    const result = await buildPatchView('new.patch', read('before'), read('after'), signal)
    expect(result.headLines).toEqual(['after'])
    expect(result.file.hunks[0]?.lines.map(({ text }) => text)).toEqual(['before', 'after'])
  })

  it('maps shifted hunks and anchors removals in a newly added patch to the old source', async () => {
    const read = (path: string) => (path === 'config.txt' ? 'prefix\nold\n' : null)
    const result = await buildPatchView(
      'config.patch',
      read,
      (path) => (path === 'config.patch' ? patch('after') : read(path)),
      signal,
    )
    expect(result.origins).toEqual([
      { patchSide: 'new', patchLine: 4, sourceSide: 'old', sourceLine: 2 },
      { patchSide: 'new', patchLine: 5, sourceSide: 'new', sourceLine: 2 },
    ])
  })

  it('does not substitute an empty file when a patch needs unavailable upstream source', async () => {
    const read = (path: string) => (path === 'config.patch' ? patch('after') : null)
    await expect(buildPatchView('config.patch', read, read, signal)).rejects.toThrow(
      'upstream source file is unavailable',
    )
  })
})
