/** Request cancellation without allowing a stalled source to hold the reader lock. */
export function releaseStreamReader<T>(reader: ReadableStreamDefaultReader<T>): void {
  void reader.cancel().catch(() => undefined)
  reader.releaseLock()
}
