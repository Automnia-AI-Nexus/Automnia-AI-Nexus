// Some Windows OpenClaw workers generate this warning thousands of times
// during startup. Limit it before Node formats and forwards it to the host.
if (process.platform === 'win32' && process.env.AUTOMNIA_MANAGED_GATEWAY_STARTUP === 'defer') {
  const emitWarning = process.emitWarning
  let reportedFileDescriptorWarning = false
  process.emitWarning = function (warning, ...args) {
    const message = typeof warning === 'string' ? warning : warning?.message
    if (typeof message === 'string' && /^File descriptor \d+ closed but not opened in unmanaged mode$/u.test(message)) {
      if (reportedFileDescriptorWarning) return
      reportedFileDescriptorWarning = true
    }
    return Reflect.apply(emitWarning, this, [warning, ...args])
  }
}
