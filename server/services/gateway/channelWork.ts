import { createHash } from 'node:crypto'
import { INTERNAL_CHANNEL_NAMES, isKnownTrafficChannel } from '../runtime/channelTraffic'

export type ChannelWork = {
  run: string
  agentId: string
  channel: string
  label: string
  updatedAt: number
  startedAt: number
  tools: string[]
}

export function workLabel(value: unknown) {
  return typeof value === 'string' && /^(?:Using [a-z0-9_.:-]{1,65}|Running a tool|Thinking|Queued|Reviewing results|Compacting context|Writing reply|Running (?:git (?:status|diff|log|show|fetch|pull)|npm (?:test|run|install|ci)|node|python3?|pytest|rg|pnpm|yarn|tsc|Get-ChildItem|Get-Content))$/iu.test(value)
    ? value : 'Preparing a response'
}

export function createChannelWork(now: () => number) {
  // Keep only public activity summaries. Never retain session keys, arguments,
  // output, reasoning, or message bodies in this transient view.
  const runs = new Map<string, ChannelWork>()
  function update(run: string, channel: string, agentId: string, label: string) {
    const previous = runs.get(run)
    const time = now()
    const tools = previous?.tools ?? []
    const record = /^(Using |Running )/.test(label) && label !== previous?.label
    runs.delete(run)
    runs.set(run, {
      run, channel, agentId: agentId || previous?.agentId || '', label,
      updatedAt: time, startedAt: previous?.startedAt ?? time,
      tools: record ? [...tools.slice(-7), label] : tools,
    })
    if (runs.size > 50) runs.delete(runs.keys().next().value!)
  }

  function observe(event: string, payload: Record<string, unknown>) {
    if (!['agent', 'session.tool', 'chat'].includes(event) || typeof payload.runId !== 'string' || !payload.runId || payload.runId.length > 256) return
    const run = 'gw-' + createHash('sha256').update(payload.runId).digest('hex').slice(0, 20)
    const previous = runs.get(run)
    const route = typeof payload.sessionKey === 'string' && /^agent:([a-z0-9_-]{1,80}):([a-z0-9_-]{1,32}):(?:(direct|group|channel|dm):)?/iu.exec(payload.sessionKey)
    const channel = route ? route[2].toLowerCase() : previous?.channel
    const agent = route ? route[1] : previous?.agentId
    // Telegram has its own authoritative progress stream, including DM routes
    // that use an unqualified main session. Avoid double counting those runs.
    if (!agent || !channel || channel === 'telegram') return
    if (channel !== 'cron' && !isKnownTrafficChannel(channel)) {
      // Plugin channels use the same peer-qualified routes. Never treat
      // an internal session name as a channel.
      if (channel === 'control-center' || INTERNAL_CHANNEL_NAMES.some(name => name === channel)) return
      if (previous?.channel !== channel && !(route && route[3])) return
    }
    const data = payload.data && typeof payload.data === 'object' ? payload.data as Record<string, unknown> : payload
    const phase = String(data.phase ?? data.state ?? data.status ?? payload.phase ?? payload.state ?? '').toLowerCase()
    if (event === 'chat' || payload.stream === 'lifecycle') {
      if (['end','error','aborted','final','cancelled','canceled','failed','completed','finished'].includes(phase)) runs.delete(run)
      else if (phase === 'start' || phase === 'delta') update(run, channel, agent, phase === 'start' ? 'Thinking' : 'Writing reply')
    } else if (event === 'session.tool' || payload.stream === 'tool') {
      if (['result','end','error','complete','completed','finished','failed','done'].includes(phase)) {
        if (previous) update(run, channel, agent, 'Reviewing results')
      } else if (['start','started','begin','running','call'].includes(phase)) {
        const name = data.name ?? data.toolName ?? payload.toolName
        update(run, channel, agent, typeof name === 'string' ? workLabel('Using ' + name) : 'Running a tool')
      }
    } else if (/^(command|exec|shell)$/.test(String(payload.stream))) {
      update(run, channel, agent, /^(end|result|error|completed|finished|failed|done)$/.test(phase) ? 'Reviewing results' : 'Using exec')
    } else if (payload.stream === 'thinking') update(run, channel, agent, 'Thinking')
    else if (payload.stream === 'assistant') update(run, channel, agent, 'Writing reply')
  }

  function current() {
    const cutoff = now() - 5 * 60_000
    for (const [key, item] of runs) if (item.updatedAt < cutoff) runs.delete(key)
    return [...runs.values()].reverse()
  }

  return {
    observe,
    telegram(signal: { run: string; agentId: string; phase: string; label: string }) {
      if (signal.phase === 'received' || signal.phase === 'working') update(signal.run, 'telegram', signal.agentId, signal.label)
      else runs.delete(signal.run)
    },
    clear(disconnected = false) {
      for (const [key, item] of runs) if (!disconnected || item.channel !== 'telegram') runs.delete(key)
    },
    list(channel?: string) {
      return current().filter(item => item.channel !== 'cron' && (!channel || item.channel === channel)).slice(0, 12)
    },
    registry() {
      return current().filter(item => item.agentId).map(({ agentId, channel, label }) => ({ agentId, channel, label }))
    },
  }
}
