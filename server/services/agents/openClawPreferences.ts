import { AUTOMNIA_COMPACTION_KEEP_RECENT_TOKENS } from '../gateway/compactionPolicy'

type Preference = { channel?: string; options?: Record<string, string>; hint?: string; group: string; path: string; label: string; min?: number; max?: number }

function group(name: string, prefix: string, fields: [string, string, number?, number?][]): Preference[] {
  return fields.map(([key, label, min, max]) => ({ group: name, path: prefix + '.' + key, label, min, max }))
}

function choice(group: string, path: string, label: string, options: Record<string, string>, hint?: string): Preference {
  return { group, path, label, options, hint }
}

const commandGroup = 'Channel commands'
const sessionGroup = 'Conversation history'
const replyGroup = 'Replies and queues'
const senderPrefix = 'tools.elevated.allowFrom.'

function channelFields(config: unknown): Preference[] {
  const current = config as { channels?: Record<string, unknown>; tools?: { elevated?: { allowFrom?: Record<string, unknown> } } } | undefined
  const senders = current?.tools?.elevated?.allowFrom
  const ids = new Set(['telegram', ...Object.keys(current?.channels ?? {}), ...Object.keys(senders ?? {})])
  return [...ids].filter(id => /^[a-z][a-z0-9_-]{0,62}$/.test(id) &&
    !['defaults', 'modelByChannel', 'constructor', 'prototype', 'status', 'bindings'].includes(id) && !Object.hasOwn(Object.prototype, id))
    .map(channel => ({
      group: commandGroup, path: senderPrefix + channel, channel, label: 'Trusted sender IDs',
      hint: channel === 'telegram' ? 'Send /whoami to your bot. Enter your numeric user ID, never a group ID.' :
        'Use the stable sender ID from /whoami. Separate multiple IDs with commas.',
    }))
}

function senderIds(channel: string, input: unknown) {
  if (typeof input !== 'string' || input.length > 2000) return null
  const ids = input.split(/[,\s]+/u).filter(Boolean)
  if (ids.length > 32 || (input.trim() && !ids.length)) return null
  const pattern = channel === 'telegram' || channel === 'discord' ? /^[1-9]\d{0,19}$/u : /^[a-zA-Z0-9_+@.=-][a-zA-Z0-9_+@.=:/-]{0,127}$/u
  if (ids.some(id => !pattern.test(id) || /^(?:name|username|tag|from|id|group|channel):/iu.test(id))) return null
  // Explicit id: matches SenderId alone. A room, display name or shared From
  // value must never acquire host access because it resembles a sender ID.
  return [...new Set(ids)].map(id => 'id:' + id)
}

const preferences: Preference[] = [
  choice(commandGroup, 'agents.defaults.elevatedDefault', 'New sessions for trusted senders',
    { off: 'Wait for /elevate', ask: 'Request host execution with approvals', on: 'On with approvals', full: 'Full access if host policy permits' },
    'Implicit OpenClaw defaults can enable host execution. Adding the first trusted sender sets this to off unless already configured.'),
  { group: commandGroup, path: 'tools.elevated.enabled', label: 'Elevated execution', hint: 'Allows trusted senders to request host execution. Agent restrictions and approvals still apply.' },
  { group: commandGroup, path: 'commands.text', label: 'Typed slash commands', hint: 'Recognize commands in messages on supported channels.' },
  ...group(commandGroup, 'commands', [
    ['native', 'Native command menus'], ['nativeSkills', 'Skill shortcuts'],
    ['restart', '/restart and /update'], ['config', '/config · owner settings'],
    ['mcp', '/mcp · owner servers'], ['plugins', '/plugins · inspect and manage'],
    ['debug', '/debug · owner overrides'], ['bash', '/bash · host shell for elevated senders'],
  ]),
  choice(replyGroup, 'messages.queue.mode', 'While the agent is busy',
    { collect: 'Combine follow-ups', followup: 'Answer in order', steer: 'Guide the current turn', interrupt: 'Stop and start a new turn' }),
  ...group(replyGroup, 'messages', [
    ['queue.debounceMsByChannel.telegram', 'Telegram queue delay (ms)', 0, 30000],
    ['queue.cap', 'Queued messages per session', 1, 500],
    ['inbound.debounceMs', 'Combine rapid messages (ms)', 0, 30000],
    ['statusReactions.enabled', 'Show progress with reactions'],
    ['groupChat.historyLimit', 'Recent group messages', 0, 500],
  ]),
  choice(replyGroup, 'messages.queue.drop', 'When the queue fills',
    { summarize: 'Summarize overflow', old: 'Drop oldest', new: 'Drop newest' }),
  choice(replyGroup, 'messages.responseUsage', 'Usage after each reply',
    { off: 'Hide usage', tokens: 'Tokens', full: 'Detailed usage', on: 'Show usage' }),
  choice(replyGroup, 'agents.defaults.typingMode', 'Start typing indicator',
    { never: 'Never', instant: 'Immediately', thinking: 'When reasoning', message: 'When replying' }),
  choice(replyGroup, 'agents.defaults.humanDelay.mode', 'Pause between reply blocks', { off: 'No delay', natural: 'Natural pace' }),
  choice(replyGroup, 'messages.groupChat.unmentionedInbound', 'Group messages without a mention',
    { user_request: 'Treat as requests', room_event: 'Keep as room activity' }, 'Channel mention requirements still apply.'),
  choice(sessionGroup, 'session.dmScope', 'Separate direct conversations',
    { 'per-peer': 'By sender', 'per-channel-peer': 'By channel and sender', 'per-account-channel-peer': 'By account, channel and sender' },
    'Changing scope starts a separate history. Use account isolation for shared bots.'),
  choice(sessionGroup, 'session.reset.mode', 'Start a new session', { none: 'Only on request', daily: 'Daily', idle: 'After inactivity' }),
  ...group(sessionGroup, 'session', [
    ['reset.atHour', 'Daily reset hour (0–23)', 0, 23],
    ['reset.idleMinutes', 'Inactivity before reset (minutes)', 1, 525600],
    ['notifyOnCreate', 'Announce new sessions'],
  ]),
  choice('Subagents', 'agents.defaults.subagents.delegationMode', 'When to delegate',
    { suggest: 'Suggest delegation', prefer: 'Prefer delegation' }, 'Guides the model. Agent permissions still apply.'),
  ...group('Subagents', 'agents.defaults.subagents', [
    ['requireAgentId', 'Require an explicit target for native delegation'],
    ['announceTimeoutMs', 'Result announcement timeout (ms)', 1000, 600000],
  ]),
  choice('Context', 'agents.defaults.imageQuality', 'Image detail',
    { auto: 'Automatic', efficient: 'Efficient', balanced: 'Balanced', high: 'High' }, 'Higher detail can use more tokens.'),
  choice('Summaries', 'agents.defaults.compaction.mode', 'Summary strategy',
    { default: 'Standard', safeguard: 'Safeguard' }, 'Use Safeguard to support quality checks.'),
  choice('Summaries', 'agents.defaults.compaction.identifierPolicy', 'Keep exact identifiers',
    { strict: 'Strict', off: 'Off' }, 'Preserve paths, IDs and reference numbers in summaries.'),
  choice('Summaries', 'agents.defaults.compaction.postIndexSync', 'Index session memory after summaries',
    { off: 'Off', async: 'In background', await: 'Wait for sync' }),
  choice('Tool discovery', 'tools.toolSearch.mode', 'Tool catalog layout',
    { tools: 'Search tools', directory: 'Directory' }, 'With Tool Search on, Directory shows a short list alongside search.'),
  choice('Agent runs', 'agents.defaults.toolProgressDetail', 'Tool progress in supported clients',
    { explain: 'Descriptions', raw: 'Raw details' }),
  ...group('Agent runs', 'tools.exec', [
    ['notifyOnExit', 'Wake the agent when a background command finishes'],
    ['notifyOnExitEmptySuccess', 'Include successful commands with no output'],
  ]),
  choice('Agent runs', 'agents.defaults.modelSelectionScope', 'Apply model changes to',
    { session: 'This conversation', agent: 'This agent', global: 'All agents' }),
  choice('Subagents', 'agents.defaults.subagents.thinking', 'Delegated reasoning effort',
    { off: 'Off', low: 'Low', medium: 'Medium', high: 'High' }, 'Use a level supported by the worker model.'),
  ...group(replyGroup, 'agents.defaults.blockStreamingCoalesce', [
    ['idleMs', 'Combine nearby reply blocks (ms)', 1, 10000],
    ['minChars', 'Minimum combined reply length (characters)', 1, 4000],
  ]),
  choice(replyGroup, 'agents.defaults.blockStreamingDefault', 'Deliver replies in blocks',
    { off: 'Wait for a complete reply', on: 'Send completed blocks' }, 'Channel streaming settings still apply.'),
  choice(replyGroup, 'agents.defaults.blockStreamingBreak', 'Finish a reply block at',
    { text_end: 'Text boundary', message_end: 'Message boundary' }),
  ...group('Schedules', 'cron', [
    ['labelResults', 'Label scheduled results'],
    ['failureAlert.after', 'Consecutive failures before an alert', 1, 100],
    ['failureAlert.cooldownMs', 'Minimum time between alerts (ms)', 0, 86400000],
    ['failureAlert.includeSkipped', 'Count skipped runs for alerts'],
    ['skipMissedJobs', 'Skip missed recurring runs on startup'],
    ['failureAlert.enabled', 'Send failure alerts to configured destinations'],
  ]),
  ...group('Skills', 'skills', [
    ['load.watch', 'Watch local skills for changes'],
    ['limits.maxSkillsInPrompt', 'Skills shown to the model', 0, 1000],
    ['limits.maxSkillsPromptChars', 'Skill instructions budget (characters)', 0, 500000],
  ]),
  choice('Skills', 'skills.install.nodeManager', 'Node package manager for skill dependencies',
    { npm: 'npm', pnpm: 'pnpm', yarn: 'Yarn', bun: 'Bun' }, 'Choose a command available to the Gateway.'),
  ...group('Attachments', 'attachments', [
    ['ttlHours', 'Retain temporary attachments (hours)', 1, 168],
  ]),
  ...group('Browser', 'browser', [
    ['enabled', 'Browser control'],
    ['headless', 'Run managed browser in the background'],
    ['tabCleanup.enabled', 'Clean up idle tabs'],
  ]),
  ...group('Web search', 'tools.web.search', [
    ['enabled', 'Web search'],
    ['maxResults', 'Results per search', 1, 10],
    ['timeoutSeconds', 'Search timeout (seconds)', 1, 300],
    ['cacheTtlMinutes', 'Search cache (minutes)', 0, 1440],
  ]),
  ...group('Page reading', 'tools.web.fetch', [
    ['enabled', 'Fetch web pages'],
    ['readability', 'Extract the main article with Readability'],
    ['maxChars', 'Characters per page', 100, 1000000],
    ['maxCharsCap', 'Maximum requested characters', 100, 1000000],
    ['timeoutSeconds', 'Fetch timeout (seconds)', 1, 300],
    ['cacheTtlMinutes', 'Page cache (minutes)', 0, 1440],
    ['maxRedirects', 'Redirect limit', 0, 10],
  ]),
  ...group('Context', 'agents.defaults', [
    ['bootstrapMaxChars', 'Characters per workspace file', 100, 500000],
    ['bootstrapTotalMaxChars', 'Total workspace characters', 100, 1000000],
    ['imageMaxDimensionPx', 'Longest image edge (pixels)', 256, 4096],
  ]),
  ...group('Long conversations', 'agents.defaults.compaction', [
    ['timeoutSeconds', 'Summary timeout (seconds)', 10, 3600],
    ['keepRecentTokens', 'Recent tokens kept verbatim', 100, AUTOMNIA_COMPACTION_KEEP_RECENT_TOKENS],
    ['notifyUser', 'Show compaction updates'],
    ['idle', 'Compact idle sessions'],
    ['memoryFlush.forceFlushTranscriptBytes', 'Save memory at transcript size (bytes)', 0, 100000000],
    ['memoryFlush.enabled', 'Save memories before compaction'],
  ]),
  ...group('Agent runs', 'agents.defaults', [
    ['maxConcurrent', 'Concurrent runs', 1, 32],
    ['typingIntervalSeconds', 'Typing refresh (seconds)', 1, 60],
    ['pdfMaxMb', 'PDF size limit (MB)', 1, 100],
    ['pdfMaxPages', 'PDF page limit', 1, 1000],
    ['contextPruning.hardClear.enabled', 'Allow clearing older tool results'],
  ]),
  ...group('Summaries', 'agents.defaults.compaction', [
    ['enabled', 'Compact long conversations'],
    ['memoryFlush.softThresholdTokens', 'Memory save threshold (tokens)', 0, 500000],
  ]),
  ...group('Tool discovery', 'tools', [
    ['loopDetection.enabled', 'Detect repetitive tool calls'],
    ['toolSearch.enabled', 'Search a compact tool catalog'],
    ['toolSearch.searchDefaultLimit', 'Default tool results', 1, 50],
    ['toolSearch.maxSearchLimit', 'Maximum tool results', 1, 50],
  ]),
  ...group('Group tasks', 'tools.swarm', [
    ['enabled', 'Collect results from parallel agents'],
    ['maxConcurrent', 'Concurrent children per group', 1, 32],
    ['maxChildrenPerGroup', 'Live children per group', 1, 100],
    ['maxTotalPerGroup', 'Total children per group', 1, 500],
    ['waitTimeoutSecondsMax', 'Maximum wait (seconds)', 1, 86400],
  ]),
  ...group('Memory search', 'memory.search', [
    ['enabled', 'Search memory'],
    ['rememberAcrossConversations', 'Remember across conversations'],
    ['experimental.sessionMemory', 'Search session transcripts (experimental)'],
    ['query.maxResults', 'Maximum recall results', 1, 100],
    ['store.vector.enabled', 'Use a vector index'],
    ['cache.enabled', 'Cache embeddings'],
    ['multimodal.enabled', 'Include media in memory search'],
    ['multimodal.maxFileBytes', 'Media size limit (bytes)', 1, 100000000],
  ]),
  ...group('Subagents', 'agents.defaults.subagents', [
    ['maxSpawnDepth', 'Delegation depth', 1, 5],
    ['maxConcurrent', 'Concurrent subagents', 1, 32],
    ['maxChildrenPerAgent', 'Active children per agent', 1, 20],
    ['runTimeoutSeconds', 'Run limit (seconds, 0 for unlimited)', 0, 86400],
    ['archiveAfterMinutes', 'Archive after (minutes)', 1, 43200],
  ]),
]

// Preserve shorthand toggles when an operator changes only a child limit.
export function preserveToolToggles(patch: Record<string, unknown>, current: unknown) {
  const tools = (current as { tools?: Record<string, unknown> } | null)?.tools
  const edits = patch.tools as Record<string, Record<string, unknown>> | undefined
  for (const key of ['swarm', 'toolSearch']) {
    if (edits?.[key] && typeof tools?.[key] === 'boolean' && !Object.hasOwn(edits[key], 'enabled')) {
      edits[key].enabled = tools[key]
    }
  }
  return patch
}

export function readOpenClawPreferences(config: unknown) {
  return [...channelFields(config), ...preferences].map(field => {
    const value = field.path.split('.').reduce<unknown>((current, key) =>
      typeof current === 'boolean' && key === 'enabled' ? current :
      current && typeof current === 'object' ? (current as Record<string, unknown>)[key] : undefined, config)
    if (field.channel) {
      const names = Array.isArray(value) ? value.map(entry => String(entry).replace(/^id:/iu, '')) : []
      const ids = names.join(', ')
      return { ...field, value: ids, ...(ids && !senderIds(field.channel, ids) ? { hint: 'Custom access rules detected. Editing replaces all rules for this channel with exact sender IDs.' } : {}) }
    }
    if (field.options && value !== undefined && (typeof value !== 'string' || !Object.hasOwn(field.options, value))) {
      return { ...field, value: null, custom: true }
    }
    return { ...field, value: typeof value === 'boolean' || typeof value === 'number' ||
      (typeof value === 'string' && field.options && Object.hasOwn(field.options, value)) ? value : null }
  })
}

export function buildOpenClawPreferencesPatch(changes: Record<string, string | number | boolean | null>, current?: unknown) {
  const patch: Record<string, unknown> = {}
  if (!Object.keys(changes).length) return null
  const fields = [...channelFields(current), ...preferences]
  const existing = current as { agents?: { defaults?: { elevatedDefault?: unknown } }; tools?: { elevated?: { allowFrom?: Record<string, unknown> } } } | undefined
  const hasAccess = Object.values(existing?.tools?.elevated?.allowFrom ?? {}).some(ids => Array.isArray(ids) && ids.length)
  let addingSender = false
  for (const [path, value] of Object.entries(changes)) {
    const field = fields.find(option => option.path === path)
    if (!field) return null
    const senders = field.channel ? senderIds(field.channel, value) : null
    if (field.channel && !senders) return null
    if (senders?.length) addingSender = true
    if (!field.channel && value !== null) {
      if (field.options) {
        if (typeof value !== 'string' || !Object.hasOwn(field.options, value)) return null
      } else if (field.min === undefined || field.max === undefined) {
        if (typeof value !== 'boolean') return null
      } else if (typeof value !== 'number' || !Number.isInteger(value) || value < field.min || value > field.max) return null
    }
    const keys = path.split('.')
    const leaf = keys.pop()!
    let branch = patch
    for (const key of keys) {
      branch[key] ??= {}
      branch = branch[key] as Record<string, unknown>
    }
    branch[leaf] = senders ?? value
  }
  // The bundled runtime falls back to "on" for allowlisted senders. Keep
  // elevation session-scoped on first setup, preserving explicit operator policy.
  if (addingSender && !hasAccess && existing?.agents?.defaults?.elevatedDefault == null &&
      !Object.hasOwn(changes, 'agents.defaults.elevatedDefault')) {
    const agents = (patch.agents ??= {}) as Record<string, unknown>
    const defaults = (agents.defaults ??= {}) as Record<string, unknown>
    defaults.elevatedDefault = 'off'
  }
  return patch
}
