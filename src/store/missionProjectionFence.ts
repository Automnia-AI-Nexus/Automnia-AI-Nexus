/** Invalidates late mission projections after stop/restart and newer reads. */
export function createMissionProjectionFence() {
  let pollingGeneration = 0
  let requestGeneration = 0
  let inFlightPollGeneration: number | null = null

  return {
    currentPollingGeneration: () => pollingGeneration,
    beginRequest: () => ++requestGeneration,
    beginPoll: (generation: number) => {
      if (generation !== pollingGeneration || inFlightPollGeneration === generation) return false
      inFlightPollGeneration = generation
      return true
    },
    endPoll: (generation: number) => {
      if (inFlightPollGeneration === generation) inFlightPollGeneration = null
    },
    invalidate: () => {
      pollingGeneration += 1
      requestGeneration += 1
    },
    isCurrent: (request: number, polling: number) => request === requestGeneration && polling === pollingGeneration,
  }
}
