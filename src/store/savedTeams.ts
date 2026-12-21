export type TeamPreset = { id: string; name: string; agentIds: string[] }
export const STORAGE_KEY = 'automnia:team-presets:v1'
export function readTeams(): TeamPreset[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    if (!Array.isArray(value)) return []
    return value.filter((item): item is TeamPreset => item && typeof item.id === 'string' && typeof item.name === 'string' && Array.isArray(item.agentIds) && item.agentIds.length <= 6 && item.agentIds.every((id: unknown) => typeof id === 'string')).slice(0, 20)
  } catch { return [] }
}
