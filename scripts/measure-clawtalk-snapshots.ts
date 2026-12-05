import { ConsoleRunSnapshots } from '../server/services/agents/consoleRunSnapshots'

/** Compare serialized payloads without starting a Gateway or using user data. */
function measure(label: string, chunks: number, chunk: string) {
  const snapshots = new ConsoleRunSnapshots()
  let deltaJsonBytes = 0
  let snapshotJsonBytes = 0
  for (let index = 0; index < chunks; index += 1) {
    const event = {
      id: `synthetic-${index}`,
      source: 'clawtalk',
      event: 'delta',
      responseId: 'synthetic-response',
      clawTalkRunId: 'synthetic-run',
      agentId: 'synthetic-agent',
      text: chunk,
    }
    deltaJsonBytes += Buffer.byteLength(JSON.stringify(event))
    snapshotJsonBytes += Buffer.byteLength(JSON.stringify(snapshots.record(event)))
  }
  const expected = chunk.repeat(chunks)
  if (snapshots.values()[0]?.text !== expected) throw new Error('Synthetic snapshot did not retain the expected answer.')
  return {
    label,
    chunks,
    outputUtf16Characters: expected.length,
    outputUtf8Bytes: Buffer.byteLength(expected),
    deltaJsonBytes,
    snapshotJsonBytes,
    jsonAmplification: Number((snapshotJsonBytes / deltaJsonBytes).toFixed(2)),
  }
}

console.log(JSON.stringify({
  description: 'Synthetic per-delta JSON sizes; raw deltas are a comparison, not a replay-safe replacement.',
  excludes: ['SSE framing', 'compression', 'HTTP headers', 'real-user timing'],
  scenarios: [
    measure('short-ascii', 25, 'x'.repeat(64)),
    measure('long-ascii', 200, 'x'.repeat(1000)),
    measure('long-unicode', 200, '🌍'.repeat(250)),
  ],
}, null, 2))
