const fs = require('node:fs')
const path = require('node:path')

const PROMPT_HOOK = /async function prepareAttemptSystemPromptAdditions\(([\w$]+)\) \{\n\tlet ([\w$]+) = \1\.extraSystemPrompt;/

// The December runner supplies the post-policy capability set, including
// deferred tools, and the separate authority for this specific invocation.
function automniaTurnPermissions(attempt, surface) {
  if (surface.isRawModelRun) return
  const roster = attempt.config?.agents
  const agentId = surface.setup.sessionAgentId
  const entry = roster?.entries?.[agentId] ?? roster?.list?.find(item => item.id === agentId)
  const shared = attempt.config?.tools
  const local = entry?.tools
  const exec = local?.exec ?? shared?.exec
  const sandboxed = surface.sandboxInfo?.enabled === true || (entry?.sandbox?.mode ?? roster?.defaults?.sandbox?.mode ?? 'off') !== 'off'
  const mode = exec?.mode ?? (exec?.security === 'full' && exec.ask === 'off' ? 'full' : 'ask')
  const names = new Set(surface.modelToolsEnabled === false ? [] : surface.capabilityToolNames)
  const selected = ['read', 'write', 'edit', 'apply_patch', 'exec', 'process', 'browser', 'computer', 'noca_computer', 'noca_browser', 'noca_terminal', 'web_search', 'web_fetch', 'automations', 'message', 'sessions_spawn']
  const available = selected.filter(name => names.has(name))
  const lines = [
    'Automnia permissions for this turn. Use the current catalog and tool results over earlier replies or saved notes.',
    'Available common tools include ' + (available.join(', ') || 'none') + '.',
    'Unavailable common tools include ' + (selected.filter(name => !names.has(name)).join(', ') || 'none') + '.',
    'Discover deferred tools with Tool Search when provided. Respect session limits, approvals and credentials. Never work around a denial.',
  ]
  if (names.has('noca_browser')) lines.push('Use noca_browser for browser automation. Start with open, use fresh element indices, verify the result and stop.')
  if (names.has('noca_terminal')) lines.push('Use noca_terminal for shell commands. Reserve exec for interactive processes and approval workflows.')
  if (names.has('noca_computer')) {
    lines.push('Never substitute desktop clicks or typing for browser or shell tools. If access is missing, explain which permission is needed.')
    lines.push('Use noca_computer for desktop tasks. For app launch or shortcuts start with screenshot without root_id. Keyboard and pixel actions require the fresh screenshot state_id. Snapshot state_id is for element refs only. Verify focus before input and reobserve after changes. For drawing use op drag with paths. Verify results and stop when done.')
  }
  if (names.has('exec')) {
    const full = mode === 'full' && exec?.host === 'gateway' && !sandboxed && (local?.profile ?? shared?.profile) === 'full'
      && (!attempt.permissionMode || attempt.permissionMode === 'full')
    lines.push(full ? 'Automnia Full Access is configured for host commands. Carry out authorized work directly and verify results.'
      : sandboxed ? 'Command execution is subject to sandbox isolation.' : 'Follow the live command approval policy. Request approval when required.')
  }
  if (names.has('automations')) {
    const grant = attempt.cronCreatorAuthorityCapability
    const personal = grant?.personalEditsOnly && !grant.callerScopedCreation
    if (personal) {
      lines.push('This turn permits personal schedule edits only. A new schedule requires a fresh direct owner request after current work finishes.')
    } else {
      lines.push('For requested schedules use automations. To create, plan all names first, add each job, then verify the job ID and next run. The Gateway checks each action separately.')
    }
    lines.push('For existing jobs list with includeDisabled:true, follow nextOffset, get by jobId and update only requested fields. Never replace an inaccessible job. Verify changes with get.')
    if (shared?.gatewayPolicy?.automations?.scope === 'caller') lines.push('Only caller-scoped jobs are visible.')
  }
  return lines.join('\n')
}

// This function is copied into the OpenClaw prompt preparation bundle.
function automniaFullAccessInstruction({ config, agentId, toolsAllow }) {
  const roster = config?.agents
  const agent = roster?.entries?.[agentId] ?? roster?.list?.find(entry => entry.id === agentId)
  const shared = config?.tools
  const local = agent?.tools ?? (roster?.entries == null && roster?.list == null ? roster?.defaults?.tools : undefined)
  const exec = { ...shared?.exec, ...local?.exec }
  const fullExec = exec.mode == null ? exec.security === 'full' && exec.ask === 'off' : exec.mode === 'full'
  const sandboxMode = agent?.sandbox?.mode ?? roster?.defaults?.sandbox?.mode ?? 'off'
  const restrictedAllow = allow => Array.isArray(allow) && allow.length > 0 && !allow.includes('*')
  const restrictedTools = policy => restrictedAllow(policy?.allow) || policy?.deny?.length > 0
    || Object.keys(policy?.byProvider ?? {}).length > 0 || Object.keys(policy?.toolsBySender ?? {}).length > 0
  if (exec.host !== 'gateway' || !fullExec || sandboxMode !== 'off' || (local?.profile ?? shared?.profile) !== 'full'
    || restrictedAllow(toolsAllow) || restrictedTools(shared) || restrictedTools(local)) return ''

  return [
    'Automnia Full Access is enabled for this agent on the modified OpenClaw backend.',
    'Use available administrative tools for authorized tasks, including host commands through exec. Discover deferred tools with Tool Search. Check live grants and credentials before diagnosing missing access.',
    'For existing schedules use automations list with includeDisabled:true, follow nextOffset, then get the matching jobId. Update only requested fields on that ID and verify with get. Preserve timing and delivery unless asked to change them. Never replace a missing or inaccessible job.',
    'Carry out authorized work directly. Diagnose failures from evidence and verify the outcome. Respect task scope, privacy, runtime restrictions and approvals.',
  ].join('\n')
}

function patchOpenClawFullAccessPrompt(source) {
  if (source.includes('function automniaFullAccessInstruction(')) {
    const existing = /function automniaFullAccessInstruction\([\s\S]*?\n\}/
    if (!existing.test(source)) throw new Error('[openclaw-vendor] Automnia Full Access prompt hook changed')
    return source.replace(existing, () => automniaFullAccessInstruction.toString())
  }
  if (!PROMPT_HOOK.test(source)) throw new Error('[openclaw-vendor] OpenClaw system prompt preparation hook changed')
  return source.replace(PROMPT_HOOK, (hook, params, prompt) => [
    automniaFullAccessInstruction.toString(),
    hook,
    `\tconst automniaAccess = automniaFullAccessInstruction(${params});`,
    `\tif (automniaAccess) ${prompt} = [${prompt}, automniaAccess].filter(Boolean).join("\\n\\n");`,
  ].join('\n'))
}

function applyOpenClawFullAccessPrompt(distRoot) {
  const matches = fs.readdirSync(distRoot).filter(name => /^attempt-system-prompt-additions-.+\.mjs$/.test(name))
  if (matches.length !== 1) {
    throw new Error('[openclaw-vendor] Expected one OpenClaw attempt system prompt bundle, found ' + matches.length)
  }
  const file = path.join(distRoot, matches[0])
  const source = fs.readFileSync(file, 'utf8')
  const patched = patchOpenClawFullAccessPrompt(source)
  if (source !== patched) fs.writeFileSync(file, patched)
}

module.exports = { automniaTurnPermissions, automniaFullAccessInstruction, patchOpenClawFullAccessPrompt, applyOpenClawFullAccessPrompt }
