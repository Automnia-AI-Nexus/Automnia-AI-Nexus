/** Coalesce a burst of updates while keeping the most recent value. */
function createLatestScheduler(callback, delayMs = 16) {
  let timer = null
  let latest
  return {
    push(value) {
      latest = value
      if (timer) return
      timer = setTimeout(() => {
        timer = null
        const valueToApply = latest
        latest = undefined
        callback(valueToApply)
      }, delayMs)
      timer.unref?.()
    },
    cancel() {
      if (timer) clearTimeout(timer)
      timer = null
      latest = undefined
    },
  }
}

module.exports = { createLatestScheduler }
