import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from './index.js'
import { ChangesetStore } from './store.js'
import type { SymbolLookup } from './symbols.js'

const cleanups: string[] = []
afterEach(() => {
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function git(dir: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd: dir,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

/** A repo with a committed helper, a caller, and an uncommitted rename of the
 * helper's body so the head and base sides differ. */
function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'diffo-symbol-'))
  cleanups.push(dir)
  git(dir, 'init', '-b', 'main')
  git(dir, 'config', 'user.email', 'test@example.com')
  git(dir, 'config', 'user.name', 'Test')
  git(dir, 'config', 'commit.gpgsign', 'false')
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src/util.ts'), 'export function load(x: number) {\n  return x\n}\n')
  writeFileSync(join(dir, 'src/other.ts'), 'export const load = 1\n')
  writeFileSync(
    join(dir, 'src/main.ts'),
    "import { load } from './util.js'\nconsole.log(load(1))\n",
  )
  writeFileSync(join(dir, '.gitignore'), 'ignored/\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-m', 'c1')
  writeFileSync(join(dir, 'src/new.ts'), 'load(2)\n')
  mkdirSync(join(dir, 'ignored'))
  writeFileSync(join(dir, 'ignored/x.ts'), 'load(3)\n')
  return dir
}

function app(root: string) {
  const ctx = { root, spec: { kind: 'working-tree' } as const, clientDir: '/nonexistent' }
  return createApp(ctx, new ChangesetStore(root, ctx.spec))
}

describe('GET /api/symbol', () => {
  it('finds the imported definition first and every usage in the working tree', async () => {
    const res = await app(repo()).request('/api/symbol?word=load&side=head&from=src/main.ts')
    expect(res.status).toBe(200)
    const body = (await res.json()) as SymbolLookup
    expect(body.definitions.map((d) => [d.path, d.line, d.kind])).toEqual([
      ['src/util.ts', 1, 'function'],
      ['src/other.ts', 1, 'const'],
    ])
    // Untracked files count; ignored ones do not.
    expect(body.usages.map((u) => `${u.path}:${u.line}`).sort()).toEqual([
      'src/main.ts:1',
      'src/main.ts:2',
      'src/new.ts:1',
    ])
  })

  it('searches the base tree for the base side', async () => {
    const res = await app(repo()).request('/api/symbol?word=load&side=base')
    const body = (await res.json()) as SymbolLookup
    expect(body.usages.some((u) => u.path === 'src/new.ts')).toBe(false)
    expect(body.definitions).toHaveLength(2)
  })

  it('answers an unknown name with nothing', async () => {
    const res = await app(repo()).request('/api/symbol?word=nowhere&side=head')
    expect(await res.json()).toMatchObject({ definitions: [], usages: [], total: 0 })
  })

  it('refuses anything but an identifier, and an unlisted commit', async () => {
    const server = app(repo())
    for (const word of ['', '-e', 'a b', '--', 'x;rm', 'a'.repeat(200)]) {
      const res = await server.request(`/api/symbol?word=${encodeURIComponent(word)}&side=head`)
      expect(res.status).toBe(400)
    }
    expect((await server.request('/api/symbol?word=load&side=sideways')).status).toBe(400)
    expect((await server.request('/api/symbol?word=load&side=head&rev=HEAD~5')).status).toBe(404)
  })
})

describe('GET /api/files', () => {
  it('lists tracked and untracked files, not ignored ones', async () => {
    const res = await app(repo()).request('/api/files?side=head')
    const body = (await res.json()) as { files: string[]; total: number }
    expect(body.files.sort()).toEqual([
      '.gitignore',
      'src/main.ts',
      'src/new.ts',
      'src/other.ts',
      'src/util.ts',
    ])
  })

  it('lists the base tree for the base side', async () => {
    const res = await app(repo()).request('/api/files?side=base')
    const body = (await res.json()) as { files: string[] }
    expect(body.files).not.toContain('src/new.ts')
  })
})

describe('big and empty repos', () => {
  it('answers a name used everywhere with a capped sample instead of failing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'diffo-symbol-big-'))
    cleanups.push(dir)
    git(dir, 'init', '-b', 'main')
    git(dir, 'config', 'user.email', 'test@example.com')
    git(dir, 'config', 'user.name', 'Test')
    git(dir, 'config', 'commit.gpgsign', 'false')
    // ~6,000 matching rows plus a 3MB one-line "bundle" — past the old buffer.
    for (let f = 0; f < 60; f++) {
      writeFileSync(join(dir, `f${f}.ts`), 'value = compute(value)\n'.repeat(100))
    }
    writeFileSync(join(dir, 'bundle.min.js'), `${'compute(x);'.repeat(300_000)}\n`)
    git(dir, 'add', '-A')
    git(dir, 'commit', '-m', 'c1')
    const res = await app(dir).request('/api/symbol?word=compute&side=head')
    expect(res.status).toBe(200)
    const body = (await res.json()) as SymbolLookup
    expect(body.truncated).toBe(true)
    expect(body.usages.length).toBeLessThanOrEqual(400)
    expect(body.usages.every((u) => u.text.length <= 300)).toBe(true)
  })

  it('answers the base side of a repo with no commit yet with nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'diffo-symbol-unborn-'))
    cleanups.push(dir)
    git(dir, 'init', '-b', 'main')
    writeFileSync(join(dir, 'a.ts'), 'export function load() {}\n')
    const server = app(dir)
    const sym = await server.request('/api/symbol?word=load&side=base')
    expect(sym.status).toBe(200)
    expect(await sym.json()).toMatchObject({ definitions: [], usages: [], total: 0 })
    const files = await server.request('/api/files?side=base')
    expect(await files.json()).toEqual({ files: [], total: 0 })
    // The head side still reads the working tree.
    const head = (await (
      await server.request('/api/symbol?word=load&side=head')
    ).json()) as SymbolLookup
    expect(head.definitions.map((d) => d.path)).toEqual(['a.ts'])
  })
})
