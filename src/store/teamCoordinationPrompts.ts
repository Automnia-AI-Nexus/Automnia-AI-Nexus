import type { MissionDraft, OpenClawAgent } from '../types/nexus'
import { compactLine } from './runtimeActivity'

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function laneDirectiveFor(agent: OpenClawAgent, index: number): string {
  const roleText = `${agent.id} ${agent.name} ${agent.role} ${agent.className} ${agent.behaviorProfile}`.toLowerCase()
  if (roleText.includes('review') || roleText.includes('audit') || roleText.includes('risk') || roleText.includes('sentinel')) {
    return 'Own verification, risk checks, edge cases, and the shortest useful test plan.'
  }
  if (roleText.includes('build') || roleText.includes('engineer') || roleText.includes('executor') || roleText.includes('implementation')) {
    return 'Own implementation details, concrete file or command steps, and practical completion work.'
  }
  if (roleText.includes('coord') || roleText.includes('scope') || roleText.includes('strateg') || roleText.includes('architect') || index === 0) {
    return 'Own mission framing, priority order, dependencies, success conditions, and teammate alignment.'
  }
  if (roleText.includes('research') || roleText.includes('analyst')) {
    return 'Own facts, constraints, unknowns, and decision support.'
  }
  return 'Own the slice that best matches your role. Avoid duplicating teammates unless the task requires consensus.'
}

export function isCommanderAgent(_agent: OpenClawAgent, index = 0): boolean {
  // Only slot 1 (index 0) is the commander. Role titles like "Scope Commander"
  // or "Strategist" on non-slot-1 agents must not override party ordering.
  return index === 0
}

export function missionLaneTask(agent: OpenClawAgent, mission: MissionDraft, index: number, laneAgents: OpenClawAgent[]): string {
  const base = compactLine(mission.description || mission.title, 120)
  const directive = laneDirectiveFor(agent, index)
  if (isCommanderAgent(agent, index)) {
    return laneAgents.length > 1
      ? `Commander: assign ${laneAgents.length - 1} non-overlapping lanes, track blockers, synthesize final status. Goal: ${base}`
      : `Solo lane: execute the mission, track blockers, and synthesize final status. Goal: ${base}`
  }
  if (agent.behaviorProfile === 'auditor') {
    return `Verify risks, regressions, missing tests, and evidence. Goal: ${base}`
  }
  if (agent.behaviorProfile === 'researcher' || mission.missionType === 'research') {
    return `Research constraints, facts, unknowns, and decisions. Goal: ${base}`
  }
  if (agent.behaviorProfile === 'executor' || mission.missionType === 'codeGeneration') {
    return `Implement concrete edits/commands for claimed files and verify. Goal: ${base}`
  }
  return `${directive} Goal: ${base}`
}

export function buildCommanderDelegationBrief(commander: OpenClawAgent, mission: MissionDraft, laneAgents: OpenClawAgent[]): string {
  const workerLines = laneAgents
    .filter((agent) => agent.id !== commander.id)
    .map((agent, index) => `A${index + 2} ${agent.id}: ${compactLine(missionLaneTask(agent, mission, index + 1, laneAgents), 150)}`)
  return [
    `Commander ${commander.id}: assign lanes first; keep implementation/review/research separate; use TEAM_SYNC; call blockers; final review includes residual risk.`,
    workerLines.length ? workerLines.join('\n') : '- No teammate lanes available; own the full loop.',
  ].join('\n')
}

export function directedAssignmentForAgent(agent: OpenClawAgent, index: number, prompt: string): string | null {
  const labels = [
    String(index + 1),
    `#${index + 1}`,
    `slot\\s*${index + 1}`,
    `agent\\s*${index + 1}`,
    `@${escapeRegExp(agent.id)}`,
    escapeRegExp(agent.id),
    escapeRegExp(agent.id.replace(/^hn-/, '')),
    escapeRegExp(agent.name),
  ]
  const pattern = new RegExp(`^\\s*(?:${labels.join('|')})\\s*[:\\-]\\s+(.+)$`, 'i')
  const matches = prompt
    .split(/\r?\n/)
    .map((line) => line.match(pattern)?.[1]?.trim())
    .filter((line): line is string => Boolean(line))
  return matches.length ? matches.join('\n') : null
}

export function buildParallelLanePrompt(agent: OpenClawAgent, prompt: string, laneAgents: OpenClawAgent[], index: number): string {
  const directed = directedAssignmentForAgent(agent, index, prompt)
  const assignment = directed || prompt
  const commanderBrief = isCommanderAgent(agent, index) && laneAgents.length > 1
    ? `${buildCommanderDelegationBrief(agent, { title: 'Direct Command', description: assignment, complexity: 50, riskTolerance: 30, durationMode: 'instant', durationValue: 1, durationUnit: 'hours', collaborationMode: 'parallel', missionType: 'planning' }, laneAgents)}\n`
    : ''
  return [
    `Lane ${index+1}/${laneAgents.length}: ${agent.name} (${agent.id})${index === 0 ? ' [commander]' : ''}. ${laneDirectiveFor(agent, index)}`,
    `Team: ${laneAgents.map((a)=>`${a.name} (${a.id})`).join(', ')}`,
    commanderBrief,
    assignment,
    '',
    'Continue/resume means inspect TEAM_SYNC briefly, keep your lane, append evidence. Do not use browser/canvas/gateway unless explicitly asked. Reply with files, result/blocker, next step.',
  ].join('\n')
}

export function shouldUseAdHocCoordinationForPrompt(prompt: string, laneAgents: OpenClawAgent[]): boolean {
  const text = prompt.trim().replace(/^(prompt:\s*)+/i, '').trim() || prompt.trim()
  if (!text || laneAgents.length <= 1) return false
  if (laneAgents.some((agent, index) => Boolean(directedAssignmentForAgent(agent, index, text)))) return true
  return /\b(mission|coordinate|orchestrate|parallel\s+lanes?|lanes?|split\s+(?:this|the\s+work|it)|delegate|delegation|assign\s+lanes?|commander|team\s*sync|TEAM_SYNC|claim\s+files?|work\s+together)\b/i.test(text)
}

