export type RecruitProfileIssue = { field: 'name' | 'agentId' | 'role'; message: string }

export function validateRecruitProfile(profile: { name: string; agentId: string; role: string }, existingIds: ReadonlySet<string>): RecruitProfileIssue | null {
  if (!profile.name.trim()) return { field: 'name', message: 'Give your agent a name.' }
  if (!profile.agentId.trim()) return { field: 'agentId', message: 'Add an agent ID in Profile details.' }
  if (!/^[a-z0-9-]{3,60}$/.test(profile.agentId.trim())) return { field: 'agentId', message: 'Use 3–60 lowercase letters, numbers, or hyphens for the agent ID.' }
  if (existingIds.has(profile.agentId.trim())) return { field: 'agentId', message: 'That agent ID is already in use. Choose another in Profile details.' }
  if (!profile.role.trim()) return { field: 'role', message: 'Describe what this agent should do.' }
  return null
}
