import { constants, promises as fs } from 'node:fs'
import path from 'node:path'

// Keep entries with the agent even when it changes execution workspaces.
// Append in one write so simultaneous runs cannot truncate one another.
export async function appendJournalEntry(root: string, entry: string, now = new Date()) {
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
async function excerpt(root: string, file: string, limit: number, tail: boolean, redact: (text: string) => string) {
  const filename = path.join(root, file)
  try {
    if (!(await fs.lstat(filename)).isFile()) return
    const handle = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    try {
      const { size } = await handle.stat()
      const buffer = Buffer.alloc(Math.min(size, 4 * limit))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, tail ? size - buffer.length : 0)
      const text = redact(buffer.toString('utf8', 0, bytesRead).replace(/<!--[\s\S]*?-->/g, ' '))
        .replace(/\s+/g, ' ').trim()
      return (tail ? text.slice(-limit) : text.slice(0, limit)) || undefined
    } finally {
      await handle.close()
    }
  } catch { return undefined } // Optional files and concurrent edits must not block a turn.
}

export async function readAgentContinuity(root: string, redact: (text: string) => string) {
  const journal = path.join(root, 'memory')
  const files: [string, number, boolean][] = [
    ['IDENTITY.md', 360, false], ['AGENTS.md', 1100, false], ['SOUL.md', 400, false],
    ['TOOLS.md', 420, false], ['MEMORY.md', 1050, true],
  ]
  const profile = Promise.all(files.map(async ([file, limit, tail]) =>
    [file, await excerpt(root, file, limit, tail, redact)] as const))
  const notes = (await fs.lstat(journal).catch(() => null))?.isDirectory()
    ? (await fs.readdir(journal).catch(() => [] as string[]))
      .filter(file => /^\d{4}-\d{2}-\d{2}\.md$/.test(file)).sort().slice(-2)
    : []
  const recent = Promise.all(notes.map(async file => {
    const name = 'memory/' + file
    return [name, await excerpt(root, name, 500, true, redact)] as const
  }))
  const entries = (await Promise.all([profile, recent])).flat()
  return Object.fromEntries(entries.filter(([, text]) => text)) as Record<string, string>
}

export function configuredChannels(agentId: string, bindings: { agentId: string; match?: { channel?: string } }[] = []) {
  if (!Array.isArray(bindings)) return []
  return [...new Set(bindings.flatMap(binding => {
    const name = binding?.match?.channel
    return binding?.agentId === agentId && typeof name === 'string' && /^[\w.-]{1,64}$/.test(name) ? [name] : []
  }))].slice(0, 32)
}
