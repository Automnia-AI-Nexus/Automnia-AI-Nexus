const fs = require('node:fs')
const path = require('node:path')

// A deferred local message is converted into a personal editor by the
// December runner. Keep ordinary desktop messages on the caller side until
// they can be admitted as fresh turns. Do not forward a grant across runs.
function waitForAutomniaDirectTurn({ client, request, session }, active, pending) {
  if (!client?.internal?.isLocalClient || client.connect?.client?.id !== 'gateway-client'
    || client.connect.client.mode !== 'backend' || !client.connect.caps?.includes('automnia-direct-turn')
    || request.turnKind !== 'main' || request.activeSteer || request.goalContinuation
    || request.systemInputProvenance || request.participating || request.humanAddressed
    || ['steer', 'interrupt'].includes(request.p.queueMode)) return false
  const { storePath, sessionKey, backingSessionId, activeRunScopeKey, agentId } = session
  return active(storePath, [sessionKey, backingSessionId], agentId)
    || pending([sessionKey, backingSessionId, activeRunScopeKey], { storeScope: storePath, agentId })
}

// Copied into the managed Gateway. Only the ordinary external chat.send path
// has a freshly admitted local operator scope. Never synthesize one from an
// agent id, a tool argument, a client capability, or a stored session.
async function bindAutomniaCronManagement(scope, client, agentId, readConfig, prepareApprovals) {
  if (!scope?.active || scope.managementEntitlement || scope.callerOrigin?.kind !== 'local'
    || client?.internal?.authenticatedOperator !== true || client.internal.isLocalClient !== true
    || client.connect?.role !== 'operator' || !client.connect.scopes?.includes('operator.admin')
    || client.connect.client?.id !== 'gateway-client' || client.connect.client.mode !== 'backend'
    || !client.connect.caps?.includes('automnia-operator-chat') || !agentId) return

  const current = scope.isCurrent
  const stillFull = () => {
    if (current?.() === false) return false
    const config = readConfig()
    const roster = config?.agents
    const entry = roster?.entries?.[agentId] ?? roster?.list?.find(item => item.id === agentId)
    const shared = config?.tools
    const tools = entry ? entry.tools : agentId === 'main' ? shared : undefined
    const exec = tools?.exec
    const restricted = policy => (policy?.allow?.length && !policy.allow.includes('*'))
      || policy?.deny?.length || Object.keys(policy?.byProvider ?? {}).length
      || Object.keys(policy?.toolsBySender ?? {}).length
    return tools?.profile === 'full' && exec?.host === 'gateway'
      && (exec.mode == null ? exec.security === 'full' && exec.ask === 'off' : exec.mode === 'full')
      && (entry?.sandbox?.mode ?? roster?.defaults?.sandbox?.mode ?? 'off') === 'off'
      && !restricted(shared) && !restricted(tools) && shared?.gatewayPolicy?.automations?.scope !== 'caller'
  }
  if (!stillFull()) return
  // A failed or partial permission save must never grant management.
  let readApprovals
  try {
    readApprovals = await prepareApprovals()
  } catch {
    return
  }
  const isCurrent = () => {
    try {
      const approval = readApprovals().agents?.[agentId]
      return approval?.security === 'full' && approval.ask === 'off' && stillFull()
    } catch {
      return false
    }
  }
  if (!scope.active || !isCurrent()) return
  // Keep the existing run, revocation, receipt, and per-method grant checks.
  // This does not confer Control UI identity or grant any other RPC.
  scope.managementEntitlement = Object.freeze({ source: 'automnia-local-admin' })
  scope.isCurrent = isCurrent
}

function applyAutomniaCronManagement(distRoot) {
  const files = fs.readdirSync(distRoot)
  const findBundle = (prefix, marker) => {
    const names = files.filter(name => name.startsWith(prefix) && name.endsWith('.mjs')
      && fs.readFileSync(path.join(distRoot, name), 'utf8').includes(marker))
    if (names.length !== 1) throw new Error('[openclaw-vendor] Expected a single ' + prefix + ' bundle containing ' + marker)
    return names[0]
  }
  const defaults = findBundle('exec-defaults.preparation-', 'prepareExecApprovalsCurrentRead(')
  const imports = fs.readFileSync(path.join(distRoot, defaults), 'utf8')
  function binding(name) {
    const match = imports.match(new RegExp('import \\{ (\\w+) as ' + name + ' \\} from "(\\./[\\w.-]+)"'))
    if (!match) throw new Error('[openclaw-vendor] Missing approval binding ' + name)
    return `(await import("${match[2]}")).${match[1]}`
  }
  const hook = 'const U = n?.resolve(H);'
  const file = path.join(distRoot, findBundle('chat-send-handler-', hook))
  const source = fs.readFileSync(file, 'utf8')
  const start = '// Automnia local operator automation admission'
  const end = '// End Automnia automation admission'
  const clean = source.replace(/\/\/ Automnia local operator automation admission[\s\S]*?\/\/ End Automnia automation admission/, hook)
  if (clean.split(hook).length !== 2 || !clean.includes('selectedAgent: j } = b;')
    || !clean.includes('client: f,') || !clean.includes('A(d.getRuntimeConfig())')) {
    throw new Error('[openclaw-vendor] External chat authority hook changed')
  }
  const patched = clean.replace(hook, () => [
    start, hook, bindAutomniaCronManagement.toString(),
    'if (U) await bindAutomniaCronManagement(U, f, b.agentId, () => d.getRuntimeConfig(), async () => {',
    `  const prepare = ${binding('prepareExecApprovalsCurrentRead')};`,
    `  const capture = ${binding('captureOpenClawStateWorkerContext')};`,
    '  return prepare(capture());',
    '});', end,
  ].join('\n'))
  if (patched !== source) fs.writeFileSync(file, patched)
}

module.exports = { applyAutomniaCronManagement, bindAutomniaCronManagement, waitForAutomniaDirectTurn }
