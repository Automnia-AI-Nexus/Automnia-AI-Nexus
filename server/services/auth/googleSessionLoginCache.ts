export type GoogleSessionLogin = { token: string; account: unknown }

const GOOGLE_SESSION_LOGIN_CACHE_LIMIT = 64
const GOOGLE_SESSION_LOGIN_CACHE_TTL_MS = 30 * 60 * 1000

/** Keep the idempotent OAuth poll result only as long as its bounded session window. */
export class GoogleSessionLoginCache {
  private readonly entries = new Map<string, { value: GoogleSessionLogin; expiresAt: number }>()
  private readonly inFlight = new Map<string, Promise<GoogleSessionLogin | undefined>>()
  private readonly limit: number
  private readonly ttlMs: number
  private readonly now: () => number

  constructor(
    limit = GOOGLE_SESSION_LOGIN_CACHE_LIMIT,
    ttlMs = GOOGLE_SESSION_LOGIN_CACHE_TTL_MS,
    now: () => number = Date.now,
  ) {
    this.limit = limit
    this.ttlMs = ttlMs
    this.now = now
  }

  get(sessionId: string) {
    this.pruneExpired()
    const entry = this.entries.get(sessionId)
    if (!entry) return undefined
    this.entries.delete(sessionId)
    this.entries.set(sessionId, entry)
    return entry.value
  }

  /** Share one terminal OAuth poll while preserving retries for incomplete results. */
  async getOrCreate(sessionId: string, create: () => GoogleSessionLogin | undefined | Promise<GoogleSessionLogin | undefined>) {
    const cached = this.get(sessionId)
    if (cached) return cached
    const pending = this.inFlight.get(sessionId)
    if (pending) return pending

    // OAuth sessions are bounded to the same size as this cache. Keep the
    // pending map bounded too if a custom caller supplies a different limit.
    if (this.limit <= 0 || this.inFlight.size >= this.limit) {
      const value = await create()
      if (value) this.set(sessionId, value)
      return value
    }

    const shared = Promise.resolve().then(create).then((value) => {
      if (value) this.set(sessionId, value)
      return value
    }).finally(() => {
      if (this.inFlight.get(sessionId) === shared) this.inFlight.delete(sessionId)
    })
    this.inFlight.set(sessionId, shared)
    return shared
  }

  set(sessionId: string, value: GoogleSessionLogin) {
    this.pruneExpired()
    this.entries.delete(sessionId)
    if (this.limit <= 0 || this.ttlMs <= 0) return
    this.entries.set(sessionId, { value, expiresAt: this.now() + this.ttlMs })
    while (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
  }

  get size() {
    this.pruneExpired()
    return this.entries.size
  }

  private pruneExpired() {
    const now = this.now()
    for (const [sessionId, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(sessionId)
    }
  }
}
