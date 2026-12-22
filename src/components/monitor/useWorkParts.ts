import { useEffect, useMemo, useState } from 'react'
import type { AgentActivityEvent } from '../../types/nexus'
import { buildWorkParts, type WorkPart } from './agentWorkTimeline'

const empty: WorkPart[] = []
const pending = new Map<number, (parts?: WorkPart[]) => void>()
let worker: Worker | undefined
let sequence = 0
let idleTimer: number | undefined

// One shared worker keeps a long conversation from spawning a thread per reply.
function timelineWorker() {
  window.clearTimeout(idleTimer)
  if (worker) return worker
  const thread = new Worker(new URL('./workTimeline.worker.ts', import.meta.url), { type: 'module' })
  thread.onmessage = ({ data }) => pending.get(data.id)?.(data.parts)
  thread.onerror = thread.onmessageerror = () => {
    thread.terminate()
    worker = undefined
    for (const finish of pending.values()) finish()
  }
  worker = thread
  return thread
}

function release(id: number) {
  pending.delete(id)
  if (pending.size || !worker) return
  window.clearTimeout(idleTimer)
  idleTimer = window.setTimeout(() => {
    worker?.terminate()
    worker = undefined
  }, 30000)
}

export function useWorkParts(events: AgentActivityEvent[], name: string) {
  const large = events.length >= 64 && typeof Worker !== 'undefined'
  const immediate = useMemo(() => large ? null : buildWorkParts(events, name), [large, events, name])
  const [result, setResult] = useState<{ first: string; name: string; parts: WorkPart[] }>()
  const first = events[0]?.id
  useEffect(() => {
    if (!large) return
    const id = ++sequence
    const finish = (parts?: WorkPart[]) => {
      release(id)
      setResult({ first, name, parts: parts ?? buildWorkParts(events, name) })
    }
    pending.set(id, finish)
    try {
      timelineWorker().postMessage({ id, events, name })
    } catch {
      finish()
    }
    return () => release(id)
  }, [events, first, large, name])
  return immediate ?? (result && result.name === name && result.first === first ? result.parts : empty)
}
