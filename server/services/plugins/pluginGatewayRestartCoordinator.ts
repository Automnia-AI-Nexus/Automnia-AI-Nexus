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

  const releaseGatewayAdmission = () => {
    const release = releaseAdmission
    releaseAdmission = null
    release?.()
  }

  const updateRequest = (options: PluginGatewayRestartOptions) => {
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
        result = await dependencies.restart({
          force: true,
          reason,
          quietDuringAgentRunDrain,
        })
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

  return { schedule, restartNow, cancelPending }
}
