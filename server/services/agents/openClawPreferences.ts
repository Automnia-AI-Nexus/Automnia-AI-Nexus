import { AUTOMNIA_COMPACTION_KEEP_RECENT_TOKENS } from '../gateway/compactionPolicy'

type Preference = { options?: Record<string, string>; hint?: string; group: string; path: string; label: string; min?: number; max?: number }

function group(name: string, prefix: string, fields: [string, string, number?, number?][]): Preference[] {
  return fields.map(([key, label, min, max]) => ({ group: name, path: prefix + '.' + key, label, min, max }))
}

function choice(group: string, path: string, label: string, options: Record<string, string>, hint?: string): Preference {
  return { group, path, label, options, hint }
}

const preferences: Preference[] = [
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
  ...group('Schedules', 'cron', [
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
    ['maxSummaryChars', 'Maximum summary characters', 1000, 200000],
    ['recentTurnsPreserve', 'Recent turns to preserve', 0, 12],
    ['qualityGuard.enabled', 'Check summary quality'],
    ['qualityGuard.maxRetries', 'Summary retries', 0, 5],
    ['midTurnPrecheck.enabled', 'Check context during each turn'],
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
  return preferences.map(field => {
    const value = field.path.split('.').reduce<unknown>((current, key) =>
      typeof current === 'boolean' && key === 'enabled' ? current :
      current && typeof current === 'object' ? (current as Record<string, unknown>)[key] : undefined, config)
    return { ...field, value: typeof value === 'boolean' || typeof value === 'number' ||
      (typeof value === 'string' && field.options && Object.hasOwn(field.options, value)) ? value : null }
  })
}

export function buildOpenClawPreferencesPatch(changes: Record<string, string | number | boolean | null>) {
  const patch: Record<string, unknown> = {}
  if (!Object.keys(changes).length) return null
  for (const [path, value] of Object.entries(changes)) {
    const field = preferences.find(option => option.path === path)
    if (!field) return null
    if (value !== null) {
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
    branch[leaf] = value
  }
  return patch
}
