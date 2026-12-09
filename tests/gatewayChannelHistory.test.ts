import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readJsonlChannelHistory } from '../server/services/runtime/gatewayChannelHistory'

test('JSONL history fallback pages beyond the live tail and skips malformed rows', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'channel-history-jsonl-'))
  const file = path.join(root, 'events.jsonl')
  try {
    const lines = Array.from({ length: 160 }, (_, id) => JSON.stringify({ id, timestamp: '2026-12-09T12:00:00.000Z', channel: id % 2 ? 'telegram' : 'discord', direction: 'inbound', message: 'Captured message', stream: 'channel' }))
    lines.splice(80, 0, '{broken JSON')
    await writeFile(file, lines.join('\r\n'))
    const first = await readJsonlChannelHistory(file, 50, { channel: 'telegram' })
    const second = await readJsonlChannelHistory(file, 50, { channel: 'telegram', before: first.nextCursor! })
    assert.equal(first.entries.length, 50)
    assert.equal(second.entries.length, 30)
    assert.equal(second.nextCursor, null)
    assert.equal(new Set([...first.entries, ...second.entries].map(entry => entry.id)).size, 80)
    assert.equal(second.entries.at(-1)?.id, 1)
  } finally { await rm(root, { recursive: true, force: true }) }
})
