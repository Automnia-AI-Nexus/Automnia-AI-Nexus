const fs = require('node:fs')
const path = require('node:path')

const PROMPT_HOOK = /async function prepareAttemptSystemPromptAdditions\(([\w$]+)\) \{\n\tlet ([\w$]+) = \1\.extraSystemPrompt;/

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
    'Automnia Full Access is enabled for this agent.',
    'Use the tools available to you, including host commands through exec. Use Tool Search to discover additional tools when needed.',
    'Carry out authorized work directly and verify the result. Continue routine steps already covered by the user’s authorization.',
    'Respect the user’s task scope, privacy, and any approval or tool restriction reported by the runtime.',
  ].join('\n')
}

function patchOpenClawFullAccessPrompt(source) {
  if (source.includes('function automniaFullAccessInstruction(')) return source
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

module.exports = { automniaFullAccessInstruction, patchOpenClawFullAccessPrompt, applyOpenClawFullAccessPrompt }
