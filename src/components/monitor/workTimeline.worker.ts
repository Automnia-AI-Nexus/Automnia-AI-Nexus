import { buildWorkParts } from './agentWorkTimeline'
import type { AgentActivityEvent } from '../../types/nexus'

self.onmessage = ({ data }: MessageEvent<{ id: number; events: AgentActivityEvent[]; name: string }>) => {
  const { id, events, name } = data
  self.postMessage({ id, parts: buildWorkParts(events, name) })
}
