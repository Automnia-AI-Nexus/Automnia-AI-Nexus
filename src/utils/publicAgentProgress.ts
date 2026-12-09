const progressActions: Record<string, string> = {
  analyze: 'Analyzing', analyse: 'Analysing', apply: 'Applying', build: 'Building',
  check: 'Checking', clean: 'Cleaning', compare: 'Comparing', confirm: 'Confirming',
  connect: 'Connecting', count: 'Counting', create: 'Creating', debug: 'Debugging', edit: 'Editing',
  examine: 'Examining', execute: 'Executing', fetch: 'Fetching', find: 'Finding',
  fix: 'Fixing', inspect: 'Inspecting', install: 'Installing', investigate: 'Investigating',
  list: 'Listing', load: 'Loading', look: 'Looking', open: 'Opening', prepare: 'Preparing',
  print: 'Printing', query: 'Querying', read: 'Reading', remove: 'Removing',
  resolve: 'Resolving', retry: 'Retrying', review: 'Reviewing', run: 'Running',
  save: 'Saving', search: 'Searching', start: 'Starting', test: 'Testing',
  trace: 'Tracing', try: 'Trying', update: 'Updating', use: 'Using',
  validate: 'Validating', verify: 'Verifying', write: 'Writing',
}
const progressLead = /^(?:(?:now|next|then)[,:]?\s+)?(?:i(?:['’]ll|\s+will)|i(?:['’]m|\s+am)\s+(?:now\s+)?going\s+to|let\s+me)\s+(?:now\s+)?([a-z]+)\b/i
const presentLead = /^(?:(?:now|next|then)[,:]?\s+)?i(?:['’]m|\s+am)\s+(?:(?:now|currently)\s+)?([a-z]+)\b/i
const coordinatedAction = new RegExp(`\\b(?:and|or|then)\\s+(?:${Object.keys(progressActions).join('|')})\\b`, 'i')
const deferredAction = /\b(?:if|unless|when|once|after|later|tomorrow|eventually|would|could|might)\b/i
const directActionLead = new RegExp(`^(?:(?:now|next|then)[,:]?\\s+)?(?:i(?:['’]m|\\s+am)\\s+(?:(?:now|currently)\\s+)?)?(?:${Object.values(progressActions).join('|')}|Working|Calling|Performing)\\b`, 'i')

/** Recognize a current action phrase without treating waiting or conditional plans as work in progress. */
export function isDirectActionProgress(text: string): boolean {
  return directActionLead.test(text.trim()) && !deferredAction.test(text) && !/\b(?:waiting|awaiting|pending)\b/i.test(text)
}

/** Display simple public action updates directly, retaining the authored event for replay and final-answer cleanup. */
export function formatPublicProgress(text: string): string {
  const source = text.trim()
  const lead = source.match(progressLead)
  const present = lead ? null : source.match(presentLead)
  const match = lead || present
  if (!match) return source
  const verb = match[1].toLowerCase()
  const action = lead ? progressActions[verb] : Object.values(progressActions).find(value => value.toLowerCase() === verb)
  if (typeof action !== 'string') return source
  const rest = source.slice(match[0].length)
  // Conditions, future plans, and coordinated clauses need the model's own
  // wording. Do not turn them into a claim that work is already underway.
  if (deferredAction.test(rest) || coordinatedAction.test(rest)) return source
  return `${action}${rest}`
}

function progressText(value: string) {
  return value.replace(/`([^`\r\n]+)`/g, '$1').replace(/\*\*([^*\r\n]+)\*\*/g, '$1')
    .replace(/\[([^\]\r\n]+)\]\([^\s)]+\)/g, '$1')
    .replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim()
}

// Activity buffers or reconnects can lose updates. Only infer intent lines
// when recorded updates confirm the surrounding work transcript.
const intentLine = /^(?:(?:now|next|then)[,:]?\s+)?(?:i(?:'ll| will)|let me)\s+(?:read|inspect|check|test|run|verify|remove|search|look|review|open|fetch|create|write|edit|apply|query|list|compare|start|use|examine|clean|try|retry|install|update|fix)\b/i
const transcriptActionLead = new RegExp(`^(?:(?:now|next|then)[,:]?\\s+)?(?:${Object.values(progressActions).join('|')}|Polling|Waiting|Killing|Stopping|Cancelling|Scanning|Locating|Monitoring)\\b`, 'i')
const gatedTranscriptAction = /\b(?:if you|once you|when you|after (?:your )?approval|later|tomorrow)\b/i

/** Remove recorded progress from a cumulative reply, preserving the answer verbatim. */
export function withoutPublicProgress(text: string, updates: readonly string[], options: { recoverMissingPrefix?: boolean } = {}): string {
  const source = text.trimStart()
  const known = new Set(updates.map(progressText).filter(Boolean))
  if (!known.size) return source
  const prefixes = [...known]
  let cursor = 0
  let confirmedEnd = 0
  let recovering = false
  const matchesAfterGap = new Set<string>()
  while (cursor < source.length) {
    const newline = source.indexOf('\n', cursor)
    const lineEnd = newline < 0 ? source.length : newline + 1
    const line = progressText(source.slice(cursor, lineEnd))
    if (!line) { cursor = lineEnd; continue }

    // Match complete lines, allowing paragraph/Markdown differences between
    // provider snapshots and the final transcript. Never cut a longer sentence.
    let end = lineEnd
    let matchEnd = 0
    let matched = ''
    while (end > cursor) {
      const candidate = progressText(source.slice(cursor, end))
      if (known.has(candidate)) { matchEnd = end; matched = candidate }
      if (end === source.length || !prefixes.some((prefix) => prefix.startsWith(`${candidate} `))) break
      const next = source.indexOf('\n', end)
      end = next < 0 ? source.length : next + 1
    }
    if (matchEnd) {
      cursor = matchEnd
      if (recovering) {
        matchesAfterGap.add(matched)
        // One coincidental match is not sufficient evidence to hide a plan.
        if (options.recoverMissingPrefix || matchesAfterGap.size >= 2) {
          confirmedEnd = matchEnd
          recovering = false
          matchesAfterGap.clear()
        }
      } else confirmedEnd = matchEnd
    } else if ((intentLine.test(line) && !deferredAction.test(line)) || (transcriptActionLead.test(line) && !gatedTranscriptAction.test(line))) {
      if (!recovering) { recovering = true; matchesAfterGap.clear() }
      cursor = lineEnd
    } else {
      break
    }
  }
  return source.slice(confirmedEnd).trimStart()
}
