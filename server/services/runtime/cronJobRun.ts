import type { GatewayClientLike } from '../gateway/gatewayChatService'

type RunResult = {
  ok?: boolean
  runId?: string
  enqueued?: boolean
  ran?: boolean
  reason?: string
  run?: { status?: string; completionStatus?: string; error?: string; deliveryStatus?: string; deliveryError?: string }
}

const refusals: Record<string, string> = {
  'already-running': 'This schedule already has a run in progress.',
  disabled: 'Resume this schedule before running it.',
  'invalid-spec': 'The scheduled session is invalid. Edit the schedule before running it.',
  'not-due': 'The scheduler declined an early run.',
  ownerless: 'The scheduled agent is unavailable. Check the assigned agent.',
  stopped: 'The scheduler stopped before this run could start.',
}

// Submit once. Losing the reply does not mean the Gateway lost the run.
export async function runGatewayCronJob(client: Pick<GatewayClientLike, 'request'>, id: string) {
  const result = await client.request('cron.run', { id, mode: 'force', waitTimeoutMs: 8_000 }, { timeoutMs: 25_000 }) as RunResult
  if (result?.ok !== true || result.ran === false) {
    throw new Error(refusals[result?.reason ?? ''] || 'The Gateway declined this run. Check the schedule and its assigned agent.')
  }
  const run = result.run
  if (run) {
    if (run.status !== 'ok' || run.deliveryStatus === 'failed' || (run.completionStatus && run.completionStatus !== 'succeeded')) {
      throw new Error(run.error || run.deliveryError || 'The scheduled run did not succeed. Check its run history.')
    }
    return { status: 'completed' as const, runId: result.runId }
  }
  if (result.enqueued === true && result.runId) return { status: 'queued' as const, runId: result.runId }
  if (result.ran === true) return { status: 'completed' as const, runId: result.runId }
  throw new Error('The Gateway did not confirm this run. Check its history before retrying.')
}
