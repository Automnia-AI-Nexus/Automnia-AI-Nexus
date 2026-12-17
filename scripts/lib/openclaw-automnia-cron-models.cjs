const fs = require('node:fs')
const path = require('node:path')

// Copied into the pinned Gateway. Only the desktop's configured Swift relay
// uses direct hosted billing. Never transfer a provider account to that route.
function automniaCronSwiftRoute(cfg, job, agentId) {
  if (process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP !== 'defer' ||
    job?.payload?.kind !== 'agentTurn' || job.sessionTarget !== 'isolated' ||
    job.runtimeAuthority || job.runtimeAuthorityRecoveryRequired) return
  const binding = job.inferenceBinding
  if (binding && (binding.provider === 'automnia-cloud' || binding.runtime !== 'openclaw')) return
  const relay = cfg?.models?.providers?.['automnia-cloud']
  if (relay?.api !== 'openai-completions' || !relay.apiKey ||
    !relay.headers?.['X-Automnia-License-Key'] || !relay.headers?.['X-Automnia-Email'] ||
    !relay.models?.some(model => model.id === 'gemini-3.8-flash')) return
  const swift = 'automnia-cloud/gemini-3.8-flash'
  const payload = job.payload
  const agent = cfg.agents?.entries?.[agentId] ?? cfg.agents?.list?.find(item => item.id === agentId)
  const selected = agent?.model ?? cfg.agents?.defaults?.model
  const primary = typeof selected === 'string' ? selected : selected?.primary
  if (payload.model === swift || payload.fallbacks?.includes(swift)) return swift
  if (Array.isArray(payload.fallbacks)) return
  if (primary === swift || selected?.fallbacks?.includes(swift) || cfg.agents?.defaults?.model?.fallbacks?.includes(swift)) return swift
}

function automniaCronFallbacks(input, original) {
  const swift = automniaCronSwiftRoute(input.cfg ?? input.cfgWithAgentDefaults, input.job, input.agentId)
  const provider = input.selectedModel?.provider ?? input.provider
  if (!swift || !provider || provider === 'automnia-cloud' || Array.isArray(input.job.payload.fallbacks) || original?.includes(swift)) return original
  return [...(original ?? []), swift]
}

function patchCronModelSource(source, kind) {
  const marker = '// Automnia managed cron Swift v1'
  if (source.includes(marker)) return source
  function replaceOnce(anchor, replacement) {
    if (source.split(anchor).length !== 2) throw new Error('Unexpected cron model hook ' + anchor)
    source = source.replace(anchor, () => replacement)
  }
  const helpers = [marker, automniaCronSwiftRoute.toString()]
  if (kind === 'fallbacks') {
    helpers.push(automniaCronFallbacks.toString())
    replaceOnce('function resolveCronFallbacksOverride(e) {', [
      'function resolveCronFallbacksOverride(e) {',
      '  return automniaCronFallbacks(e, originalCronFallbacksOverride(e));',
      '}',
      'function originalCronFallbacksOverride(e) {',
    ].join('\n'))
  } else {
    // An edited job retains its original binding in OpenClaw. Acquire it only
    // for account-backed candidates. Keep every authorization, sandbox,
    // execution grant and delivery check on the original path.
    replaceOnce('const C = await prepareCronRunInference({', [
      'const swiftRef = automniaCronSwiftRoute(e.cfgWithAgentDefaults, e.job, e.agentId);',
      'const directSwift = (provider, model) => !!swiftRef && provider + "/" + model === swiftRef;',
      'let recordedInference;',
      'const acquireRecordedInference = async () => {',
      'if (recordedInference) return recordedInference;',
      'const C = await prepareCronRunInference({',
    ].join('\n'))
    replaceOnce('if (C) x.defer(C.dispose);', [
      'if (C) x.defer(C.dispose);',
      'return recordedInference = C;',
      '};',
      'if (!swiftRef) await acquireRecordedInference();',
    ].join('\n'))
    replaceOnce('userLockedAuthProfileId: e.liveSelection.authProfileIdSource === "user"', 'userLockedAuthProfileId: !directSwift(e.liveSelection.provider, e.liveSelection.model) && e.liveSelection.authProfileIdSource === "user"')
    replaceOnce('C?.assertCandidate(n, D, k);', [
      'const hostedSwift = directSwift(n, d) && !D && k === "openclaw";',
      'const C = hostedSwift ? undefined : await acquireRecordedInference();',
      'C?.assertCandidate(n, D, k);',
    ].join('\n'))
    replaceOnce('authProfileId: h.authProfileId ?? e.liveSelection.authProfileId,', 'authProfileId: hostedSwift ? undefined : h.authProfileId ?? e.liveSelection.authProfileId,')
    replaceOnce('authProfileIdSource: h.authProfileId ? "user" : e.liveSelection.authProfileIdSource,', 'authProfileIdSource: hostedSwift ? undefined : h.authProfileId ? "user" : e.liveSelection.authProfileIdSource,')
  }
  return helpers.join('\n') + '\n' + source
}

function applyAutomniaCronModels(distRoot) {
  const names = fs.readdirSync(distRoot)
  for (const [prefix, kind, anchor] of [
    ['run-fallback-policy-', 'fallbacks', 'function resolveCronFallbacksOverride('],
    ['run-executor.runtime-', 'executor', 'function createCronPromptExecutor('],
  ]) {
    const files = names.filter(name => name.startsWith(prefix) && name.endsWith('.mjs'))
      .map(name => path.join(distRoot, name))
      .filter(file => fs.readFileSync(file, 'utf8').includes(anchor))
    if (files.length !== 1) throw new Error('Expected one OpenClaw cron bundle for ' + kind)
    const source = fs.readFileSync(files[0], 'utf8')
    const patched = patchCronModelSource(source, kind)
    if (patched !== source) fs.writeFileSync(files[0], patched)
  }
}

module.exports = { applyAutomniaCronModels, automniaCronSwiftRoute, automniaCronFallbacks, patchCronModelSource }
