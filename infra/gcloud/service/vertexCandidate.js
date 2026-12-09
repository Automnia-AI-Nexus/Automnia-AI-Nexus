import crypto from 'node:crypto';

/** Keep model thoughts out of the public answer without losing tool signatures or usage. */
export function vertexCandidateResult(payload) {
  const candidate = payload?.candidates?.[0] || {};
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const text = parts
    .filter((part) => part?.thought !== true && typeof part?.text === 'string')
    .map((part) => part.text)
    .join('');
  const toolCalls = parts.flatMap((part, index) => {
    const call = part?.functionCall;
    const name = String(call?.name || '').trim();
    if (!name) return [];
    const thoughtSignature = typeof part?.thoughtSignature === 'string' && part.thoughtSignature.trim()
      ? part.thoughtSignature.trim()
      : '';
    return [{
      id: `call_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}_${index}`,
      type: 'function',
      function: {
        name,
        arguments: JSON.stringify(call?.args && typeof call.args === 'object' ? call.args : {}),
        ...(thoughtSignature ? { thought_signature: thoughtSignature } : {}),
      },
    }];
  });
  const usage = payload?.usageMetadata || {};
  const promptTokens = Math.max(0, Number(usage.promptTokenCount) || 0);
  const completionTokens = Math.max(0, Number(usage.candidatesTokenCount) || 0);
  const totalTokens = Math.max(0, Number(usage.totalTokenCount) || promptTokens + completionTokens);
  return { text, toolCalls, promptTokens, completionTokens, totalTokens };
}
