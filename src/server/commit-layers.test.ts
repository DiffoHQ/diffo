import { execFileSync } from 'node:child_process'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChangesetSpec } from '../shared/types.js'
import { createCommitReconciler } from './commitReconcile.js'
import { commitMessagesOf, followCommitLine, listCommitMessages } from './commits.js'
import { DiffoDb } from './db.js'
import { DeliveryQueue } from './delivery.js'
import { listCommitShasAsync } from './git.js'
import { createApp, startServer } from './index.js'
import { buildCommitLayersPrompt } from './prompt.js'
import { parseReview, ReviewStore } from './review.js'
import { ChangesetStore } from './store.js'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const fn of cleanups.splice(0)) await fn()
})

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

const SPEC: ChangesetSpec = { kind: 'branch', base: 'main' }

function featureRepo(): { root: string; first: string; second: string } {
  const root = mkdtempSync(join(tmpdir(), 'diffo-commit-layers-'))
  cleanups.push(() => rmSync(root, { recursive: true, force: true }))
  git(root, 'init', '-b', 'main')
  git(root, 'config', 'user.email', 'test@example.com')
  git(root, 'config', 'user.name', 'Test')
  git(root, 'config', 'commit.gpgsign', 'false')
  writeFileSync(join(root, 'seed.ts'), 'export const seed = 1\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-m', 'seed')
  git(root, 'checkout', '-b', 'feature')
  writeFileSync(join(root, 'parse.ts'), 'export const parse = 1\n')
  writeFileSync(join(root, 'parse.test.ts'), 'parse()\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-m', 'Parse the date')
  const first = git(root, 'rev-parse', 'HEAD').trim()
  writeFileSync(join(root, 'weekday.ts'), 'export const weekday = 1\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-m', 'Resolve weekdays')
  const second = git(root, 'rev-parse', 'HEAD').trim()
  return { root, first, second }
}

function setup() {
  const repo = featureRepo()
  const dbDir = `${repo.root}-db`
  cleanups.push(() => rmSync(dbDir, { recursive: true, force: true }))
  const db = new DiffoDb(join(dbDir, 'diffo.db'))
  const store = new ChangesetStore(repo.root, SPEC)
  const review = new ReviewStore(repo.root, db, SPEC)
  const queue = new DeliveryQueue()
  const app = createApp({ root: repo.root, spec: SPEC, clientDir: '/nope' }, store, review, queue)
  return { ...repo, store, review, queue, app }
}

async function post(app: ReturnType<typeof setup>['app'], body: unknown) {
  return app.request('/api/review/layers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('POST /api/review/layers with commits', () => {
  it('stores each commit its own layers, checked against that commit, and leaves the steps alone', async () => {
    const { app, review, first, second } = setup()
    const res = await post(app, {
      commits: [
        {
          sha: first,
          layers: [
            { title: 'Parser', files: ['parse.ts'] },
            { title: 'Its test', kind: 'background', files: ['parse.test.ts'] },
          ],
        },
        { sha: second, layers: [{ title: 'Weekdays', files: ['weekday.ts'] }] },
      ],
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      commits: { sha: string; layers: number; uncovered: unknown[] }[]
    }
    expect(body.commits).toEqual([
      { sha: first, layers: 2, uncovered: [] },
      { sha: second, layers: 1, uncovered: [] },
    ])
    const state = review.get()
    expect(state.layers).toBeUndefined()
    expect(state.commitLayers?.[first]?.items.map((l) => l.title)).toEqual(['Parser', 'Its test'])
    expect(state.commitLayers?.[first]?.message).toEqual({ subject: 'Parse the date' })
    expect(state.commitLayers?.[second]?.items.map((l) => l.title)).toEqual(['Weekdays'])
  })

  it('replaces only the commits a post names, and keeps ids for matching titles', async () => {
    const { app, review, first, second } = setup()
    await post(app, {
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
        { sha: second, layers: [{ title: 'Weekdays', files: ['weekday.ts'] }] },
      ],
    })
    const before = review.get().commitLayers!
    await post(app, {
      commits: [
        {
          sha: first,
          layers: [
            { title: 'Parser', files: ['parse.ts'] },
            { title: 'Test', files: ['parse.test.ts'] },
          ],
        },
      ],
    })
    const after = review.get().commitLayers!
    expect(after[second]).toEqual(before[second])
    expect(after[first]?.items[0]?.id).toBe(before[first]?.items[0]?.id)
    expect(after[first]?.items.map((l) => l.title)).toEqual(['Parser', 'Test'])
  })

  it('reports the lines a commit leaves in no layer, against that commit alone', async () => {
    const { app, first } = setup()
    const res = await post(app, {
      commits: [{ sha: first, layers: [{ title: 'Parser', files: ['parse.ts'] }] }],
    })
    const body = (await res.json()) as { commits: { uncovered: { path: string }[] }[] }
    expect(body.commits[0]?.uncovered.map((u) => u.path)).toEqual(['parse.test.ts'])
  })

  it('refuses a commit that is not on the branch, and a line two layers of one commit claim', async () => {
    const { app, review, root, first } = setup()
    const seed = git(root, 'rev-parse', 'main').trim()
    const outside = await post(app, {
      commits: [{ sha: seed, layers: [{ title: 'Seed', files: ['seed.ts'] }] }],
    })
    expect(outside.status).toBe(400)
    expect(((await outside.json()) as { error: string }).error).toMatch(/not one of this changeset/)
    const twice = await post(app, {
      commits: [
        {
          sha: first,
          layers: [
            { title: 'A', files: ['parse.ts'] },
            { title: 'B', files: ['parse.ts'] },
          ],
        },
      ],
    })
    expect(twice.status).toBe(400)
    expect(review.get().commitLayers).toBeUndefined()
  })

  it('refuses a layer file that is not in that commit’s diff', async () => {
    const { app, review, first } = setup()
    const res = await post(app, {
      commits: [{ sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'weekday.ts'] }] }],
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toMatch(
      /not in this commit's diff: weekday\.ts/,
    )
    expect(review.get().commitLayers).toBeUndefined()
  })

  it('leaves the reviewer’s ask standing when a post holds only commits, and says so', async () => {
    const { app, queue, first } = setup()
    await app.request('/api/review/layers/request', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ note: 'by risk' }),
    })
    await (await app.request('/api/agent/poll', { headers: { 'x-diffo-agent': 'cli' } })).text()
    const res = await post(app, {
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
      ],
    })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { note?: string }).note).toMatch(/post the steps too/)
    expect(queue.peekLayersAsk()).toMatchObject({ note: 'by risk' })
    expect(queue.layersRequest()).toBe('outlining')
  })

  it('leaves the open’s parked ask for the next poll when a post holds only commits', async () => {
    const { app, queue, first } = setup()
    await app.request('/api/review/layers/request', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ atOpen: true }),
    })
    expect(queue.layersRequest()).toBe('queued')
    await post(app, {
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
      ],
    })
    expect(queue.layersRequest()).toBe('queued')
    const res = await app.request('/api/agent/poll', { headers: { 'x-diffo-agent': 'cli' } })
    const payload = JSON.parse((await res.text()).trim()) as { kind: string; prompt: string }
    expect(payload.kind).toBe('layers')
    expect(payload.prompt).toContain('just opened')
  })

  it('keeps the steps layers when commits arrive next to them', async () => {
    const { app, review, first } = setup()
    const res = await post(app, {
      items: [{ title: 'All of it', files: ['parse.ts', 'parse.test.ts', 'weekday.ts'] }],
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
      ],
    })
    expect(res.status).toBe(200)
    expect(review.get().layers?.items.map((l) => l.title)).toEqual(['All of it'])
    expect(review.get().commitLayers?.[first]?.items).toHaveLength(1)
  })
})

describe('ReviewStore.reconcileCommitLayers', () => {
  it('carries a commit’s layers across an amend that keeps the message, and keeps a reworded one’s aside', async () => {
    const { review, root, second } = setup()
    review.setCommitLayers([
      {
        sha: second,
        items: [{ title: 'Weekdays', files: ['weekday.ts'] }],
        message: { subject: 'Resolve weekdays' },
      },
    ])
    writeFileSync(join(root, 'weekday.ts'), 'export const weekday = 2\n')
    git(root, 'commit', '-a', '--amend', '--no-edit')
    const amended = git(root, 'rev-parse', 'HEAD').trim()
    review.reconcileCommitLayers(await listCommitMessages(root, SPEC))
    expect(Object.keys(review.get().commitLayers ?? {})).toEqual([amended])

    git(root, 'commit', '--amend', '-m', 'Resolve every weekday')
    review.reconcileCommitLayers(await listCommitMessages(root, SPEC))
    expect(Object.keys(review.get().commitLayers ?? {})).toEqual([amended])
  })

  it('keeps the layers of a commit a reset took off the branch, and gives them back when it is made again', async () => {
    const { review, root, second } = setup()
    review.setCommitLayers([
      {
        sha: second,
        items: [{ title: 'Weekdays', files: ['weekday.ts'] }],
        message: { subject: 'Resolve weekdays' },
      },
    ])
    git(root, 'reset', '--soft', 'HEAD~1')
    review.reconcileCommitLayers(await listCommitMessages(root, SPEC), true)
    expect(Object.keys(review.get().commitLayers ?? {})).toEqual([second])

    writeFileSync(join(root, 'weekday.ts'), 'export const weekday = 3\n')
    git(root, 'add', '-A')
    git(root, 'commit', '-m', 'Resolve weekdays')
    const again = git(root, 'rev-parse', 'HEAD').trim()
    review.reconcileCommitLayers(await listCommitMessages(root, SPEC), true)
    expect(Object.keys(review.get().commitLayers ?? {})).toEqual([again])
  })

  it('drops the uncommitted edits’ layers once the head moves, and only then', async () => {
    const { review, root } = setup()
    review.setCommitLayers([
      { sha: 'uncommitted', items: [{ title: 'Edits', files: ['seed.ts'] }] },
    ])
    const listed = await listCommitMessages(root, SPEC)
    review.reconcileCommitLayers(listed)
    expect(Object.keys(review.get().commitLayers ?? {})).toEqual(['uncommitted'])
    review.reconcileCommitLayers(listed, true)
    expect(review.get().commitLayers).toBeUndefined()
  })
})

describe('ReviewStore.reconcileCommitLayers with a shared message', () => {
  it('does not move layers when two commits have the same message', async () => {
    const { review, root, second } = setup()
    review.setCommitLayers([
      {
        sha: second,
        items: [{ title: 'Weekdays', files: ['weekday.ts'] }],
        message: { subject: 'wip' },
      },
    ])
    git(root, 'commit', '--amend', '-m', 'wip')
    writeFileSync(join(root, 'later.ts'), 'export const later = 1\n')
    git(root, 'add', '-A')
    git(root, 'commit', '-m', 'wip')
    review.reconcileCommitLayers(await listCommitMessages(root, SPEC))
    expect(Object.keys(review.get().commitLayers ?? {})).toEqual([second])
  })
})

describe('parseReview with commit layers', () => {
  it('drops an entry whose key is not a full sha', () => {
    const layer = {
      items: [{ id: 'l', title: 'A', files: ['a.ts'] }],
      postedAt: '2026-12-01T00:00:00Z',
    }
    const parsed = parseReview(
      JSON.stringify({
        threads: [],
        commitLayers: { abc: layer, ['c'.repeat(40)]: layer, uncommitted: layer },
      }),
    )
    expect(Object.keys(parsed?.commitLayers ?? {})).toEqual(['c'.repeat(40), 'uncommitted'])
  })
})

const poll = async (app: ReturnType<typeof setup>['app']) => {
  const res = await app.request('/api/agent/poll', { headers: { 'x-diffo-agent': 'cli' } })
  return JSON.parse((await res.text()).trim()) as { kind: string; prompt: string }
}

const layerCommit = (app: ReturnType<typeof setup>['app'], sha: string) =>
  app.request('/api/review/layers/commit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sha }),
  })

describe('layering one commit', () => {
  it('leaves the commits out of the steps ask', async () => {
    const { app, first, second } = setup()
    await app.request('/api/review/layers/request', { method: 'POST' })
    const payload = await poll(app)
    expect(payload.kind).toBe('layers')
    expect(payload.prompt).not.toContain(first)
    expect(payload.prompt).not.toContain(second)
    expect(payload.prompt).not.toContain('"commits"')
  })

  it('asks for one commit, with that commit’s own diff', async () => {
    const { app, queue, first } = setup()
    const res = await layerCommit(app, first)
    expect(res.status).toBe(200)
    expect(queue.layersRequest()).toBeNull()
    expect(queue.commitLayersRequest()).toEqual({ shas: [first], request: 'queued' })
    const payload = await poll(app)
    expect(payload.kind).toBe('layers')
    expect(payload.prompt).toContain(`${first}  Parse the date`)
    expect(payload.prompt).toContain('parse.test.ts')
    expect(payload.prompt).not.toContain('weekday.ts')
    expect(payload.prompt).toContain(`"sha": "${first}"`)
    expect(queue.commitLayersRequest()).toEqual({ shas: [first], request: 'outlining' })
  })

  it('is answered by a post of that commit, and not by a draft or another commit', async () => {
    const { app, queue, review, first, second } = setup()
    await layerCommit(app, first)
    await poll(app)
    const other = await post(app, {
      commits: [{ sha: second, layers: [{ title: 'Days', files: ['weekday.ts'] }] }],
    })
    expect(await other.json()).toMatchObject({
      commitsOwed: [first],
      note: expect.stringContaining(first.slice(0, 7)),
    })
    expect(queue.commitLayersRequest()).toEqual({ shas: [first], request: 'outlining' })
    await post(app, {
      draft: true,
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
      ],
    })
    expect(queue.commitLayersRequest()).toEqual({ shas: [first], request: 'outlining' })
    await post(app, {
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
      ],
    })
    expect(queue.commitLayersRequest()).toBeNull()
    expect(queue.peekLayersAsk()).toBeNull()
    expect(review.get().commitLayers?.[first]?.items.map((l) => l.title)).toEqual(['Parser'])
  })

  it('is not answered by a post of the steps, which keeps their note', async () => {
    const { app, queue, review, first } = setup()
    await layerCommit(app, first)
    await poll(app)
    const res = await post(app, {
      items: [{ title: 'All of it', files: ['parse.ts', 'parse.test.ts', 'weekday.ts'] }],
    })
    expect(res.status).toBe(200)
    expect(review.get().layers?.items.map((l) => l.title)).toEqual(['All of it'])
    expect(queue.commitLayersRequest()).toEqual({ shas: [first], request: 'outlining' })
  })

  it('waits while the steps are on their way, and refuses a commit not on the branch', async () => {
    const { app, queue, first } = setup()
    expect((await layerCommit(app, 'abc')).status).toBe(400)
    expect((await layerCommit(app, 'f'.repeat(40))).status).toBe(400)
    await app.request('/api/review/layers/request', { method: 'POST' })
    expect((await layerCommit(app, first)).status).toBe(409)
    await poll(app)
    expect((await layerCommit(app, first)).status).toBe(409)
    expect(queue.commitLayersRequest()).toBeNull()
  })

  it.each([false, true])(
    'refuses the steps ask while a commit ask stands (in the agent’s hands: %s)',
    async (polled) => {
      const { app, queue, first } = setup()
      await layerCommit(app, first)
      if (polled) await poll(app)
      const res = await app.request('/api/review/layers/request', { method: 'POST' })
      expect(res.status).toBe(409)
      expect(queue.commitLayersRequest()).toEqual({
        shas: [first],
        request: polled ? 'outlining' : 'queued',
      })
      expect(queue.layersRequest()).toBeNull()
    },
  )

  it('asks nothing at open while a commit ask stands', async () => {
    const { app, queue, first } = setup()
    await layerCommit(app, first)
    const res = await app.request('/api/review/layers/request', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ atOpen: true }),
    })
    expect(await res.json()).toMatchObject({ asked: false })
    expect(queue.commitLayersRequest()).toEqual({ shas: [first], request: 'queued' })
  })

  it('asks a new session at open for the commit an old session holds', async () => {
    const { app, queue, first } = setup()
    await layerCommit(app, first)
    await poll(app)
    const res = await app.request('/api/review/layers/request', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ atOpen: true }),
    })
    expect(await res.json()).toMatchObject({ asked: true })
    expect(queue.layersAsk()).toEqual({ kind: 'commit', shas: [first] })
    const payload = await poll(app)
    expect(payload.kind).toBe('layers')
    expect(payload.prompt).toContain(`"sha": "${first}"`)
  })

  it('is answered by a post that lands before the poll, and not delivered again', async () => {
    const { app, queue, first } = setup()
    await layerCommit(app, first)
    const res = await post(app, {
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
      ],
    })
    expect(await res.json()).not.toHaveProperty('commitsOwed')
    expect(queue.commitLayersRequest()).toBeNull()
    expect(queue.layersAsk()).toBeNull()
  })

  it.each([false, true])(
    'refuses a second commit ask while one stands (in the agent’s hands: %s)',
    async (polled) => {
      const { app, queue, first, second } = setup()
      await layerCommit(app, first)
      if (polled) await poll(app)
      const res = await layerCommit(app, second)
      expect(res.status).toBe(409)
      expect(queue.commitLayersRequest()?.shas).toEqual([first])
    },
  )

  it('omits the next step when the commit left the branch', async () => {
    const { app, root, first } = setup()
    await layerCommit(app, first)
    git(root, 'reset', '-q', '--hard', 'main')
    const res = await app.request('/api/agent/poll', { headers: { 'x-diffo-agent': 'cli' } })
    const payload = JSON.parse((await res.text()).trim()) as Record<string, unknown>
    expect(payload).not.toHaveProperty('next_step')
  })

  it('ends the ask when the commit left the branch before the poll', async () => {
    const { app, queue, root, first } = setup()
    await layerCommit(app, first)
    git(root, 'reset', '-q', '--hard', 'main')
    const payload = await poll(app)
    expect(payload.prompt).toContain('no longer one of this changeset')
    expect(queue.commitLayersRequest()).toBeNull()
    expect(queue.peekLayersAsk()).toBeNull()
  })

  it('keeps a removed outline from stopping the commit the agent is layering', async () => {
    const { app, queue, first } = setup()
    await layerCommit(app, first)
    await poll(app)
    await app.request('/api/review/layers', { method: 'DELETE' })
    expect(queue.layersStopped()).toBe(false)
    expect(queue.commitLayersRequest()).toEqual({ shas: [first], request: 'outlining' })
  })

  it('points the agent at git diff for the uncommitted files past the cap', () => {
    const prompt = buildCommitLayersPrompt(
      { repo: { name: 'r', branch: 'feature' } as never, changeset: null },
      [
        {
          sha: 'uncommitted',
          subject: '',
          files: Array.from({ length: 301 }, (_, i) => ({
            path: `u${i}.ts`,
            oldPath: null,
            status: 'added' as const,
            kind: 'text' as const,
            staged: false,
            hunks: [],
          })),
        },
      ],
    )
    expect(prompt).toContain('the uncommitted edits')
    expect(prompt).toContain('… and 1 more files; read them with `git diff HEAD`')
  })
})

const layerAll = (app: ReturnType<typeof setup>['app']) =>
  app.request('/api/review/layers/commit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ all: true }),
  })

const fakeCommit = (sha: string, count: number) => ({
  sha,
  subject: `commit ${sha.slice(0, 1)}`,
  files: Array.from({ length: count }, (_, i) => ({
    path: `${sha.slice(0, 1)}${i}.ts`,
    oldPath: null,
    status: 'added' as const,
    kind: 'text' as const,
    staged: false,
    hunks: [],
  })),
})

describe('layering all commits', () => {
  it('asks once for every commit, each with its own diff', async () => {
    const { app, queue, first, second } = setup()
    const res = await layerAll(app)
    expect(res.status).toBe(200)
    expect(queue.commitLayersRequest()).toEqual({ shas: [first, second], request: 'queued' })
    const payload = await poll(app)
    expect(payload.kind).toBe('layers')
    expect(payload.prompt).toContain('layer 2 commits')
    expect(payload.prompt).toContain(`${first}  Parse the date:`)
    expect(payload.prompt).toContain(`${second}  Resolve weekdays:`)
    expect(payload.prompt).toContain('  weekday.ts')
  })

  it('skips the commits that already have layers', async () => {
    const { app, queue, first, second } = setup()
    await post(app, {
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
      ],
    })
    await layerAll(app)
    expect(queue.commitLayersRequest()?.shas).toEqual([second])
  })

  it('asks again for the commits a stalled ask owed, still on the branch', async () => {
    const { app, queue, root, first, second } = setup()
    const again = (shas: unknown) =>
      app.request('/api/review/layers/commit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ shas }),
      })
    expect((await again(['nope'])).status).toBe(400)
    expect((await again([])).status).toBe(400)
    const gone = 'f'.repeat(40)
    expect((await again([second, gone])).status).toBe(200)
    expect(queue.commitLayersRequest()?.shas).toEqual([second])
    queue.takeLayersAsk()
    queue.dropLayers()
    git(root, 'reset', '-q', '--hard', first)
    const none = await again([second])
    expect(none.status).toBe(400)
    expect(await none.json()).toEqual({
      error: "none of these commits is still one of this changeset's commits without layers",
    })
  })

  it('does not ask again for a commit that has its layers by now', async () => {
    const { app, queue, first, second } = setup()
    await post(app, {
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
      ],
    })
    const again = (shas: string[]) =>
      app.request('/api/review/layers/commit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ shas }),
      })
    expect((await again([first])).status).toBe(400)
    expect((await again([first, second])).status).toBe(200)
    expect(queue.commitLayersRequest()?.shas).toEqual([second])
  })

  it('leaves out a commit with no files', async () => {
    const { app, queue, root, first, second } = setup()
    git(root, 'commit', '-q', '--allow-empty', '-m', 'Nothing')
    await layerAll(app)
    expect(queue.commitLayersRequest()?.shas).toEqual([first, second])
  })

  it('refuses when every commit has its layers', async () => {
    const { app, queue, first, second } = setup()
    await post(app, {
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
        { sha: second, layers: [{ title: 'Weekdays', files: ['weekday.ts'] }] },
      ],
    })
    expect((await layerAll(app)).status).toBe(400)
    expect(queue.commitLayersRequest()).toBeNull()
  })

  it('is refused while the steps ask stands, and refuses the steps and other commit asks', async () => {
    const steps = setup()
    await steps.app.request('/api/review/layers/request', { method: 'POST' })
    expect((await layerAll(steps.app)).status).toBe(409)
    expect(steps.queue.commitLayersRequest()).toBeNull()

    const { app, queue, first } = setup()
    await layerAll(app)
    await poll(app)
    expect((await app.request('/api/review/layers/request', { method: 'POST' })).status).toBe(409)
    expect((await layerCommit(app, first)).status).toBe(409)
    expect((await layerAll(app)).status).toBe(409)
    expect(queue.layersRequest()).toBeNull()
    expect(queue.commitLayersRequest()?.request).toBe('outlining')
  })

  it('keeps the ask on the commits a post left out, and ends it once they are posted', async () => {
    const { app, queue, first, second } = setup()
    await layerAll(app)
    await poll(app)
    const partial = await post(app, {
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
      ],
    })
    expect(await partial.json()).toMatchObject({
      commitsOwed: [second],
      note: expect.stringContaining(second.slice(0, 7)),
    })
    expect(queue.commitLayersRequest()).toEqual({ shas: [second], request: 'outlining' })
    const rest = await post(app, {
      commits: [{ sha: second, layers: [{ title: 'Weekdays', files: ['weekday.ts'] }] }],
    })
    expect(await rest.json()).not.toHaveProperty('commitsOwed')
    expect(queue.commitLayersRequest()).toBeNull()
  })

  it('keeps the whole ask standing after a draft that covers every commit', async () => {
    const { app, queue, first, second } = setup()
    await layerAll(app)
    await poll(app)
    const res = await post(app, {
      draft: true,
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
        { sha: second, layers: [{ title: 'Weekdays', files: ['weekday.ts'] }] },
      ],
    })
    expect(await res.json()).not.toHaveProperty('commitsOwed')
    expect(queue.commitLayersRequest()).toEqual({ shas: [first, second], request: 'outlining' })
  })

  it('leaves out an asked commit that left the branch before the poll', async () => {
    const { app, queue, root, first, second } = setup()
    await layerAll(app)
    git(root, 'reset', '-q', '--hard', first)
    const payload = await poll(app)
    expect(payload.prompt).toContain(first)
    expect(payload.prompt).not.toContain(second)
    expect(queue.commitLayersRequest()).toEqual({ shas: [first], request: 'outlining' })
  })

  it('keeps an asked commit that git could not read at the poll', async () => {
    const { app, queue, root, first, second } = setup()
    await layerAll(app)
    renameSync(join(root, '.git'), join(root, '.git-off'))
    let payload: Awaited<ReturnType<typeof poll>>
    try {
      payload = await poll(app)
    } finally {
      renameSync(join(root, '.git-off'), join(root, '.git'))
    }
    expect(payload.prompt).toContain(`read it with \`git show ${second}\``)
    expect(queue.commitLayersRequest()).toEqual({ shas: [first, second], request: 'outlining' })
  })

  it('ends the ask when two posts at once cover its commits between them', async () => {
    const { app, queue, first, second } = setup()
    await layerAll(app)
    await poll(app)
    const [a, b] = await Promise.all([
      post(app, {
        commits: [
          { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
        ],
      }),
      post(app, {
        commits: [{ sha: second, layers: [{ title: 'Weekdays', files: ['weekday.ts'] }] }],
      }),
    ])
    const acks = [await a.json(), await b.json()] as { commitsOwed?: string[] }[]
    expect(acks.filter((ack) => ack.commitsOwed !== undefined)).toHaveLength(1)
    expect(queue.commitLayersRequest()).toBeNull()
    expect(queue.peekLayersAsk()).toBeNull()
  })

  it('narrows the ask a parallel post already narrowed', async () => {
    const { app, queue, root, first, second } = setup()
    writeFileSync(join(root, 'format.ts'), 'export const format = 1\n')
    git(root, 'add', '-A')
    git(root, 'commit', '-qm', 'Format')
    const third = git(root, 'rev-parse', 'HEAD').trim()
    await layerAll(app)
    await poll(app)
    await Promise.all([
      post(app, {
        commits: [
          { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
        ],
      }),
      post(app, {
        commits: [{ sha: second, layers: [{ title: 'Weekdays', files: ['weekday.ts'] }] }],
      }),
    ])
    expect(queue.commitLayersRequest()).toEqual({ shas: [third], request: 'outlining' })
  })

  it('tells a post that answers none of the asked commits which ones are owed', async () => {
    const { app, queue, first, second } = setup()
    const parser = {
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
      ],
    }
    await post(app, parser)
    await layerAll(app)
    await poll(app)
    expect(await (await post(app, parser)).json()).toMatchObject({ commitsOwed: [second] })
    expect(queue.commitLayersRequest()).toEqual({ shas: [second], request: 'outlining' })
  })

  it('owes the newer ask’s commits when its own ask was replaced while it read the branch', async () => {
    const { app, queue, first, second } = setup()
    await layerAll(app)
    await poll(app)
    const peek = queue.peekLayersAsk.bind(queue)
    let swapped = false
    vi.spyOn(queue, 'peekLayersAsk').mockImplementation(() => {
      const ask = peek()
      if (!swapped) {
        swapped = true
        queue.takeLayersAsk()
        queue.layersPosted()
        queue.enqueueLayers({ kind: 'commit', shas: [second] })
        queue.confirm(queue.take()!, [])
      }
      return ask
    })
    const res = await post(app, {
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
      ],
    })
    expect(swapped).toBe(true)
    expect(await res.json()).toMatchObject({ commitsOwed: [second] })
    expect(queue.commitLayersRequest()).toEqual({ shas: [second], request: 'outlining' })
    expect(queue.peekLayersAsk()).toEqual({ kind: 'commit', shas: [second] })
  })

  it('does not owe an asked commit that left the branch after the poll', async () => {
    const { app, queue, root, first } = setup()
    await layerAll(app)
    await poll(app)
    git(root, 'reset', '-q', '--hard', first)
    const res = await post(app, {
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
      ],
    })
    expect(await res.json()).not.toHaveProperty('commitsOwed')
    expect(queue.commitLayersRequest()).toBeNull()
  })

  it('ends the ask when every asked commit left the branch before the poll', async () => {
    const { app, queue, root } = setup()
    await layerAll(app)
    git(root, 'reset', '-q', '--hard', 'main')
    const res = await app.request('/api/agent/poll', { headers: { 'x-diffo-agent': 'cli' } })
    const payload = JSON.parse((await res.text()).trim()) as Record<string, unknown>
    expect(payload.prompt).toContain('none of them is still one of this changeset')
    expect(payload).not.toHaveProperty('next_step')
    expect(queue.commitLayersRequest()).toBeNull()
  })

  it('caps the file list in all, and still names each commit past the cap', () => {
    const ctx = { repo: { name: 'r', branch: 'feature' } as never, changeset: null }
    const full = buildCommitLayersPrompt(ctx, [
      fakeCommit('a'.repeat(40), 300),
      fakeCommit('b'.repeat(40), 5),
    ])
    expect(full).toContain('  a299.ts')
    expect(full).not.toContain('  b0.ts')
    expect(full).toContain(
      `${'b'.repeat(40)}  commit b:\n  read it with \`git show ${'b'.repeat(40)}\``,
    )
    const split = buildCommitLayersPrompt(ctx, [
      fakeCommit('a'.repeat(40), 200),
      fakeCommit('b'.repeat(40), 200),
    ])
    expect(split).toContain('  b99.ts')
    expect(split).not.toContain('  b100.ts')
    expect(split).toContain(`… and 100 more files; read them with \`git show ${'b'.repeat(40)}\``)
  })
})

describe('a post with only commits', () => {
  it('leaves the layers suggestion standing', async () => {
    const { app, review, first } = setup()
    review.suggestLayers('two ideas')
    await post(app, {
      commits: [
        { sha: first, layers: [{ title: 'Parser', files: ['parse.ts', 'parse.test.ts'] }] },
      ],
    })
    expect(review.get().layersSuggested).toEqual({ reason: 'two ideas' })
  })
})

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createServer()
    probe.listen({ port: 0, host: '127.0.0.1' }, () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => resolve(port))
    })
  })
}

describe('the server’s commit reconcile pass', () => {
  it('carries a commit’s layers to the new commit after an amend', async () => {
    const { root, second } = featureRepo()
    const dbDir = `${root}-db`
    cleanups.push(() => rmSync(dbDir, { recursive: true, force: true }))
    process.env.DIFFO_DB = join(dbDir, 'diffo.db')
    cleanups.push(() => {
      delete process.env.DIFFO_DB
    })
    const port = await freePort()
    const started = startServer({
      root,
      port,
      spec: SPEC,
      clientDir: join(root, 'no-client'),
    })
    cleanups.push(async () => {
      started.server.close()
      await started.stopWatching()
    })
    const res = await fetch(`http://127.0.0.1:${port}/api/review/layers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        commits: [{ sha: second, layers: [{ title: 'Weekdays', files: ['weekday.ts'] }] }],
      }),
    })
    expect(res.status).toBe(200)

    writeFileSync(join(root, 'weekday.ts'), 'export const weekday = 2\n')
    git(root, 'commit', '-qa', '--amend', '--no-edit')
    const amended = git(root, 'rev-parse', 'HEAD').trim()
    expect(amended).not.toBe(second)
    await started.store.refresh()

    await vi.waitFor(() => expect(started.review.get().commitLayers?.[amended]).toBeDefined(), {
      timeout: 10_000,
    })
    expect(started.review.get().commitLayers?.[second]).toBeUndefined()
    expect(started.review.get().commitLayers?.[amended]?.items[0]?.title).toBe('Weekdays')
  })
})

describe('the commit reconcile pass with only commit layers', () => {
  it('lists the commits’ messages only when the branch’s shas changed', async () => {
    const { review, root, second } = setup()
    review.setCommitLayers([
      {
        sha: second,
        items: [{ title: 'Weekdays', files: ['weekday.ts'] }],
        message: { subject: 'Resolve weekdays' },
      },
    ])
    let listed = 0
    const reconciler = createCommitReconciler(root, SPEC, review, () => {}, {
      listMessages: async (r, spec) => {
        listed++
        return listCommitMessages(r, spec)
      },
      listShas: listCommitShasAsync,
      messagesOf: commitMessagesOf,
      follow: followCommitLine,
    })
    await reconciler.run()
    await reconciler.run()
    expect(listed).toBe(1)
    writeFileSync(join(root, 'weekday.ts'), 'export const weekday = 2\n')
    git(root, 'commit', '-qa', '--amend', '--no-edit')
    const amended = git(root, 'rev-parse', 'HEAD').trim()
    await reconciler.run()
    expect(listed).toBe(2)
    expect(Object.keys(review.get().commitLayers ?? {})).toEqual([amended])
  })
})
