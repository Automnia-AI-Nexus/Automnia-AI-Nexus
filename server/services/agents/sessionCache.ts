/** Bound per-chat routing state while retaining the sessions of active turns.
 * A subsequent call can hydrate an expired session from the local archive. */
export class SessionCache<T> extends Map<string, T> {
  private readonly active: (value: T) => boolean
  private readonly limit: number

  constructor(active: (value: T) => boolean, limit = 1024) {
    super()
    this.active = active
    this.limit = limit
  }

  override set(key: string, value: T) {
    this.delete(key)
    super.set(key, value)
    if (this.size > this.limit) {
      for (const [oldest, item] of this) {
        if (oldest !== key && !this.active(item)) this.delete(oldest)
        if (this.size <= this.limit) break
      }
    }
    return this
  }
}
