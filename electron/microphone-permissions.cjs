/** Chromium still owns device capture. Native checks run only after a user action. */
function createMediaPermissions({ platform, systemPreferences, shell }, device) {
  if (device !== 'microphone' && device !== 'camera') throw new Error('Unsupported device')
  let pendingRequest = null
  const status = () => {
    if (platform === 'darwin' || platform === 'win32') {
      try {
        const value = systemPreferences.getMediaAccessStatus(device)
        if (value) return { status: value, platform }
      } catch { /* Older systems may lack the native query. Chromium still prompts. */ }
    }
    return { status: 'unknown', platform }
  }
  const request = async () => {
    const current = status()
    if (platform !== 'darwin' || current.status !== 'not-determined' || !systemPreferences.askForMediaAccess) return current
    if (!pendingRequest) {
      pendingRequest = systemPreferences.askForMediaAccess(device)
        .then(granted => ({ status: granted ? 'granted' : 'denied', platform }))
        .finally(() => { pendingRequest = null })
    }
    return pendingRequest
  }
  const openSettings = async () => {
    const url = platform === 'darwin'
      ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_' + (device === 'camera' ? 'Camera' : 'Microphone')
      : platform === 'win32' ? 'ms-settings:privacy-' + (device === 'camera' ? 'webcam' : 'microphone') : null
    if (!url) return false
    await shell.openExternal(url)
    return true
  }
  return { status, request, openSettings }
}
const createMicrophonePermissions = options => createMediaPermissions(options, 'microphone')
module.exports = { createMediaPermissions, createMicrophonePermissions }
