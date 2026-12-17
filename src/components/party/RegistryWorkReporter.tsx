import { useEffect } from 'react'
import { useRegistryWork } from '../../hooks/useRegistryWork'
import type { CardWork } from '../../store/agentActivitySelector'
import type { RuntimeStatus } from '../../hooks/useRuntimeStatus'

export function RegistryWorkReporter({
  enabled,
  summary,
  onWork,
}: {
  enabled: boolean
  summary: RuntimeStatus | null
  onWork: (work: ReadonlyMap<string, CardWork>) => void
}) {
  const work = useRegistryWork(enabled, summary)
  useEffect(() => onWork(work), [onWork, work])
  return null
}
