import { refreshGatewayProviderAuth } from './providerAuthService'

type Client = Parameters<typeof refreshGatewayProviderAuth>[0]
type Operation = 'login' | 'logout'
type Job = { operation: Operation; failures: number }

// A login can complete while the Gateway is starting or temporarily disconnected.
// Keep only the latest desired account. The RPC reads the saved store, never a cached token.
export function createGatewayAccountRefresh(
  connect: () => Promise<Client | undefined>,
  options: { retryMs?: number; warn?: () => void } = {},
) {
  let pending: Job | undefined
  let running: Promise<void> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined

  function schedule() {
    if (!pending || retry || pending.failures >= 12) return
    retry = setTimeout(() => {
      retry = undefined
      void drain()
    }, options.retryMs ?? Math.min(30_000, 500 * 2 ** pending.failures))
    retry.unref()
  }

  function drain(connected?: Client): Promise<void> {
    if (running) return running
    if (!pending) return Promise.resolve()
    clearTimeout(retry)
    retry = undefined
    running = (async () => {
      while (pending) {
        const job: Job = pending
        try {
          const client = connected ?? await connect()
          if (job !== pending) continue
          if (!client) throw new Error('Gateway not ready')
          // The live usage RPC also forces a full model catalog rebuild.
          // Settings can read fresh usage on demand after authRefresh clears its cache.
          await refreshGatewayProviderAuth(client, job.operation, false)
          if (pending === job) pending = undefined
        } catch {
          if (pending !== job) continue
          if (++job.failures === 1) options.warn?.()
          break
        }
      }
    })().finally(() => {
      running = undefined
      schedule()
    })
    return running
  }

  return {
    changed: async (operation: Operation) => {
      pending = { operation, failures: 0 }
      // Let OAuth completion return as soon as durable credentials have been saved.
      void drain()
    },
    pending: () => Boolean(pending),
    beforeTurn: async (client: Client, signal?: AbortSignal) => {
      if (!pending) return
      signal?.throwIfAborted()
      const joined = running
      const wait = async () => {
        await drain(client)
        if (pending && joined && !signal?.aborted) await drain(client)
      }
      let abort: (() => void) | undefined
      try {
        await Promise.race([wait(), new Promise<void>((_, reject) => {
          if (!signal) return
          abort = () => reject(signal.reason)
          signal.addEventListener('abort', abort, { once: true })
        })])
      } finally {
        if (abort) signal?.removeEventListener('abort', abort)
      }
      signal?.throwIfAborted()
      if (pending) throw new Error('The new OpenAI sign-in is saved. The Gateway is still refreshing the account. Your task was not sent. Try again shortly.')
    },
  }
}
