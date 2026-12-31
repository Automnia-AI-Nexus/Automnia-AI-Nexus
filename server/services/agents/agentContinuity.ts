import { privateTurn } from '../../../src/shared/recallPolicy'
import { constants, promises as fs } from 'node:fs'
import path from 'node:path'
import { ControlFileConflict, controlFileRevision, writeAtomicControlFile } from '../filesystem/atomicControlFile'

const sensitive = /\b(?:pass(?:word|code|phrase)|api[-_ ]?key|access[-_ ]?key|secret|token|bearer|authorization|cookie|private key|recovery code|credit card|ssn|otp)\b|\[redacted|-----BEGIN |[\w-]{40,}/i
export { privateTurn } from '../../../src/shared/recallPolicy'

function canJournalTurn(message: string, reply: string) {
  return !privateTurn.test(message) && !sensitive.test(message) && !sensitive.test(reply)
}

// Only a short, direct user statement can become an editable durable note.
// Do not infer facts from an assistant answer, a question, or pasted content.
export function agentFact(message: string) {
  const text = message.trim().replace(/^\/new\s+/i, '')
  if (text.length > 320 || /[\r\n?<>]/.test(text) || sensitive.test(text) || privateTurn.test(text)) return
  const fact = text.replace(/^(?:please\s+)?remember(?:\s+that|\s+this)?[,:]?\s+/i, '')
  if (fact === text && !/^(?:from now on,?\s+)?(?:you (?:manage|are responsible for|are assigned to|no longer manage)|your (?:primary |assigned )?(?:role|project|client|(?:\w+ )?channel|assignment) is)\s+\S/i.test(text)) return
  if (!fact || /^(?:what|when|where|how|whether|who|why|which|if|do you|to|this$)\b/i.test(fact)) return
  return fact.replace(/\s+/g, ' ').trim()
}

export async function rememberAgentFact(root: string, message: string, redact: (text: string) => string) {
  const fact = agentFact(message)
  if (!fact || redact(fact) !== fact) return
  const file = path.join(root, 'MEMORY.md')
  if (!(await fs.lstat(root)).isDirectory()) throw new Error('Invalid agent directory')
  for (let attempt = 0; ; attempt++) {
    const info = await fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return undefined
    })
    if (info && (!info.isFile() || info.size > 2_000_000)) throw new Error('Invalid agent memory file')
    const before = info ? await fs.readFile(file, 'utf8') : ''
    const line = '- User note: ' + fact
    // A user may intentionally revert a correction. Compare only the most
    // recent user note, even if automated content follows it.
    if (before.split(/\r?\n/).findLast(note => note.startsWith('- User note: '))?.trimEnd() === line) return
    const next = (before.trimEnd() || '# MEMORY.md') + '\n' + line + '\n'
    if (Buffer.byteLength(next) > 2_000_000) throw new Error('Agent memory file is full')
    try {
      await writeAtomicControlFile(file, next, controlFileRevision(before))
      return
    } catch (error) {
      if (!(error instanceof ControlFileConflict) || attempt >= 3) throw error
    }
  }
}

export function gatewayJournalEntry(message: string, reply: string, redact: (text: string) => string) {
  if (!message.trim() || !reply.trim() || agentFact(message) || !canJournalTurn(message, reply)) return
  const clean = (s: string) => redact(s).replace(/\s+/g, ' ').trim()
  const prompt = clean(message)
  const outcome = clean(reply)
  if (!prompt || !outcome || !canJournalTurn(prompt, outcome)) return
  return '[turn] completed | prompt: ' + prompt.slice(0, 120) + ' | outcome: ' + outcome.slice(0, 220)
}

// Keep entries with the agent even when it changes execution workspaces.
// Append in one write so simultaneous runs cannot truncate one another.
export async function appendJournalEntry(root: string, entry: string, now = new Date()) {
  if (!(await fs.lstat(root)).isDirectory()) throw new Error('Invalid agent directory')
  const journal = path.join(root, 'memory')
  await fs.mkdir(journal, { recursive: true, mode: 0o700 })
  if (!(await fs.lstat(journal)).isDirectory()) throw new Error('Invalid memory directory')
  const timestamp = now.toISOString()
  const day = timestamp.slice(0, 10)
  const filename = path.join(journal, day + '.md')
  const flags = constants.O_WRONLY | constants.O_APPEND | (constants.O_NOFOLLOW || 0)
  const line = '- ' + timestamp + ' | ' + entry.replace(/\s+/g, ' ').trim().slice(0, 1500) + '\n'
  try {
    await fs.writeFile(filename, '# ' + day + '\n\n' + line, { flag: 'ax', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    if (!(await fs.lstat(filename)).isFile()) throw new Error('Invalid memory file')
    const file = await fs.open(filename, flags)
    try { await file.write(line) } finally { await file.close() }
  }
}

// Never fall back to the project root. It may be shared by unrelated agents.
async function excerpt(root: string, file: string, limit: number, tail: boolean, redact: (text: string) => string, query = '') {
  const filename = path.join(root, file)
  try {
    if (!(await fs.lstat(filename)).isFile()) return
    const handle = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    try {
      const { size } = await handle.stat()
      const budget = file === 'MEMORY.md' ? 128 * 1024 : tail && query ? 16 * 1024 : 4 * limit
      const buffer = Buffer.alloc(Math.min(size, budget))
      const read = async (offset: number, length: number) => {
        const { bytesRead } = await handle.read(buffer, 0, length, offset)
        return buffer.toString('utf8', 0, bytesRead)
      }
      const source = file === 'MEMORY.md' && size > budget
        ? await read(0, budget / 2) + '\n…\n' + await read(size - budget / 2, budget / 2)
        : await read(tail ? size - buffer.length : 0, buffer.length)
      const text = redact(source.replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')).trim()
      if (tail) return selectNotes(text, limit, query, file === 'MEMORY.md') || undefined
      return text.replace(/\s+/g, ' ').slice(0, limit) || undefined
    } finally {
      await handle.close()
    }
  } catch { return undefined } // Optional files and concurrent edits must not block a turn.
}

// Keep standing assignments at the top, the best matching note, and recent
// corrections. Rank only redacted text and never expand the prompt budget.
function queryTerms(query: string) {
  return [...new Set(query.slice(0, 500).toLowerCase().match(/[\p{L}\d_-]{3,}/gu))]
    .filter(term => !/^(?:what|whats|which|the|with|you|your|and|are|was|how|that|for|this|have|can|please|remember)$/.test(term))
    .slice(0, 12)
}

// Match identifiers as tokens, not substrings (PR-12 must not match PR-120).
function matchingTerms(text: string, terms: string[]) {
  const words = new Set(text.toLowerCase().match(/[\p{L}\d_-]+/gu))
  return terms.filter(term => words.has(term))
}

function selectNotes(text: string, limit: number, query: string, durable: boolean) {
  const flat = text.replace(/\s+/g, ' ')
  if (flat.length <= limit) return flat
  const terms = queryTerms(query)
  const head = durable ? flat.slice(0, Math.floor(limit * 0.4)) : ''
  let best = ''
  let score = 0
  if (terms.length) {
    for (const line of text.split(/\r?\n/)) {
      const lower = line.toLowerCase()
      const hits = matchingTerms(lower, terms)
      if (!hits.length || hits.length < score) continue
      const start = Math.max(0, lower.indexOf(hits[0]) - 90)
      best = line.slice(start, start + Math.floor(limit * 0.34)).replace(/\s+/g, ' ').trim()
      score = hits.length // Newer entries win ties.
    }
  }
  const separator = ' … '
  let prefix = head ? head + separator : ''
  if (best && !head.includes(best) && !flat.slice(prefix.length - limit).includes(best)) prefix += best + separator
  return prefix + flat.slice(prefix.length - limit)
}

export async function readAgentMemory(root: string, redact: (text: string) => string, query = '', compact = false) {
  const journal = path.join(root, 'memory')
  const result: Record<string, string> = {}
  const terms = queryTerms(query)
  async function readJournal() {
    if (compact) return []
    const notes = (await fs.lstat(journal).catch(() => null))?.isDirectory()
      ? (await fs.readdir(journal).catch(() => [] as string[]))
        .filter(file => /^\d{4}-\d{2}-\d{2}\.md$/.test(file)).sort().slice(terms.length ? -14 : -2)
      : []
    return Promise.all(notes.map(async file => {
      const name = 'memory/' + file
      return [name, await excerpt(root, name, 500, true, redact, query)] as const
    }))
  }
  const [durable, recent] = await Promise.all([
    excerpt(root, 'MEMORY.md', compact ? 720 : 1050, true, redact, query),
    readJournal(),
  ])
  if (durable) result['MEMORY.md'] = durable
  if (compact) return result
  // Always keep the latest day. Use the other slot for the strongest
  // relevant older day, preferring the more recent one on equal scores.
  let score = terms.length ? 1 : 0
  let match: typeof recent[number] | undefined
  const available = recent.filter(row => row[1])
  for (const row of available.slice(0, -1)) {
    if (!row[1]) continue
    const lower = row[1].toLowerCase()
    const hits = matchingTerms(lower, terms).length
    if (hits >= score) { score = hits; match = row }
  }
  for (const row of [match, available.at(-1)]) if (row?.[1]) result[row[0]] = row[1]
  return result
}

export async function readAgentContinuity(root: string, redact: (text: string) => string, query = '') {
  const files: [string, number][] = [
    ['IDENTITY.md', 360], ['AGENTS.md', 1100], ['SOUL.md', 400], ['TOOLS.md', 420],
  ]
  const [profile, memory] = await Promise.all([
    Promise.all(files.map(async ([file, limit]) => [file, await excerpt(root, file, limit, false, redact)] as const)),
    readAgentMemory(root, redact, query),
  ])
  return { ...Object.fromEntries(profile.filter(([, text]) => text)), ...memory } as Record<string, string>
}

export function configuredChannels(agentId: string, bindings: { agentId: string; match?: { channel?: string } }[] = []) {
  if (!Array.isArray(bindings)) return []
  return [...new Set(bindings.flatMap(binding => {
    const name = binding?.match?.channel
    return binding?.agentId === agentId && typeof name === 'string' && /^[\w.-]{1,64}$/.test(name) ? [name] : []
  }))].slice(0, 32)
}
