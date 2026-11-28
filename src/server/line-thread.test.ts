import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ReviewThread } from '../shared/review.js'
import { DiffoDb } from './db.js'
import { DeliveryQueue } from './delivery.js'
import { createApp } from './index.js'
import { buildThreadPrompt, captureLines } from './prompt.js'
import { ReviewStore } from './review.js'
import { ChangesetStore } from './store.js'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn()
})

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

/** A repo whose change touches app.ts; lib/util.ts is code outside it. */
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'diffo-line-thread-'))
  cleanups.push(() => rmSync(root, { recursive: true, force: true }))
  git(root, 'init', '-b', 'main')
  git(root, 'config', 'user.email', 'test@example.com')
  git(root, 'config', 'user.name', 'Test')
  git(root, 'config', 'commit.gpgsign', 'false')
  mkdirSync(join(root, 'lib'))
  writeFileSync(join(root, 'app.ts'), 'const a = 1\n')
  writeFileSync(
    join(root, 'lib/util.ts'),
    [
      '// helpers',
      '',
      'export function pad(s: string) {',
      "  return ' ' + s",
      '}',
      '',
      'export const x = 1',
    ].join('\n'),
  )
  git(root, 'add', '-A')
  git(root, 'commit', '-m', 'seed')
  writeFileSync(join(root, 'app.ts'), "const a = ' ' + 'b'\n")
  const dbDir = `${root}-db`
  cleanups.push(() => rmSync(dbDir, { recursive: true, force: true }))
  const store = new ChangesetStore(root, { kind: 'working-tree' })
  const review = new ReviewStore(root, new DiffoDb(join(dbDir, 'diffo.db')), {
    kind: 'working-tree',
  })
  const app = createApp(
    { root, spec: { kind: 'working-tree' }, clientDir: '/nope' },
    store,
    review,
    new DeliveryQueue(),
  )
  return { app, review, root }
}

const post = (app: ReturnType<typeof setup>['app'], body: unknown) =>
  app.request('/api/review/threads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('a comment on code outside the change', () => {
  it('anchors to the line and freezes the lines around it', async () => {
    const { app, review } = setup()
    const res = await post(app, {
      anchor: { kind: 'line', path: 'lib/util.ts', line: 3, endLine: 5 },
      text: 'reuse pad() instead of concatenating in app.ts',
    })
    expect(res.status).toBe(200)
    const thread = (await res.json()) as ReviewThread
    expect(thread.anchor).toEqual({ kind: 'line', path: 'lib/util.ts', line: 3, endLine: 5 })
    expect(thread.anchored?.text).toBe(
      [' export function pad(s: string) {', "   return ' ' + s", ' }'].join('\n'),
    )
    expect(thread.codeContext?.split('\n')).toHaveLength(7)
    // It lives with the review, and reads with the notes on the changeset.
    expect(review.get().threads).toHaveLength(1)
  })

  it('tells the agent where it is, what it says, and that it is outside the change', async () => {
    const { app, review } = setup()
    await post(app, { anchor: { kind: 'line', path: 'lib/util.ts', line: 3 }, text: 'use this' })
    const thread = review.get().threads[0]!
    const prompt = buildThreadPrompt(thread, { repo: { name: 'r', branch: 'main' } as never })
    expect(prompt).toContain('lib/util.ts:3 (outside the change)')
    expect(prompt).toContain('export function pad')
    expect(prompt).toContain('code the change does not touch')
    expect(prompt).toContain('The commented code (`>` marks the commented lines):')
  })

  it('refuses ignored, symlinked and binary files, and spellings the explorer never uses', async () => {
    const { app, root } = setup()
    writeFileSync(join(root, '.gitignore'), '.env\n')
    writeFileSync(join(root, '.env'), 'SECRET=hunter2\n')
    writeFileSync(join(root, 'bin.dat'), Buffer.from([0x61, 0x00, 0x62, 0x0a]))
    writeFileSync(join(root, 'empty.ts'), '')
    symlinkSync('/etc/hosts', join(root, 'hosts'))
    for (const path of [
      '.env',
      '.git/config',
      'bin.dat',
      'empty.ts',
      'hosts',
      './lib/util.ts',
      'lib//util.ts',
    ]) {
      const res = await post(app, { anchor: { kind: 'line', path, line: 1 }, text: 'x' })
      expect(res.status, path).toBe(400)
    }
  })

  it('stops a range at the last line and reads CRLF files as lines', async () => {
    const { app, root } = setup()
    writeFileSync(join(root, 'win.ts'), 'a\r\nb\r\nc\r\n')
    const res = await post(app, {
      anchor: { kind: 'line', path: 'win.ts', line: 2, endLine: 99 },
      text: 'x',
    })
    const thread = (await res.json()) as ReviewThread
    expect(thread.anchor).toEqual({ kind: 'line', path: 'win.ts', line: 2, endLine: 3 })
    expect(thread.anchored?.text).toBe(' b\n c')
  })

  it('refuses a line past the end, a path that climbs out, and a public comment', async () => {
    const { app } = setup()
    for (const anchor of [
      { kind: 'line', path: 'lib/util.ts', line: 99 },
      { kind: 'line', path: '../etc/passwd', line: 1 },
      { kind: 'line', path: '/etc/passwd', line: 1 },
      { kind: 'line', path: 'lib/util.ts', line: 0 },
      { kind: 'line', path: 'nope.ts', line: 1 },
    ]) {
      expect((await post(app, { anchor, text: 'x' })).status).toBe(400)
    }
    const pub = await post(app, {
      anchor: { kind: 'line', path: 'lib/util.ts', line: 3 },
      text: 'x',
      audience: 'pr',
    })
    expect(pub.status).toBe(400)
  })
})

describe('captureLines', () => {
  it('keeps the commented lines and up to three around them', () => {
    const src = 'a\nb\nc\nd\ne\nf\ng\nh\n'
    expect(captureLines(src, { kind: 'line', path: 'x', line: 5 })).toEqual({
      codeContext: [' b', ' c', ' d', ' e', ' f', ' g', ' h'].join('\n'),
      anchored: { start: 3, end: 3, text: ' e' },
    })
    expect(captureLines(src, { kind: 'line', path: 'x', line: 9 })).toBeNull()
  })
})
