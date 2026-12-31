import type { OpenClawAgent } from '../types/nexus'

function skillTokens(value: string): Set<string> {
  const tokens = new Set<string>()
  for (const [token] of value.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)) {
    if (token.length >= 4 || /^(?:pdf|csv|sql|api|seo|svg|git|css|xml|ppt|ui|ux)$/.test(token)) tokens.add(token)
    if (tokens.size >= 80) break
  }
  return tokens
}

export function buildRelevantSkillHints(agent: OpenClawAgent | undefined, prompt: string): string {
  const enabledSkillIds = new Set(agent?.unlockedSkills || [])
  const knownSkills = (agent?.mds?.skillLibrary?.knownSkills || []).filter((skill) => enabledSkillIds.has(skill.id))
  if (!agent || !knownSkills.length) return ''
  const promptTokens = skillTokens(prompt)
  const explicit = new Set(Array.from(prompt.toLowerCase().matchAll(/(?:^|\s)[/$]([a-z0-9_-]+)\b/g), match => match[1]))
  const preferred = new Set(agent.mds?.skillLibrary?.preferredSkills || [])
  const scored = knownSkills
    .map((skill) => {
      const haystack = skillTokens(`${skill.id} ${skill.name} ${skill.description} ${skill.path || ''}`)
      let score = explicit.has(skill.id.toLowerCase()) ? 100 : preferred.has(skill.id) ? 0.75 : 0
      for (const token of promptTokens) if (haystack.has(token)) score += 1
      return { skill, score }
    })
    .filter((entry) => entry.score > 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)

  const selected = scored.length
    ? scored.map(({ skill }) => skill)
    : knownSkills
        .sort((a, b) => Number(preferred.has(b.id)) - Number(preferred.has(a.id)) || a.name.localeCompare(b.name))
        .slice(0, 8)

  if (!selected.length) return ''
  const skillLines = selected.map((skill) => {
    const exactPath = skill.path?.trim()
    return `- ${skill.id}: ${exactPath || 'path not indexed; use the Skills panel to resync before reading'}`
  })
  return [
    'Enabled skill files, if relevant. Read the exact SKILL.md path shown; do not rewrite it as ~/skills.',
    'Automnia shared skills live under the .openclaw skills root when listed there.',
    ...skillLines,
  ].join('\n')
}
