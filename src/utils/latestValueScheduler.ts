/**
 * Coalesce replaceable UI updates without delaying an explicit terminal flush.
 * This is intentionally small and environment-neutral so stream consumers can
 * use it in the renderer while tests inject a deterministic clock.
 */
export type LatestValueSchedulerOptions = {
  delayMs?: number
  schedule?: (callback: () => void, delayMs: number) => unknown
  cancel?: (handle: unknown) => void
}

export type LatestValueScheduler<T> = {
  push: (value: T) => void
  flush: () => void
  cancel: () => void
}

export function createLatestValueScheduler<T>(
  apply: (value: T) => void,
  options: LatestValueSchedulerOptions = {},
): LatestValueScheduler<T> {
  const delayMs = Math.max(0, Math.round(options.delayMs ?? 16))
  const schedule = options.schedule || ((callback: () => void, delay: number) => globalThis.setTimeout(callback, delay))
  const cancelHandle = options.cancel || ((handle: unknown) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>))
  let handle: unknown
  let pending = false
  let hasLatest = false
  let latest!: T

  const applyLatest = () => {
    if (!hasLatest) return
    const next = latest
    hasLatest = false
    apply(next)
  }

  const run = () => {
    handle = undefined
    pending = false
    applyLatest()
  }

  return {
    push(value) {
      latest = value
      hasLatest = true
      if (pending) return
      pending = true
      handle = schedule(run, delayMs)
    },
    flush() {
      if (pending) cancelHandle(handle)
      handle = undefined
      pending = false
      applyLatest()
    },
    cancel() {
      if (pending) cancelHandle(handle)
      handle = undefined
      pending = false
      hasLatest = false
    },
  }
}
