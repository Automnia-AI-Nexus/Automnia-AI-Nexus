import type { AgentResponse, OpenClawAgent } from '../../types/nexus'
import { applyDiagnosticRedactions } from '../../utils/diagnosticRedaction'
import { threadFor } from '../../store/chatThreads'
import { displayTitle } from '../../store/conversationDirectory'
import type { ChatThread } from '../../store/chatThreads'

export const shortcuts = {
  help: 'List local commands',
  status: 'Check the gateway and current runs',
  agents: 'Show recipients and roles',
  tools: 'Inspect configured tool policies',
  model: 'Show model routes and fallbacks',
  models: 'Open the model picker',
  usage: 'Total estimated tokens by agent',
  context: 'Inspect conversation context',
  whoami: 'Show your account ID',
  name: 'Show the chat title or set it with /name Title',
  export: 'Save the chat as HTML',
  trajectory: 'Save a JSONL turn log',
  stop: 'Stop current chat runs',
  new: 'Open a blank chat',
}
type Command = keyof typeof shortcuts
const aliases = new Map<string, Command>([
  ['commands', 'help'], ['id', 'whoami'], ['export-session', 'export'], ['export-trajectory', 'trajectory'],
])

export function parseShortcut(text: string) {
  const match = /^\/([a-z-]+)(?:[ \t]+(.+))?$/i.exec(text.trim())
  if (!match) return
  const key = match[1].toLowerCase()
  const command = aliases.get(key) ?? (Object.hasOwn(shortcuts, key) ? key as Command : undefined)
  if (!command || (command === 'new' && match[2])) return
  return { command, argument: match[2]?.trim() || '' }
}

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

// Deliberate allowlist. Keep tool payloads, local paths, session keys and
// internal instructions out of portable transcripts.
export function portableTranscript(rows: AgentResponse[], html: boolean) {
  const records = [...rows].reverse().map(r => ({
    timestamp: r.timestamp, agent: r.agentId, model: r.modelId,
    status: r.streaming ? 'running' : r.ok ? 'completed' : 'unfinished',
    durationMs: r.durationMs, tokens: r.tokenCountEstimate,
    prompt: applyDiagnosticRedactions(r.prompt),
    updates: r.steers?.map(s => applyDiagnosticRedactions(s)),
    response: applyDiagnosticRedactions(r.response),
  }))
  if (!html) return records.map(row => JSON.stringify(row)).join('\n') + '\n'
  const cards = records.map(row => '<article><h2>' + escapeHtml(row.agent + ' · ' + row.status) +
    '</h2><small>' + escapeHtml(row.timestamp) + '</small><h3>You</h3><p>' +
    escapeHtml([row.prompt, ...row.updates ?? []].join('\n\n')) + '</p><h3>Reply</h3><p>' +
    escapeHtml(row.response) + '</p></article>')
  return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Automnia conversation</title><style>html{color-scheme:light dark}body{font:1rem/1.6 system-ui;max-width:48rem;margin:auto;padding:1rem;overflow-wrap:anywhere}article{border-top:1px solid #8888}p{white-space:pre-wrap}</style>' +
    '<h1>Agent Chat</h1>' + cards.join('')
}

type Context = {
  agents: OpenClawAgent[]; active: string; thread?: ChatThread; rows: AgentResponse[]
  gateway?: string; running: number; queued: number; account?: string
  rename: (id: string, name: string) => Promise<void>; stop: () => void
  openModel: (id: string) => void; fresh: () => void
  download: (text: string, extension: 'html' | 'jsonl') => void
}
export async function runShortcut({ command, argument }: NonNullable<ReturnType<typeof parseShortcut>>, ctx: Context) {
  const { agents, active, thread } = ctx
  if (argument && command !== 'name' && !(command === 'model' && argument === 'status')) {
    throw new Error('Use /' + command + ' on its own. Type /help for available commands.')
  }
  const rows = active ? ctx.rows.filter(row => threadFor(row) === active) : []
  const describe = (fn: (agent: OpenClawAgent) => string) => agents.map(a => a.name + ' · ' + fn(a)).join('\n')
  switch (command) {
    case 'help': return Object.entries(shortcuts).map(([key, value]) => '/' + key + '   ' + value).join('\n')
    case 'status': return 'Gateway ' + (ctx.gateway || 'unknown') + ' · ' + ctx.running + ' active · ' + ctx.queued + ' queued'
    case 'agents': return describe(a => a.id + ' · ' + a.role)
    case 'tools': return describe(a => {
      const p = a.toolsPolicy
      return 'Profile ' + (p?.profile || 'inherited') + ' · Allowed ' + (p?.allow?.join(', ') || 'by profile') +
        ' · Denied ' + (p?.deny?.join(', ') || 'none listed')
    }) + '\nRuntime restrictions and approvals still apply.'
    case 'model': return describe(a => {
      const model = a.effectiveModel || a.model
      return [model?.primary || 'Default', ...model?.fallbacks ?? []].join(' → ')
    })
    case 'models':
      if (agents.length !== 1) throw new Error('Choose one agent to change models.')
      ctx.openModel(agents[0].id)
      return ''
    case 'usage': {
      const totals = new Map<string, number>()
      for (const row of rows) if (typeof row.tokenCountEstimate === 'number') {
        totals.set(row.agentId, (totals.get(row.agentId) || 0) + row.tokenCountEstimate)
      }
      if (!totals.size) return 'No token estimates available in this chat.'
      const total = [...totals.values()].reduce((a, b) => a + b, 0)
      return total.toLocaleString() + ' estimated tokens across measured replies\n' +
        [...totals].map(([id, n]) => id + ' · ' + n.toLocaleString()).join('\n')
    }
    case 'context':
      return rows.length + ' loaded replies · ' + rows.reduce((n, r) => n + (r.prompt?.length || 0) + (r.response?.length || 0), 0).toLocaleString() +
        ' characters in prompts and replies · ' + rows.reduce((n, r) => n + (r.files?.length || 0), 0) +
        ' file references\nRecall uses excerpts of the task, recent turns and matching decisions. Other chats with the same recipients may contribute. Use /new followed by a request to skip chat recall for that turn.'
    case 'whoami': return ctx.account || 'No account ID available.'
    case 'name':
      if (!thread || thread.id !== active) throw new Error('Open a saved conversation first.')
      if (!argument) return displayTitle(thread)
      if (argument.length > 100 || /\p{Cc}|\p{Cf}/u.test(argument)) throw new Error('Choose a title of up to 100 printable characters.')
      await ctx.rename(thread.id, argument)
      return 'Renamed to ' + argument
    case 'export':
    case 'trajectory':
      if (!rows.length) throw new Error('Open a conversation with replies first.')
      ctx.download(portableTranscript(rows, command === 'export'), command === 'export' ? 'html' : 'jsonl')
      return 'Prepared ' + rows.length + ' replies. Check the file for private details before sharing.'
    case 'stop':
      if (!ctx.running) return 'No active runs in this conversation.'
      ctx.stop()
      return 'Stop requested.'
    case 'new':
      ctx.fresh()
      return ''
  }
}
