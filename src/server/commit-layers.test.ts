import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ChangesetSpec } from '../shared/types.js'
import { createCommitReconciler } from './commitReconcile.js'
import {
  commitMessagesOf,
  followCommitLine,
  lineThroughDiff,
  listCommitMessages,
} from './commits.js'
import { DiffoDb } from './db.js'
import { DeliveryQueue } from './delivery.js'
import { createApp } from './index.js'
import { buildLayersRequestPrompt, commitHunkListLines } from './prompt.js'
import { parseReview, ReviewStore } from './review.js'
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

  it('points the agent at git diff for the uncommitted files past the cap', () => {
    const lines = commitHunkListLines([
      {
        sha: 'uncommitted',
        subject: 'Uncommitted',
        files: Array.from({ length: 301 }, (_, i) => ({
          path: `u${i}.ts`,
          oldPath: null,
          status: 'added' as const,
          kind: 'text' as const,
          staged: false,
          hunks: [],
        })),
      },
    ])
    expect(lines.at(-1)).toContain('`git diff HEAD`')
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
  it('carries a commit’s layers across an amend that keeps the message, and drops a reworded one', async () => {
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
    expect(review.get().commitLayers).toBeUndefined()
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

async function followLines(root: string, review: ReviewStore) {
  await createCommitReconciler(root, SPEC, review, () => {}).run()
}

async function commitThread(
  ctx: ReturnType<typeof setup>,
  sha: string,
  path: string,
  anchor: { side: 'old' | 'new'; line: number; endLine?: number },
) {
  const own = await ctx.app.request(`/api/commits/${sha}`)
  const files = ((await own.json()) as { files: { path: string; hunks: { id: string }[] }[] }).files
  const hunk = files.find((f) => f.path === path)!.hunks[0]!
  const res = await ctx.app.request('/api/review/threads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      anchor: { kind: 'hunk', hunkId: hunk.id, path, ...anchor },
      text: 'why?',
      commit: sha,
    }),
  })
  expect(res.status).toBe(200)
}

describe('ReviewStore.reconcileLineCommits', () => {
  it('moves a line comment made in a commit to that commit after an amend, and not after a reword', async () => {
    const { app, review, store, root, second } = setup()
    await store.refresh()
    const hunk = store.get().files.find((f) => f.path === 'weekday.ts')!.hunks[0]!
    await app.request('/api/review/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        anchor: { kind: 'hunk', hunkId: hunk.id, path: 'weekday.ts', side: 'new', line: 1 },
        text: 'why one?',
        commit: second,
      }),
    })
    expect(review.get().threads[0]?.anchor).toMatchObject({ fromCommit: second })

    const follow = () => followLines(root, review)
    writeFileSync(join(root, 'extra.ts'), 'export const extra = 1\n')
    git(root, 'add', '-A')
    git(root, 'commit', '--amend', '--no-edit')
    const amended = git(root, 'rev-parse', 'HEAD').trim()
    expect(amended).not.toBe(second)
    await follow()
    expect(review.get().threads[0]?.anchor).toMatchObject({ fromCommit: amended })

    git(root, 'commit', '--amend', '-m', 'Resolve every weekday')
    await follow()
    expect(review.get().threads[0]?.anchor).toMatchObject({ fromCommit: amended })
  })
  async function weekThread() {
    const ctx = setup()
    const { app, store, root } = ctx
    writeFileSync(join(root, 'week.ts'), 'a\nb\nc\n')
    git(root, 'add', '-A')
    git(root, 'commit', '-m', 'Start the week')
    writeFileSync(join(root, 'week.ts'), 'a\nb\nc\nd\n')
    git(root, 'commit', '-a', '-m', 'End the week', '-m', 'One body.')
    const last = git(root, 'rev-parse', 'HEAD').trim()
    await store.refresh()
    const own = await app.request(`/api/commits/${last}`)
    const files = ((await own.json()) as { files: { path: string; hunks: { id: string }[] }[] })
      .files
    const hunk = files.find((f) => f.path === 'week.ts')!.hunks[0]!
    await app.request('/api/review/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        anchor: { kind: 'hunk', hunkId: hunk.id, path: 'week.ts', side: 'new', line: 4 },
        text: 'why d?',
        commit: last,
      }),
    })
    return { ...ctx, last }
  }

  it('moves a line numbered in a commit through the diff to the new commit, and leaves a changed line', async () => {
    const { review, root, last } = await weekThread()
    expect(review.get().threads[0]?.anchor).toMatchObject({ commit: last, line: 4 })

    writeFileSync(join(root, 'week.ts'), 'z\na\nb\nc\nd\n')
    git(root, 'commit', '-a', '--amend', '--no-edit')
    const amended = git(root, 'rev-parse', 'HEAD').trim()
    await followLines(root, review)
    expect(review.get().threads[0]?.anchor).toMatchObject({ commit: amended, line: 5 })

    git(root, 'commit', '--amend', '-m', 'End the week', '-m', 'Another body.')
    const reworded = git(root, 'rev-parse', 'HEAD').trim()
    await followLines(root, review)
    const moved = review.get().threads[0]!.anchor
    expect(moved).toMatchObject({ commit: reworded, line: 5 })

    writeFileSync(join(root, 'week.ts'), 'z\na\nb\nc\ne\n')
    git(root, 'commit', '-a', '--amend', '--no-edit')
    const changed = git(root, 'rev-parse', 'HEAD').trim()
    await followLines(root, review)
    expect(review.get().threads[0]!.anchor).toEqual({ ...moved, fromCommit: changed })
    expect(review.get().threads[0]!.codeChanged).toBe(true)
  })

  it('does not move a comment to another commit with the same full message', async () => {
    const ctx = setup()
    const { review, store, root } = ctx
    writeFileSync(join(root, 'w.ts'), 'a\n')
    git(root, 'add', '-A')
    git(root, 'commit', '-m', 'wip')
    writeFileSync(join(root, 'w.ts'), 'a\nb\n')
    git(root, 'commit', '-a', '-m', 'wip')
    const last = git(root, 'rev-parse', 'HEAD').trim()
    await store.refresh()
    await commitThread(ctx, last, 'w.ts', { side: 'new', line: 2 })
    writeFileSync(join(root, 'other.ts'), 'o\n')
    git(root, 'add', '-A')
    git(root, 'commit', '--amend', '--no-edit')
    await followLines(root, review)
    const anchor = review.get().threads[0]!.anchor
    expect(anchor).toMatchObject({ commit: last, line: 2 })
    expect(anchor).not.toHaveProperty('fromCommit')
    expect(review.get().threads[0]!.codeChanged).toBe(true)
  })

  it('moves a line numbered in a commit when the commits are reordered, and outdates it after a squash', async () => {
    const ctx = setup()
    const { review, store, root } = ctx
    writeFileSync(join(root, 'week.ts'), 'a\nb\n')
    git(root, 'add', '-A')
    git(root, 'commit', '-m', 'Start the week')
    const start = git(root, 'rev-parse', 'HEAD').trim()
    writeFileSync(join(root, 'week.ts'), 'a\nb\nc\n')
    git(root, 'commit', '-a', '-m', 'Add c')
    const addC = git(root, 'rev-parse', 'HEAD').trim()
    writeFileSync(join(root, 'week.ts'), 'a\nb\nc\nd\n')
    git(root, 'commit', '-a', '-m', 'Add d')
    const addD = git(root, 'rev-parse', 'HEAD').trim()
    writeFileSync(join(root, 'other.ts'), 'o\n')
    git(root, 'add', '-A')
    git(root, 'commit', '-m', 'Other')
    const other = git(root, 'rev-parse', 'HEAD').trim()
    await store.refresh()
    await commitThread(ctx, addC, 'week.ts', { side: 'new', line: 3 })
    expect(review.get().threads[0]!.anchor).toMatchObject({ commit: addC })

    git(root, 'reset', '-q', '--hard', start)
    git(root, 'cherry-pick', other, addC, addD)
    const moved = git(root, 'rev-parse', 'HEAD~1').trim()
    expect(moved).not.toBe(addC)
    await followLines(root, review)
    expect(review.get().threads[0]!.anchor).toMatchObject({ commit: moved, line: 3 })
    expect(review.get().threads[0]!.codeChanged).toBeFalsy()

    git(root, 'reset', '-q', '--soft', start)
    git(root, 'commit', '-q', '-m', 'All of the week')
    await followLines(root, review)
    expect(review.get().threads[0]!.anchor).toMatchObject({ commit: moved, line: 3 })
    expect(review.get().threads[0]!.codeChanged).toBe(true)
  })

  it('follows a deleted line through the parent diff, after a rebase onto a changed parent', async () => {
    const ctx = setup()
    const { review, store, root } = ctx
    writeFileSync(join(root, 'week.ts'), 'a\nb\nc\nd\ne\nf\ng\nh\n')
    git(root, 'add', '-A')
    git(root, 'commit', '-m', 'Start the week')
    writeFileSync(join(root, 'week.ts'), 'a\nb\nc\nd\ne\nf\nh\n')
    git(root, 'commit', '-a', '-m', 'Drop g')
    const drop = git(root, 'rev-parse', 'HEAD').trim()
    await store.refresh()
    await commitThread(ctx, drop, 'week.ts', { side: 'old', line: 7 })
    git(root, 'reset', '-q', '--hard', 'HEAD~1')
    writeFileSync(join(root, 'week.ts'), 'z\na\nb\nc\nd\ne\nf\ng\nh\n')
    git(root, 'commit', '-a', '--amend', '--no-edit')
    git(root, 'cherry-pick', drop)
    const picked = git(root, 'rev-parse', 'HEAD').trim()
    await followLines(root, review)
    expect(review.get().threads[0]!.anchor).toMatchObject({ commit: picked, side: 'old', line: 8 })
    expect(review.get().threads[0]!.codeChanged).toBeFalsy()
  })

  it('moves both ends of a range', async () => {
    const ctx = setup()
    const { review, store, root } = ctx
    writeFileSync(join(root, 'week.ts'), 'a\nb\n')
    git(root, 'add', '-A')
    git(root, 'commit', '-m', 'Start the week')
    writeFileSync(join(root, 'week.ts'), 'a\nb\nc\nd\n')
    git(root, 'commit', '-a', '-m', 'End the week')
    const last = git(root, 'rev-parse', 'HEAD').trim()
    await store.refresh()
    await commitThread(ctx, last, 'week.ts', { side: 'new', line: 3, endLine: 4 })
    writeFileSync(join(root, 'week.ts'), 'a\nb\ny\nc\nd\n')
    git(root, 'commit', '-a', '--amend', '--no-edit')
    const amended = git(root, 'rev-parse', 'HEAD').trim()
    await followLines(root, review)
    expect(review.get().threads[0]!.anchor).toMatchObject({ commit: amended, line: 4, endLine: 5 })
  })

  it('leaves a comment outdated in the new commit when its file is gone from it', async () => {
    const { review, root, last } = await weekThread()
    git(root, 'rm', '-q', 'week.ts')
    git(root, 'commit', '--amend', '--no-edit')
    const amended = git(root, 'rev-parse', 'HEAD').trim()
    await followLines(root, review)
    expect(review.get().threads[0]!.anchor).toMatchObject({ commit: last, fromCommit: amended })
    expect(review.get().threads[0]!.codeChanged).toBe(true)
  })

  it('leaves a comment outdated when its old commit can no longer be read', async () => {
    const { review, root, last } = await weekThread()
    git(root, 'commit', '--amend', '-m', 'Close the week')
    git(root, 'reflog', 'expire', '--expire=now', '--all')
    git(root, 'gc', '-q', '--prune=now')
    await followLines(root, review)
    expect(review.get().threads[0]!.anchor).toMatchObject({ commit: last, line: 4 })
    expect(review.get().threads[0]!.codeChanged).toBe(true)
  })

  it('keeps a comment made in a commit with that commit when the commits are reordered, and not after a squash', async () => {
    const { app, review, store, root, first, second } = setup()
    await store.refresh()
    const hunk = store.get().files.find((f) => f.path === 'weekday.ts')!.hunks[0]!
    await app.request('/api/review/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        anchor: { kind: 'hunk', hunkId: hunk.id, path: 'weekday.ts', side: 'new', line: 1 },
        text: 'why one?',
        commit: second,
      }),
    })
    git(root, 'reset', '-q', '--hard', 'main')
    git(root, 'cherry-pick', second)
    const moved = git(root, 'rev-parse', 'HEAD').trim()
    git(root, 'cherry-pick', first)
    await followLines(root, review)
    expect(review.get().threads[0]!.anchor).toMatchObject({ fromCommit: moved })

    git(root, 'reset', '-q', '--soft', 'main')
    git(root, 'commit', '-q', '-m', 'Parse dates and weekdays')
    await followLines(root, review)
    expect(review.get().threads[0]!.anchor).toMatchObject({ fromCommit: moved })
  })

  it('does not follow a subject that two commits share', async () => {
    const { review, root, last } = await weekThread()
    git(root, 'commit', '--amend', '-m', 'End the week', '-m', 'Another body.')
    writeFileSync(join(root, 'week.ts'), 'a\nb\nc\nd\nf\n')
    git(root, 'commit', '-a', '-m', 'End the week', '-m', 'A third body.')
    await followLines(root, review)
    expect(review.get().threads[0]?.anchor).toMatchObject({ commit: last, line: 4 })
  })
})

describe('the commit reconciler', () => {
  const sent = async (ctx: Awaited<ReturnType<typeof weekThreadCtx>>) => {
    const id = ctx.review.get().threads[0]!.id
    await ctx.app.request(`/api/review/threads/${id}/send`, { method: 'POST' })
    expect(ctx.review.get().threads[0]!.state).toBe('sent')
  }
  async function weekThreadCtx() {
    const ctx = setup()
    writeFileSync(join(ctx.root, 'week.ts'), 'a\nb\nc\n')
    git(ctx.root, 'add', '-A')
    git(ctx.root, 'commit', '-m', 'Start the week')
    writeFileSync(join(ctx.root, 'week.ts'), 'a\nb\nc\nd\n')
    git(ctx.root, 'commit', '-a', '-m', 'End the week')
    const last = git(ctx.root, 'rev-parse', 'HEAD').trim()
    await ctx.store.refresh()
    await commitThread(ctx, last, 'week.ts', { side: 'new', line: 4 })
    return { ...ctx, last }
  }
  const amendTop = (root: string) => {
    writeFileSync(join(root, 'week.ts'), 'z\na\nb\nc\nd\n')
    git(root, 'commit', '-a', '--amend', '--no-edit')
    return git(root, 'rev-parse', 'HEAD').trim()
  }
  const realDeps = {
    listMessages: listCommitMessages,
    messagesOf: commitMessagesOf,
    follow: followCommitLine,
  }

  it('leaves a sent thread alone when the follow fails for a moment, and moves it on the next pass', async () => {
    const ctx = await weekThreadCtx()
    await sent(ctx)
    const amended = amendTop(ctx.root)
    let fail = true
    const logs: string[] = []
    const reconciler = createCommitReconciler(ctx.root, SPEC, ctx.review, (l) => logs.push(l), {
      ...realDeps,
      follow: (...args) => {
        if (fail) return Promise.reject(new Error('fatal: Unable to create index.lock'))
        return followCommitLine(...args)
      },
    })
    await reconciler.run()
    await reconciler.run()
    const thread = ctx.review.get().threads[0]!
    expect(thread.anchor).toMatchObject({ commit: ctx.last, line: 4 })
    expect(thread.anchor).not.toHaveProperty('fromCommit')
    expect(thread.state).toBe('sent')
    expect(thread.codeChanged).toBeFalsy()
    expect(logs).toHaveLength(1)
    fail = false
    await reconciler.run()
    expect(ctx.review.get().threads[0]!.anchor).toMatchObject({ commit: amended, line: 5 })
    expect(ctx.review.get().threads[0]!.state).toBe('sent')
  })

  it('retries a commit message that failed to read, and marks a missing commit lost', async () => {
    const ctx = await weekThreadCtx()
    await sent(ctx)
    const amended = amendTop(ctx.root)
    let fail = true
    const reconciler = createCommitReconciler(ctx.root, SPEC, ctx.review, () => {}, {
      ...realDeps,
      messagesOf: async (root, shas) =>
        fail
          ? { found: new Map(), missing: [], failed: shas.map((sha) => [sha, new Error('busy')]) }
          : commitMessagesOf(root, shas),
    })
    await reconciler.run()
    expect(ctx.review.get().threads[0]!.state).toBe('sent')
    expect(reconciler.cached().lost).toBe(0)
    fail = false
    await reconciler.run()
    expect(ctx.review.get().threads[0]!.anchor).toMatchObject({ commit: amended, line: 5 })

    const gone = await commitMessagesOf(ctx.root, ['f'.repeat(40)])
    expect(gone.missing).toEqual(['f'.repeat(40)])
    expect(gone.failed).toEqual([])
  })

  it('remembers a commit that is gone, and does not read it again', async () => {
    const ctx = await weekThreadCtx()
    amendTop(ctx.root)
    let calls = 0
    const reconciler = createCommitReconciler(ctx.root, SPEC, ctx.review, () => {}, {
      ...realDeps,
      messagesOf: async (_root, shas) => {
        calls++
        return { found: new Map(), missing: [...shas], failed: [] }
      },
    })
    await reconciler.run()
    await reconciler.run()
    expect(calls).toBe(1)
    expect(reconciler.cached().lost).toBe(1)
    const id = ctx.review.get().threads[0]!.id
    await ctx.app.request(`/api/review/threads/${id}`, { method: 'DELETE' })
    await reconciler.run()
    expect(reconciler.cached().lost).toBe(0)
  })

  it('prunes its cached results when a thread stays on a commit that is no longer old', async () => {
    const moved = await weekThreadCtx()
    const amended = amendTop(moved.root)
    const follower = createCommitReconciler(moved.root, SPEC, moved.review, () => {}, realDeps)
    await follower.run()
    expect(moved.review.get().threads[0]!.anchor).toMatchObject({ commit: amended })
    expect(follower.cached().followed).toBe(1)
    await follower.run()
    expect(follower.cached()).toEqual({ messages: 0, lost: 0, followed: 0 })

    const gone = await weekThreadCtx()
    amendTop(gone.root)
    const loser = createCommitReconciler(gone.root, SPEC, gone.review, () => {}, {
      ...realDeps,
      messagesOf: async (_root, shas) => ({ found: new Map(), missing: [...shas], failed: [] }),
    })
    await loser.run()
    expect(loser.cached().lost).toBe(1)
    git(gone.root, 'reset', '-q', '--hard', gone.last)
    await loser.run()
    expect(loser.cached()).toEqual({ messages: 0, lost: 0, followed: 0 })

    const busy = await weekThreadCtx()
    const busyAmended = amendTop(busy.root)
    const logs: string[] = []
    const stuck = createCommitReconciler(busy.root, SPEC, busy.review, (l) => logs.push(l), {
      ...realDeps,
      follow: () => Promise.reject(new Error('fatal: Unable to create index.lock')),
    })
    await stuck.run()
    expect(logs).toHaveLength(1)
    git(busy.root, 'reset', '-q', '--hard', busy.last)
    await stuck.run()
    git(busy.root, 'reset', '-q', '--hard', busyAmended)
    await stuck.run()
    expect(logs).toHaveLength(2)
  })

  it('caches a follow that git cannot do, and asks git once', async () => {
    const ctx = await weekThreadCtx()
    amendTop(ctx.root)
    let calls = 0
    const logs: string[] = []
    const reconciler = createCommitReconciler(ctx.root, SPEC, ctx.review, (l) => logs.push(l), {
      ...realDeps,
      follow: () => {
        calls++
        return Promise.reject(new Error("fatal: bad revision 'abc^'"))
      },
    })
    await reconciler.run()
    await reconciler.run()
    expect(calls).toBe(1)
    expect(logs).toEqual([])
    expect(ctx.review.get().threads[0]!.codeChanged).toBe(true)
  })

  it('drops its cached results once no thread is on an old commit', async () => {
    const ctx = await weekThreadCtx()
    writeFileSync(join(ctx.root, 'week.ts'), 'a\nb\nc\ne\n')
    git(ctx.root, 'commit', '-a', '--amend', '--no-edit')
    const reconciler = createCommitReconciler(ctx.root, SPEC, ctx.review, () => {}, realDeps)
    await reconciler.run()
    expect(reconciler.cached()).toMatchObject({ messages: 1, followed: 1 })
    const id = ctx.review.get().threads[0]!.id
    await ctx.app.request(`/api/review/threads/${id}`, { method: 'DELETE' })
    await reconciler.run()
    expect(reconciler.cached()).toEqual({ messages: 0, lost: 0, followed: 0 })
  })
})

describe('lineThroughDiff', () => {
  const diff = ['@@ -0,0 +1,2 @@', '+x', '+y', '@@ -5,2 +7 @@', '-p', '-q', '+r'].join('\n')
  it('shifts a line past inserted and removed lines, and drops a changed one', () => {
    expect(lineThroughDiff(diff, 1)).toBe(3)
    expect(lineThroughDiff(diff, 4)).toBe(6)
    expect(lineThroughDiff(diff, 5)).toBeNull()
    expect(lineThroughDiff(diff, 6)).toBeNull()
    expect(lineThroughDiff(diff, 7)).toBe(8)
    expect(lineThroughDiff('', 3)).toBe(3)
  })

  it('keeps a line that an insertion right after it does not touch, and shifts a line past the last hunk', () => {
    const insert = '@@ -5,0 +6,2 @@\n+x\n+y'
    expect(lineThroughDiff(insert, 5)).toBe(5)
    expect(lineThroughDiff(insert, 6)).toBe(8)
    expect(lineThroughDiff(insert, 500)).toBe(502)
  })
})

describe('ReviewStore.reconcile with a line numbered in a commit', () => {
  it('does not read a commit’s own hunk as gone from the full diff', async () => {
    const { review, root, last } = await (async () => {
      const ctx = setup()
      writeFileSync(join(ctx.root, 'week.ts'), 'a\n')
      git(ctx.root, 'add', '-A')
      git(ctx.root, 'commit', '-m', 'Start the week')
      writeFileSync(join(ctx.root, 'week.ts'), 'a\nb\n')
      git(ctx.root, 'commit', '-a', '-m', 'End the week')
      const sha = git(ctx.root, 'rev-parse', 'HEAD').trim()
      await ctx.store.refresh()
      await commitThread(ctx, sha, 'week.ts', { side: 'new', line: 2 })
      return { ...ctx, last: sha }
    })()
    review.reconcile(new Set())
    expect(review.get().threads[0]!.codeChanged).toBeFalsy()
    review.reconcileCommitHunks(await listCommitMessages(root, SPEC))
    expect(review.get().threads[0]!.anchor).toMatchObject({ commit: last })
    expect(review.get().threads[0]!.codeChanged).toBeFalsy()
  })

  it('keeps a line on the uncommitted changes current', async () => {
    const ctx = setup()
    writeFileSync(join(ctx.root, 'week.ts'), 'a\n')
    git(ctx.root, 'add', '-A')
    git(ctx.root, 'commit', '-m', 'Start the week')
    writeFileSync(join(ctx.root, 'week.ts'), 'a\nb\n')
    await ctx.store.refresh()
    await commitThread(ctx, 'uncommitted', 'week.ts', { side: 'new', line: 2 })
    expect(ctx.review.get().threads[0]!.anchor).toMatchObject({ commit: 'uncommitted' })
    ctx.review.reconcileCommitHunks(await listCommitMessages(ctx.root, SPEC))
    expect(ctx.review.get().threads[0]!.codeChanged).toBeFalsy()
  })

  it('outdates a line in a commit that left the branch, and addresses it when it was sent', async () => {
    const ctx = setup()
    writeFileSync(join(ctx.root, 'week.ts'), 'a\n')
    git(ctx.root, 'add', '-A')
    git(ctx.root, 'commit', '-m', 'Start the week')
    writeFileSync(join(ctx.root, 'week.ts'), 'a\nb\n')
    git(ctx.root, 'commit', '-a', '-m', 'End the week')
    const sha = git(ctx.root, 'rev-parse', 'HEAD').trim()
    await ctx.store.refresh()
    await commitThread(ctx, sha, 'week.ts', { side: 'new', line: 2 })
    const listed = await listCommitMessages(ctx.root, SPEC)
    const id = ctx.review.get().threads[0]!.id
    await ctx.app.request(`/api/review/threads/${id}/send`, { method: 'POST' })
    ctx.review.reconcileCommitHunks(listed.filter((c) => c.sha !== sha))
    expect(ctx.review.get().threads[0]).toMatchObject({ state: 'addressed', codeChanged: true })
    ctx.review.reconcileCommitHunks(listed)
    expect(ctx.review.get().threads[0]!.codeChanged).toBe(false)
  })
})

describe('the layers ask on a branch with commits', () => {
  it('lists the commits in a poll that comes right after the server starts', async () => {
    const { app, first, second } = setup()
    await app.request('/api/review/layers/request', { method: 'POST' })
    const res = await app.request('/api/agent/poll', { headers: { 'x-diffo-agent': 'cli' } })
    const payload = JSON.parse((await res.text()).trim()) as { kind: string; prompt: string }
    expect(payload.kind).toBe('layers')
    expect(payload.prompt).toContain(`${first}  Parse the date`)
    expect(payload.prompt).toContain(`${second}  Resolve weekdays`)
  })

  it('lists every commit when the file cap runs out, and caps only the files', () => {
    const many = (prefix: string, n: number) =>
      Array.from({ length: n }, (_, i) => ({
        path: `${prefix}${i}.ts`,
        oldPath: null,
        status: 'added' as const,
        kind: 'text' as const,
        staged: false,
        hunks: [],
      }))
    const lines = commitHunkListLines([
      { sha: 'a'.repeat(40), subject: 'Big', files: many('a', 300) },
      { sha: 'b'.repeat(40), subject: 'Next', files: many('b', 2) },
    ])
    expect(lines).toContain(`  ${'b'.repeat(40)}  Next`)
    expect(lines.some((l) => l.includes('b0.ts'))).toBe(false)
    expect(lines).toContain(`    … and 2 more files; read them with \`git show ${'b'.repeat(40)}\``)
  })

  it('lists each commit with its own hunks and the commits doctrine', () => {
    const prompt = buildLayersRequestPrompt(
      {
        repo: { name: 'r', branch: 'feature' } as never,
        changeset: null,
        commits: [
          { sha: 'a'.repeat(40), subject: 'Parse the date', files: [] },
          { sha: 'b'.repeat(40), subject: 'Resolve weekdays', files: [] },
        ],
      },
      null,
    )
    expect(prompt).toContain('Commits: a branch with several commits can also be layered')
    expect(prompt).toContain(`${'a'.repeat(40)}  Parse the date`)
    expect(prompt).toContain(`${'b'.repeat(40)}  Resolve weekdays`)
  })

  it('says nothing about commits for a single commit', () => {
    const prompt = buildLayersRequestPrompt(
      {
        repo: { name: 'r', branch: 'feature' } as never,
        changeset: null,
        commits: [{ sha: 'a'.repeat(40), subject: 'Only one', files: [] }],
      },
      null,
    )
    expect(prompt).not.toContain('Commits:')
  })
})
