export type TeamPreset = { id: string; name: string; agentIds: string[] }
export const STORAGE_KEY = 'automnia:team-presets:v1'
export const teamsChanged = 'automnia:teams-changed'

export function parseTeams(raw: string | null): TeamPreset[] {
  const value: unknown = JSON.parse(raw || '[]')
  if (!Array.isArray(value)) throw new Error('Invalid team library')
  const result: TeamPreset[] = []
  const keys = new Set<string>()
  for (const team of value) {
    if (!team || typeof team.id !== 'string' || !team.id.trim() || keys.has(team.id)
      || typeof team.name !== 'string' || !team.name.trim()
      || !Array.isArray(team.agentIds) || !team.agentIds.length || team.agentIds.length > 6
      || team.agentIds.some((id: unknown) => typeof id !== 'string' || !id.trim())
      || new Set(team.agentIds).size !== team.agentIds.length) continue
    keys.add(team.id)
    result.push({ id: team.id, name: team.name.trim(), agentIds: team.agentIds })
    if (result.length === 20) break
  }
  return result
}

export function readTeams(): TeamPreset[] {
  try { return parseTeams(localStorage.getItem(STORAGE_KEY)) } catch { return [] }
}

export function watchTeams(refresh: () => void) {
  const changed = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) refresh()
  }
  window.addEventListener('storage', changed)
  window.addEventListener(teamsChanged, refresh)
  return () => {
    window.removeEventListener('storage', changed)
    window.removeEventListener(teamsChanged, refresh)
  }
}

// A second window can edit presets while the dialog is open. Never overwrite
// a newer library, or replace a damaged one with an empty fallback.
export function writeTeams(expected: TeamPreset[], next: TeamPreset[]) {
  const raw = localStorage.getItem(STORAGE_KEY)
  const current = parseTeams(raw)
  if (raw && JSON.parse(raw).length !== current.length) throw new Error('Some saved teams could not be read. Your original data was preserved.')
  if (JSON.stringify(expected) !== JSON.stringify(current)) return false
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  window.dispatchEvent(new Event(teamsChanged))
  return true
}
