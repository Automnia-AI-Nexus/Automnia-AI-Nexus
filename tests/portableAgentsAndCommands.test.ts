import assert from 'node:assert/strict'
import test from 'node:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { parseAgentFile } from '../src/shared/agentPackage'
import { installStoreSkills, readStoreSkills } from '../server/services/recruit/storeSkills'
import { parseShortcut, runShortcut, shortcuts, portableTranscript } from '../src/components/monitor/chatCommands'
import type { OpenClawAgent } from '../src/types/nexus'

test('portable agents allow raster portraits and UTF-8 BOMs, reject URLs, SVG, malformed images and extra fields', async () => {
  const pkg = parseAgentFile(await readFile('docs/examples/briefing.agent', 'utf8'))
  const portrait = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII='
  assert.deepEqual(parseAgentFile('\uFEFF' + JSON.stringify({ ...pkg, portrait })), { ...pkg, portrait })
  for (const value of ['https://example.org', 'file:///avatar.jpg', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/jpeg;base64,AAAA', portrait + '!']) {
    assert.throws(() => parseAgentFile(JSON.stringify({ ...pkg, portrait: value })), /portrait/)
  }
  assert.throws(() => parseAgentFile(JSON.stringify({ ...pkg, provider: 'local' })))
})

test('export reads back only portable store skills with validated generated headers', async t => {
  const root = await mkdtemp(join(tmpdir(), 'export-store-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const { skills } = parseAgentFile(await readFile('docs/examples/briefing.agent', 'utf8'))
  await installStoreSkills(root, skills)
  const exported = await readStoreSkills(root)
  assert.deepEqual(exported.sort((a,b) => a.id.localeCompare(b.id)), skills.map(s => ({ manual: false, ...s })).sort((a,b) => a.id.localeCompare(b.id)))
  await writeFile(join(root, 'skills', 'store-' + skills[0].id, 'SKILL.md'), 'arbitrary file')
  assert.equal((await readStoreSkills(root)).length, 1)
})

const id = crypto.randomUUID()
const row = { id: 'x', agentId: 'elena', userTurnId: 'chat:' + id + ':1', timestamp: 'today',
  durationMs: 2, ok: true, prompt: '<script>alert(1)</script>', response: 'api_key=never-copy-this', tokenCountEstimate: 23,
  sessionKey: 'private-session', progressLines: ['internal tool output'], steers: ['Make it blue'] }

test('both chat formats omit tool details and credentials, escape HTML and keep corrections', () => {
  for (const html of [true, false]) {
    const text = portableTranscript([row], html)
    assert.doesNotMatch(text, /private-session|internal tool output|never-copy-this/)
    assert.match(text, /Make it blue/)
    if (html) assert.doesNotMatch(text, /<script>/)
    else assert.equal(JSON.parse(text).agent, 'elena')
  }
})

test('commands are standalone, cover the catalog and operate only on the active conversation', async () => {
  for (const ordinary of ['check /status', '/new do this', '/usr/bin', '/status\nsend', '/unknown', '/toString']) assert.equal(parseShortcut(ordinary), undefined)
  const events: string[] = []
  const run = (s: string) => runShortcut(parseShortcut(s)!, {
    active: id, thread: { id, title: 'Brief', ids: ['elena'], updated: '' },
    agents: [{ id: 'elena', name: 'Elena', role: 'Research', model: { primary: 'model-a' } } as OpenClawAgent],
    rows: [row, { ...row, userTurnId: 'chat:' + crypto.randomUUID() + ':2', response: 'outside' }],
    running: 1, queued: 2, account: 'local-id', gateway: 'ready', stop: () => events.push('stop'),
    openModel: agent => events.push(agent), fresh: () => events.push('new'),
    rename: async (key, name) => { assert.equal(key, id); events.push(name) },
    download: (text, ext) => { assert.doesNotMatch(text, /outside/); events.push(ext) },
  })
  for (const name of Object.keys(shortcuts)) assert.equal(typeof await run('/' + name), 'string')
  assert.match(await run('/commands'), /trajectory/)
  assert.match(await run('/usage'), /^23 /)
  assert.match(await run('/context'), /^1 loaded/)
  assert.match(await run('/model status'), /model-a/)
  assert.equal(await run('/id'), 'local-id')
  await run('/name New title')
  await assert.rejects(run('/stop everyone'))
  await assert.rejects(run('/name ' + 'x'.repeat(101)))
  assert.deepEqual(events, ['elena', 'html', 'jsonl', 'stop', 'new', 'New title'])
})

test('focus and run lookup reject ambiguous matches, archived chats and unrelated runs', async () => {
  let selected = ''
  const threads = ['abcd-1', 'abcd-2', 'hidden'].map(key => ({
    id: key, title: 'Brief', ids: ['elena'], updated: '', archived: key === 'hidden',
  }))
  const runs = ['task-1', 'task-2', 'foreign'].map(key => ({
    id: key, command: 'private command', cwd: 'private directory', timeoutMs: 100, startedAt: 'today',
    status: 'failed' as const, exitCode: 1, stderrPreview: 'Stopped',
  }))
  const run = (s: string) => runShortcut(parseShortcut(s)!, {
    active: id, threads, agents: [], focus: t => { selected = t.id }, runs, running: 0, queued: 0,
    rows: runs.slice(0, 2).map(r => ({ ...row, ok: false, failureKind: 'auth_missing', gatewayRunId: r.id })),
    lastExitCode: 78, stop() {}, fresh() {}, openModel() {}, async rename() {}, download() {},
  })
  await assert.rejects(run('/focus Brief'), /unique/)
  await assert.rejects(run('/focus abcd'), /unique/)
  await assert.rejects(run('/focus hidden'), /unique/)
  await run('/focus abcd-2')
  assert.equal(selected, 'abcd-2')
  assert.doesNotMatch(await run('/sessions'), /hidden/)
  await assert.rejects(run('/run task'), /unique/)
  await assert.rejects(run('/run foreign'), /unique/)
  assert.match(await run('/run task-1'), /exit 1[\s\S]*Stopped/)
  assert.doesNotMatch(await run('/runs'), /foreign|private/)
  assert.match(await run('/failures'), /Connect the provider/)
  assert.match(await run('/handoff'), /needs review/)
  assert.match(await run('/status'), /Doctor/)
})
