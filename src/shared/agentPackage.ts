import { z } from 'zod/mini'

export const agentFileLimit = 256 * 1024
const line = (limit: number) => z.string().check(z.trim(), z.minLength(1), z.maxLength(limit), z.regex(/^[^\p{Cc}\p{Cf}\u2028\u2029]+$/u))
const notes = z.string().check(z.trim(), z.minLength(1), z.maxLength(16000), z.refine(value => !value.includes('\0')))
export const storeSkills = z.array(z.strictObject({
  id: z.string().check(z.maxLength(48), z.regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)),
  description: line(240),
  instructions: notes,
  manual: z.optional(z.boolean()),
})).check(z.maxLength(12), z.refine(items => new Set(items.map(item => item.id)).size === items.length, 'Duplicate skill ID'))

// Only inline raster images are portable. Never load a package-supplied URL.
const portrait = z.string().check(z.maxLength(128 * 1024), z.refine(value => {
  const parts = /^data:image\/(jpeg|png|webp);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(value)
  if (!parts || parts[2].length % 4) return false
  const bytes = atob(parts[2].slice(0, 16))
  return parts[1] === 'png' ? bytes.startsWith('\x89PNG\r\n\x1a\n')
    : parts[1] === 'jpeg' ? bytes.startsWith('\xff\xd8\xff')
    : bytes.startsWith('RIFF') && bytes.endsWith('WEBP')
}))

const schema = z.strictObject({
  format: z.literal('automnia.agent/v1'),
  name: line(60),
  role: line(120),
  personality: notes,
  instructions: notes,
  portrait: z.optional(portrait),
  memory: z.optional(notes),
  tools: z.optional(notes),
  skills: z._default(storeSkills, []),
})

export type AgentPackage = z.infer<typeof schema>
export function parseAgentFile(source: string): AgentPackage {
  if (new TextEncoder().encode(source).length > agentFileLimit) throw new Error('Choose an agent file under 256 KiB.')
  let data: unknown
  try { data = JSON.parse(source.replace(/^\uFEFF/, '')) } catch { throw new Error('This agent file is not valid JSON.') }
  const result = schema.safeParse(data)
  if (!result.success) throw new Error('Invalid Automnia v1 agent file. Check ' + (result.error.issues[0].path.join('.') || 'the package fields') + '.')
  return result.data
}
