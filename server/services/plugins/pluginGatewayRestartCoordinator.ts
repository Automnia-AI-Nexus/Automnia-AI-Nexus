export type PluginGatewayRestartOptions = {
  reason?: string
  gateNewTurns?: boolean
  quietDuringAgentRunDrain?: boolean
}

export type PluginGatewayRestartResult = {
  restarted: boolean
  detail: string
}

export type PluginGatewayRestartRequest = PluginGatewayRestartResult & {
  scheduled: boolean
}

type RestartOptions = {
  force: true
  reason: string
  quietDuringAgentRunDrain: boolean
}

type PluginGatewayRestartCoordinatorDependencies = {
  debounceMs: number
  restart: (options: RestartOptions) => Promise<PluginGatewayRestartResult>
  holdGatewayAdmission: (reason: string, quiet: boolean) => () => void
  onResult?: (result: PluginGatewayRestartResult) => void
  onError?: (error: unknown) => void
  setTimeout?: typeof setTimeout
  clearTimeout?: typeof clearTimeout
  unrefTimeout?: (timer: ReturnType<typeof setTimeout>) => void
}

type ExternalPluginMutationResult = PluginGatewayRestartResult & {
  recoveryScheduled?: boolean
}

const DEFAULT_RESTART_REASON = 'plugin change queued gateway restart'

/**
 * Coalesce plugin-triggered restarts, including urgent requests, through one
 * queue. A request that arrives during a restart schedules one follow-up so a
 * config mutation made after the current process began shutting down is not
 * stranded until a later manual restart.
 */
export function createPluginGatewayRestartCoordinator(dependencies: PluginGatewayRestartCoordinatorDependencies) {
  const setTimer = dependencies.setTimeout || setTimeout
  const clearTimer = dependencies.clearTimeout || clearTimeout
  let timer: ReturnType<typeof setTimeout> | null = null
  let restartInFlight: Promise<PluginGatewayRestartResult> | null = null
  let runAgain = false
  let reason = DEFAULT_RESTART_REASON
  let quietDuringAgentRunDrain = false
  let releaseAdmission: (() => void) | null = null
  let requestGeneration = 0
  let restartSatisfiedGeneration = 0
  let latestRestartResult: PluginGatewayRestartResult | null = null
  const externalRestarts = new Set<Promise<PluginGatewayRestartResult>>()

  const releaseGatewayAdmission = () => {
    const release = releaseAdmission
    releaseAdmission = null
    release?.()
  }

  const updateRequest = (options: PluginGatewayRestartOptions) => {
    requestGeneration += 1
    if (options.reason) reason = options.reason
    if (options.quietDuringAgentRunDrain === true) quietDuringAgentRunDrain = true
    if (options.gateNewTurns && !releaseAdmission) {
      releaseAdmission = dependencies.holdGatewayAdmission(
        options.reason || DEFAULT_RESTART_REASON,
        options.quietDuringAgentRunDrain === true,
      )
    }
  }

  const run = (): Promise<PluginGatewayRestartResult> => {
    if (restartInFlight) {
      runAgain = true
      return restartInFlight
    }

    const task = (async () => {
      let result: PluginGatewayRestartResult = { restarted: false, detail: 'Gateway restart did not return a result.' }
      do {
        runAgain = false
        const generation = requestGeneration
        while (externalRestarts.size) await Promise.all(Array.from(externalRestarts))
        if (generation <= restartSatisfiedGeneration) {
          result = latestRestartResult || { restarted: true, detail: 'Gateway restart was already satisfied by a plugin mutation.' }
        } else {
          result = await dependencies.restart({
            force: true,
            reason,
            quietDuringAgentRunDrain,
          })
          if (result.restarted) {
            restartSatisfiedGeneration = Math.max(restartSatisfiedGeneration, generation)
            latestRestartResult = result
          }
        }
        dependencies.onResult?.(result)
      } while (runAgain)
      return result
    })()

    const tracked = task.finally(() => {
      restartInFlight = null
      if (!timer) {
        releaseGatewayAdmission()
        reason = DEFAULT_RESTART_REASON
        quietDuringAgentRunDrain = false
      }
    })
    restartInFlight = tracked
    return tracked
  }

  const schedule = (options: PluginGatewayRestartOptions = {}): PluginGatewayRestartRequest => {
    updateRequest(options)
    if (timer) clearTimer(timer)
    timer = setTimer(() => {
      timer = null
      void run().catch((error) => dependencies.onError?.(error))
    }, dependencies.debounceMs)
    dependencies.unrefTimeout?.(timer)

    return {
      restarted: false,
      scheduled: true,
      detail: `gateway restart queued in ${dependencies.debounceMs}ms`,
    }
  }

  const restartNow = (options: PluginGatewayRestartOptions = {}): Promise<PluginGatewayRestartResult> => {
    updateRequest(options)
    if (timer) {
      clearTimer(timer)
      timer = null
    }
    return run()
  }

  const cancelPending = () => {
    if (timer) {
      clearTimer(timer)
      timer = null
    }
    if (!restartInFlight) {
      releaseGatewayAdmission()
      reason = DEFAULT_RESTART_REASON
      quietDuringAgentRunDrain = false
    }
  }

  const withExternalRestart = <T extends ExternalPluginMutationResult>(operation: () => Promise<T>): Promise<T> => {
    const generation = requestGeneration
    let operationPromise: Promise<T>
    try {
      operationPromise = operation()
    } catch (error) {
      return Promise.reject(error)
    }

    const tracked = operationPromise.then((result) => {
      if (result.restarted || result.recoveryScheduled === true) {
        const outcome = { restarted: true, detail: result.detail }
        restartSatisfiedGeneration = Math.max(restartSatisfiedGeneration, generation)
        latestRestartResult = outcome
        return outcome
      }
      return { restarted: false, detail: result.detail }
    }, () => ({ restarted: false, detail: 'Plugin mutation did not restart the Gateway.' }))
      .finally(() => externalRestarts.delete(tracked))
    externalRestarts.add(tracked)
    return operationPromise
  }

  return { schedule, restartNow, cancelPending, withExternalRestart }
}
