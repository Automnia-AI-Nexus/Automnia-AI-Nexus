import assert from 'node:assert/strict'
import test from 'node:test'
import { formatToolInput, formatToolOutput } from '../src/components/monitor/toolDetailText'

test('tool text is readable while its original result remains inspectable', () => {
  const raw = JSON.stringify({ content: [{ type: 'text', text: 'first line\nsecond line' }], details: { exitCode: 0 } })
  const output = formatToolOutput(raw)
  assert.equal(output.text, 'first line\nsecond line')
  assert.deepEqual(JSON.parse(output.raw!), JSON.parse(raw))
  assert.equal(formatToolOutput('false').text, 'false')
  assert.equal(formatToolOutput('0').text, '0')
  assert.equal(formatToolOutput('[]').text, '[]')
  assert.equal(formatToolOutput('plain output').text, 'plain output')
  const mixed = JSON.stringify({ content: [{ type: 'image', data: 'fixture' }] })
  assert.deepEqual(JSON.parse(formatToolOutput(mixed).text), JSON.parse(mixed))
})

test('command input is hidden only when it duplicates the entire command block', () => {
  assert.equal(formatToolInput('{"command":"pwd"}', 'pwd'), '')
  assert.match(formatToolInput('{"command":"pwd","cwd":"/tmp"}', 'pwd'), /cwd/)
  assert.equal(formatToolInput('literal input'), 'literal input')
})
