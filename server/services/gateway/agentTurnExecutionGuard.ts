export type DeferredAgentTurnWork = () => void

export function createAgentTurnExecutionGuard(onIdle: (work: DeferredAgentTurnWork[]) => void) {
  let activeTurnCount = 0
  const deferredWork: DeferredAgentTurnWork[] = []

  const flushWhenIdle = () => {
    if (activeTurnCount > 0 || deferredWork.length === 0) return
    onIdle(deferredWork.splice(0))
  }

  return {
    begin(): () => void {
      activeTurnCount += 1
      let finished = false
      return () => {
        if (finished) return
        finished = true
        activeTurnCount = Math.max(0, activeTurnCount - 1)
        flushWhenIdle()
      }
    },
    isActive(): boolean {
      return activeTurnCount > 0
    },
    defer(work: DeferredAgentTurnWork): boolean {
      if (activeTurnCount === 0) return false
      deferredWork.push(work)
      return true
    },
  }
}
