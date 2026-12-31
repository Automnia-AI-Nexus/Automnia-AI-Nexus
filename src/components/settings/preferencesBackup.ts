import { z } from 'zod/mini'
import { UI_SETTINGS_STORAGE_KEY } from './uiSettings'
import { CHANNEL_ACTIVITY_SETTINGS_STORAGE_KEY } from './channelActivitySettings'

export const MAX_PREFERENCES_BACKUP_BYTES = 1_000_000
const boolean = z.boolean()
const appearance = z.object({ whiteTheme: z._default(boolean, false), accentMode: z.enum(['no-blue', 'reference', 'ember', 'green']), formChrome: z.enum(['graphite', 'obsidian', 'warm']), density: z.enum(['compact', 'comfortable', 'spacious']), textSize: z._default(z.enum(['standard', 'large', 'extra-large']), 'large'), motion: z.enum(['standard', 'reduced']), highContrast: boolean, reducedGlow: boolean, neutralScrollbars: boolean, controlGlow: boolean })
const voice = z.object({ mode: z.enum(['local', 'online']), language: z.optional(z.string().check(z.regex(/^([a-z]{2})?$/))), vocabulary: z.optional(z.string().check(z.maxLength(1000))), microphoneDeviceId: z.optional(z.string().check(z.maxLength(512))), microphoneEnabled: z.optional(boolean), googleLocation: z.optional(z.enum(['us', 'eu'])), autoStop: boolean, pauseDurationMs: z.int().check(z.gte(600), z.lte(3000)), maxRecordingSeconds: z.int().check(z.gte(15), z.lte(300)), noiseSuppression: boolean, echoCancellation: boolean, autoGainControl: boolean })
const registry = z.object({ displayMode: z.enum(['grid8', 'grid10', 'list']), overlayPreset: z.enum(['rarity', 'original', 'epic-purple', 'graphite-glass', 'blueprint-grid']), rarityColorsEnabled: boolean, rarityFilter: z.enum(['all', 'common', 'rare', 'epic', 'legendary']), sortKey: z.enum(['party', 'level', 'name', 'rarity']), pinnedAgentIds: z.optional(z.array(z.string().check(z.maxLength(128))).check(z.maxLength(1000))) })
const consolePreferences = z.object({ parallelAgentChat: z._default(boolean, false), visible: boolean, width: z.int().check(z.gte(360), z.lte(760)), rememberDrafts: boolean })
const cursorAgent = z.object({ nuanceMode: z.optional(z.enum(["chat", "voice", "video"])), orchestrate: z.optional(boolean), enabled: boolean, agentId: z.string().check(z.maxLength(128)), includeClipboard: boolean })
const activity = z.object({ retentionLimit: z.union([z.literal(10), z.literal(25), z.literal(50), z.literal(100)]), autoTrim: boolean })
const mission = z.object({ title: z.string().check(z.maxLength(500)), description: z.string().check(z.maxLength(100_000)), complexity: z.number().check(z.gte(1), z.lte(100)), riskTolerance: z.number().check(z.gte(1), z.lte(100)), durationMode: z.enum(['instant', 'timed', 'continuous', 'indefinite']), durationValue: z.number().check(z.positive(), z.lte(100_000)), durationUnit: z.enum(['hours', 'days', 'weeks']), collaborationMode: z.enum(['hierarchical', 'parallel', 'specialist', 'sequential', 'swarm']), missionType: z.enum(['codeGeneration', 'planning', 'research', 'orchestration', 'memoryManagement']), requiredEvidence: z.optional(z.array(z.object({ kind: z.enum(['filesChanged', 'tests', 'build', 'humanPath', 'riskReview', 'runtimePreflight', 'teamSync']), label: z.string().check(z.maxLength(1000)), required: boolean, command: z.optional(z.string().check(z.maxLength(10_000))) })).check(z.maxLength(50))) })
const preferences = z.object({ appearance: z.optional(appearance), voice: z.optional(voice), cursorAgent: z.optional(cursorAgent), registry: z.optional(registry), console: z.optional(consolePreferences), activity: z.optional(activity), mission: z.optional(mission) })
export type PreferencesBackup = z.infer<typeof preferences>
export type PreferenceGroup = keyof PreferencesBackup
export const PREFERENCE_GROUP_LABELS: Record<PreferenceGroup, string> = { appearance: 'Appearance', voice: 'Voice and microphone', cursorAgent: 'Cursor agent', registry: 'Agent list', console: 'Agent chat panel', activity: 'Activity display', mission: 'Mission draft' }

export function serializePreferencesBackup(values: PreferencesBackup): string {
  return JSON.stringify({ format: 'automnia-preferences', version: 2, createdAt: new Date().toISOString(), preferences: preferences.parse(values) }, null, 2)
}

export function parsePreferencesBackup(text: string): PreferencesBackup {
  if (new TextEncoder().encode(text).byteLength > MAX_PREFERENCES_BACKUP_BYTES) throw new Error('This file is too large. Select a preferences backup smaller than 1 MB.')
  let raw: unknown
  try { raw = JSON.parse(text) } catch { throw new Error('This file is not valid JSON. Select an Automnia preferences backup.') }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('This file does not contain a preferences backup.')
  const source = raw as Record<string, unknown>
  let payload: unknown
  if (source.version === 2 && source.format === 'automnia-preferences') payload = source.preferences
  else if (source.version === 1) payload = { appearance: source[UI_SETTINGS_STORAGE_KEY], activity: source[CHANNEL_ACTIVITY_SETTINGS_STORAGE_KEY], voice: source.speech, registry: source.registry, console: source.console, mission: source.mission }
  else throw new Error('Unsupported backup version. Export a backup with a compatible Automnia version.')
  const result = preferences.safeParse(payload)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw new Error(`Invalid preference ${issue.path.join('.') || 'data'}: ${issue.message}`)
  }
  const recognized = Object.fromEntries(Object.entries(result.data).filter(([, value]) => value !== undefined)) as PreferencesBackup
  if (!Object.keys(recognized).length) throw new Error('No recognized preferences were found. No settings were changed.')
  return recognized
}
