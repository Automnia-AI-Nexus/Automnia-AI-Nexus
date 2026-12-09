import assert from 'node:assert/strict';
import test from 'node:test';
import { vertexCandidateResult } from '../service/vertexCandidate.js';
import { collectVertexGenerateContentStream } from '../service/vertexStream.js';

const parts = [
  { text: 'PRIVATE_MODEL_TRACE', thought: true },
  { text: 'The check ' },
  { text: 'PRIVATE_FOLLOWUP_TRACE', thought: true, thoughtSignature: 'private-text-signature' },
  { text: 'passed.' },
  { functionCall: { name: 'read', args: { path: 'result.txt' } }, thoughtSignature: 'tool-signature' },
];
const payload = { candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20, totalTokenCount: 35 } };

test('non-streaming Vertex answers exclude thought parts while retaining public text, tools and metering', () => {
  const result = vertexCandidateResult(payload);
  assert.equal(result.text, 'The check passed.');
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|private-text-signature/);
  assert.equal(result.toolCalls.length, 1);
  assert.deepEqual(result.toolCalls[0].function, { name: 'read', arguments: '{"path":"result.txt"}', thought_signature: 'tool-signature' });
  assert.deepEqual([result.promptTokens, result.completionTokens, result.totalTokens], [10, 20, 35]);
});

test('thinking-only candidates cannot become an answer or suppress the existing empty-answer error', () => {
  const result = vertexCandidateResult({ candidates: [{ content: { parts: [parts[0]] } }] });
  assert.equal(result.text, '');
  assert.deepEqual(result.toolCalls, []);
});

test('streaming and non-streaming Vertex candidates use the same public answer boundary', async () => {
  const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(payload)}\n\n`)); controller.close(); } });
  const deltas = [];
  const streamed = vertexCandidateResult(await collectVertexGenerateContentStream(body, text => deltas.push(text)));
  assert.equal(streamed.text, vertexCandidateResult(payload).text);
  assert.equal(deltas.join(''), 'The check passed.');
  assert.deepEqual(streamed.toolCalls.map(call => call.function), vertexCandidateResult(payload).toolCalls.map(call => call.function));
});
