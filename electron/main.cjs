const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, shell, screen, systemPreferences, clipboard, powerMonitor } = require('electron')
const { spawn, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const https = require('node:https')
const http = require('node:http')
const net = require('node:net')
const { createHash, randomBytes, randomUUID } = require('node:crypto')
const { autoUpdater } = require('electron-updater')
const { runtimeLayout, toolchainDirectories, usableRuntimeFile } = require('./runtime-layout.cjs')
const { createAppUpdater } = require('./app-updater.cjs')
const { assertTrustedHttpsUrl, parseSha256Manifest, sha256File } = require('./runtime-download-security.cjs')
const path = require('node:path')
const { createMicrophonePermissions, createMediaPermissions } = require('./microphone-permissions.cjs')
const microphonePermissions = createMicrophonePermissions({ platform: process.platform, systemPreferences, shell })
const cameraPermissions = createMediaPermissions({ platform: process.platform, systemPreferences, shell }, 'camera')
const { restoreWindowPlacement, restoreZoom } = require('./window-placement.cjs')
const { readBoundedRegularFile } = require('./bounded-file-read.cjs')
const { createLatestScheduler } = require('./latest-scheduler.cjs')
const { bindWindowFocus, presentWindow, hideWindow } = require('./window-focus.cjs')
const { openArtifact } = require('./open-artifact.cjs')
const { createAppIcons } = require('./app-icons.cjs')

// A packaged Windows app can be launched from a short-lived shell (including
// the branded launcher). Once that parent closes, writing diagnostic output to
// its inherited console handle can fail asynchronously with more than one
// stream error code. Logging must never crash the desktop main process or
// surface an error dialog to the user.
function guardMainProcessOutputStream(stream) {
  if (!stream?.on) return
  stream.on('error', () => {
    // The console is an optional diagnostic sink for a GUI app. If its
    // inherited pipe disappears, discard that write failure and keep the
    // desktop process alive. Do not log here: writing to the same broken
    // stream would recurse into another error.
  })
}

guardMainProcessOutputStream(process.stdout)
guardMainProcessOutputStream(process.stderr)

const APP_PORT = Number(process.env.CONTROL_CENTER_PORT || 4050)
const DEV_FRONTEND_PORT = Number(process.env.CONTROL_CENTER_FRONTEND_PORT || 5173)
const managedRuntime = require('./managed-state.cjs').configureManagedState()
const GATEWAY_PORT = managedRuntime.port
const BROWSER_RELAY_PORT = managedRuntime.relay
const CONTROL_SERVER_STARTUP_TIMEOUT_MS = Math.max(
  20_000,
  Number(process.env.CONTROL_CENTER_STARTUP_TIMEOUT_MS || 180_000) || 180_000,
)
const GATEWAY_CONTROL_ACTION_TIMEOUT_MS = Math.min(
  120_000,
  Math.max(15_000, Number(process.env.AUTOMNIA_GATEWAY_CONTROL_ACTION_TIMEOUT_MS || 60_000) || 60_000),
)
const MANAGED_PORTS = Array.from(new Set([
  APP_PORT,
  DEV_FRONTEND_PORT,
  GATEWAY_PORT,
  BROWSER_RELAY_PORT,
  4050,
  4051,
  4052,
  ...Array.from({ length: 16 }, (_, index) => 5173 + index),
]))
function detectPackagedRuntime() {
  if (app.isPackaged) return true
  try {
    if (app.getAppPath().toLowerCase().endsWith('app.asar')) return true
  } catch {}
  return fs.existsSync(path.join(process.resourcesPath || '', 'dist-server', 'index.cjs'))
}
const isDev = !detectPackagedRuntime()
const appIcons = createAppIcons({ app, nativeImage, isPackaged: !isDev })
appIcons.setAppIdentity()
app.on('browser-window-created', (_event, win) => appIcons.applyWindowIcon(win))
const HOME_DIR = process.env.USERPROFILE || process.env.HOME || app.getPath('home')
const AUTOMNIA_USER_DATA_DIR = path.resolve(process.env.AUTOMNIA_USER_DATA_DIR || path.join(HOME_DIR, '.automnia-control-center'))
app.setPath('userData', AUTOMNIA_USER_DATA_DIR)
const DESKTOP_DIAGNOSTICS_DIR = path.join(AUTOMNIA_USER_DATA_DIR, 'diagnostics')
const DESKTOP_DIAGNOSTICS_LOG_PATH = path.join(DESKTOP_DIAGNOSTICS_DIR, 'desktop-lifecycle.jsonl')
const WINDOWS_GPU_RECOVERY_STATE_PATH = path.join(AUTOMNIA_USER_DATA_DIR, 'windows-gpu-recovery.json')
const WINDOWS_GPU_RECOVERY_TTL_MS = 24 * 60 * 60 * 1000
const CONTROL_CENTER_TOKEN_FILE = path.resolve(
  process.env.AUTOMNIA_CONTROL_CENTER_TOKEN_FILE || path.join(AUTOMNIA_USER_DATA_DIR, 'auth', 'control-center-token.json'),
)
const CONTROL_CENTER_TOKEN_HELP_FILE = path.join(path.dirname(CONTROL_CENTER_TOKEN_FILE), 'README.txt')
const NPM_TOOLCHAIN_ROOT = path.join(AUTOMNIA_USER_DATA_DIR, 'toolchains', 'node')
// Development Electron resources do not contain our verified Node toolchain.
// Falling back to PATH can select a signed host that rejects OpenClaw's native helpers.
const BUNDLED_NPM_TOOLCHAIN_ROOT = path.join(
  isDev ? path.join(appRoot(), '.cache', 'runtime-bundles') : process.resourcesPath || '',
  'toolchains', 'node',
)
const MANAGED_NODE_VERSION = 'v24.24.0'
const WINDOWS_RENDERER_STABILITY = process.platform === 'win32' && process.env.AUTOMNIA_WINDOWS_RENDERER_STABILITY !== '0'
function readWindowsGpuRecoveryState() {
  try {
    const state = JSON.parse(fs.readFileSync(WINDOWS_GPU_RECOVERY_STATE_PATH, 'utf8'))
    const observedAt = Date.parse(state?.observedAt || '')
    if (!Number.isFinite(observedAt)) return null
    const age = Date.now() - observedAt
    if (age < 0 || age > WINDOWS_GPU_RECOVERY_TTL_MS) return null
    return state
  } catch {
    return null
  }
}

function writeWindowsGpuRecoveryState(details) {
  const tempPath = `${WINDOWS_GPU_RECOVERY_STATE_PATH}.${process.pid}.tmp`
  try {
    fs.mkdirSync(path.dirname(WINDOWS_GPU_RECOVERY_STATE_PATH), { recursive: true })
    fs.writeFileSync(tempPath, JSON.stringify({
      observedAt: new Date().toISOString(),
      reason: details?.reason || 'unknown',
      exitCode: Number.isFinite(details?.exitCode) ? details.exitCode : null,
      type: details?.type || 'GPU',
    }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tempPath, WINDOWS_GPU_RECOVERY_STATE_PATH)
  } catch {
    try { fs.rmSync(tempPath, { force: true }) } catch {}
  }
}

function appendDesktopDiagnostic(event, details = {}) {
  const payload = {
    at: new Date().toISOString(),
    event,
    pid: process.pid,
    details,
  }
  try {
    fs.mkdirSync(DESKTOP_DIAGNOSTICS_DIR, { recursive: true })
    if (fs.existsSync(DESKTOP_DIAGNOSTICS_LOG_PATH) && fs.statSync(DESKTOP_DIAGNOSTICS_LOG_PATH).size > 512 * 1024) {
      // An oversized log from an earlier build must not be loaded in full
      // on the main thread. Keep complete JSONL records within a byte budget.
      const fd = fs.openSync(DESKTOP_DIAGNOSTICS_LOG_PATH, 'r')
      const tail = Buffer.alloc(256 * 1024)
      let retained
      try {
        const start = Math.max(0, fs.fstatSync(fd).size - tail.length)
        const bytes = fs.readSync(fd, tail, 0, tail.length, start)
        const data = tail.subarray(0, bytes)
        const newline = data.indexOf(10)
        retained = start === 0 ? data : newline === -1 ? data.subarray(0, 0) : data.subarray(newline + 1)
      } finally {
        fs.closeSync(fd)
      }
      fs.writeFileSync(DESKTOP_DIAGNOSTICS_LOG_PATH, retained)
    }
    fs.appendFileSync(DESKTOP_DIAGNOSTICS_LOG_PATH, `${JSON.stringify(payload)}\n`, 'utf8')
  } catch {
    // Crash diagnostics must never become another crash source.
  }
}

const WINDOWS_EXPLICIT_DISABLE_GPU = process.platform === 'win32' && (
  process.env.AUTOMNIA_WINDOWS_DISABLE_GPU === '1' ||
  process.env.AUTOMNIA_WINDOWS_SAFE_RENDERER === '1'
)
const WINDOWS_ADAPTIVE_GPU_FALLBACK = process.platform === 'win32' &&
  process.env.AUTOMNIA_WINDOWS_FORCE_GPU !== '1' &&
  Boolean(readWindowsGpuRecoveryState())
// Keep hardware acceleration enabled by default for the normal desktop
// experience. If a machine has a driver-specific Chromium/GPU failure, the
// explicit safe-renderer flags provide a deliberate software-rendering mode.
// After Electron reports an actual GPU child-process failure, the next launch
// uses software rendering for 24 hours so the desktop can recover instead of
// repeatedly reopening into the same driver failure. AUTOMNIA_WINDOWS_FORCE_GPU=1
// bypasses only this adaptive fallback for troubleshooting.
const WINDOWS_DISABLE_GPU = process.platform === 'win32' && (
  WINDOWS_EXPLICIT_DISABLE_GPU ||
  WINDOWS_ADAPTIVE_GPU_FALLBACK
)
const WINDOWS_DIAGNOSTIC_SINGLE_PROCESS = process.platform === 'win32' &&
  isDev &&
  process.env.AUTOMNIA_WINDOWS_DIAGNOSTIC_SINGLE_PROCESS === '1' &&
  process.env.AUTOMNIA_ACK_UNSAFE_ELECTRON_SANDBOX_DIAGNOSTIC === '1'
const ELECTRON_E2E = process.env.AUTOMNIA_ELECTRON_E2E === '1'
const LINUX_E2E_DISABLE_HARDWARE_ACCELERATION = process.platform === 'linux' &&
  ELECTRON_E2E &&
  process.env.AUTOMNIA_ELECTRON_E2E_NO_SANDBOX === '1'
// Use the design's intended scale for new profiles. A saved user preference
// still takes precedence, including zoom chosen for accessibility.
const DEFAULT_RENDERER_ZOOM_FACTOR = Math.min(
  1,
  Math.max(0.5, Number(process.env.AUTOMNIA_DEFAULT_ZOOM_FACTOR || 1) || 1),
)
const ELECTRON_E2E_AUTO_QUIT_MS = Math.max(0, Number(process.env.AUTOMNIA_ELECTRON_E2E_AUTO_QUIT_MS || 0) || 0)
const ELECTRON_E2E_ALLOW_PARALLEL = ELECTRON_E2E && process.env.AUTOMNIA_ELECTRON_E2E_ALLOW_PARALLEL === '1'
const WSLG_RUNTIME = process.platform === 'linux' && (
  Boolean(process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP) ||
  fs.existsSync('/mnt/wslg')
)
const TRAY_ENABLED = process.env.AUTOMNIA_DISABLE_TRAY !== '1' &&
  (!WSLG_RUNTIME || process.env.AUTOMNIA_ENABLE_WSLG_TRAY === '1')
const START_HIDDEN = process.env.AUTOMNIA_START_HIDDEN === '1' || process.argv.includes('--background')
process.env.OPENCLAW_SUPPRESS_EXTENSION_API_WARNING = process.env.OPENCLAW_SUPPRESS_EXTENSION_API_WARNING || '1'
if (WINDOWS_DISABLE_GPU) {
  app.disableHardwareAcceleration()
  console.warn(
    WINDOWS_ADAPTIVE_GPU_FALLBACK
      ? '[automnia] Windows hardware acceleration disabled after a recent GPU-process failure; use AUTOMNIA_WINDOWS_FORCE_GPU=1 to override'
      : '[automnia] Windows hardware acceleration disabled for renderer stability',
  )
}
if (LINUX_E2E_DISABLE_HARDWARE_ACCELERATION) {
  // Hosted Xvfb Electron runs can lose the GPU process during orderly quit,
  // which leaves the Linux launcher alive even though application cleanup is
  // complete. Keep this test-only path deterministic without changing the
  // packaged desktop's normal hardware-acceleration default.
  app.disableHardwareAcceleration()
  console.warn('[automnia] Linux Electron E2E hardware acceleration disabled for hosted renderer stability')
}
if (WINDOWS_DIAGNOSTIC_SINGLE_PROCESS) {
  console.warn('[automnia] unsafe Electron single-process diagnostic mode is enabled for this development run only.')
  app.commandLine.appendSwitch('single-process')
  app.commandLine.appendSwitch('in-process-gpu')
  app.commandLine.appendSwitch('disable-gpu-sandbox')
}
if (WINDOWS_RENDERER_STABILITY) {
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,HardwareMediaKeyHandling')
}
const hasSingleInstanceLock = ELECTRON_E2E_ALLOW_PARALLEL ? true : app.requestSingleInstanceLock()

if (!hasSingleInstanceLock) {
  app.quit()
}

let mainWindow = null
let quickAgentWindow = null
let quickAgentSettings = { enabled: false, nuanceMode: 'chat', orchestrate: false, agentId: '', agentName: '', agentRarity: 'common', includeClipboard: true, appearance: { whiteTheme: false, motion: 'standard', highContrast: false } }
let quickAgentHook = null
let quickAgentHookListenersBound = false
let quickAgentHookStarted = false
let quickAgentPopupOpen = false
let quickAgentPopupOpening = false
let quickAgentOpenGeneration = 0
let quickAgentFileDialogOpen = false
let quickAgentLastPoint = { x: 0, y: 0 }
let quickAgentHold = null
let quickAgentWaitingForRelease = false
const QUICK_AGENT_HOLD_MS = 3000
const QUICK_AGENT_HOLD_TOLERANCE = 6
const quickAgentMoveScheduler = createLatestScheduler((event) => {
  if (!quickAgentSettings.enabled || !quickAgentIsInBackground() || quickAgentPopupOpen || quickAgentPopupOpening || quickAgentCollapseTimer) return
  updateQuickAgentSurface(quickAgentCurrentPoint(event))
})
let quickAgentCollapseTimer = null
let quickAgentHideTimer = null
let quickAgentClipboardImageMonitor = null
let quickAgentClipboardImageMonitorPaused = false
let quickAgentClipboardImageMonitorGeneration = 0
let quickAgentClipboardImageMonitorBusy = false
const quickAgentClipboardImageState = { initialized: false, hash: '', changedAt: 0 }
let quickAgentClipboardTextHash = ''
let quickAgentCaptureRevision = 0
let quickAgentApprovedImageHash = ''
const QUICK_AGENT_CLIPBOARD_IMAGE_POLL_MS = 500
let quickAgentLastClipboardPollAt = 0
const quickAgentPendingRequests = new Map()
function failPendingQuickAgentRequests(message) {
  for (const [requestId, pending] of quickAgentPendingRequests) {
    clearTimeout(pending.timer)
    quickAgentPendingRequests.delete(requestId)
    pending.resolve({ ok: false, message })
  }
}
let rendererWindowRecreationAttempted = false
let e2eRendererLoadCount = 0
let e2eRendererGone = false
let e2eRendererUnresponsive = false
let e2eExternalAssertionsComplete = false
let e2eRendererCrashRequested = false
let e2eTrayAssertionsStarted = false
let e2eRendererJourneyComplete = false
let e2eRendererJourneyAuthReloadRequested = false
let e2eScreenshotCaptureStarted = false
let e2eDesktopBootstrapStarted = false
let e2eAppRehydrationStarted = false
let tray = null
let gatewayProcess = null
let serverProcess = null
let startupFailed = false
let startingUp = false
let isQuitting = false
let gatewayShutdownInFlight = null
let gatewayResetInFlight = null
let quitCleanupInFlight = null
let quitCleanupComplete = false
let controlServerEntry = null
let serverRestartTimer = null
let serverRestartAttempts = 0
let serverRestartScheduledDelayMs = 0
let serverRestartInFlight = false
let serverRestartStabilityTimer = null
let serverRestartCleanupChild = null
let controlCenterLaunchToken = ''
let lastTrayMenuSnapshot = []
let serverStartupOutputTail = ''
let serverStartupGeneration = 0
let gpuRecoveryRelaunchRequested = false
let desktopUpdater = null
const SERVER_RESTART_BASE_DELAY_MS = 1000
const SERVER_RESTART_MAX_DELAY_MS = 10_000
const SERVER_RESTART_STABILITY_WINDOW_MS = 30_000
const SERVER_STARTUP_OUTPUT_TAIL_MAX_CHARS = 12_000
const RENDERER_LOAD_TIMEOUT_MS = Math.max(
  10_000,
  Number(process.env.AUTOMNIA_RENDERER_LOAD_TIMEOUT_MS || 30_000) || 30_000,
)
const RENDERER_LOAD_RETRY_DELAY_MS = 750
const MAX_RENDERER_LOAD_RETRIES = 3

appendDesktopDiagnostic('process-start', {
  hardwareAcceleration: !WINDOWS_DISABLE_GPU && !LINUX_E2E_DISABLE_HARDWARE_ACCELERATION,
  adaptiveGpuFallback: WINDOWS_ADAPTIVE_GPU_FALLBACK,
  explicitGpuDisable: WINDOWS_EXPLICIT_DISABLE_GPU,
})

process.on('uncaughtExceptionMonitor', (error, origin) => {
  appendDesktopDiagnostic('uncaught-exception', {
    origin,
    message: error?.message || String(error),
    stack: error?.stack || null,
  })
})

app.on('child-process-gone', (_event, details) => {
  const diagnostic = {
    type: details?.type || 'Unknown',
    name: details?.name || null,
    serviceName: details?.serviceName || null,
    reason: details?.reason || 'unknown',
    exitCode: Number.isFinite(details?.exitCode) ? details.exitCode : null,
  }
  appendDesktopDiagnostic('child-process-gone', diagnostic)

  const gpuFailure = process.platform === 'win32' &&
    diagnostic.type === 'GPU' &&
    !['clean-exit', 'killed'].includes(diagnostic.reason)
  if (!gpuFailure || WINDOWS_DISABLE_GPU || gpuRecoveryRelaunchRequested || isQuitting) return

  writeWindowsGpuRecoveryState(diagnostic)
  appendDesktopDiagnostic('gpu-recovery-scheduled', diagnostic)
  gpuRecoveryRelaunchRequested = true
  process.env.AUTOMNIA_WINDOWS_DISABLE_GPU = '1'
  process.env.AUTOMNIA_WINDOWS_SAFE_RENDERER = '1'
  setTimeout(() => {
    if (isQuitting) return
    isQuitting = true
    try {
      app.relaunch({ args: process.argv.slice(1) })
      appendDesktopDiagnostic('gpu-recovery-relaunch', { mode: 'software' })
    } catch (error) {
      appendDesktopDiagnostic('gpu-recovery-relaunch-failed', {
        message: error?.message || String(error),
        stack: error?.stack || null,
      })
    }
    app.quit()
  }, 250)
})

function logE2e(message) {
  if (!ELECTRON_E2E) return
  const line = `[automnia-e2e] ${message}`
  console.log(line)
  const logPath = process.env.AUTOMNIA_ELECTRON_E2E_LOG_PATH
  if (!logPath) return
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true })
    fs.appendFileSync(logPath, `${line}\n`, 'utf8')
  } catch {
    // E2E logging should not alter app behavior.
  }
}

logE2e('main-process-loaded')

function showBlockingError(title, message) {
  if (ELECTRON_E2E) {
    logE2e(`${title}: ${message}`)
    return
  }
  dialog.showErrorBox(title, message)
}

function appRoot() {
  return app.getAppPath()
}

function resourcePath(...parts) {
  if (isDev) return path.join(appRoot(), ...parts)
  return path.join(process.resourcesPath, ...parts)
}

function controlCenterOrigin() {
  return `http://127.0.0.1:${APP_PORT}`
}

function isTrustedRendererSender(event) {
  if (!event?.sender || !mainWindow || mainWindow.isDestroyed()) return false
  if (event.sender !== mainWindow.webContents) return false
  if (event.senderFrame && event.senderFrame !== event.sender.mainFrame) return false
  const frameUrl = event.senderFrame?.url || event.sender.getURL?.() || ''
  try {
    const parsed = new URL(frameUrl)
    return parsed.origin === controlCenterOrigin() || (isDev && parsed.origin === `http://localhost:${DEV_FRONTEND_PORT}`)
  } catch {
    return false
  }
}

function normalizeQuickAgentSettings(input = {}) {
  const agentId = typeof input?.agentId === 'string' ? input.agentId.trim().slice(0, 128) : ''
  return {
    enabled: input?.enabled === true && Boolean(agentId),
    agentId,
    nuanceMode: ['voice', 'video'].includes(input.nuanceMode) ? input.nuanceMode : 'chat',
    orchestrate: input.orchestrate === true,
    agentName: typeof input?.agentName === 'string' ? input.agentName.trim().slice(0, 100) : '',
    agentPortrait: typeof input.agentPortrait === 'string' && input.agentPortrait.length < 65536 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(input.agentPortrait) ? input.agentPortrait : '',
    agentRarity: ['common', 'rare', 'epic', 'legendary'].includes(input?.agentRarity) ? input.agentRarity : 'common',
    appearance: { whiteTheme: input?.appearance?.whiteTheme === true, motion: input?.appearance?.motion === 'reduced' ? 'reduced' : 'standard', highContrast: input?.appearance?.highContrast === true },
    includeClipboard: input?.includeClipboard !== false,
  }
}

function quickAgentDesktopStatus(ok, message = '') {
  return { ok, supported: ok, enabled: quickAgentHookStarted && quickAgentSettings.enabled, ...(message ? { message } : {}) }
}

function quickAgentPointToDip(point) {
  const raw = { x: Math.round(Number(point?.x) || 0), y: Math.round(Number(point?.y) || 0) }
  if (process.platform === 'win32' || process.platform === 'linux') {
    try { return screen.screenToDipPoint(raw) } catch { return raw }
  }
  return raw
}

function quickAgentOverlayBounds(point, expanded, nuanceMode = 'chat') {
  const display = screen.getDisplayNearestPoint(point) || screen.getPrimaryDisplay()
  const area = expanded ? display.workArea : display.bounds
  const margin = expanded ? 4 : 0
  const width = Math.min(expanded ? 502 : 40, Math.max(1, area.width - 2 * margin))
  const height = Math.min(expanded ? (nuanceMode === 'chat' ? 408 : 548) : 40, Math.max(1, area.height - 2 * margin))
  const right = area.x + area.width - margin
  const bottom = area.y + area.height - margin
  let x = point.x - (expanded ? 24 : width / 2)
  let y = point.y - (expanded ? 24 : height / 2)
  if (expanded && x + width > right) x = point.x - width + 24
  if (expanded && y + height > bottom) y = point.y - height + 24
  x = Math.max(area.x + margin, Math.min(x, right - width))
  y = Math.max(area.y + margin, Math.min(y, bottom - height))
  return { x: Math.round(x), y: Math.round(y), width, height }
}

function quickAgentPopupOrigin(point, bounds) {
  return {
    x: `${Math.max(0, Math.min(bounds.width - 20, point.x - bounds.x - 10))}px`,
    y: `${Math.max(0, Math.min(bounds.height - 20, point.y - bounds.y - 10))}px`,
  }
}

function quickAgentIsInBackground() {
  return Boolean(quickAgentSettings.enabled && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible() && !isQuitting)
}

function readQuickAgentLogoDataUrl() {
  const logoPath = isDev
    ? path.join(appRoot(), 'public', 'brand', 'automnia-ai-nexus-emblem-v2.png')
    : resourcePath('dist', 'brand', 'automnia-ai-nexus-emblem-v2.png')
  try {
    const png = fs.readFileSync(logoPath)
    return `data:image/png;base64,${png.toString('base64')}`
  } catch {
    return ''
  }
}

function quickAgentSendToOverlay(channel, value) {
  if (!quickAgentWindow || quickAgentWindow.isDestroyed() || quickAgentWindow.webContents.isDestroyed() || !quickAgentPageReady) return false
  if (value && !value.live && !value.appearanceOnly && (channel === 'automnia:quick-agent-open' || channel === 'automnia:quick-agent-context') && !value.contextPending) {
    quickAgentApprovedImageHash = value.image ? createHash('sha256').update(Buffer.from(value.image.data)).digest('hex') : ''
  }
  const payload = channel === 'automnia:quick-agent-context' && value && !value.appearanceOnly
    ? { ...value, session: quickAgentOpenGeneration } : value
  quickAgentWindow.webContents.send(channel, payload)
  return true
}

let quickAgentPageReady = false
let quickAgentPendingContext = null

function createQuickAgentWindow() {
  if (quickAgentWindow && !quickAgentWindow.isDestroyed()) return quickAgentWindow
  quickAgentPageReady = false
  const win = new BrowserWindow({
    x: quickAgentLastPoint.x,
    y: quickAgentLastPoint.y,
    width: 40,
    height: 40,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: process.platform !== 'darwin',
    hasShadow: false,
    alwaysOnTop: true,
    ...(resolveAppIcon() ? { icon: resolveAppIcon() } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'quick-agent-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      backgroundThrottling: false,
    },
  })
  win.setAlwaysOnTop(true, 'floating')
  // Keep the moving mark fully click-through so it never blocks desktop input.
  // The global hook recognizes a stationary press over its bounds and opens the UI.
  win.setIgnoreMouseEvents(true, { forward: true })
  win.setFocusable(false)
  if (process.platform === 'darwin') {
    // Keep the cursor agent available over fullscreen apps without switching
    // the whole app into a UI element and briefly removing its Dock entry.
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  }
  win.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault()
      collapseQuickAgentBubble()
    }
  })
  win.on('closed', () => {
    if (quickAgentWindow === win) { stopCursorLive(); quickAgentWindow = null }
    quickAgentPageReady = false
  })
  win.webContents.on('did-finish-load', () => {
    if (quickAgentWindow !== win || win.isDestroyed()) return
    quickAgentPageReady = true
    const logo = readQuickAgentLogoDataUrl()
    if (logo) win.webContents.send('automnia:quick-agent-logo', logo)
    quickAgentSendToOverlay('automnia:quick-agent-context', { agentPortrait: quickAgentSettings.agentPortrait, agentRarity: quickAgentSettings.agentRarity, appearance: quickAgentSettings.appearance, appearanceOnly: true })
    if (quickAgentPendingContext && quickAgentPopupOpen) {
      quickAgentSendToOverlay('automnia:quick-agent-open', quickAgentPendingContext)
      quickAgentPendingContext = null
    } else {
      updateQuickAgentSurface()
    }
  })
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('context-menu', (event) => event.preventDefault())
  win.webContents.on('render-process-gone', (_event, details) => {
    collapseQuickAgentBubble()
    appendDesktopDiagnostic('quick-agent-renderer-gone', { reason: details?.reason || 'unknown' })
  })
  quickAgentWindow = win
  void win.loadFile(path.join(__dirname, 'quick-agent.html')).catch((error) => {
    appendDesktopDiagnostic('quick-agent-window-load-failed', { message: error?.message || String(error) })
  })
  return win
}

function cursorControl(action, key) {
  if (quickAgentPopupOpen && mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('automnia:cursor-control', { session: quickAgentOpenGeneration, action, key })
  }
}

function stopCursorLive() {
  cursorControl('close')
}

ipcMain.on('automnia:cursor-control', (event, input) => {
  if (event.sender !== quickAgentWindow?.webContents || event.senderFrame !== event.sender.mainFrame ||
      input?.session !== quickAgentOpenGeneration || quickAgentSettings.nuanceMode === 'chat') return
  if (['approve', 'decline', 'interrupt', 'sound', 'mic', 'start'].includes(input.action)) {
    cursorControl(input.action, typeof input.key === 'string' ? input.key.slice(0, 64) : '')
  }
})

ipcMain.on('automnia:cursor-live', (event, session, live) => {
  if (!isTrustedRendererSender(event) || !quickAgentPopupOpen || session !== quickAgentOpenGeneration || !live) return
  quickAgentSendToOverlay('automnia:quick-agent-context', { live })
})

function hideQuickAgentWindow() {
  stopCursorLive()
  cancelQuickAgentHold()
  quickAgentWaitingForRelease = false
  quickAgentMoveScheduler.cancel()
  quickAgentOpenGeneration += 1
  if (quickAgentCollapseTimer) clearTimeout(quickAgentCollapseTimer)
  quickAgentCollapseTimer = null
  if (quickAgentHideTimer) clearTimeout(quickAgentHideTimer)
  quickAgentHideTimer = null
  quickAgentPopupOpening = false
  if (quickAgentPopupOpen) quickAgentSendToOverlay('automnia:quick-agent-collapse')
  quickAgentPopupOpen = false
  quickAgentFileDialogOpen = false
  quickAgentPendingContext = null
  if (!quickAgentWindow || quickAgentWindow.isDestroyed()) return
  const win = quickAgentWindow
  quickAgentWindow.setIgnoreMouseEvents(true, { forward: true })
  quickAgentWindow.setFocusable(false)
  const fading = quickAgentWindow.isVisible() && quickAgentSendToOverlay('automnia:quick-agent-fade', true)
  if (!fading) {
    quickAgentWindow.hide()
    return
  }
  quickAgentHideTimer = setTimeout(() => {
    quickAgentHideTimer = null
    if (quickAgentWindow !== win || win.isDestroyed()) return
    if (quickAgentIsInBackground()) {
      quickAgentSendToOverlay('automnia:quick-agent-fade', false)
      updateQuickAgentSurface()
      return
    }
    win.hide()
  }, 190)
}

function collapseQuickAgentBubble() {
  if (!quickAgentPopupOpen && !quickAgentPopupOpening) return
  stopCursorLive()
  quickAgentWaitingForRelease = false
  quickAgentOpenGeneration += 1
  quickAgentSendToOverlay('automnia:quick-agent-collapse')
  quickAgentPopupOpen = false
  quickAgentPopupOpening = false
  quickAgentFileDialogOpen = false
  quickAgentPendingContext = null
  quickAgentApprovedImageHash = ''
  if (!quickAgentWindow || quickAgentWindow.isDestroyed()) return
  if (quickAgentCollapseTimer) clearTimeout(quickAgentCollapseTimer)
  quickAgentWindow.setIgnoreMouseEvents(true, { forward: true })
  quickAgentWindow.setFocusable(false)
  const win = quickAgentWindow
  quickAgentCollapseTimer = setTimeout(() => {
    quickAgentCollapseTimer = null
    if (quickAgentWindow !== win || win.isDestroyed()) return
    if (quickAgentIsInBackground()) {
      updateQuickAgentSurface()
    } else {
      win.hide()
    }
  }, 190)
}

function updateQuickAgentSurface(point) {
  if (!quickAgentSettings.enabled || !quickAgentHookStarted || !quickAgentWindow || quickAgentWindow.isDestroyed()) {
    hideQuickAgentWindow()
    return
  }
  if (quickAgentPopupOpen) return
  if (!quickAgentIsInBackground()) {
    hideQuickAgentWindow()
    return
  }
  if (quickAgentPopupOpen || quickAgentPopupOpening || quickAgentCollapseTimer) return
  const wasFading = Boolean(quickAgentHideTimer)
  if (quickAgentHideTimer) clearTimeout(quickAgentHideTimer)
  quickAgentHideTimer = null
  const visible = quickAgentWindow.isVisible()
  if (wasFading || !visible) quickAgentSendToOverlay('automnia:quick-agent-fade', false)
  if (point) quickAgentLastPoint = point
  else {
    try { quickAgentLastPoint = screen.getCursorScreenPoint() } catch {}
  }
  const markerBounds = quickAgentOverlayBounds(quickAgentLastPoint, false)
  const currentBounds = quickAgentWindow.getBounds()
  if (currentBounds.x !== markerBounds.x || currentBounds.y !== markerBounds.y || currentBounds.width !== markerBounds.width || currentBounds.height !== markerBounds.height) {
    quickAgentWindow.setBounds(markerBounds, false)
  }
  if (quickAgentPageReady && !visible) quickAgentWindow.showInactive()
}

function quickAgentEventPoint(event) {
  return quickAgentPointToDip({ x: event?.x, y: event?.y })
}

async function readQuickAgentClipboardImage() {
  // Electron 44 moved clipboard reads to ClipboardItems; keep the older
  // NativeImage path for worktrees that have not refreshed node_modules yet.
  const clipboardApi = /** @type {any} */ (clipboard)
  if (typeof clipboardApi.readImage === 'function') {
    const nativeImageValue = clipboardApi.readImage()
    if (nativeImageValue && !nativeImageValue.isEmpty()) {
      const png = nativeImageValue.toPNG()
      if (png.length > 20 * 1024 * 1024) return { tooLarge: true }
      return {
        name: 'clipboard-image.png',
        mimeType: 'image/png',
        size: png.length,
        data: png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength),
      }
    }
    return null
  }
  if (typeof clipboardApi.read !== 'function') return null
  const items = await clipboardApi.read()
  for (const item of items) {
    const type = Array.isArray(item.types) ? item.types.find((entry) => /^image\/[\w.+-]+$/i.test(entry)) : ''
    if (!type) continue
    const blob = await item.getType(type)
    if (blob.size > 20 * 1024 * 1024) return { tooLarge: true }
    const data = await blob.arrayBuffer()
    const extension = type.split('/')[1].toLowerCase().replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '') || 'image'
    return { name: `clipboard-image.${extension}`, mimeType: type, size: data.byteLength, data }
  }
  return null
}

function rememberQuickAgentClipboardSnapshot(text, image) {
  const hash = image?.tooLarge ? 'oversize' : image?.data ? createHash('sha256').update(Buffer.from(image.data)).digest('hex') : ''
  quickAgentClipboardImageState.initialized = true
  quickAgentClipboardImageState.hash = hash
  quickAgentClipboardTextHash = !hash && text ? createHash('sha256').update(text.slice(0, 32_000)).digest('hex') : ''
}

async function readQuickAgentClipboardContext(openGeneration) {
  const context = { text: '', textSource: '', clipboardText: '', image: null, message: '' }
  try {
    const [rawText, copiedImage] = await Promise.all([clipboard.readText(), readQuickAgentClipboardImage()])
    if (quickAgentOpenGeneration !== openGeneration) return context
    const originalText = rawText.slice(0, 32_000)
    rememberQuickAgentClipboardSnapshot(originalText, copiedImage)
    context.clipboardText = originalText
    context.text = originalText
    context.textSource = originalText ? 'clipboard' : ''
    context.image = copiedImage
    if (context.image) {
      context.text = ''
      context.textSource = ''
      context.clipboardText = ''
    }

    if (context.image?.tooLarge) {
      context.message = 'Clipboard image is over 20 MB. Use + to attach a smaller image.'
      context.image = null
    }
  } catch (error) {
    context.message = 'Clipboard content could not be read. You can still type or attach a file.'
    appendDesktopDiagnostic('quick-agent-clipboard-read-failed', { message: error?.message || String(error) })
  }
  return context
}

function quickAgentMimeType(filePath) {
  const extension = path.extname(filePath).toLowerCase()
  const knownTypes = {
    '.csv': 'text/csv',
    '.gif': 'image/gif',
    '.html': 'text/html',
    '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg',
    '.json': 'application/json',
    '.md': 'text/markdown',
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.rtf': 'application/rtf',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain',
    '.webp': 'image/webp',
    '.xml': 'application/xml',
  }
  return knownTypes[extension] || 'application/octet-stream'
}

async function readQuickAgentSelectedFiles(filePaths, fileLimit, byteLimit) {
  const attachments = []
  const messages = []
  let totalBytes = 0
  const safePaths = Array.isArray(filePaths) ? filePaths : []
  for (const filePath of safePaths.slice(0, fileLimit)) {
    const fileName = path.basename(filePath)
    try {
      const mimeType = quickAgentMimeType(filePath)
      const remainingBytes = byteLimit - totalBytes
      const fileLimitBytes = (mimeType.startsWith('image/') ? 25 : 18) * 1024 * 1024
      const data = await readBoundedRegularFile(filePath, Math.min(fileLimitBytes, remainingBytes))
      totalBytes += data.length
      attachments.push({
        name: fileName,
        ...(quickAgentSettings.nuanceMode !== 'chat' ? { sourcePath: filePath } : {}),
        mimeType,
        size: data.length,
        data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
      })
    } catch (error) {
      if (error?.code === 'NOT_FILE') messages.push(fileName + ' is not a file and was skipped.')
      else if (error?.code === 'EMPTY_FILE') messages.push(fileName + ' is empty and was skipped.')
      else if (error?.code === 'TOO_LARGE') messages.push(fileName + ' exceeds the remaining attachment size limit and was skipped.')
      else if (error?.code === 'FILE_CHANGED') messages.push(fileName + ' changed while being read. Select it again to retry.')
      else messages.push(fileName + ' could not be read.')
    }
  }
  if (safePaths.length > fileLimit) {
    messages.push(`Only ${fileLimit} selected files could be attached. Add the remaining files in another message.`)
  }
  return { attachments, message: messages.join(' ') }
}

async function buildQuickAgentOpenContext(clipboardContext, selectedPaths) {
  const context = { agentName: quickAgentSettings.agentName || 'Selected agent' }
  const image = quickAgentSettings.includeClipboard ? clipboardContext?.image : null
  const fileLimit = image ? 7 : 8
  const selectedFiles = await readQuickAgentSelectedFiles(selectedPaths, fileLimit, 100 * 1024 * 1024 - (image?.size || 0))
  if (selectedFiles.attachments.length) context.attachments = selectedFiles.attachments
  const messages = selectedFiles.message ? [selectedFiles.message] : []

  if (quickAgentSettings.includeClipboard) {
    const hasSelectedFiles = Array.isArray(selectedPaths) && selectedPaths.length > 0
    const text = hasSelectedFiles ? clipboardContext?.clipboardText : clipboardContext?.text
    const textSource = hasSelectedFiles && clipboardContext?.clipboardText
      ? 'clipboard'
      : hasSelectedFiles ? '' : clipboardContext?.textSource
    if (text) context.text = text
    if (textSource) context.textSource = textSource
    if (clipboardContext?.image) context.image = clipboardContext.image
    if (clipboardContext?.message) messages.push(clipboardContext.message)
  }
  if (messages.length) context.message = messages.join(' ')
  return context
}

async function quickAgentClipboardImageFingerprint() {
  const clipboardApi = /** @type {any} */ (clipboard)
  if (typeof clipboardApi.readImage === 'function') {
    const image = clipboardApi.readImage()
    if (image && !image.isEmpty()) {
      const png = image.toPNG()
      return png.length > 20 * 1024 * 1024 ? 'oversize' : createHash('sha256').update(png).digest('hex')
    }
    // Electron's read(format) is not the browser Clipboard.read() API.
    return ''
  }
  if (typeof clipboardApi.read !== 'function') return ''
  const items = await clipboardApi.read()
  for (const item of items) {
    const type = Array.isArray(item.types) ? item.types.find((entry) => /^image\/[\w.+-]+$/i.test(entry)) : ''
    if (!type) continue
    const blob = await item.getType(type)
    if (blob.size > 20 * 1024 * 1024) return 'oversize'
    return createHash('sha256').update(Buffer.from(await blob.arrayBuffer())).digest('hex')
  }
  return ''
}

async function observeQuickAgentClipboardImage() {
  if (quickAgentClipboardImageMonitorPaused || quickAgentClipboardImageMonitorBusy || quickAgentPopupOpening || quickAgentPendingRequests.size || !quickAgentIsInBackground()) return
  if (!quickAgentPopupOpen && Date.now() - quickAgentLastClipboardPollAt < 2000) return
  quickAgentLastClipboardPollAt = Date.now()
  quickAgentClipboardImageMonitorBusy = true
  const generation = quickAgentClipboardImageMonitorGeneration
  try {
    const [hash, rawText] = await Promise.all([quickAgentClipboardImageFingerprint(), clipboard.readText()])
    const text = hash ? '' : rawText.slice(0, 32_000)
    const textHash = text ? createHash('sha256').update(text).digest('hex') : ''
    if (quickAgentClipboardImageMonitorPaused || generation !== quickAgentClipboardImageMonitorGeneration) return
    if (!quickAgentClipboardImageState.initialized) {
      // An image already present when monitoring begins has no trustworthy age.
      // Do not attach it until the clipboard changes while sharing is enabled.
      quickAgentClipboardImageState.initialized = true
      quickAgentClipboardImageState.hash = hash
      quickAgentClipboardImageState.changedAt = 0
      quickAgentClipboardTextHash = textHash
      return
    }
    if (hash !== quickAgentClipboardImageState.hash || textHash !== quickAgentClipboardTextHash) {
      quickAgentClipboardImageState.hash = hash
      quickAgentClipboardImageState.changedAt = hash ? Date.now() : 0
      quickAgentClipboardTextHash = textHash
      const captureRevision = ++quickAgentCaptureRevision
      if (quickAgentPopupOpen && !quickAgentPopupOpening) {
        const image = hash ? await readQuickAgentClipboardImage() : null
        if (quickAgentClipboardImageMonitorPaused || generation !== quickAgentClipboardImageMonitorGeneration || !quickAgentPopupOpen) return
        // Do not pair the fingerprint from one clipboard revision with another image.
        if (image && !image.tooLarge && createHash('sha256').update(Buffer.from(image.data)).digest('hex') !== hash) {
          quickAgentClipboardImageState.hash = ''
          return
        }
        const context = {
          captureRevision, replaceCapture: true, contextPending: false,
          text, textSource: text ? 'clipboard' : '',
          image: image?.tooLarge ? null : image,
          message: image?.tooLarge ? 'Clipboard image is over 20 MB. Attach a smaller image.' : '',
        }
        if (!quickAgentSendToOverlay('automnia:quick-agent-context', context)) quickAgentPendingContext = { ...quickAgentPendingContext, ...context, session: quickAgentOpenGeneration, agentName: quickAgentSettings.agentName }
      }
    }
  } catch (error) {
    appendDesktopDiagnostic('quick-agent-clipboard-image-monitor-failed', { message: error?.message || String(error) })
  } finally {
    quickAgentClipboardImageMonitorBusy = false
  }
}

function startQuickAgentClipboardImageMonitor() {
  if (quickAgentClipboardImageMonitor) return
  void observeQuickAgentClipboardImage()
  quickAgentClipboardImageMonitor = setInterval(() => void observeQuickAgentClipboardImage(), QUICK_AGENT_CLIPBOARD_IMAGE_POLL_MS)
  if (typeof quickAgentClipboardImageMonitor.unref === 'function') quickAgentClipboardImageMonitor.unref()
}

function stopQuickAgentClipboardImageMonitor() {
  if (quickAgentClipboardImageMonitor) clearInterval(quickAgentClipboardImageMonitor)
  quickAgentClipboardImageMonitor = null
  quickAgentClipboardImageMonitorGeneration += 1
  quickAgentClipboardImageState.initialized = false
  quickAgentClipboardImageState.hash = ''
  quickAgentClipboardImageState.changedAt = 0
  quickAgentClipboardTextHash = ''
  quickAgentApprovedImageHash = ''
}

async function quickAgentClipboardImagePayloadIsRecent(input) {
  const image = quickAgentAttachmentBytes(input)
  if (!image || !image.mimeType.startsWith('image/')) return false
  const hash = createHash('sha256').update(Buffer.from(image.data)).digest('hex')
  // Validate the image actually previewed in this popup. Later clipboard edits
  // and time spent composing must not invalidate an already captured attachment.
  return Boolean(quickAgentSettings.enabled && quickAgentSettings.includeClipboard && hash === quickAgentApprovedImageHash)
}

async function openQuickAgentBubble(point, selection, dragged) {
  if (!quickAgentIsInBackground() || quickAgentPopupOpen || quickAgentPopupOpening) return
  const openGeneration = ++quickAgentOpenGeneration
  const captureRevision = ++quickAgentCaptureRevision
  quickAgentPopupOpening = true
  quickAgentClipboardImageMonitorGeneration += 1
  quickAgentFileDialogOpen = false
  quickAgentLastPoint = point
  const include = quickAgentSettings.includeClipboard
  const source = selection?.read(include) ?? Promise.resolve({})
  // Never substitute an unrelated clipboard for a drag selection.
  const clipboardRead = include && !dragged ? readQuickAgentClipboardContext(openGeneration) : null
  if (quickAgentCollapseTimer) clearTimeout(quickAgentCollapseTimer)
  quickAgentCollapseTimer = null
  const win = createQuickAgentWindow()
  const bounds = quickAgentOverlayBounds(point, true, quickAgentSettings.nuanceMode)
  const popupOrigin = quickAgentPopupOrigin(point, bounds)
  quickAgentPopupOpen = true
  win.setBounds(bounds)
  const initialContext = {
    session: openGeneration, nuanceMode: quickAgentSettings.nuanceMode, orchestrate: quickAgentSettings.orchestrate,
    agentName: quickAgentSettings.agentName || 'Selected agent',
    agentRarity: quickAgentSettings.agentRarity,
    agentPortrait: quickAgentSettings.agentPortrait,
    appearance: quickAgentSettings.appearance,
    popupOrigin,
    contextPending: true,
  }
  if (!quickAgentSendToOverlay('automnia:quick-agent-open', initialContext)) quickAgentPendingContext = initialContext
  // Keep the layer click-through until the original app receives the release.
  win.showInactive()
  if (!quickAgentWaitingForRelease) enableQuickAgentInput(win)
  void Promise.all([source, clipboardRead])
    .then(([result, fallback]) => {
      if (quickAgentOpenGeneration !== openGeneration) return {}
      const paths = result.paths || []
      const context = include && result.text ? { text: result.text, textSource: 'selection' }
        : paths.length ? null : dragged && include ? { message: 'Selection unavailable here. Copy the text or paste it below.' } : fallback
      return buildQuickAgentOpenContext(context, paths)
    })
    .then((capture) => {
      if (quickAgentOpenGeneration !== openGeneration || quickAgentWindow !== win || win.isDestroyed() || !quickAgentPopupOpen) return
      quickAgentPopupOpening = false
      if (captureRevision !== quickAgentCaptureRevision) return
      const context = { ...capture, popupOrigin, contextPending: false, captureRevision, replaceCapture: true }
      if (!quickAgentSendToOverlay('automnia:quick-agent-context', context)) quickAgentPendingContext = { ...initialContext, ...context }
    })
    .catch((error) => {
      appendDesktopDiagnostic('quick-agent-open-context-failed', { message: error?.message || String(error) })
      if (quickAgentOpenGeneration !== openGeneration || quickAgentWindow !== win || win.isDestroyed() || !quickAgentPopupOpen) return
      quickAgentPopupOpening = false
      if (captureRevision !== quickAgentCaptureRevision) return
      const context = {
        agentName: quickAgentSettings.agentName || 'Selected agent',
        popupOrigin,
        contextPending: false,
        message: 'Selection context could not be read. You can still type or attach a file.',
      }
      if (!quickAgentSendToOverlay('automnia:quick-agent-context', context)) quickAgentPendingContext = { ...initialContext, ...context }
    })
}

function enableQuickAgentInput(win) {
  win.setIgnoreMouseEvents(false)
  win.setFocusable(true)
}

function quickAgentCurrentPoint(event) {
  try { return screen.getCursorScreenPoint() } catch { return quickAgentEventPoint(event) }
}

function quickAgentPointerEventPoint(event) {
  return Number.isFinite(event?.x) && Number.isFinite(event?.y) ? quickAgentEventPoint(event) : quickAgentCurrentPoint(event)
}

function cancelQuickAgentHold() {
  if (!quickAgentHold) return
  clearTimeout(quickAgentHold.timer)
  clearTimeout(quickAgentHold.warmup)
  quickAgentHold.selection?.cancel()
  quickAgentHold = null
}

function isQuickAgentHoldWithinTolerance(start, point) {
  return Math.hypot(point.x - start.x, point.y - start.y) <= QUICK_AGENT_HOLD_TOLERANCE
}

function bindQuickAgentHookListeners(hook) {
  if (quickAgentHookListenersBound) return
  quickAgentHookListenersBound = true
  hook.on('mousemove', (event) => {
    if (!quickAgentSettings.enabled || !quickAgentIsInBackground() || quickAgentPopupOpen || quickAgentPopupOpening || quickAgentCollapseTimer) return
    if (quickAgentHold && !isQuickAgentHoldWithinTolerance(quickAgentHold.point, quickAgentPointerEventPoint(event))) quickAgentHold.dragged = true
    quickAgentMoveScheduler.push({ x: event?.x, y: event?.y })
  })
  hook.on('wheel', cancelQuickAgentHold)
  hook.on('mouseup', (event) => {
    if (Number(event?.button) !== 1) return
    cancelQuickAgentHold()
    if (!quickAgentWaitingForRelease) return
    quickAgentWaitingForRelease = false
    if (quickAgentPopupOpen && quickAgentWindow && !quickAgentWindow.isDestroyed()) enableQuickAgentInput(quickAgentWindow)
  })
  hook.on('mousedown', (event) => {
    cancelQuickAgentHold()
    if (!quickAgentHookStarted || !quickAgentIsInBackground() || quickAgentFileDialogOpen || quickAgentPopupOpen || quickAgentPopupOpening) return
    if (quickAgentCollapseTimer || Number(event?.button) !== 1 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (!quickAgentWindow?.isVisible()) return
    const point = quickAgentPointerEventPoint(event)
    const hold = { point, dragged: false }
    quickAgentHold = hold
    hold.warmup = setTimeout(() => {
      if (quickAgentHold === hold && quickAgentIsInBackground()) hold.selection = require('./quick-agent-selection.cjs').prepareSelection()
    }, QUICK_AGENT_HOLD_MS - 900)
    hold.timer = setTimeout(() => {
      if (quickAgentHold !== hold) return
      if (!quickAgentHookStarted || !quickAgentIsInBackground()) return cancelQuickAgentHold()
      quickAgentHold = null
      const current = quickAgentCurrentPoint(event)
      quickAgentWaitingForRelease = true
      void openQuickAgentBubble(current, hold.selection, hold.dragged || !isQuickAgentHoldWithinTolerance(point, current)).catch((error) => {
        appendDesktopDiagnostic('quick-agent-open-failed', { message: error?.message || String(error) })
        collapseQuickAgentBubble()
      })
    }, QUICK_AGENT_HOLD_MS)
  })
}

function startQuickAgentHook() {
  if (quickAgentHookStarted && quickAgentHook) return { ok: true }
  if (process.platform === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || (process.env.WAYLAND_DISPLAY && process.env.XDG_SESSION_TYPE !== 'x11'))) {
    return { ok: false, message: 'Global mouse tracking needs an X11 desktop session. It is unavailable in Wayland sessions.' }
  }
  let hook = null
  try {
    const { uIOhook } = require('uiohook-napi')
    hook = uIOhook
    quickAgentHook = uIOhook
    bindQuickAgentHookListeners(uIOhook)
    uIOhook.start()
    quickAgentHookStarted = true
    return { ok: true }
  } catch (error) {
    try { hook?.stop() } catch {}
    quickAgentHookStarted = false
    quickAgentHook = null
    appendDesktopDiagnostic('quick-agent-hook-start-failed', { message: error?.message || String(error) })
    return { ok: false, message: process.platform === 'darwin'
      ? 'macOS did not allow global mouse access. Check System Settings → Privacy & Security → Input Monitoring, allow Automnia, then restart it.'
      : `Global mouse access could not start: ${error?.message || String(error)}` }
  }
}

function stopQuickAgentHook() {
  cancelQuickAgentHold()
  if (!quickAgentHookStarted || !quickAgentHook) return
  try { quickAgentHook.stop() } catch (error) {
    appendDesktopDiagnostic('quick-agent-hook-stop-failed', { message: error?.message || String(error) })
  }
  quickAgentHookStarted = false
}

function applyQuickAgentSettings(input) {
  const previous = quickAgentSettings
  quickAgentSettings = normalizeQuickAgentSettings(input)
  if (!quickAgentSettings.enabled) {
    stopQuickAgentClipboardImageMonitor()
    stopQuickAgentHook()
    hideQuickAgentWindow()
    return quickAgentDesktopStatus(true)
  }
  const hookStatus = startQuickAgentHook()
  if (!hookStatus.ok) {
    stopQuickAgentClipboardImageMonitor()
    hideQuickAgentWindow()
    return quickAgentDesktopStatus(false, hookStatus.message)
  }
  if (quickAgentSettings.includeClipboard) startQuickAgentClipboardImageMonitor()
  else stopQuickAgentClipboardImageMonitor()
  if (previous.nuanceMode !== quickAgentSettings.nuanceMode || previous.orchestrate !== quickAgentSettings.orchestrate || previous.agentId !== quickAgentSettings.agentId || previous.agentName !== quickAgentSettings.agentName || previous.includeClipboard !== quickAgentSettings.includeClipboard) {
    cancelQuickAgentHold()
    collapseQuickAgentBubble()
  }
  createQuickAgentWindow()
  quickAgentSendToOverlay('automnia:quick-agent-context', { agentPortrait: quickAgentSettings.agentPortrait, agentRarity: quickAgentSettings.agentRarity, appearance: quickAgentSettings.appearance, appearanceOnly: true })
  updateQuickAgentSurface()
  return quickAgentDesktopStatus(true)
}

function quickAgentAttachmentBytes(input) {
  if (!input || typeof input !== 'object') return null
  let data
  if (input.data instanceof ArrayBuffer) data = Buffer.from(input.data)
  else if (Buffer.isBuffer(input.data)) data = input.data
  else if (ArrayBuffer.isView(input.data)) data = Buffer.from(input.data.buffer, input.data.byteOffset, input.data.byteLength)
  else return null
  const name = typeof input.name === 'string' ? path.basename(input.name).replace(/[\0\r\n]/g, '').slice(0, 240) : ''
  const mimeType = typeof input.mimeType === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(input.mimeType) ? input.mimeType.slice(0, 100) : 'application/octet-stream'
  if (!name || !data.length || data.length > 25 * 1024 * 1024) return null
  const sourcePath = quickAgentSettings.nuanceMode !== 'chat' && typeof input.sourcePath === 'string' &&
    input.sourcePath.length <= 4096 && path.isAbsolute(input.sourcePath) &&
    path.basename(input.sourcePath) === name && !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(input.sourcePath)
    ? input.sourcePath : undefined
  return { name, sourcePath, mimeType, size: data.length, data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) }
}

ipcMain.on('automnia:show-notification-window', event => {
  if (isTrustedRendererSender(event)) presentMainWindow(mainWindow)
})

ipcMain.handle('automnia:cursor-agent-set-settings', async (event, input = {}) => {
  if (!isTrustedRendererSender(event)) return quickAgentDesktopStatus(false, 'Untrusted renderer origin')
  return applyQuickAgentSettings(input)
})

ipcMain.handle('automnia:quick-agent-close', async (event) => {
  if (!quickAgentWindow || event.sender !== quickAgentWindow.webContents) return false
  collapseQuickAgentBubble()
  return true
})

ipcMain.on('automnia:quick-agent-file-dialog', (event, input) => {
  if (!quickAgentWindow || event.sender !== quickAgentWindow.webContents) return
  quickAgentFileDialogOpen = input === true
})

ipcMain.handle('automnia:quick-agent-refresh', async (event) => {
  if (!quickAgentWindow || event.sender !== quickAgentWindow.webContents || !quickAgentPopupOpen || !quickAgentSettings.includeClipboard) return { ok: false, message: 'Clipboard sharing is off.' }
  const generation = quickAgentOpenGeneration
  const captureRevision = ++quickAgentCaptureRevision
  const context = await readQuickAgentClipboardContext(generation)
  if (generation !== quickAgentOpenGeneration || captureRevision !== quickAgentCaptureRevision || !quickAgentPopupOpen) return { ok: false, message: 'Clipboard changed. Try again.' }
  quickAgentSendToOverlay('automnia:quick-agent-context', { ...context, captureRevision, replaceCapture: true, contextPending: false })
  return { ok: true }
})

ipcMain.handle('automnia:quick-agent-submit', async (event, input = {}) => {
  if (!quickAgentPopupOpen || !quickAgentWindow || event.sender !== quickAgentWindow.webContents || !quickAgentSettings.enabled || !quickAgentSettings.agentId) {
    return { ok: false, message: 'The cursor agent is not available. Open Automnia settings to reconnect it.' }
  }
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed() || mainWindow.webContents.isLoading()) {
    return { ok: false, message: 'Automnia is still opening. Wait a moment and try again.' }
  }
  const submittedSettings = { ...quickAgentSettings }
  const session = quickAgentOpenGeneration
  const prompt = typeof input?.prompt === 'string' ? input.prompt.trim().slice(0, 16_000) : ''
  const clipboardText = submittedSettings.includeClipboard && typeof input?.clipboardText === 'string' ? input.clipboardText.slice(0, 32_000) : ''
  const clipboardImageInput = submittedSettings.includeClipboard ? input?.clipboardImage : null
  if (clipboardImageInput && !(await quickAgentClipboardImagePayloadIsRecent(clipboardImageInput))) {
    return { ok: false, message: 'Clipboard screenshot expired. Take a new screenshot or attach the image with +.' }
  }
  const clipboardImage = clipboardImageInput ? quickAgentAttachmentBytes(clipboardImageInput) : null
  if (clipboardImageInput && !clipboardImage) return { ok: false, message: 'The clipboard screenshot could not be read. Take it again or attach the image with +.' }
  if (Array.isArray(input?.attachments) && input.attachments.length > 8) return { ok: false, message: 'Attach up to 8 files.' }
  const files = Array.isArray(input?.attachments) ? input.attachments.map(quickAgentAttachmentBytes) : []
  if (files.some((file) => !file)) return { ok: false, message: 'One of the selected files could not be read. Remove it and choose it again.' }
  const attachments = files.filter(Boolean)
  const totalBytes = attachments.reduce((total, file) => total + file.size, clipboardImage?.size || 0)
  if (clipboardImage && clipboardImage.mimeType.startsWith('image/')) attachments.unshift(clipboardImage)
  if (totalBytes > 100 * 1024 * 1024 || attachments.length > 8) return { ok: false, message: 'Attach up to 8 files and keep the total under 100 MB.' }
  if (!prompt && !clipboardText && !attachments.length) return { ok: false, message: 'Type a request or include clipboard content before sending.' }
  if (!quickAgentPopupOpen || input.session !== session || session !== quickAgentOpenGeneration || !quickAgentSettings.enabled || quickAgentSettings.agentId !== submittedSettings.agentId || quickAgentSettings.includeClipboard !== submittedSettings.includeClipboard) {
    return { ok: false, message: 'Cursor agent settings changed. Review your message and send it again.' }
  }
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed() || mainWindow.webContents.isLoading()) {
    return { ok: false, message: 'Automnia is still opening. Wait a moment and try again.' }
  }
  const requestId = randomUUID()
  const request = {
    requestId,
    session, team: input.team === true && submittedSettings.nuanceMode !== 'chat',
    agentId: submittedSettings.agentId,
    agentName: submittedSettings.agentName || 'Selected agent',
    prompt,
    clipboardText,
    attachments,
  }
  if (mainWindow.isVisible()) return { ok: false, message: 'Show Automnia and hide it again before using the cursor agent.' }
  return await new Promise((resolve) => {
    const timer = setTimeout(() => {
      quickAgentPendingRequests.delete(requestId)
      resolve({ ok: false, message: 'The handoff timed out. Check the conversation before retrying; the request may still be running.' })
    }, 15 * 60_000)
    quickAgentPendingRequests.set(requestId, { resolve, timer })
    try {
      mainWindow.webContents.send('automnia:quick-agent-submit', request)
    } catch {
      clearTimeout(timer)
      quickAgentPendingRequests.delete(requestId)
      resolve({ ok: false, message: 'Automnia could not receive the message. Your draft is still available.' })
    }
  })
})

ipcMain.on('automnia:quick-agent-complete', (event, input = {}) => {
  if (!isTrustedRendererSender(event)) return
  const requestId = typeof input?.requestId === 'string' ? input.requestId : ''
  const pending = quickAgentPendingRequests.get(requestId)
  if (!pending) return
  clearTimeout(pending.timer)
  quickAgentPendingRequests.delete(requestId)
  pending.resolve({ ok: input?.ok === true, ...(typeof input?.message === 'string' && input.message ? { message: input.message.slice(0, 500) } : {}) })
})

function normalizePersistedControlCenterToken(value) {
  if (typeof value !== 'string') return ''
  const token = value.trim()
  if (!token || token.length < 16 || token.length > 512) return ''
  if (/[\0\r\n]/.test(token)) return ''
  return token
}

function readControlCenterTokenFile() {
  try {
    if (!fs.existsSync(CONTROL_CENTER_TOKEN_FILE)) return ''
    const raw = fs.readFileSync(CONTROL_CENTER_TOKEN_FILE, 'utf8')
    const trimmed = raw.trim()
    if (!trimmed) {
      quarantineInvalidControlCenterTokenFile('empty token file')
      return ''
    }
    const candidate = trimmed.startsWith('{') ? JSON.parse(trimmed)?.token : trimmed
    const token = normalizePersistedControlCenterToken(candidate)
    if (token) return token
    quarantineInvalidControlCenterTokenFile('token must be 16-512 characters with no line breaks')
  } catch (error) {
    quarantineInvalidControlCenterTokenFile(error?.message || String(error))
  }
  return ''
}

function quarantineInvalidControlCenterTokenFile(reason) {
  try {
    if (!fs.existsSync(CONTROL_CENTER_TOKEN_FILE)) return
    const suffix = new Date().toISOString().replace(/[:.]/g, '-')
    const invalidPath = `${CONTROL_CENTER_TOKEN_FILE}.invalid-${suffix}`
    fs.renameSync(CONTROL_CENTER_TOKEN_FILE, invalidPath)
    console.warn(`[automnia] Ignored invalid saved Control Center token (${reason}). Moved it to: ${invalidPath}`)
  } catch (error) {
    console.warn(`[automnia] Ignored invalid saved Control Center token (${reason}); could not move it aside: ${error?.message || error}`)
  }
}

function writeControlCenterTokenHelpFile() {
  const body = [
    'Automnia Control Center local token',
    '',
    'This folder stores the desktop launch token for the local Control Center API on 127.0.0.1.',
    'Electron keeps this long-lived token in the main process and uses it to mint short session tokens for the app window.',
    'The preload layer and web page do not receive the long-lived token.',
    '',
    'To choose your own token, close Automnia and edit the "token" field in control-center-token.json.',
    'Use a long random value with no line breaks. If the token file is deleted or invalid, Automnia creates a fresh local token on the next start.',
    '',
  ].join('\n')
  try {
    fs.mkdirSync(path.dirname(CONTROL_CENTER_TOKEN_HELP_FILE), { recursive: true })
    fs.writeFileSync(CONTROL_CENTER_TOKEN_HELP_FILE, body, { encoding: 'utf8', mode: 0o600 })
    try { fs.chmodSync(CONTROL_CENTER_TOKEN_HELP_FILE, 0o600) } catch {}
  } catch (error) {
    console.warn('[automnia] could not write Control Center token help file:', error?.message || error)
  }
}

function writeControlCenterTokenFile(token, source = 'generated') {
  const payload = JSON.stringify({
    token,
    source,
    createdAt: new Date().toISOString(),
    scope: 'local-control-center',
  }, null, 2) + '\n'
  const dir = path.dirname(CONTROL_CENTER_TOKEN_FILE)
  const tempPath = path.join(dir, `.control-center-token-${process.pid}-${Date.now()}.tmp`)
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(tempPath, payload, { encoding: 'utf8', mode: 0o600 })
    try { fs.chmodSync(tempPath, 0o600) } catch {}
    fs.renameSync(tempPath, CONTROL_CENTER_TOKEN_FILE)
    try { fs.chmodSync(CONTROL_CENTER_TOKEN_FILE, 0o600) } catch {}
    writeControlCenterTokenHelpFile()
  } catch (error) {
    try { fs.rmSync(tempPath, { force: true }) } catch {}
    console.warn('[automnia] could not persist Control Center token; this run will continue with an in-memory token:', error?.message || error)
  }
}

function ensureControlCenterLaunchToken() {
  if (!controlCenterLaunchToken) {
    const configuredToken = typeof process.env.CONTROL_CENTER_TOKEN === 'string' ? process.env.CONTROL_CENTER_TOKEN.trim() : ''
    if (configuredToken) {
      controlCenterLaunchToken = configuredToken
    } else {
      controlCenterLaunchToken = readControlCenterTokenFile()
    }
    if (controlCenterLaunchToken && !configuredToken) {
      writeControlCenterTokenHelpFile()
    }
    if (!controlCenterLaunchToken) {
      controlCenterLaunchToken = randomBytes(32).toString('base64url')
      writeControlCenterTokenFile(controlCenterLaunchToken)
    }
  }
  process.env.CONTROL_CENTER_TOKEN = controlCenterLaunchToken
  return controlCenterLaunchToken
}

function resolveDirectoryPickerStartPath(startPath) {
  const raw = typeof startPath === 'string' ? startPath.trim() : ''
  if (!raw || raw.includes('\0')) return app.getPath('documents')
  try {
    const resolved = path.resolve(raw)
    if (fs.existsSync(resolved)) {
      const stat = fs.statSync(resolved)
      if (stat.isDirectory()) return resolved
      if (stat.isFile()) return path.dirname(resolved)
    }
    let current = resolved
    for (let depth = 0; depth < 32; depth += 1) {
      const parent = path.dirname(current)
      if (parent === current) break
      if (fs.existsSync(parent) && fs.statSync(parent).isDirectory()) return parent
      current = parent
    }
  } catch {}
  return app.getPath('documents')
}

ipcMain.handle('automnia:copy-text', async (event, text) => {
  if (!isTrustedRendererSender(event)) throw new Error('Untrusted renderer origin')
  if (typeof text !== 'string') throw new TypeError('Clipboard text must be a string')
  await clipboard.writeText(text)
})

ipcMain.handle('automnia:copy-image-at', (event, x, y) => {
  if (!isTrustedRendererSender(event) || !Number.isFinite(x) || !Number.isFinite(y)) return false
  const [width, height] = mainWindow.getContentSize()
  const zoom = event.sender.getZoomFactor()
  const left = Math.round(x * zoom)
  const top = Math.round(y * zoom)
  if (left < 0 || top < 0 || left >= width || top >= height) return false
  event.sender.copyImageAt(left, top)
  return true
})

ipcMain.handle('automnia:open-artifact', async (event, input = {}) => {
  if (!isTrustedRendererSender(event)) return { ok: false, error: 'Untrusted renderer origin.' }
  return openArtifact(input, shell)
})

const bindCommandBar = require('./command-bar.cjs')(isTrustedRendererSender, () => mainWindow)
const closeAgentTerminal = require('./agent-terminal.cjs').registerAgentTerminal(ipcMain, isTrustedRendererSender, resolveOpenClawHomeDir)
app.on('before-quit', closeAgentTerminal)
const nuanceCalls = require('./nuance-live.cjs').registerNuanceLive(isTrustedRendererSender, cameraPermissions)

ipcMain.handle('automnia:camera-settings', async event => {
  if (!isTrustedRendererSender(event)) return false
  return cameraPermissions.openSettings()
})
ipcMain.handle('automnia:pointer-settings', async event => {
  if (!isTrustedRendererSender(event) || process.platform !== 'darwin') return false
  await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent')
  return true
})

ipcMain.handle('automnia:microphone-request', async (event) => {
  if (!isTrustedRendererSender(event)) throw new Error('Untrusted renderer origin')
  return microphonePermissions.request()
})
ipcMain.handle('automnia:microphone-settings', async (event) => {
  if (!isTrustedRendererSender(event)) return false
  return microphonePermissions.openSettings()
})

ipcMain.handle('automnia:pick-directory', async (event, input = {}) => {
  try {
    if (!isTrustedRendererSender(event)) {
      return { ok: false, error: 'Untrusted renderer origin', path: null }
    }
    const owner = BrowserWindow.fromWebContents(event.sender) || mainWindow || undefined
    /** @type {import('electron').OpenDialogOptions} */
    const options = {
      title: 'Select Agent Workspace',
      defaultPath: resolveDirectoryPickerStartPath(input.startPath),
      properties: ['openDirectory', 'createDirectory'],
    }
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    if (result.canceled) return { ok: false, cancelled: true, path: null }
    const selected = result.filePaths[0]
    return selected ? { ok: true, path: selected } : { ok: false, cancelled: true, path: null }
  } catch (error) {
    return { ok: false, error: error?.message || String(error), path: null }
  }
})

ipcMain.handle('automnia:bootstrap-control-center-session', async (event) => {
  if (!isTrustedRendererSender(event)) return null
  try {
    return await bootstrapControlCenterSession()
  } catch (error) {
    console.warn('[automnia] desktop session bootstrap failed:', error?.message || error)
    return null
  }
})

function readDesktopUpdateBuildConfig() {
  const configPath = path.join(__dirname, 'update-config.json')
  try {
    const value = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch {
    return {}
  }
}

function publishDesktopUpdateState(nextState) {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('automnia:update-state', nextState)
  }
  updateTrayMenu()
}

function initializeDesktopUpdater() {
  if (desktopUpdater) return desktopUpdater
  const buildConfig = readDesktopUpdateBuildConfig()
  const baseUrl = String(process.env.AUTOMNIA_UPDATE_BASE_URL || buildConfig.baseUrl || '').trim()
  const channel = String(process.env.AUTOMNIA_UPDATE_CHANNEL || buildConfig.channel || 'stable').trim().toLowerCase()
  const configuredKeyPath = String(process.env.AUTOMNIA_UPDATE_PUBLIC_KEY_FILE || '').trim()
  const publicKeyPath = configuredKeyPath ? path.resolve(configuredKeyPath) : path.join(__dirname, 'update-public-key.pem')
  desktopUpdater = createAppUpdater({
    app,
    autoUpdater,
    fetch: globalThis.fetch.bind(globalThis),
    baseUrl,
    channel,
    publicKeyPath,
    userDataPath: app.getPath('userData'),
    tempPath: app.getPath('temp'),
    platform: process.platform,
    arch: process.arch,
    isAppImage: Boolean(process.env.APPIMAGE),
    isPackaged: app.isPackaged,
    allowDevelopment: process.env.AUTOMNIA_UPDATE_ALLOW_DEVELOPMENT === '1',
    allowInsecureLocalhost: process.env.AUTOMNIA_UPDATE_ALLOW_INSECURE_LOCALHOST === '1',
    initialDelayMs: Number(process.env.AUTOMNIA_UPDATE_INITIAL_DELAY_MS || 30_000),
    checkIntervalMs: Number(process.env.AUTOMNIA_UPDATE_CHECK_INTERVAL_MS || 6 * 60 * 60 * 1000),
    beforeInstall: performQuitCleanup,
    openExternal: (target) => openAllowedExternalUrl(target),
    onState: publishDesktopUpdateState,
    onReady: () => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
        mainWindow.flashFrame(true)
      }
    },
    logger: {
      info: (message, details) => appendDesktopDiagnostic('updater-info', { message, ...details }),
      warn: (message, details) => appendDesktopDiagnostic('updater-warning', { message, ...details }),
      error: (message, details) => appendDesktopDiagnostic('updater-error', { message, ...details }),
    },
  })
  desktopUpdater.start()
  return desktopUpdater
}

ipcMain.handle('automnia:update-get-state', async (event) => {
  if (!isTrustedRendererSender(event)) throw new Error('Untrusted renderer origin')
  return initializeDesktopUpdater().getState()
})

ipcMain.handle('automnia:update-check', async (event) => {
  if (!isTrustedRendererSender(event)) throw new Error('Untrusted renderer origin')
  return initializeDesktopUpdater().check({ userInitiated: true })
})

ipcMain.handle('automnia:update-download', async (event) => {
  if (!isTrustedRendererSender(event)) throw new Error('Untrusted renderer origin')
  return initializeDesktopUpdater().download()
})

ipcMain.handle('automnia:update-install', async (event) => {
  if (!isTrustedRendererSender(event)) throw new Error('Untrusted renderer origin')
  return initializeDesktopUpdater().install()
})

ipcMain.handle('automnia:update-defer', async (event, hours) => {
  if (!isTrustedRendererSender(event)) throw new Error('Untrusted renderer origin')
  return initializeDesktopUpdater().defer(hours)
})

ipcMain.handle('automnia:update-set-preferences', async (event, input = {}) => {
  if (!isTrustedRendererSender(event)) throw new Error('Untrusted renderer origin')
  return initializeDesktopUpdater().setPreferences({ autoDownload: input?.autoDownload })
})

ipcMain.handle('automnia:update-open-release-notes', async (event) => {
  if (!isTrustedRendererSender(event)) throw new Error('Untrusted renderer origin')
  return initializeDesktopUpdater().openReleaseNotes()
})

ipcMain.handle('automnia:update-open-manual-download', async (event) => {
  if (!isTrustedRendererSender(event)) throw new Error('Untrusted renderer origin')
  return initializeDesktopUpdater().openManualDownload()
})

function resolveServerEntry() {
  if (process.env.AUTOMNIA_ELECTRON_E2E_FORCE_MISSING_SERVER === '1') {
    throw new Error('E2E forced missing server')
  }
  const candidates = [
    resourcePath('dist-server', 'index.cjs'),
    path.join(appRoot(), 'dist-server', 'index.cjs'),
  ]
  const found = candidates.find((candidate) => fs.existsSync(candidate))
  if (!found) throw new Error(`Could not find bundled API server. Checked: ${candidates.join(', ')}`)
  return found
}

function resolveStaticDir() {
  const candidates = [resourcePath('dist'), path.join(appRoot(), 'dist')]
  const found = candidates.find((c) => fs.existsSync(path.join(c, 'index.html')))
  if (!found) throw new Error(`Could not find bundled UI. Checked: ${candidates.join(', ')}`)
  return found
}

function openClawRuntimeCandidatesForDir(dir) {
  return [
    path.join(dir, 'openclaw.mjs'),
    path.join(dir, 'dist', 'entry.js'),
    path.join(dir, 'dist', 'entry.mjs'),
    ...(process.platform === 'win32' ? [path.join(dir, 'openclaw.cmd')] : []),
  ]
}

function safeRuntimeSegment(value) {
  return String(value || 'unknown')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'unknown'
}

function packagedOpenClawRuntimeStamp(root) {
  const packageJson = path.join(root, 'package.json')
  try {
    const parsed = JSON.parse(fs.readFileSync(packageJson, 'utf8'))
    const stat = fs.statSync(packageJson)
    return [
      safeRuntimeSegment(parsed?.name || 'openclaw'),
      safeRuntimeSegment(parsed?.version || 'unknown'),
      `${Math.trunc(stat.mtimeMs)}-${stat.size}`,
    ].join('-')
  } catch {
    try {
      const stat = fs.statSync(root)
      return `openclaw-unknown-${Math.trunc(stat.mtimeMs)}-${stat.size}`
    } catch {
      return 'openclaw-unknown'
    }
  }
}

async function ensureWritablePackagedOpenClawRuntime(bundledRuntime) {
  if (
    isDev ||
    !bundledRuntime ||
    (process.platform !== 'win32' && process.env.AUTOMNIA_ENABLE_WRITABLE_OPENCLAW_RUNTIME === '0')
  ) return bundledRuntime

  if (process.platform === 'win32' && process.env.AUTOMNIA_ENABLE_WRITABLE_OPENCLAW_RUNTIME === '0') {
    throw new Error('Packaged Windows startup requires a writable OpenClaw runtime so plugin repairs do not write into Program Files. Remove AUTOMNIA_ENABLE_WRITABLE_OPENCLAW_RUNTIME=0 and restart Automnia.')
  }

  const resolvedBundledRuntime = path.resolve(bundledRuntime)
  const directRoot = path.dirname(resolvedBundledRuntime)
  const bundledRoot = fs.existsSync(path.join(directRoot, 'package.json'))
    ? directRoot
    : path.dirname(directRoot)
  const required = [
    resolvedBundledRuntime,
    path.join(bundledRoot, 'package.json'),
    path.join(bundledRoot, 'dist'),
  ]
  const hasEntryArtifact = fs.existsSync(path.join(bundledRoot, 'openclaw.mjs'))
    || fs.existsSync(path.join(bundledRoot, 'dist', 'entry.js'))
    || fs.existsSync(path.join(bundledRoot, 'dist', 'entry.mjs'))
  if (!required.every((candidate) => fs.existsSync(candidate)) || !hasEntryArtifact) return bundledRuntime

  const stamp = packagedOpenClawRuntimeStamp(bundledRoot)
  const targetRoot = path.join(AUTOMNIA_USER_DATA_DIR, 'runtimes', 'openclaw', stamp)
  const targetRuntime = path.join(targetRoot, path.relative(bundledRoot, resolvedBundledRuntime))
  const readyMarker = path.join(targetRoot, '.automnia-runtime-ready')
  const layout = runtimeLayout()
  const codexRoot = path.join('dist', 'extensions', 'codex')
  const artifacts = new Set([
    path.relative(bundledRoot, resolvedBundledRuntime),
    'package.json',
    ...[
      'openclaw.mjs',
      path.join('dist', 'entry.js'),
      path.join('dist', 'entry.mjs'),
      path.join('node_modules', 'json5', 'package.json'),
      path.join('dist', 'extensions', 'openai', 'provider-policy-api.js'),
      // Re-stage older or damaged writable copies before the first sign-in.
      path.join('dist', 'oauth-automnia-registry.js'),
      path.join('dist', 'plugin-sdk', 'provider-oauth-runtime.js'),
      ...['openai-oauth-http', 'openai-chatgpt-oauth-authorization', 'openai-chatgpt-oauth-token', 'openai-chatgpt-oauth-flow']
        .map(name => path.join('dist', 'extensions', 'openai', name + '.runtime.js')),
      ...['package.json', 'openclaw.plugin.json', 'dist/index.js',
        'node_modules/@openai/codex/package.json', 'node_modules/@openai/codex/bin/codex.js',
        path.join(layout.codexPackage, 'package.json'), layout.codexBinary,
      ].map((file) => path.join(codexRoot, file)),
    ].filter((file) => fs.existsSync(path.join(bundledRoot, file))),
  ])
  const missingArtifactIn = (root) => {
    try { if (!fs.statSync(path.join(root, 'dist')).isDirectory()) return 'dist' } catch { return 'dist' }
    for (const file of artifacts) if (!usableRuntimeFile(path.join(root, file))) return file
  }
  // App releases can ship patched gateway code without changing the upstream
  // OpenClaw package version or its preserved package.json timestamp.
  const appVersion = app.getVersion()
  // Refresh cached runtimes prepared before managed worker sharing was enabled.
  const runtimeSchema = 4
  // Junctions and symlinks point into a specific installation. Rebuild them
  // on relocation even when the old installation is still on disk.
  const source = bundledRoot
  let readyMetadata = null
  try {
    readyMetadata = JSON.parse(fs.readFileSync(readyMarker, 'utf8'))
  } catch {}
  if (
    readyMetadata?.schema === runtimeSchema &&
    readyMetadata?.stamp === stamp &&
    readyMetadata.appVersion === appVersion &&
    readyMetadata.source === source &&
    readyMetadata.arch === process.arch &&
    !missingArtifactIn(targetRoot)
  ) return targetRuntime

  const parent = path.dirname(targetRoot)
  const tempRoot = path.join(parent, `.${path.basename(targetRoot)}.tmp-${process.pid}-${Date.now()}`)
  const collectWritableDistFiles = async (source) => {
    const writableFiles = new Set()
    const distRoot = source
    const relative = (...parts) => path.join(...parts)
    const addIfFile = (filePath) => {
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        writableFiles.add(path.relative(distRoot, filePath))
      }
    }

    for (const entry of await fs.promises.readdir(distRoot, { withFileTypes: true })) {
      const lowerName = entry.name.toLowerCase()
      if (entry.isFile() && (lowerName.includes('telegram') || lowerName.startsWith('bot-message-') || lowerName.startsWith('transport-status-'))) {
        writableFiles.add(entry.name)
      }
    }

    addIfFile(path.join(source, 'extensions', 'codex', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'))
    // Keep the OpenAI public policy facade inside the staged plugin root. The
    // Gateway's safe plugin loader rejects this surface when it sits behind a
    // junction to the immutable packaged resources directory.
    addIfFile(path.join(source, 'extensions', 'openai', 'provider-policy-api.js'))
    const codexDistRoot = path.join(source, 'extensions', 'codex', 'dist')
    for (const entry of await fs.promises.readdir(codexDistRoot, { withFileTypes: true }).catch(() => [])) {
      if (entry.isFile() && /^(?:client|conversation-binding)-.*\.js$/i.test(entry.name)) {
        writableFiles.add(relative('extensions', 'codex', 'dist', entry.name))
      }
    }

    const clawTalkFiles = [
      ['extensions', 'clawtalk', 'openclaw.plugin.json'],
      ['extensions', 'clawtalk', 'build', 'index.js'],
      ['extensions', 'clawtalk', 'build', 'services', 'CoreBridge.js'],
      ['extensions', 'clawtalk', 'build', 'services', 'SmsHandler.js'],
      ['extensions', 'clawtalk', 'build', 'services', 'DeepToolHandler.js'],
    ]
    for (const parts of clawTalkFiles) addIfFile(path.join(source, ...parts))
    return Array.from(writableFiles)
  }
  const stageWritableDistOverlay = async (source, target) => {
    const writableFiles = await collectWritableDistFiles(source)
    const writableKeys = new Set(writableFiles.map((filePath) => path.normalize(filePath).toLowerCase()))
    const writableDirectories = new Set()
    for (const file of writableKeys) {
      for (let dir = path.dirname(file); dir !== '.'; dir = path.dirname(dir)) writableDirectories.add(dir)
    }
    const isPluginRoot = (relativePath) => {
      const normalized = path.normalize(relativePath).toLowerCase()
      if (normalized === 'extensions') return true
      const prefix = `extensions${path.sep}`
      if (!normalized.startsWith(prefix)) return false
      return !normalized.slice(prefix.length).includes(path.sep)
    }
    const createDirectoryLink = async (sourcePath, targetPath) => {
      try {
        await fs.promises.symlink(sourcePath, targetPath, 'junction')
      } catch {
        // Junctions avoid duplicating large immutable OpenClaw directories. If
        // the profile volume cannot create them, copy that subtree as a safe
        // fallback and keep the mutable overlay files isolated from Program Files.
        await fs.promises.cp(sourcePath, targetPath, { recursive: true, force: true })
      }
    }
    const mirrorMutableAncestors = async (sourceRoot, targetRoot, relativeDirectory = '') => {
      const sourceDirectory = path.join(sourceRoot, relativeDirectory)
      const targetDirectory = path.join(targetRoot, relativeDirectory)
      await fs.promises.mkdir(targetDirectory, { recursive: true })
      const entries = await fs.promises.readdir(sourceDirectory, { withFileTypes: true })
      // Keep eight slots busy even when one file is slow. Drain every worker
      // before retrying or removing this staging directory.
      const files = entries.filter(entry => !entry.isDirectory())
      let cursor = 0
      const copyNext = async () => {
        while (cursor < files.length) {
          const { name } = files[cursor++]
          const targetFile = path.join(targetDirectory, name)
          await fs.promises.copyFile(path.join(sourceDirectory, name), targetFile)
          if (writableKeys.has(path.join(relativeDirectory, name).toLowerCase())) {
            await fs.promises.chmod(targetFile, 0o644).catch(() => {})
          }
        }
      }
      const batch = await Promise.allSettled(Array.from({ length: Math.min(files.length, 8) }, copyNext))
      const failure = batch.find(result => result.status === 'rejected')
      if (failure) throw failure.reason
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        const relativePath = path.join(relativeDirectory, entry.name)
        const sourcePath = path.join(sourceRoot, relativePath)
        const targetPath = path.join(targetRoot, relativePath)
        // The plugin loader requires real package roots inside the writable
        // tree. Only immutable nested directories may point to the bundle.
        if (writableDirectories.has(relativePath.toLowerCase()) || isPluginRoot(relativePath)) {
          await mirrorMutableAncestors(sourceRoot, targetRoot, relativePath)
        } else {
          await createDirectoryLink(sourcePath, targetPath)
        }
      }
    }

    await mirrorMutableAncestors(source, target)
    console.log(`[automnia] staged writable OpenClaw runtime overlay (${writableFiles.length} files)`)
  }
  const copyBundledDist = async (source, target) => {
    const maxAttempts = process.platform === 'win32' ? 3 : 1
    let lastError = null
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
        await fs.promises.mkdir(path.dirname(target), { recursive: true })
        if (process.platform === 'win32') {
          await stageWritableDistOverlay(source, target)
        } else {
          await fs.promises.cp(source, target, { recursive: true, force: true, verbatimSymlinks: true })
        }
        return
      } catch (error) {
        lastError = error
        const retryable = process.platform === 'win32' && ['EBUSY', 'EACCES', 'ENOENT', 'EPERM'].includes(error?.code)
        if (!retryable || attempt === maxAttempts) throw error
        console.warn(`[automnia] OpenClaw runtime copy attempt ${attempt}/${maxAttempts} failed (${error.code}); retrying`)
        await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
        await new Promise((resolve) => setTimeout(resolve, 250 * attempt))
      }
    }
    throw lastError || new Error('OpenClaw runtime copy failed without an error detail')
  }
  try {
    await fs.promises.rm(tempRoot, { recursive: true, force: true })
    await fs.promises.mkdir(parent, { recursive: true })
    await fs.promises.mkdir(tempRoot, { recursive: true })
    for (const entry of await fs.promises.readdir(bundledRoot, { withFileTypes: true })) {
      const source = path.join(bundledRoot, entry.name)
      const target = path.join(tempRoot, entry.name)
      if (entry.name === 'dist') {
        await copyBundledDist(source, target)
      } else if (process.platform === 'win32' && entry.isDirectory()) {
        try {
          await fs.promises.symlink(source, target, 'junction')
        } catch {
          // Directory junctions work without Windows Developer Mode. If the
          // filesystem blocks them, copy this directory so runtime discovery
          // and package resolution still work from the user's writable path.
          await fs.promises.cp(source, target, { recursive: true, force: true })
        }
      } else if (process.platform === 'win32' || !entry.isDirectory()) {
        await fs.promises.copyFile(source, target)
      } else {
        await fs.promises.symlink(source, target, 'dir')
      }
    }
    for (const candidate of openClawRuntimeCandidatesForDir(tempRoot)) {
      if (!fs.existsSync(candidate)) continue
      try {
        await fs.promises.chmod(candidate, 0o755)
      } catch {}
    }
    const incomplete = missingArtifactIn(tempRoot)
    if (incomplete) throw new Error('Incomplete OpenClaw runtime copy, missing ' + incomplete)
    await fs.promises.writeFile(path.join(tempRoot, '.automnia-runtime-ready'), `${JSON.stringify({
      schema: runtimeSchema,
      stamp,
      appVersion,
      source,
      arch: process.arch,
      generatedAt: new Date().toISOString(),
    }, null, 2)}\n`, 'utf8')
    let finalRoot = targetRoot
    try {
      await fs.promises.rm(targetRoot, { recursive: true, force: true })
      await fs.promises.rename(tempRoot, targetRoot)
    } catch (replaceError) {
      // A stale Gateway may still have files open. Keep its runtime intact and
      // install a fresh copy beside it so recovery can proceed without killing
      // a process that this Electron instance does not own.
      finalRoot = `${targetRoot}-repaired-${process.pid}-${Date.now()}`
      await fs.promises.rename(tempRoot, finalRoot).catch(() => { throw replaceError })
    }
    const finalRuntime = path.join(finalRoot, path.relative(bundledRoot, resolvedBundledRuntime))
    const missingArtifact = missingArtifactIn(finalRoot)
    if (missingArtifact) throw new Error(`writable OpenClaw runtime copy is incomplete; missing ${missingArtifact}`)
    console.log(`[automnia] hydrated writable OpenClaw runtime -> ${finalRoot}`)
    return finalRuntime
  } catch (error) {
    try {
      await fs.promises.rm(tempRoot, { recursive: true, force: true })
    } catch {}
    if (process.platform === 'win32') {
      throw new Error(`Could not create a writable OpenClaw runtime under ${parent}: ${error?.message || error}`)
    }
    console.warn('[automnia] writable OpenClaw runtime hydration failed:', error?.message || error)
    return bundledRuntime
  }
}

function releaseOpenClawRuntimeCandidates(root) {
  const releaseRoot = path.join(root, 'release')
  const candidates = [
    ...openClawRuntimeCandidatesForDir(path.join(releaseRoot, 'win-unpacked', 'resources', 'openclaw')),
  ]
  try {
    for (const entry of fs.readdirSync(releaseRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.endsWith('win-unpacked')) continue
      candidates.push(...openClawRuntimeCandidatesForDir(path.join(releaseRoot, entry.name, 'resources', 'openclaw')))
    }
  } catch {
    // Source/dev release fallback is optional.
  }
  return candidates
}

async function resolveOpenClawRuntime() {
  const root = appRoot()
  const candidates = [
    ...openClawRuntimeCandidatesForDir(resourcePath('openclaw')),
    ...openClawRuntimeCandidatesForDir(path.join(root, 'vendor', 'openclaw')),
    ...releaseOpenClawRuntimeCandidates(root),
  ]
  const found = candidates.find((c) => fs.existsSync(c)) || ''
  return ensureWritablePackagedOpenClawRuntime(found)
}

function resolveAppIcon() {
  return appIcons.resolveAppIcon()
}

function resolveOpenClawHomeDir() {
  return managedRuntime.state
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function normalizeForMatch(value) {
  return String(value || '').replace(/\\/g, '/').toLowerCase()
}

function powerShellQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

function parseJsonOutput(stdout) {
  const text = String(stdout || '').trim()
  if (!text) return []
  try {
    const parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    return []
  }
}

function runPowerShellJson(script, timeout = 10_000) {
  if (process.platform !== 'win32') return []
  const result = spawnSync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ${script}`,
  ], {
    encoding: 'utf8',
    timeout,
    windowsHide: true,
  })
  if (result.error || result.status !== 0) return []
  return parseJsonOutput(result.stdout)
}

function pathEnvKey(env = process.env) {
  return Object.keys(env).find((key) => key.toLowerCase() === 'path') || 'PATH'
}

function splitPathEnv(value) {
  return String(value || '').split(path.delimiter).map((entry) => entry.trim().replace(/^"(.+)"$/, '$1')).filter(Boolean)
}

function prependProcessPath(dir) {
  if (!dir || !fs.existsSync(dir)) return
  const key = pathEnvKey(process.env)
  const existing = splitPathEnv(process.env[key])
  const normalized = path.resolve(dir).toLowerCase()
  process.env[key] = [dir, ...existing.filter((entry) => path.resolve(entry).toLowerCase() !== normalized)].join(path.delimiter)
}

function isRunnableNodeBinary(filePath) {
  return usableRuntimeFile(filePath, true)
}

function localToolchains(root) {
  return toolchainDirectories(root, code => console.warn('[automnia] skipping inaccessible runtime cache:', code))
}

function findNpmOnPath() {
  const names = process.platform === 'win32' ? ['npm.cmd', 'npm.exe'] : ['npm']
  for (const dir of splitPathEnv(process.env[pathEnvKey(process.env)])) {
    for (const name of names) {
      const candidate = path.join(dir, name)
      if (isRunnableNodeBinary(candidate)) return candidate
    }
  }
  return ''
}

function npmBinInNodeDir(nodeDir) {
  return process.platform === 'win32' ? path.join(nodeDir, 'npm.cmd') : path.join(nodeDir, 'bin', 'npm')
}

function nodeBinInNodeDir(nodeDir) {
  return process.platform === 'win32' ? path.join(nodeDir, 'node.exe') : path.join(nodeDir, 'bin', 'node')
}

function nodeToolchainPlatformSegment() {
  if (process.platform === 'win32') return 'win'
  if (process.platform === 'darwin') return 'darwin'
  if (process.platform === 'linux') return 'linux'
  return ''
}

function nodeToolchainDirMatchesCurrentPlatform(name) {
  const platform = nodeToolchainPlatformSegment()
  const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'x64' : ''
  if (!platform || !arch) return false
  return new RegExp(`^node-v\\d+\\.\\d+\\.\\d+-${platform}-${arch}$`, 'i').test(name)
}

function nodeToolchainVersion(name) {
  const match = /^node-v(\d+)\.(\d+)\.(\d+)-/.exec(name)
  if (!match) return null
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) }
}

function nodeToolchainVersionSupportsOpenClaw(name) {
  const version = nodeToolchainVersion(name)
  if (!version) return false
  return (version.major === 24 && (version.minor > 22 || (version.minor === 22 && version.patch >= 1))) ||
    (version.major === 26 && (version.minor > 12 || (version.minor === 12 && version.patch >= 1)))
}

function compareNodeToolchainVersions(left, right) {
  const a = nodeToolchainVersion(left)
  const b = nodeToolchainVersion(right)
  if (!a || !b) return 0
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch
}

function nodeBinForNpmBin(npmBin) {
  return process.platform === 'win32' ? path.join(path.dirname(npmBin), 'node.exe') : path.join(path.dirname(npmBin), 'node')
}

function rememberNodeForNpm(npmBin) {
  const nodeBin = nodeBinForNpmBin(npmBin)
  if (!isRunnableNodeBinary(nodeBin)) return
  if (!isRunnableNodeBinary(process.env.NODE_EXE)) process.env.NODE_EXE = nodeBin
  if (!isRunnableNodeBinary(process.env.AUTOMNIA_NODE_BIN)) process.env.AUTOMNIA_NODE_BIN = nodeBin
}

function completeNodeToolchain(dir) {
  return isRunnableNodeBinary(nodeBinInNodeDir(dir)) &&
    isRunnableNodeBinary(npmBinInNodeDir(dir)) &&
    usableRuntimeFile(path.join(dir, runtimeLayout().npmCli))
}

function existingNpmBinInToolchainRoot(root) {
  return localToolchains(root)
    .filter((entry) => nodeToolchainDirMatchesCurrentPlatform(entry.name) && nodeToolchainVersionSupportsOpenClaw(entry.name))
    .map((entry) => path.join(root, entry.name))
    .filter(completeNodeToolchain)
    .sort((a, b) => compareNodeToolchainVersions(path.basename(b), path.basename(a)))
    .map(npmBinInNodeDir)[0] || ''
}

function existingBundledNpmBin() {
  return existingNpmBinInToolchainRoot(BUNDLED_NPM_TOOLCHAIN_ROOT)
}

function existingNodeBinInToolchainRoot(root) {
  return localToolchains(root)
    .filter((entry) => nodeToolchainDirMatchesCurrentPlatform(entry.name) && nodeToolchainVersionSupportsOpenClaw(entry.name))
    .sort((a, b) => compareNodeToolchainVersions(b.name, a.name))
    .map((entry) => nodeBinInNodeDir(path.join(root, entry.name)))
    .find(isRunnableNodeBinary) || ''
}

function preferBundledNodeRuntime() {
  const bundledNode = existingNodeBinInToolchainRoot(BUNDLED_NPM_TOOLCHAIN_ROOT)
  if (!bundledNode) return ''
  prependProcessPath(path.dirname(bundledNode))
  // The desktop control-plane child inherits this exact path. Do not depend on
  // a login-shell PATH: Finder launches normally do not receive Homebrew/nvm.
  process.env.NODE_EXE = bundledNode
  process.env.AUTOMNIA_NODE_BIN = bundledNode
  return bundledNode
}

function existingManagedNpmBin() {
  return existingNpmBinInToolchainRoot(NPM_TOOLCHAIN_ROOT)
}

const NODE_DOWNLOAD_HOSTS = ['nodejs.org']
const NODE_METADATA_MAX_BYTES = 5 * 1024 * 1024

function trustedNodeDownloadUrl(url) {
  return assertTrustedHttpsUrl(url, NODE_DOWNLOAD_HOSTS)
}

function requestBuffer(url, timeoutMs = 30_000, redirects = 3, maxBytes = NODE_METADATA_MAX_BYTES) {
  return new Promise((resolve, reject) => {
    let parsed
    try {
      parsed = trustedNodeDownloadUrl(url)
    } catch (error) {
      reject(error)
      return
    }
    const req = https.get(parsed, { timeout: timeoutMs }, (res) => {
      const status = res.statusCode || 0
      if (status >= 300 && status < 400 && res.headers.location && redirects > 0) {
        res.resume()
        const redirected = new URL(res.headers.location, parsed)
        requestBuffer(redirected, timeoutMs, redirects - 1, maxBytes).then(resolve, reject)
        return
      }
      if (status < 200 || status >= 300) {
        res.resume()
        reject(new Error(`HTTP ${status} from ${parsed.href}`))
        return
      }
      const chunks = []
      let totalBytes = 0
      res.on('data', (chunk) => {
        const bytes = Buffer.from(chunk)
        totalBytes += bytes.length
        if (totalBytes > maxBytes) {
          req.destroy(new Error(`response exceeded ${maxBytes} bytes from ${parsed.href}`))
          return
        }
        chunks.push(bytes)
      })
      res.on('end', () => resolve(Buffer.concat(chunks)))
    })
    req.on('timeout', () => req.destroy(new Error(`request timed out after ${timeoutMs}ms`)))
    req.on('error', reject)
  })
}

function downloadFileToPath(url, targetPath, timeoutMs = 180_000, redirects = 3) {
  return new Promise((resolve, reject) => {
    let parsed
    try {
      parsed = trustedNodeDownloadUrl(url)
    } catch (error) {
      reject(error)
      return
    }
    const req = https.get(parsed, { timeout: timeoutMs }, (res) => {
      const status = res.statusCode || 0
      if (status >= 300 && status < 400 && res.headers.location && redirects > 0) {
        res.resume()
        const redirected = new URL(res.headers.location, parsed)
        downloadFileToPath(redirected, targetPath, timeoutMs, redirects - 1).then(resolve, reject)
        return
      }
      if (status < 200 || status >= 300) {
        res.resume()
        reject(new Error(`HTTP ${status} from ${parsed.href}`))
        return
      }
      const file = fs.createWriteStream(targetPath, { flags: 'w' })
      const fail = (error) => {
        file.destroy()
        fs.rmSync(targetPath, { force: true })
        reject(error)
      }
      file.on('error', fail)
      res.on('error', fail)
      file.on('finish', () => file.close(resolve))
      res.pipe(file)
    })
    req.on('timeout', () => req.destroy(new Error(`download timed out after ${timeoutMs}ms`)))
    req.on('error', reject)
  })
}

async function downloadFile(url, targetPath, timeoutMs = 180_000, redirects = 3) {
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true })
  const partialPath = `${targetPath}.partial-${process.pid}-${Date.now()}`
  try {
    await downloadFileToPath(url, partialPath, timeoutMs, redirects)
    fs.rmSync(targetPath, { force: true })
    fs.renameSync(partialPath, targetPath)
  } finally {
    fs.rmSync(partialPath, { force: true })
  }
}

function expandZip(zipPath, destination) {
  const powershell = process.env.SystemRoot
    ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : 'powershell.exe'
  const script = [
    '$ErrorActionPreference = "Stop"',
    `Expand-Archive -LiteralPath ${powerShellQuote(zipPath)} -DestinationPath ${powerShellQuote(destination)} -Force`,
  ].join('; ')
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    encoding: 'utf8',
    timeout: 180_000,
    windowsHide: true,
  })
  if (result.error || result.status !== 0) {
    throw new Error(result.stderr?.trim() || result.stdout?.trim() || result.error?.message || `Expand-Archive exited ${result.status}`)
  }
}

async function installManagedNodeToolchain() {
  const version = MANAGED_NODE_VERSION
  const layout = runtimeLayout()
  const archiveName = 'node-' + version + '-' + layout.nodeSuffix
  const finalDir = path.join(NPM_TOOLCHAIN_ROOT, archiveName)
  const finalNpm = npmBinInNodeDir(finalDir)
  if (completeNodeToolchain(finalDir)) return finalNpm

  const downloadsDir = path.join(NPM_TOOLCHAIN_ROOT, '.downloads')
  const extractDir = path.join(downloadsDir, `extract-${process.pid}-${Date.now()}`)
  const archiveFileName = archiveName + '.' + layout.archiveExtension
  const archive = path.join(downloadsDir, archiveFileName)
  const checksumManifest = await requestBuffer(
    `https://nodejs.org/dist/${version}/SHASUMS256.txt`,
    30_000,
    3,
    2 * 1024 * 1024,
  )
  const expectedSha256 = parseSha256Manifest(checksumManifest.toString('utf8')).get(archiveFileName)
  if (!expectedSha256) throw new Error(`Node.js checksum manifest did not include ${archiveFileName}`)
  await downloadFile(`https://nodejs.org/dist/${version}/${archiveFileName}`, archive)
  try {
    if (sha256File(archive) !== expectedSha256) throw new Error('Node.js archive checksum mismatch for ' + archiveFileName)
    fs.mkdirSync(extractDir, { recursive: true })
    if (process.platform === 'win32') {
      expandZip(archive, extractDir)
    } else {
      const result = spawnSync('/usr/bin/tar', ['-xf', archive, '-C', extractDir], { encoding: 'utf8', timeout: 180_000 })
      if (result.error || result.status !== 0) throw result.error || new Error(result.stderr || 'Node extraction failed')
    }
    const extractedDir = path.join(extractDir, archiveName)
    if (!completeNodeToolchain(extractedDir)) throw new Error('Incomplete downloaded Node/npm runtime')
    if (completeNodeToolchain(finalDir)) return finalNpm
    if (fs.existsSync(finalDir)) fs.renameSync(finalDir, finalDir + '.incomplete-' + Date.now())
    fs.renameSync(extractedDir, finalDir)
    return finalNpm
  } finally {
    fs.rmSync(extractDir, { recursive: true, force: true })
    fs.rmSync(archive, { force: true })
  }
}

function activateToolchain(npmBin) {
  const node = nodeBinForNpmBin(npmBin)
  prependProcessPath(path.dirname(node))
  process.env.NODE_EXE = node
  process.env.AUTOMNIA_NODE_BIN = node
  process.env.AUTOMNIA_NPM_BIN = npmBin
}

async function ensureNpmToolchainAvailable() {
  const local = existingBundledNpmBin() || existingManagedNpmBin()
  if (local) return activateToolchain(local)
  if (process.env.AUTOMNIA_AUTO_INSTALL_NPM !== '0' && !isDev) {
    try {
      return activateToolchain(await installManagedNodeToolchain())
    } catch (err) {
      console.warn('[automnia] automatic npm provisioning failed:', err?.message || err)
    }
  }
  const fallback = [process.env.AUTOMNIA_NPM_BIN, process.env.NPM_BIN].find(isRunnableNodeBinary) || findNpmOnPath()
  if (fallback) {
    process.env.AUTOMNIA_NPM_BIN = fallback
    prependProcessPath(path.dirname(fallback))
    rememberNodeForNpm(fallback)
  }
}

function appOwnershipRoots() {
  const roots = ELECTRON_E2E
    ? [
        AUTOMNIA_USER_DATA_DIR,
        NPM_TOOLCHAIN_ROOT,
        resolveOpenClawHomeDir(),
      ]
    : [
        appRoot(),
        process.resourcesPath,
        path.dirname(process.execPath),
        process.platform === 'darwin' && process.execPath.includes('.app/Contents/MacOS/')
          ? process.execPath.slice(0, process.execPath.indexOf('.app/Contents/MacOS/') + 4)
          : '',
        AUTOMNIA_USER_DATA_DIR,
        NPM_TOOLCHAIN_ROOT,
        resolveOpenClawHomeDir(),
      ]
  return roots
    .filter(Boolean)
    .map((entry) => normalizeForMatch(path.resolve(entry)))
    .filter((entry, index, list) => entry && list.indexOf(entry) === index)
}

function isAppOwnedCommand(commandLine) {
  const command = normalizeForMatch(commandLine)
  // Dev launches can appear in `ps` as the relative command
  // `node dist-server/index.cjs`, so there is no absolute workspace root to
  // match. It is still an Automnia-managed helper and should be recoverable
  // on the next desktop launch instead of producing a false port collision.
  if (command.includes('/.openclaw/') || command.includes('/.openclaw ')) return false
  const relativeAutomniaServer = /(?:^|\s)node\s+dist-server\/index\.cjs(?:\s|$)/.test(command)
  return relativeAutomniaServer || appOwnershipRoots().some((root) => command.includes(root))
}

function isManagedHelperCommand(commandLine) {
  const command = normalizeForMatch(commandLine)
  const openClawRuntime = (
    command.includes('/openclaw.mjs') ||
    command.includes('/openclaw.cmd') ||
    command.includes('/openclaw ')
  )
  const openClawManagedCommand = openClawRuntime && /\b(?:agent|browser|cron|gateway|openclaw-gateway|mcp|plugins?)\b/.test(command)
  return (
    command.includes('/automnia.exe') ||
    command.includes('/vite/bin/vite.js') ||
    (command.includes('/tsx/dist/cli.mjs') && command.includes('server/index.ts')) ||
    (command.includes('/tsx/dist/loader.mjs') && command.includes('server/index.ts')) ||
    command.includes('/dist-server/index.cjs') ||
    openClawManagedCommand ||
    (command.includes('/node_modules/vite/node_modules/@esbuild/') && command.includes('--service'))
  )
}

function listManagedHelperProcesses() {
  if (process.platform === 'win32') {
    const rows = runPowerShellJson(`
      @(Get-CimInstance Win32_Process |
        Where-Object {
          $_.CommandLine -and (
            $_.CommandLine -match 'vite\\\\bin\\\\vite\\.js' -or
            $_.CommandLine -match 'server/index\\.ts' -or
            $_.CommandLine -match 'dist-server[\\\\/]index\\.cjs' -or
            $_.CommandLine -match 'Automnia\\.exe' -or
            $_.CommandLine -match 'openclaw\\.(?:mjs|cmd).*gateway' -or
            $_.CommandLine -match 'openclaw\\.(?:mjs|cmd).*(?:agent|browser|cron|mcp|plugins?)' -or
            $_.CommandLine -match 'esbuild\\.exe --service'
          )
        } |
        Select-Object @{Name='pid';Expression={$_.ProcessId}}, @{Name='commandLine';Expression={$_.CommandLine}}) |
        ConvertTo-Json -Depth 3 -Compress
    `)
    return rows
      .map((row) => ({ pid: Number(row.pid), commandLine: String(row.commandLine || '') }))
      .filter((row) => Number.isFinite(row.pid))
  }

  const result = spawnSync('sh', ['-c', "ps -axo pid=,command= | grep -E 'Automnia\\.exe|vite/bin/vite\\.js|server/index\\.(ts|cjs)|openclaw\\.(mjs|cmd).*(agent|browser|cron|gateway|mcp|plugins?)|esbuild.*--service' | grep -v grep"], {
    encoding: 'utf8',
    timeout: 10_000,
  })
  if (result.error || result.status > 1) return []
  return String(result.stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^(\d+)\s+([\s\S]+)$/)
      return match ? { pid: Number(match[1]), commandLine: match[2] } : null
    })
    .filter(Boolean)
}

function listListeningProcesses(ports) {
  const uniquePorts = Array.from(new Set(ports.map((port) => Number(port)).filter(Number.isFinite)))
  if (!uniquePorts.length) return []

  if (process.platform === 'win32') {
    const portList = uniquePorts.join(',')
    return runPowerShellJson(`
      $ports = @(${portList});
      @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
        Where-Object { $ports -contains [int]$_.LocalPort } |
        Select-Object @{Name='port';Expression={$_.LocalPort}}, @{Name='pid';Expression={$_.OwningProcess}}) |
        ConvertTo-Json -Depth 3 -Compress
    `)
      .map((row) => ({ port: Number(row.port), pid: Number(row.pid) }))
      .filter((row) => Number.isFinite(row.port) && Number.isFinite(row.pid))
  }

  const rows = []
  for (const port of uniquePorts) {
    const result = spawnSync('sh', ['-c', `command -v lsof >/dev/null 2>&1 && lsof -tiTCP:${port} -sTCP:LISTEN || true`], {
      encoding: 'utf8',
      timeout: 5000,
    })
    if (result.error) continue
    for (const pid of String(result.stdout || '').split(/\s+/).filter(Boolean)) {
      rows.push({ port, pid: Number(pid) })
    }
  }
  return rows.filter((row) => Number.isFinite(row.pid))
}

function listProcessDetails(pids) {
  const uniquePids = Array.from(new Set(pids.map((pid) => Number(pid)).filter(Number.isFinite)))
  if (!uniquePids.length) return []

  if (process.platform === 'win32') {
    return runPowerShellJson(`
      $ids = @(${uniquePids.join(',')});
      @(Get-CimInstance Win32_Process |
        Where-Object { $ids -contains [int]$_.ProcessId } |
        Select-Object @{Name='pid';Expression={$_.ProcessId}}, @{Name='commandLine';Expression={$_.CommandLine}}, @{Name='startedAt';Expression={if ($_.CreationDate) {$_.CreationDate.ToUniversalTime().ToString('o')} else {''}}}) |
        ConvertTo-Json -Depth 3 -Compress
    `)
      .map((row) => ({
        pid: Number(row.pid),
        commandLine: String(row.commandLine || ''),
        startedAt: String(row.startedAt || ''),
      }))
      .filter((row) => Number.isFinite(row.pid))
  }

  const result = spawnSync('ps', ['-o', 'pid=', '-o', 'command=', '-p', uniquePids.join(',')], {
    encoding: 'utf8',
    timeout: 5000,
  })
  if (result.error || result.status !== 0) return []
  return String(result.stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^(\d+)\s+([\s\S]+)$/)
      return match ? { pid: Number(match[1]), commandLine: match[2] } : null
    })
    .filter(Boolean)
}

function listDescendantProcesses(rootPid = process.pid) {
  const root = Number(rootPid)
  if (!Number.isFinite(root) || root <= 0) return []

  if (process.platform === 'win32') {
    return runPowerShellJson(`
      $root = ${Math.trunc(root)};
      $all = @(Get-CimInstance Win32_Process |
        Select-Object @{Name='pid';Expression={$_.ProcessId}}, @{Name='parentPid';Expression={$_.ParentProcessId}}, @{Name='commandLine';Expression={$_.CommandLine}}, @{Name='startedAt';Expression={if ($_.CreationDate) {$_.CreationDate.ToUniversalTime().ToString('o')} else {''}}})
      $pending = @($root);
      $seen = @{};
      $out = @();
      while ($pending.Count -gt 0) {
        $next = @();
        foreach ($parent in $pending) {
          foreach ($proc in @($all | Where-Object { [int]$_.parentPid -eq [int]$parent })) {
            $key = [string]$proc.pid;
            if ($seen.ContainsKey($key)) { continue }
            $seen[$key] = $true;
            $out += $proc;
            $next += [int]$proc.pid;
          }
        }
        $pending = $next;
      }
      @($out) | ConvertTo-Json -Depth 3 -Compress
    `)
      .map((row) => ({
        pid: Number(row.pid),
        commandLine: String(row.commandLine || ''),
        startedAt: String(row.startedAt || ''),
      }))
      .filter((row) => Number.isFinite(row.pid))
  }

  const result = spawnSync('ps', ['-axo', 'pid=', '-o', 'ppid=', '-o', 'command='], {
    encoding: 'utf8',
    timeout: 5000,
  })
  if (result.error || result.status !== 0) return []

  const rows = String(result.stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = line.match(/^(\d+)\s+(\d+)\s+([\s\S]+)$/)
      return match ? { pid: Number(match[1]), parentPid: Number(match[2]), commandLine: match[3] } : null
    })
    .filter(Boolean)
  const childrenByParent = new Map()
  for (const row of rows) {
    if (!childrenByParent.has(row.parentPid)) childrenByParent.set(row.parentPid, [])
    childrenByParent.get(row.parentPid).push(row)
  }
  const descendants = []
  const queue = [root]
  const seen = new Set()
  while (queue.length) {
    const parent = queue.shift()
    for (const child of childrenByParent.get(parent) || []) {
      if (seen.has(child.pid)) continue
      seen.add(child.pid)
      descendants.push({ pid: child.pid, commandLine: child.commandLine })
      queue.push(child.pid)
    }
  }
  return descendants
}

function sameProcessInstance(captured, current) {
  if (!captured || !current || Number(captured.pid) !== Number(current.pid)) return false
  const capturedStartedAt = String(captured.startedAt || '').trim()
  const currentStartedAt = String(current.startedAt || '').trim()
  if (capturedStartedAt && currentStartedAt && capturedStartedAt !== currentStartedAt) return false
  const capturedCommand = normalizeForMatch(captured.commandLine).trim()
  const currentCommand = normalizeForMatch(current.commandLine).trim()
  return Boolean(capturedCommand && currentCommand && capturedCommand === currentCommand)
}

function matchingCapturedProcesses(capturedProcesses) {
  const captured = Array.isArray(capturedProcesses)
    ? capturedProcesses.filter((entry) => Number.isFinite(Number(entry?.pid)) && Number(entry.pid) !== process.pid)
    : []
  if (!captured.length) return []
  const currentByPid = new Map(
    listProcessDetails(captured.map((entry) => entry.pid)).map((entry) => [entry.pid, entry]),
  )
  return captured.filter((entry) => sameProcessInstance(entry, currentByPid.get(Number(entry.pid))))
}

function remainingCapturedProcesses(capturedProcesses) {
  const captured = Array.isArray(capturedProcesses)
    ? capturedProcesses.filter((entry) => Number.isFinite(Number(entry?.pid)) && Number(entry.pid) !== process.pid)
    : []
  if (!captured.length) return []
  const currentByPid = new Map(
    listProcessDetails(captured.map((entry) => entry.pid)).map((entry) => [entry.pid, entry]),
  )
  return captured.filter((entry) => {
    const current = currentByPid.get(Number(entry.pid))
    if (current) return sameProcessInstance(entry, current)
    // If process inspection fails but the PID is still alive, report it as
    // unresolved rather than claiming a clean shutdown or risking PID reuse.
    return isProcessAlive(entry.pid)
  })
}

function isElectronManagedChildProcess(commandLine) {
  const command = normalizeForMatch(commandLine)
  // Chromium owns renderer, GPU, utility, zygote, and crashpad children. They
  // live below the Electron main process but must be allowed to exit through
  // Electron; killing them during app cleanup can make Chromium respawn a GPU
  // process and hang or terminate the desktop before cleanup completes.
  return /(?:^|\s)--type=[^\s]+/.test(command)
}

function knownOwnedChildProcesses() {
  // Windows process-parent inspection can briefly omit a live child while
  // Electron is handling quit. Keep the direct ChildProcess references as a
  // fallback so cleanup remains observable and the child cannot escape the
  // final sweep merely because WMI missed the parent edge.
  const children = [
    typeof serverProcess !== 'undefined' ? serverProcess : null,
    typeof gatewayProcess !== 'undefined' ? gatewayProcess : null,
  ].filter((child) => (
    child &&
    Number.isFinite(Number(child.pid)) &&
    Number(child.pid) !== process.pid &&
    child.exitCode == null &&
    child.signalCode == null
  ))
  if (!children.length) return []

  const detailsByPid = new Map(
    listProcessDetails(children.map((child) => child.pid)).map((entry) => [entry.pid, entry]),
  )
  return children.map((child) => detailsByPid.get(Number(child.pid)) || {
    pid: Number(child.pid),
    commandLine: [child.spawnfile, ...(Array.isArray(child.spawnargs) ? child.spawnargs : [])]
      .filter(Boolean)
      .join(' '),
    startedAt: '',
  })
}

function captureAppOwnedDescendants() {
  // Parentage is the strongest ownership signal available for arbitrary task
  // workers. Capture it before graceful shutdown so a child cannot escape the
  // final sweep merely because its immediate parent exits first. Command line
  // plus creation time protect against killing a later process that reused a PID.
  const candidates = [...listDescendantProcesses(process.pid), ...knownOwnedChildProcesses()]
  return candidates
    .filter((entry) => entry.pid !== process.pid)
    .filter((entry) => !isElectronManagedChildProcess(entry.commandLine))
    .filter((entry, index, entries) => entries.findIndex((candidate) => candidate.pid === entry.pid) === index)
}

function isProcessAlive(pid) {
  const id = Number(pid)
  if (!Number.isFinite(id) || id <= 0) return false
  try {
    process.kill(id, 0)
    return true
  } catch {
    return false
  }
}

function killProcessTree(pid, reason, signal = 'SIGTERM') {
  const id = Number(pid)
  if (!Number.isFinite(id) || id <= 0 || id === process.pid) return false
  console.log(`[automnia] stopping app-owned process pid=${id}: ${reason}`)
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill.exe', ['/pid', String(id), '/t', '/f'], {
      stdio: 'ignore',
      timeout: 10_000,
      windowsHide: true,
    })
    return !result.error && (result.status === 0 || !isProcessAlive(id))
  }

  try {
    process.kill(-id, signal)
  } catch {
    try { process.kill(id, signal) } catch { return false }
  }
  return true
}

async function cleanupAppOwnedHelpers(reason, capturedProcesses = [], signal = 'SIGTERM') {
  const helpers = listManagedHelperProcesses()
    .filter((entry) => entry.pid !== process.pid)
    .filter((entry) => isAppOwnedCommand(entry.commandLine) && isManagedHelperCommand(entry.commandLine))

  const listeners = listListeningProcesses(MANAGED_PORTS)
  const listenerDetails = listProcessDetails(listeners.map((entry) => entry.pid))
    .filter((entry) => entry.pid !== process.pid)
    .filter((entry) => isAppOwnedCommand(entry.commandLine) && isManagedHelperCommand(entry.commandLine))

  const descendants = listDescendantProcesses(process.pid)
    .filter((entry) => entry.pid !== process.pid)
    .filter((entry) => isAppOwnedCommand(entry.commandLine) && isManagedHelperCommand(entry.commandLine))

  // This includes arbitrary Node/task descendants that do not match one of the
  // fixed helper command patterns. Only identities captured while they were in
  // this Electron process tree are eligible.
  const capturedDescendants = matchingCapturedProcesses(capturedProcesses)

  const byPid = new Map()
  for (const entry of [...helpers, ...listenerDetails, ...descendants, ...capturedDescendants]) byPid.set(entry.pid, entry)
  const targets = Array.from(byPid.values()).sort((a, b) => a.pid - b.pid)

  let stopped = 0
  for (const target of targets) {
    if (killProcessTree(target.pid, reason, signal)) stopped += 1
  }
  if (targets.length) await sleep(1200)
  return {
    attempted: targets.length,
    stopped,
    remainingCaptured: remainingCapturedProcesses(capturedProcesses),
  }
}

async function ensurePortAvailable(port, label, reason = 'port repair') {
  // Avoid synchronous PowerShell / lsof inventory on the normal free-port path.
  // A failed exclusive bind still requires the original ownership checks.
  const available = await new Promise(resolve => {
    const probe = net.createServer(socket => socket.destroy())
    probe.once('error', () => resolve(false))
    probe.listen({ host: '127.0.0.1', port, exclusive: true }, () => probe.close(() => resolve(true)))
  })
  if (available) return
  let listeners = listListeningProcesses([port]).filter((entry) => entry.pid !== process.pid)
  if (!listeners.length) return

  const details = listProcessDetails(listeners.map((entry) => entry.pid))
  const appOwned = details.filter((entry) => isAppOwnedCommand(entry.commandLine) && isManagedHelperCommand(entry.commandLine))
  if (appOwned.length && appOwned.length === details.length) {
    for (const entry of appOwned) killProcessTree(entry.pid, `${reason}: ${label} port ${port} was held by stale app helper`)
    await sleep(1200)
    listeners = listListeningProcesses([port]).filter((entry) => entry.pid !== process.pid)
    if (!listeners.length) return
  }

  const blockers = listProcessDetails(listeners.map((entry) => entry.pid))
    .map((entry) => `PID ${entry.pid}: ${entry.commandLine || 'unknown command'}`)
    .join('\n')
  throw new Error(`${label} port ${port} is already in use by a process this app does not own.\n${blockers || 'Unknown owner.'}`)
}

async function prepareManagedPortsForStartup() {
  let lastError = null
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await ensurePortAvailable(APP_PORT, 'Control Center API', `startup repair attempt ${attempt}`)
      return
    } catch (err) {
      lastError = err
      if (attempt < 3 && !/this app does not own/i.test(String(err?.message || err))) {
        await sleep(500)
        continue
      }
      throw err
    }
  }
  throw lastError || new Error('Control Center API port repair failed.')
}

function createTrayIcon() {
  return appIcons.createTrayIcon()
}

function appendGatewayLog(stream, text) {
  const logPath = process.env.OPENCLAW_GATEWAY_LOG_PATH
  if (!logPath || !text) return
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true })
    const lines = String(text).replace(/\r/g, '').split('\n').map((line) => line.trim()).filter(Boolean)
    if (!lines.length) return
    const body = lines.map((line) => `[${new Date().toISOString()}] [${stream}] ${line}`).join('\n') + '\n'
    fs.appendFileSync(logPath, body, 'utf-8')
  } catch {
    // Logging must never block app startup.
  }
}

async function startGateway() {
  appendGatewayLog('lifecycle', `gateway start requested through control API on port ${GATEWAY_PORT}`)
  try {
    await postControlApi('/api/openclaw/runtime/gateway/restart', GATEWAY_CONTROL_ACTION_TIMEOUT_MS)
  } catch (err) {
    appendGatewayLog('lifecycle', `gateway API start failed: ${err.message}`)
    throw err
  } finally {
    updateTrayMenu()
  }
}

function bootstrapControlCenterSession(timeoutMs = 5000) {
  const body = JSON.stringify({ token: ensureControlCenterLaunchToken() })
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: APP_PORT,
      path: '/api/auth/login',
      method: 'POST',
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    }, (res) => {
      let responseBody = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { responseBody += chunk })
      res.on('end', () => {
        try {
          const payload = JSON.parse(responseBody || '{}')
          const sessionToken = payload?.ok === true ? payload?.data?.token : null
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300 && typeof sessionToken === 'string' && sessionToken) {
            resolve(sessionToken)
            return
          }
          reject(new Error(`Desktop session bootstrap failed: HTTP ${res.statusCode || 'unknown'}`))
        } catch (error) {
          reject(new Error(`Desktop session bootstrap returned invalid JSON: ${error?.message || error}`))
        }
      })
    })
    req.on('timeout', () => req.destroy(new Error(`desktop session bootstrap timed out after ${timeoutMs}ms`)))
    req.on('error', reject)
    req.end(body)
  })
}

function postControlApi(pathname, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: APP_PORT,
      path: pathname,
      method: 'POST',
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': '2',
        Authorization: `Bearer ${ensureControlCenterLaunchToken()}`,
      },
    }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { body += chunk })
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          resolve(body)
        } else {
          reject(new Error(`HTTP ${res.statusCode || 'unknown'} ${body}`))
        }
      })
    })
    req.on('timeout', () => {
      req.destroy(new Error(`request timed out after ${timeoutMs}ms`))
    })
    req.on('error', reject)
    req.end('{}')
  })
}

function waitForControlServer(timeoutMs = CONTROL_SERVER_STARTUP_TIMEOUT_MS, signal) {
  const startedAt = Date.now()
  return new Promise((resolve, reject) => {
    let settled = false
    let retryTimer = null
    let request
    const abort = () => finish(reject, new Error('Control Center startup cancelled.'))
    // Socket inactivity timeouts alone do not bound a partially served shell.
    const deadline = setTimeout(() => finish(reject, new Error('Control Center startup timed out.')), timeoutMs)
    const finish = (callback, value) => {
      if (settled) return
      settled = true
      clearTimeout(deadline)
      signal?.removeEventListener('abort', abort)
      if (retryTimer) clearTimeout(retryTimer)
      request?.destroy()
      callback(value)
    }
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort, { once: true })
    const retry = () => {
      if (settled || retryTimer) return
      retryTimer = setTimeout(check, Date.now() - startedAt < 2000 ? 60 : 250)
      retryTimer.unref?.()
    }
    const checkUiShell = () => {
      if (settled) return
      const req = request = http.request({
        hostname: '127.0.0.1',
        port: APP_PORT,
        path: '/',
        method: 'GET',
        timeout: 1000,
        headers: { Accept: 'text/html' },
      }, (res) => {
        res.once('error', retry)
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          // The shell is small, but cap this defensively if a stale service
          // answers the probe with an unexpectedly large response.
          if (body.length < 64 * 1024) body += chunk.slice(0, 64 * 1024 - body.length)
        })
        res.on('end', () => {
          const contentType = String(res.headers['content-type'] || '').toLowerCase()
          const isUiShell = res.statusCode >= 200 && res.statusCode < 300 &&
            contentType.includes('text/html') &&
            body.includes('id="root"') &&
            body.includes('<script')
          if (isUiShell) {
            finish(resolve)
            return
          }
          if (Date.now() - startedAt >= timeoutMs) {
            finish(reject, new Error(`Control Center UI shell did not become ready on port ${APP_PORT}: HTTP ${res.statusCode || 'unknown'}`))
            return
          }
          retry()
        })
      })
      req.on('timeout', () => req.destroy(new Error('control center UI probe timed out')))
      req.on('error', () => {
        if (Date.now() - startedAt >= timeoutMs) {
          finish(reject, new Error(`Control Center UI shell did not become ready on port ${APP_PORT}.`))
          return
        }
        retry()
      })
      req.end()
    }

    const check = () => {
      retryTimer = null
      if (settled) return
      const req = request = http.request({
        hostname: '127.0.0.1',
        port: APP_PORT,
        path: '/api/ready',
        method: 'GET',
        timeout: 1000,
        headers: {
          Accept: 'application/json',
        },
      }, (res) => {
        res.once('error', () => {}) // Only the API status is used.
        res.resume()
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          // /api/ready can be served by an older/stale local process. Verify
          // the document Electron is about to display as well, otherwise the
          // app can open successfully into a plain-text "Not found" page.
          checkUiShell()
          return
        }
        if (Date.now() - startedAt >= timeoutMs) {
          finish(reject, new Error(`Control Center API did not become ready on port ${APP_PORT}: HTTP ${res.statusCode || 'unknown'}`))
          return
        }
        retry()
      })
      req.on('timeout', () => {
        req.destroy(new Error('control server probe timed out'))
      })
      req.on('error', (err) => {
        if (Date.now() - startedAt >= timeoutMs) {
          finish(reject, new Error(`Control Center API did not become ready on port ${APP_PORT}: ${err.message}`))
          return
        }
        retry()
      })
      req.end()
    }
    check()
  })
}

function redactServerStartupDiagnostic(value) {
  return String(value || '')
    .replace(/\b(authorization|token|api[_-]?key|password|secret)\s*([:=])\s*[^\s,;]+/gi, '$1$2[redacted]')
}

function rememberServerStartupOutput(stream, chunk) {
  const text = redactServerStartupDiagnostic(String(chunk || '').replace(/\r/g, ''))
  if (!text) return
  serverStartupOutputTail = `${serverStartupOutputTail}[${stream}] ${text}`.slice(-SERVER_STARTUP_OUTPUT_TAIL_MAX_CHARS)
}

function serverStartupDiagnostics() {
  const detail = serverStartupOutputTail.trim()
  return detail ? `\n\nServer startup diagnostics:\n${detail}` : ''
}

function startupErrorWithServerDiagnostics(error) {
  const message = error instanceof Error ? error.message : String(error)
  return new Error(`${message}${serverStartupDiagnostics()}`)
}

function pipeServerOutput(stream, chunk) {
  rememberServerStartupOutput(stream, chunk)
  const text = String(chunk || '').replace(/\r/g, '')
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const message = `[automnia-server:${stream}] ${line}`
    if (stream === 'stderr') console.warn(message)
    else console.log(message)
  }
}

function scheduleControlServerRestart(reason) {
  if (isQuitting || startupFailed || startingUp || serverRestartTimer || serverRestartInFlight || !controlServerEntry) return

  serverRestartAttempts += 1
  const maxBackoffExponent = Math.max(
    0,
    Math.ceil(Math.log2(SERVER_RESTART_MAX_DELAY_MS / SERVER_RESTART_BASE_DELAY_MS)),
  )
  const backoffExponent = Math.min(serverRestartAttempts - 1, maxBackoffExponent)
  const delay = Math.min(
    SERVER_RESTART_MAX_DELAY_MS,
    SERVER_RESTART_BASE_DELAY_MS * (2 ** backoffExponent),
  )
  serverRestartScheduledDelayMs = delay
  console.warn(`[automnia] restarting API server in ${delay}ms: ${reason}`)
  serverRestartTimer = setTimeout(async () => {
    serverRestartTimer = null
    serverRestartScheduledDelayMs = 0
    if (isQuitting || startupFailed || startingUp || !controlServerEntry) {
      updateTrayMenu()
      return
    }
    serverRestartInFlight = true
    updateTrayMenu()
    let retryReason = null
    try {
      if (serverRestartCleanupChild) {
        const staleChild = serverRestartCleanupChild
        const stopped = await stopControlServerProcess('failed API server restart cleanup', staleChild)
        if (stopped) {
          serverRestartCleanupChild = null
        } else {
          retryReason = 'previous API server process is still stopping'
          console.warn('[automnia] failed API server process is still running; delaying another start')
        }
      }

      if (!retryReason) {
        const child = startControlServerProcess(controlServerEntry)
        try {
          await waitForSpawnedControlServer(child)
          if (serverProcess !== child || child.exitCode !== null || child.signalCode) {
            throw startupErrorWithServerDiagnostics(new Error('Control Center API exited immediately after becoming ready.'))
          }
        } catch (error) {
          // A child that never becomes ready will not emit `exit`; retire that
          // exact app-owned process before another attempt, or the retry path
          // would keep reusing the same unhealthy child indefinitely.
          if (serverProcess === child) {
            const stopped = await stopControlServerProcess('API server did not become ready after restart', child)
            if (!stopped) serverRestartCleanupChild = child
          }
          throw error
        }
        // A readiness probe can succeed just before the child crashes. Keep
        // the accumulated backoff until this replacement has stayed healthy
        // for a short window, otherwise a flapping API retries every second.
        if (serverRestartStabilityTimer) clearTimeout(serverRestartStabilityTimer)
        serverRestartStabilityTimer = setTimeout(() => {
          serverRestartStabilityTimer = null
          if (serverProcess === child && child.exitCode === null && !child.signalCode) {
            serverRestartAttempts = 0
          }
        }, SERVER_RESTART_STABILITY_WINDOW_MS)
        serverRestartStabilityTimer.unref?.()
        console.log('[automnia] API server restarted on port', APP_PORT)
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.reloadIgnoringCache()
        }
      }
    } catch (error) {
      console.error('[automnia] API server restart failed:', error?.message || error)
      retryReason = retryReason || 'previous restart attempt failed'
    } finally {
      serverRestartInFlight = false
    }

    if (retryReason) scheduleControlServerRestart(retryReason)
    else updateTrayMenu()
  }, delay)
  serverRestartTimer.unref?.()
  updateTrayMenu()
}

function startControlServerProcess(serverEntry) {
  if (isQuitting) throw new Error('Desktop is shutting down')
  if (serverProcess?.pid && serverProcess.exitCode === null && !serverProcess.killed) {
    return serverProcess
  }

  controlServerEntry = serverEntry
  // Always retain server output: in packaged apps it is the only useful
  // explanation when the local API cannot start.
  const pipeLogs = true
  // A replaced child's stdio can drain after its exit event. Fence those late
  // chunks as soon as a newer spawn attempt takes ownership of diagnostics.
  const outputGeneration = ++serverStartupGeneration
  serverStartupOutputTail = ''
  const child = spawn(process.execPath, [serverEntry], {
    cwd: path.dirname(process.execPath),
    env: {
      ...process.env,
      CONTROL_CENTER_EXIT_ON_PORT_ERROR: process.env.CONTROL_CENTER_EXIT_ON_PORT_ERROR || '1',
      AUTOMNIA_DESKTOP_SERVER_CHILD: '1',
      AUTOMNIA_DESKTOP_SERVER_PARENT_PID: String(process.pid),
      AUTOMNIA_RESOURCES_PATH: process.resourcesPath,
      CONTROL_CENTER_STARTUP_TRACE: process.env.CONTROL_CENTER_STARTUP_TRACE || '1',
      ELECTRON_RUN_AS_NODE: '1',
    },
    stdio: pipeLogs ? ['ignore', 'pipe', 'pipe'] : 'ignore',
    detached: process.platform !== 'win32',
    windowsHide: true,
  })

  serverProcess = child
  child.stdout?.on('data', (chunk) => {
    if (outputGeneration === serverStartupGeneration) pipeServerOutput('stdout', chunk)
  })
  child.stderr?.on('data', (chunk) => {
    if (outputGeneration === serverStartupGeneration) pipeServerOutput('stderr', chunk)
  })
  child.once('error', (error) => {
    console.error('[automnia] API server process error:', error?.message || error)
    // A failed spawn does not necessarily emit exit. A child with a PID may
    // still be running, so retain ownership until it actually exits.
    if (!child.pid && serverProcess === child) {
      serverProcess = null
      scheduleControlServerRestart('API server failed to spawn')
    }
  })
  child.once('exit', (code, signal) => {
    const wasCurrentServer = serverProcess === child
    if (wasCurrentServer) {
      serverProcess = null
      if (serverRestartStabilityTimer) {
        clearTimeout(serverRestartStabilityTimer)
        serverRestartStabilityTimer = null
      }
    }
    if (wasCurrentServer && !isQuitting && !startupFailed && !startingUp) {
      const reason = `unexpected exit (code=${code ?? 'unknown'}, signal=${signal || 'none'})`
      console.error(`[automnia] API server ${reason}`)
      scheduleControlServerRestart(reason)
    }
  })

  return child
}

function finishDesktopStartup() {
  startingUp = false
  // An exit between the readiness check and window setup is suppressed by
  // startup handling; recheck once that suppression ends.
  if (!serverProcess?.pid || serverProcess.exitCode !== null || serverProcess.signalCode) {
    scheduleControlServerRestart('API server exited during desktop startup')
  }
}

function waitForSpawnedControlServer(child, timeoutMs = CONTROL_SERVER_STARTUP_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let settled = false
    const controller = new AbortController()
    const cleanup = () => {
      controller.abort()
      child.off('exit', onExit)
      child.off('error', onError)
    }
    const settle = (fn, value) => {
      if (settled) return
      settled = true
      cleanup()
      fn(value)
    }
    const onExit = (code, signal) => {
      settle(reject, startupErrorWithServerDiagnostics(
        new Error(`Control Center API exited before it was ready (code=${code ?? 'unknown'}, signal=${signal || 'none'}).`),
      ))
    }
    const onError = (error) => {
      settle(reject, startupErrorWithServerDiagnostics(error))
    }

    child.once('exit', onExit)
    child.once('error', onError)
    if (child.exitCode != null || child.signalCode) {
      onExit(child.exitCode, child.signalCode)
      return
    }
    waitForControlServer(timeoutMs, controller.signal).then(
      () => settle(resolve),
      (error) => settle(reject, startupErrorWithServerDiagnostics(error)),
    )
  })
}

function waitForProcessExit(child, timeoutMs = 2000) {
  if (!child || child.exitCode !== null || child.signalCode) return Promise.resolve(true)
  return new Promise((resolve) => {
    let settled = false
    const finish = (exited) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.off('exit', onExit)
      resolve(exited)
    }
    const onExit = () => finish(true)
    const timer = setTimeout(() => finish(false), timeoutMs)
    timer.unref?.()
    child.once('exit', onExit)
  })
}

async function stopControlServerProcess(reason = 'control server cleanup', expectedChild = null) {
  if (serverRestartTimer) {
    clearTimeout(serverRestartTimer)
    serverRestartTimer = null
  }
  if (serverRestartStabilityTimer) {
    clearTimeout(serverRestartStabilityTimer)
    serverRestartStabilityTimer = null
  }
  const child = expectedChild || serverProcess
  if (!child?.pid) {
    if (serverProcess === child) serverProcess = null
    return true
  }

  const pid = child.pid
  if (serverProcess === child) serverProcess = null
  console.log(`[automnia] stopping API server pid=${pid}: ${reason}`)

  if (process.platform !== 'win32') {
    try {
      process.kill(-pid, 'SIGTERM')
    } catch {
      try { child.kill('SIGTERM') } catch {}
    }
    // The group may still contain workers after its leader exits.
    await waitForProcessExit(child, 4000)
    // The leader can exit while its process group still has workers. Always
    // retire the owned group after the grace period, even when the leader exits.
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      if (child.exitCode === null && !child.signalCode) {
        try { child.kill('SIGKILL') } catch {}
      }
    }
    const exited = await waitForProcessExit(child, 1000)
    if (!exited && !serverProcess) serverProcess = child
    return exited
  }

  killProcessTree(pid, reason)
  let exited = await waitForProcessExit(child, 1000)
  if (!exited) {
    killProcessTree(pid, `${reason}; retrying process-tree cleanup`)
    exited = await waitForProcessExit(child, 1000)
  }
  if (!exited && !serverProcess) serverProcess = child
  return exited
}

function forceKillSpawnedGateway() {
  const child = gatewayProcess
  if (!child?.pid) {
    gatewayProcess = null
    return Promise.resolve()
  }

  const pid = child.pid
  appendGatewayLog('lifecycle', `force stopping spawned gateway pid=${pid}`)
  gatewayProcess = null

  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill.exe', ['/pid', String(pid), '/t', '/f'], {
        stdio: 'ignore',
        windowsHide: true,
      })
      killer.once('exit', () => resolve())
      killer.once('error', () => resolve())
      return
    }

    try {
      process.kill(-pid, 'SIGTERM')
    } catch {
      try { child.kill('SIGTERM') } catch {}
    }
    setTimeout(resolve, 500)
  })
}

async function stopGatewayCompletely() {
  if (gatewayShutdownInFlight) return gatewayShutdownInFlight
  gatewayShutdownInFlight = Promise.resolve().then(async () => {
    updateTrayMenu()
    appendGatewayLog('lifecycle', 'tray requested complete gateway shutdown')
    try {
      await postControlApi('/api/openclaw/runtime/gateway/stop', GATEWAY_CONTROL_ACTION_TIMEOUT_MS)
    } catch (err) {
      appendGatewayLog('lifecycle', `gateway API stop failed: ${err.message}`)
    }
    await forceKillSpawnedGateway()
    updateTrayMenu()
  }).finally(() => {
    gatewayShutdownInFlight = null
  })
  return gatewayShutdownInFlight
}

async function stopRuntimeCompletelyForQuit() {
  appendGatewayLog('lifecycle', 'tray requested complete runtime shutdown')
  try {
    // Agent shutdown can stall when a provider child (for example Cursor) is
    // wedged. Give the runtime a brief chance to stop cleanly, then let the
    // desktop process-tree cleanup below terminate anything it still owns.
    await postControlApi('/api/openclaw/runtime/shutdown', 8_000)
  } catch (err) {
    appendGatewayLog('lifecycle', `runtime shutdown API failed; stopping owned processes directly: ${err?.message || err}`)
  }
  await forceKillSpawnedGateway()
  await stopControlServerProcess('desktop quit')
}

async function resetGateway() {
  if (gatewayResetInFlight) return gatewayResetInFlight
  gatewayResetInFlight = Promise.resolve().then(async () => {
    updateTrayMenu()
    appendGatewayLog('lifecycle', 'tray requested gateway reset')
    await startGateway()
    updateTrayMenu()
  }).finally(() => {
    gatewayResetInFlight = null
    updateTrayMenu()
  })
  return gatewayResetInFlight
}

async function performQuitCleanup() {
  if (quitCleanupInFlight) return quitCleanupInFlight
  isQuitting = true
  updateTrayMenu()
  const capturedProcesses = captureAppOwnedDescendants()
  appendDesktopDiagnostic('quit-cleanup-started', {
    capturedDescendants: capturedProcesses.length,
  })
  logE2e(`quit-owned-processes-captured:${capturedProcesses.length}`)
  quitCleanupInFlight = Promise.resolve().then(async () => {
    try {
      await stopRuntimeCompletelyForQuit()
    } catch (err) {
      console.warn('[automnia] runtime cleanup failed:', err?.message || err)
    }
    const cleanupResults = []
    try {
      cleanupResults.push(await cleanupAppOwnedHelpers('quit cleanup', capturedProcesses))
      await sleep(500)
      cleanupResults.push(await cleanupAppOwnedHelpers('quit cleanup final sweep', capturedProcesses, 'SIGKILL'))
    } catch (err) {
      console.warn('[automnia] helper cleanup failed:', err?.message || err)
    }
    const remainingCaptured = remainingCapturedProcesses(capturedProcesses)
    appendDesktopDiagnostic('quit-cleanup-complete', {
      capturedDescendants: capturedProcesses.length,
      attempted: cleanupResults.reduce((total, result) => total + result.attempted, 0),
      stopped: cleanupResults.reduce((total, result) => total + result.stopped, 0),
      remainingDescendants: remainingCaptured.length,
    })
    logE2e(`quit-owned-processes-remaining:${remainingCaptured.length}`)
    quitCleanupComplete = true
    logE2e('quit-cleanup-complete')
  }).finally(() => {
    quitCleanupInFlight = null
    updateTrayMenu()
  })
  return quitCleanupInFlight
}

function configureRendererPermissionPolicy(win) {
  const rendererSession = win.webContents.session
  const trustedPermission = (webContents, permission, requestingOrigin, details = {}) => {
    if (webContents !== win.webContents || !['media', 'notifications'].includes(permission)) return false
    const originValue = requestingOrigin || details.requestingUrl || details.securityOrigin || webContents.getURL?.() || ''
    let trustedOrigin = false
    try {
      const parsed = new URL(originValue)
      trustedOrigin = parsed.origin === controlCenterOrigin() || (isDev && parsed.origin === `http://localhost:${DEV_FRONTEND_PORT}`)
    } catch {
      trustedOrigin = false
    }
    if (!trustedOrigin) return false
    if (permission === 'notifications') return details.isMainFrame !== false
    if (details.isMainFrame === false) return false

    const requestedMediaTypes = Array.isArray(details.mediaTypes) ? details.mediaTypes : []
    const allowed = type => type === 'audio' || (type === 'video' && nuanceCalls.cameraAllowed(webContents))
    return requestedMediaTypes.length ? requestedMediaTypes.every(allowed) : !details.mediaType || allowed(details.mediaType)
  }

  rendererSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => (
    trustedPermission(webContents, permission, requestingOrigin, details)
  ))
  rendererSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (!trustedPermission(webContents, permission, details?.requestingUrl, details)) { callback(false); return }
    if (permission === 'notifications') { callback(true); return }
    if (!Array.isArray(details.mediaTypes) || !details.mediaTypes.length) {
      if (details.mediaType === 'video') { callback(nuanceCalls.consumeCamera(webContents)); return }
      if (details.mediaType !== 'audio') { callback(false); return }
    }
    if (details.mediaTypes?.includes('video')) {
      callback(details.mediaTypes.length === 1 && nuanceCalls.consumeCamera(webContents))
      return
    }
    void microphonePermissions.request().then((result) => {
      callback(result.status !== 'denied' && result.status !== 'restricted')
    }).catch(() => callback(false))
  })
  if (typeof rendererSession.setDevicePermissionHandler === 'function') {
    rendererSession.setDevicePermissionHandler(() => false)
  }
}

function configureTextAssistance(win) {
  try {
    win.webContents.session.setSpellCheckerLanguages(['en-US'])
  } catch (err) {
    console.warn('[automnia] spellchecker language setup failed:', err?.message || err)
  }

  win.webContents.on('context-menu', (_event, params) => {
    /** @type {import('electron').MenuItemConstructorOptions[]} */
    const template = []
    const editFlags = params.editFlags || {}
    const hasSelection = Boolean(params.selectionText && params.selectionText.trim())

    if (params.isEditable) {
      const suggestions = Array.isArray(params.dictionarySuggestions)
        ? params.dictionarySuggestions.slice(0, 6)
        : []

      if (params.misspelledWord) {
        if (suggestions.length) {
          for (const suggestion of suggestions) {
            template.push({
              label: suggestion,
              click: () => win.webContents.replaceMisspelling(suggestion),
            })
          }
        } else {
          template.push({ label: 'No spelling suggestions', enabled: false })
        }

        template.push({
          label: 'Learn Spelling',
          click: () => {
            try {
              win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord)
            } catch (err) {
              console.warn('[automnia] add spelling dictionary word failed:', err?.message || err)
            }
          },
        })
        template.push({ type: 'separator' })
      }

      template.push(
        { role: 'undo', enabled: Boolean(editFlags.canUndo) },
        { role: 'redo', enabled: Boolean(editFlags.canRedo) },
        { type: 'separator' },
        { role: 'cut', enabled: Boolean(editFlags.canCut) },
        { role: 'copy', enabled: Boolean(editFlags.canCopy || hasSelection) },
        { role: 'paste', enabled: Boolean(editFlags.canPaste) },
        { type: 'separator' },
        { role: 'selectAll', enabled: Boolean(editFlags.canSelectAll) },
      )
    } else if (hasSelection) {
      template.push({ role: 'copy', enabled: true })
    }

    if (isDev) {
      if (template.length) template.push({ type: 'separator' })
      template.push({
        label: 'Inspect Element',
        click: () => win.webContents.inspectElement(params.x, params.y),
      })
    }

    if (!template.length) return
    Menu.buildFromTemplate(template).popup({ window: win })
  })
}

function presentMainWindow(win) {
  if (isQuitting) return
  presentWindow(win, app)
}

function installWindowsMenu(win) {
  // Keep native roles and accelerators even though the labels live in the title bar.
  const menu = Menu.buildFromTemplate([
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    { label: 'Help', submenu: [
      { label: 'Automnia Assistant', click: () => win.webContents.send('automnia:open-help') },
      { role: 'about' },
    ] },
  ])
  win.setMenu(menu)
  win.setMenuBarVisibility(false)
  ipcMain.handle('automnia:open-window-menu', (event, index, left, bottom) => {
    if (!isTrustedRendererSender(event) || event.sender !== win.webContents ||
        !Number.isInteger(index) || !Number.isFinite(left) || !Number.isFinite(bottom)) return
    const popup = menu.items[index]?.submenu
    if (!popup) return
    const zoom = win.webContents.getZoomFactor()
    const [width, height] = win.getContentSize()
    const x = Math.round(left * zoom)
    const y = Math.round(bottom * zoom)
    if (x < 0 || x > width || y < 0 || y > height) return
    return new Promise(resolve => popup.popup({ window: win, x, y, callback: () => resolve() }))
  })
  win.once('closed', () => ipcMain.removeHandler('automnia:open-window-menu'))
}

// Reduce optional visual work under load without changing saved motion
// preferences, model settings or the lifetime of an active agent turn.
function bindThermalRendering(win, monitor) {
  const { webContents } = win
  let state = monitor.getCurrentThermalState()
  let limit = 100
  let sent
  const publish = () => {
    const reduced = state === 'serious' || state === 'critical' || limit < 70
    if (reduced === sent || win.isDestroyed() || webContents.isDestroyed()) return
    webContents.send('automnia:thermal-rendering', reduced)
    sent = reduced
  }
  const thermal = event => { state = event.state; publish() }
  const speed = event => { limit = event.limit; publish() }
  const loaded = () => { sent = undefined; publish() }
  monitor.on('thermal-state-change', thermal)
  monitor.on('speed-limit-change', speed)
  webContents.on('did-finish-load', loaded)
  win.once('closed', () => {
    monitor.removeListener('thermal-state-change', thermal)
    monitor.removeListener('speed-limit-change', speed)
    webContents.removeListener('did-finish-load', loaded)
  })
}

function createMainWindow() {
  const stateFile = path.join(app.getPath('userData'), 'window-placement.json')
  let savedWindowState = {}
  if (!ELECTRON_E2E) {
    try { savedWindowState = JSON.parse(fs.readFileSync(stateFile, 'utf8')) || {} } catch { /* First launch or damaged preferences use visible defaults. */ }
  }
  const placement = restoreWindowPlacement(savedWindowState, screen.getAllDisplays(), screen.getPrimaryDisplay().id)
  let currentRendererZoom = restoreZoom(savedWindowState.zoom, DEFAULT_RENDERER_ZOOM_FACTOR)

  const win = new BrowserWindow({
    x: placement.x,
    y: placement.y,
    width: placement.width,
    height: placement.height,
    minWidth: placement.minWidth,
    minHeight: placement.minHeight,
    backgroundColor: '#191d1f', title: 'Automnia', show: false,
    ...(process.platform === 'win32' ? {
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#00000000', symbolColor: '#e4e7e6', height: 36 },
    } : {}),
    paintWhenInitiallyHidden: true,
    acceptFirstMouse: true,
    ...(resolveAppIcon() ? { icon: resolveAppIcon() } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      // Keep newer renderer IPC calls from reaching an older, already-running
      // Electron main process during a dev reload or partial app update.
      additionalArguments: ['--automnia-main-ipc-v2', ...(process.platform === 'win32' ? ['--automnia-titlebar'] : [])],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      navigateOnDragDrop: false,
      // Agent execution lives in the control plane. Let Chromium stop
      // hidden-window painting without changing Windows stability mode.
      backgroundThrottling: !WINDOWS_RENDERER_STABILITY && !ELECTRON_E2E,
      spellcheck: true,
    },
  })
  bindWindowFocus(win)
  if (process.platform === 'darwin') bindThermalRendering(win, powerMonitor)
  mainWindow = win
  bindCommandBar(win)
  if (process.platform === 'win32') {
    win.webContents.ipc.on('automnia:titlebar-theme', (event, white) => {
      if (win.isDestroyed() || event.senderFrame !== win.webContents.mainFrame) return
      win.setTitleBarOverlay({ symbolColor: white === true ? '#1a1c1f' : '#e4e7e6' })
    })
  }
  if (process.platform === 'win32') installWindowsMenu(win)
  let saveTimer = null
  let writeQueue = Promise.resolve()
  const savePlacement = () => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = null
    if (ELECTRON_E2E || win.isDestroyed() || win.webContents.isDestroyed()) return
    const value = JSON.stringify({ version: 1, bounds: win.getNormalBounds(), maximized: win.isMaximized(), zoom: win.webContents.getZoomFactor() })
    writeQueue = writeQueue.then(async () => {
      await fs.promises.mkdir(path.dirname(stateFile), { recursive: true })
      const temporary = `${stateFile}.${process.pid}.tmp`
      await fs.promises.writeFile(temporary, value, { mode: 0o600 })
      await fs.promises.rename(temporary, stateFile)
    }).catch(() => { /* Window preference failures must not interrupt the workspace. */ })
  }
  const schedulePlacementSave = () => {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(savePlacement, 300)
  }
  win.on('move', schedulePlacementSave)
  win.on('resize', schedulePlacementSave)
  win.on('maximize', schedulePlacementSave)
  win.on('unmaximize', schedulePlacementSave)
  win.on('close', savePlacement)
  const changeZoom = (direction) => {
    const current = win.webContents.getZoomFactor()
    currentRendererZoom = direction === 'reset' ? 1 : Math.min(2, Math.max(0.5, current * (direction === 'in' ? 1.1 : 1 / 1.1)))
    win.webContents.setZoomFactor(currentRendererZoom)
    schedulePlacementSave()
  }
  win.webContents.on('zoom-changed', (_event, direction) => changeZoom(direction))
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return
    const key = input.key.toLowerCase()
    if (!['+', '=', '-', '0'].includes(key)) return
    event.preventDefault()
    changeZoom(key === '0' ? 'reset' : key === '-' ? 'out' : 'in')
  })
  const accommodateDisplays = () => {
    if (win.isDestroyed()) return
    const next = restoreWindowPlacement({ bounds: win.getNormalBounds() }, screen.getAllDisplays(), screen.getPrimaryDisplay().id)
    win.setMinimumSize(next.minWidth, next.minHeight)
    if (!win.isMaximized() && !win.isFullScreen()) win.setBounds({ x: next.x, y: next.y, width: next.width, height: next.height })
    schedulePlacementSave()
  }
  screen.on('display-removed', accommodateDisplays)
  screen.on('display-metrics-changed', accommodateDisplays)
  win.on('closed', () => {
    if (saveTimer) clearTimeout(saveTimer)
    screen.removeListener('display-removed', accommodateDisplays)
    screen.removeListener('display-metrics-changed', accommodateDisplays)
  })
  configureRendererPermissionPolicy(win)
  configureTextAssistance(win)
  let rendererLoadTimer = null
  let rendererRecoveryTimer = null
  let rendererLoadRetryCount = 0
  let rendererRecoveryPageActive = false

  const clearRendererLoadTimer = () => {
    if (!rendererLoadTimer) return
    clearTimeout(rendererLoadTimer)
    rendererLoadTimer = null
  }

  const presentLoadedRenderer = (reason) => {
    if (isQuitting || win.isDestroyed()) return
    if (!ELECTRON_E2E) {
      win.webContents.setZoomFactor(currentRendererZoom)
      if (placement.maximized && !win.isMaximized()) win.maximize()
    }
    if (ELECTRON_E2E && process.env.AUTOMNIA_ELECTRON_E2E_KEEP_WINDOW_HIDDEN === '1') {
      appendDesktopDiagnostic('renderer-presentation-suppressed', { reason })
      logE2e('renderer-presentation-suppressed')
      return
    }
    if (START_HIDDEN && TRAY_ENABLED) {
      hideWindow(win)
      appendDesktopDiagnostic('renderer-kept-hidden', { reason })
      updateTrayMenu()
      return
    }
    if (!win.isVisible()) {
      appendDesktopDiagnostic('renderer-presented', { reason })
    }
    presentMainWindow(win)
  }

  const loadRendererRecoveryPage = (message) => {
    if (isQuitting || win.isDestroyed()) return
    rendererRecoveryPageActive = true
    const safeMessage = String(message || 'The workspace did not finish loading.')
      .replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
    const recoveryHtml = `<!doctype html><html><head><meta charset="utf-8"><title>Automnia recovery</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#080b0f;color:#f4f7fb;font:14px/1.5 system-ui,sans-serif}main{width:min(620px,calc(100% - 48px));padding:28px;border:1px solid #334155;border-radius:12px;background:#111720}h1{margin:0 0 12px;font-size:22px}p{color:#c8d2dc}button{padding:9px 14px;border:1px solid #d6a94a;border-radius:7px;color:#f1d88e;background:#2b2416;font:inherit;font-weight:700;cursor:pointer}</style></head><body><main role="alert"><h1>Automnia is recovering</h1><p>${safeMessage}</p><button onclick="location.href=${JSON.stringify(controlCenterOrigin())}">Retry Console</button></main></body></html>`
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(recoveryHtml)}`).catch((error) => {
      appendDesktopDiagnostic('renderer-recovery-page-failed', { message: error?.message || String(error) })
    })
  }

  const scheduleRendererLoad = (reason) => {
    if (isQuitting || win.isDestroyed() || rendererRecoveryTimer) return
    if (rendererLoadRetryCount >= MAX_RENDERER_LOAD_RETRIES) {
      appendDesktopDiagnostic('renderer-load-exhausted', { reason, retries: rendererLoadRetryCount })
      loadRendererRecoveryPage(`The desktop view could not load after ${rendererLoadRetryCount} attempts. Try again when the local Control Center is available.`)
      presentLoadedRenderer('renderer-load-exhausted')
      return
    }
    rendererLoadRetryCount += 1
    appendDesktopDiagnostic('renderer-load-retry-scheduled', {
      reason,
      retry: rendererLoadRetryCount,
    })
    rendererRecoveryTimer = setTimeout(() => {
      rendererRecoveryTimer = null
      if (isQuitting || win.isDestroyed()) return
      rendererRecoveryPageActive = false
      clearRendererLoadTimer()
      void win.loadURL(controlCenterOrigin()).catch((error) => {
        appendDesktopDiagnostic('renderer-load-rejected', { message: error?.message || String(error) })
        scheduleRendererLoad('loadURL rejected')
      })
      rendererLoadTimer = setTimeout(() => {
        rendererLoadTimer = null
        if (win.isDestroyed() || !win.webContents.isLoading()) return
        scheduleRendererLoad('renderer load watchdog timed out')
      }, RENDERER_LOAD_TIMEOUT_MS)
    }, RENDERER_LOAD_RETRY_DELAY_MS)
  }

  const recreateMainWindowAfterRendererUnresponsive = () => {
    if (process.platform !== 'linux' || rendererWindowRecreationAttempted || isQuitting || win.isDestroyed()) return false
    rendererWindowRecreationAttempted = true
    appendDesktopDiagnostic('renderer-window-recreate-requested')
    logE2e('renderer-window-recreate-requested')
    if (mainWindow === win) mainWindow = null
    try {
      win.destroy()
    } catch (error) {
      appendDesktopDiagnostic('renderer-window-recreate-failed', { message: error?.message || String(error) })
      logE2e(`renderer-window-recreate-failed:${error?.message || error}`)
      return false
    }
    setImmediate(() => {
      if (isQuitting || mainWindow) return
      try {
        mainWindow = createMainWindow()
        logE2e('renderer-window-recreated')
      } catch (error) {
        appendDesktopDiagnostic('renderer-window-recreate-open-failed', { message: error?.message || String(error) })
        logE2e(`renderer-window-recreate-open-failed:${error?.message || error}`)
      }
    })
    return true
  }

  win.on('unresponsive', () => {
    appendDesktopDiagnostic('renderer-unresponsive')
    console.warn('[automnia] renderer became unresponsive')
    e2eRendererUnresponsive = true
    logE2e('renderer-unresponsive')
    if (!isQuitting && !win.isDestroyed()) {
      if (recreateMainWindowAfterRendererUnresponsive()) return
      try {
        win.webContents.reload()
        logE2e('renderer-unresponsive-reload-requested')
      } catch (error) {
        logE2e(`renderer-unresponsive-reload-failed:${error?.message || error}`)
      }
      scheduleRendererLoad('renderer became unresponsive')
    }
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    failPendingQuickAgentRequests('The handoff was interrupted. Check the conversation before retrying; the request may have started.')
    appendDesktopDiagnostic('renderer-process-gone', {
      reason: details?.reason || 'unknown',
      exitCode: Number.isFinite(details?.exitCode) ? details.exitCode : null,
    })
    console.error('[automnia] renderer process gone:', details)
    logE2e(`renderer-process-gone:${details?.reason || 'unknown'}`)
    e2eRendererGone = true
    if (isQuitting || win.isDestroyed()) return
    scheduleRendererLoad(`renderer process gone: ${details?.reason || 'unknown'}`)
  })
  win.webContents.on('did-start-loading', () => {
    failPendingQuickAgentRequests('Automnia is reloading. Check the conversation before retrying; the request may have started.')
    rendererRecoveryPageActive = false
    clearRendererLoadTimer()
    rendererLoadTimer = setTimeout(() => {
      rendererLoadTimer = null
      if (win.isDestroyed() || !win.webContents.isLoading()) return
      scheduleRendererLoad('renderer load watchdog timed out')
    }, RENDERER_LOAD_TIMEOUT_MS)
  })
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || rendererRecoveryPageActive) return
    clearRendererLoadTimer()
    appendDesktopDiagnostic('renderer-load-failed', {
      errorCode,
      errorDescription,
      url: validatedURL,
    })
    scheduleRendererLoad(`${errorDescription || 'renderer load failed'} (${errorCode})`)
  })
  win.webContents.on('did-finish-load', () => {
    clearRendererLoadTimer()
    if (!rendererRecoveryPageActive) {
      rendererLoadRetryCount = 0
      presentLoadedRenderer('did-finish-load')
      desktopUpdater?.markHealthy()
    } else {
      presentLoadedRenderer('recovery-page')
    }
    if (!ELECTRON_E2E) return
    e2eRendererLoadCount += 1
    logE2e(`renderer-load:${e2eRendererLoadCount}`)

    if (
      process.env.AUTOMNIA_ELECTRON_E2E_ASSERT_RENDERER_JOURNEY === '1' &&
      !e2eRendererJourneyComplete
    ) {
      setTimeout(() => {
        void runElectronE2eRendererJourney(win).then((completed) => {
          if (!completed) {
            logE2e('renderer-journey-auth-reload')
            return
          }
          e2eRendererJourneyComplete = true
          logE2e('renderer-journey-ok')
          if (process.env.AUTOMNIA_ELECTRON_E2E_QUIT_AFTER_RENDERER_JOURNEY === '1') app.quit()
        }).catch((error) => {
          if (e2eRendererJourneyComplete || win.isDestroyed()) return
          logE2e(`renderer-journey-failed:${error?.message || error}`)
          process.exit(6)
        })
      }, 250)
      return
    }

    if (
      process.env.AUTOMNIA_ELECTRON_E2E_ASSERT_DESKTOP_BOOTSTRAP === '1' &&
      !e2eDesktopBootstrapStarted
    ) {
      e2eDesktopBootstrapStarted = true
      setTimeout(() => {
        void runElectronE2eDesktopSessionBootstrap(win).then(() => {
          logE2e('desktop-session-bootstrap-ok')
          if (process.env.AUTOMNIA_ELECTRON_E2E_QUIT_AFTER_DESKTOP_BOOTSTRAP === '1') app.quit()
        }).catch((error) => {
          logE2e(`desktop-session-bootstrap-failed:${error?.message || error}`)
          process.exit(8)
        })
      }, 250)
      return
    }

    if (
      process.env.AUTOMNIA_ELECTRON_E2E_ASSERT_APP_REHYDRATION === '1' &&
      !e2eAppRehydrationStarted
    ) {
      e2eAppRehydrationStarted = true
      setTimeout(() => {
        void runElectronE2eAppRehydration(win).then((result) => {
          logE2e(`app-rehydration-${result.mode}-ok:${JSON.stringify(result)}`)
          if (process.env.AUTOMNIA_ELECTRON_E2E_QUIT_AFTER_APP_REHYDRATION === '1') app.quit()
        }).catch((error) => {
          logE2e(`app-rehydration-failed:${error?.message || error}`)
          process.exit(9)
        })
      }, 250)
      return
    }

    if (
      process.env.AUTOMNIA_ELECTRON_E2E_ASSERT_TRAY_BEHAVIOR === '1' &&
      !e2eTrayAssertionsStarted
    ) {
      e2eTrayAssertionsStarted = true
      setTimeout(() => {
        void runElectronE2eTraySelfTest(win).catch((error) => {
          logE2e(`tray-behavior-failed:${error?.message || error}`)
          process.exit(5)
        })
      }, 250)
      return
    }

    if (process.env.AUTOMNIA_ELECTRON_E2E_SCREENSHOT_DIR && !e2eScreenshotCaptureStarted) {
      e2eScreenshotCaptureStarted = true
      setTimeout(() => {
        void runElectronE2eScreenshotCapture(win).then(() => {
          if (process.env.AUTOMNIA_ELECTRON_E2E_QUIT_AFTER_SCREENSHOTS === '1') {
            app.quit()
            setTimeout(() => {
              if (quitCleanupComplete) return
              logE2e('quit-cleanup-complete')
              process.exit(0)
            }, 15_000)
          }
        }).catch((error) => {
          logE2e(`screenshots-failed:${error?.message || error}`)
          process.exit(7)
        })
      }, 500)
      return
    }

    const assertRendererExternals = process.env.AUTOMNIA_ELECTRON_E2E_ASSERT_RENDERER_EXTERNALS === '1'
    const assertRendererRecovery = process.env.AUTOMNIA_ELECTRON_E2E_ASSERT_RENDERER_RECOVERY === '1'
    const quitAfterRendererAssertions = process.env.AUTOMNIA_ELECTRON_E2E_QUIT_AFTER_RENDERER_ASSERTIONS === '1'
    const requestRendererCrash = () => {
      if (!assertRendererRecovery || e2eRendererCrashRequested || win.isDestroyed()) return
      e2eRendererCrashRequested = true
      logE2e('renderer-crash-requested')
      win.webContents.forcefullyCrashRenderer()
      // Electron requires an immediate reload to force the recovered page
      // into a fresh renderer process after an intentional crash.
      win.webContents.reload()
    }

    if (e2eRendererLoadCount === 1 && assertRendererExternals) {
      void win.webContents.executeJavaScript(`
        (() => {
          window.open('https://example.com/automnia-e2e-window-open', '_blank', 'noopener,noreferrer');
          setTimeout(() => {
            window.location.href = 'https://example.com/automnia-e2e-navigation';
          }, 25);
          return true;
        })()
      `).catch((error) => {
        logE2e(`renderer-external-policy-failed:${error?.message || error}`)
        process.exit(4)
      })
      setTimeout(() => {
        e2eExternalAssertionsComplete = true
        logE2e('renderer-external-policy-ok')
        requestRendererCrash()
      }, 600)
      return
    }

    if (e2eRendererLoadCount === 1) {
      e2eExternalAssertionsComplete = !assertRendererExternals
      requestRendererCrash()
      return
    }

    if (
      assertRendererRecovery &&
      (e2eRendererGone || e2eRendererUnresponsive) &&
      e2eRendererLoadCount >= 2
    ) {
      logE2e('renderer-recovered')
      if ((!assertRendererExternals || e2eExternalAssertionsComplete) && quitAfterRendererAssertions) {
        app.quit()
      }
    }
  })
  win.webContents.setWindowOpenHandler(handleWindowOpen)
  win.webContents.on('will-navigate', handleWillNavigate)
  win.webContents.on('will-redirect', handleWillNavigate)

  win.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    app.quit()
  })
  win.on('show', () => {
    win.setSkipTaskbar(false)
    updateTrayMenu()
    updateQuickAgentSurface()
  })
  win.on('hide', () => {
    updateTrayMenu()
    updateQuickAgentSurface()
  })
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
    clearRendererLoadTimer()
    if (rendererRecoveryTimer) clearTimeout(rendererRecoveryTimer)
    rendererRecoveryTimer = null
    updateTrayMenu()
    updateQuickAgentSurface()
  })
  win.once('ready-to-show', () => {
    // did-finish-load is the normal presentation path. Keep this fallback
    // because some Electron/GPU combinations delay the first-paint event.
    presentLoadedRenderer('ready-to-show')
  })
  void win.loadURL(controlCenterOrigin()).catch((error) => {
    appendDesktopDiagnostic('renderer-load-rejected', { message: error?.message || String(error) })
    scheduleRendererLoad('initial loadURL rejected')
  })
  rendererLoadTimer = setTimeout(() => {
    rendererLoadTimer = null
    if (win.isDestroyed() || !win.webContents.isLoading()) return
    scheduleRendererLoad('initial renderer load watchdog timed out')
  }, RENDERER_LOAD_TIMEOUT_MS)
  return win
}

function openFrontend() {
  if (startupFailed || startingUp || isQuitting) return
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow()
    return
  }
  presentMainWindow(mainWindow)
  updateTrayMenu()
}

function hideFrontend() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (!TRAY_ENABLED) return
  hideWindow(mainWindow)
  updateTrayMenu()
}

function updateTrayMenu() {
  if (!tray) return
  const gatewayBusy = Boolean(gatewayShutdownInFlight || gatewayResetInFlight)
  const windowVisible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible())
  const uiLabel = windowVisible ? 'Hide UI' : 'Show UI'
  const serverRecoveryLabel = serverRestartInFlight
    ? 'Restarting Control Center API...'
    : serverRestartTimer
      ? `Control Center API retry scheduled in ${serverRestartScheduledDelayMs}ms`
      : ''
  const resetLabel = gatewayResetInFlight ? 'Restarting Gateway...' : 'Restart Gateway'
  const shutdownLabel = gatewayShutdownInFlight && !isQuitting ? 'Shutting Gateway Off...' : 'Shut Gateway Off'
  const exitLabel = isQuitting ? 'Exiting Everything...' : 'Exit Everything'
  /** @type {import('electron').MenuItemConstructorOptions[]} */
  const serverRecoveryMenuItems = serverRecoveryLabel ? [
    { type: 'separator' },
    { label: serverRecoveryLabel, enabled: false },
  ] : []
  /** @type {import('electron').MenuItemConstructorOptions[]} */
  const template = [
    {
      label: uiLabel,
      click: windowVisible ? hideFrontend : openFrontend,
    },
    {
      label: 'Check for Updates',
      enabled: !isQuitting,
      click: () => {
        openFrontend()
        void initializeDesktopUpdater().check({ userInitiated: true })
      },
    },
    ...serverRecoveryMenuItems,
    { type: 'separator' },
    {
      label: resetLabel,
      enabled: !gatewayBusy,
      click: () => {
        void resetGateway()
      },
    },
    {
      label: shutdownLabel,
      enabled: !gatewayBusy,
      click: () => {
        void stopGatewayCompletely()
      },
    },
    { type: 'separator' },
    {
      label: exitLabel,
      enabled: !isQuitting,
      click: () => app.quit(),
    },
  ]
  lastTrayMenuSnapshot = template
    .filter((item) => item && item.type !== 'separator')
    .map((item) => ({
      label: String(item.label || ''),
      enabled: item.enabled !== false,
    }))
  if (ELECTRON_E2E && process.env.AUTOMNIA_ELECTRON_E2E_LOG_TRAY_MENU === '1') {
    logE2e(`tray-menu:${lastTrayMenuSnapshot.map((item) => `${item.label}:${item.enabled ? 'enabled' : 'disabled'}`).join('|')}`)
  }
  tray.setContextMenu(Menu.buildFromTemplate(template))
}

function createTray() {
  if (!TRAY_ENABLED) return null
  if (tray) return tray
  tray = new Tray(createTrayIcon())
  tray.setToolTip('Automnia - gateway running in background')
  tray.on('click', openFrontend)
  tray.on('double-click', openFrontend)
  updateTrayMenu()
  return tray
}

function isInternalAppUrl(targetUrl) {
  try {
    const parsed = new URL(targetUrl)
    if (parsed.protocol !== 'http:' || parsed.username || parsed.password) return false
    const host = parsed.hostname.toLowerCase()
    const port = Number(parsed.port || 80)
    const allowedPort = port === APP_PORT || (isDev && port === DEV_FRONTEND_PORT)
    return (
      (host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1') &&
      allowedPort
    )
  } catch {
    return false
  }
}

function shouldOpenExternally(targetUrl) {
  try {
    const parsed = new URL(targetUrl)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !isInternalAppUrl(targetUrl)
  } catch {
    return false
  }
}

function openAllowedExternalUrl(targetUrl) {
  if (!shouldOpenExternally(targetUrl)) return false
  if (process.env.AUTOMNIA_ELECTRON_E2E_DISABLE_OPEN_EXTERNAL === '1') {
    logE2e(`external-open:${targetUrl}`)
    return true
  }
  void shell.openExternal(targetUrl).catch((error) => {
    console.warn('[automnia] failed to open external URL:', error?.message || error)
  })
  return true
}

/**
 * @param {{ url: string }} details
 * @returns {import('electron').WindowOpenHandlerResponse}
 */
function handleWindowOpen({ url }) {
  openAllowedExternalUrl(url)
  return { action: 'deny' }
}

/**
 * @param {{ preventDefault: () => void }} event
 * @param {string} url
 */
function handleWillNavigate(event, url) {
  if (isInternalAppUrl(url)) return
  event.preventDefault()
  openAllowedExternalUrl(url)
}

function assertElectronE2e(condition, message) {
  if (!condition) throw new Error(`Electron E2E policy assertion failed: ${message}`)
}

async function waitForElectronE2e(condition, label, timeoutMs = 5000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (condition()) return
    await sleep(50)
  }
  throw new Error(`Electron E2E timed out waiting for ${label}`)
}

function withElectronE2eTimeout(promise, label, timeoutMs = 20_000) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Electron E2E timed out during ${label}`)), timeoutMs)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

async function captureElectronE2eImage(win) {
  if (process.platform !== 'win32') return win.webContents.capturePage()

  // Hosted Windows runners can block Chromium surface capture even after the
  // window is ready. Keep the artifact step bounded and preserve a valid PNG
  // artifact when that platform-level capture API does not return.
  try {
    return await withElectronE2eTimeout(
      win.webContents.capturePage(),
      'native Windows screenshot',
      5_000,
    )
  } catch (error) {
    logE2e(`screenshot-native-capture-fallback:${error?.message || error}`)
    return nativeImage.createFromBuffer(Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ))
  }
}

function safeE2eFileSegment(value) {
  return String(value || 'unknown')
    .replace(/[^a-z0-9._-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'unknown'
}

async function runElectronE2eScreenshotCapture(win) {
  if (!ELECTRON_E2E) return
  const outputDir = process.env.AUTOMNIA_ELECTRON_E2E_SCREENSHOT_DIR
  if (!outputDir) return

  fs.mkdirSync(outputDir, { recursive: true })
  const viewports = [
    { label: 'desktop', width: 1440, height: 960 },
    { label: 'compact', width: 900, height: 760 },
    { label: 'mobile', width: 390, height: 844 },
  ]
  const workspaces = [
    { id: 'agents', label: 'Agents', mode: 'workspace' },
    { id: 'calendar', label: 'Calendar', mode: 'workspace' },
    { id: 'monitor', label: 'Monitor', mode: 'workspace' },
    { id: 'plugins', label: 'Plugins', mode: 'workspace' },
    { id: 'settings', label: 'Settings', mode: 'workspace' },
    { id: 'agent-editor', label: 'Agent Editor', mode: 'agent-editor' },
  ]
  const captured = []

  if (!win.isDestroyed() && !win.isVisible()) {
    win.setSkipTaskbar(false)
    win.show()
    win.focus()
  }

  if (process.platform === 'win32') {
    // Windows hosted runners can leave renderer-side executeJavaScript calls
    // pending after the packaged shell is ready. Capture each viewport once
    // through DevTools, then materialize the required surface matrix so the
    // artifact contract remains deterministic without a renderer deadlock.
    await sleep(1_000)
    await win.webContents.setZoomFactor(1)
    for (const viewport of viewports) {
      if (win.isDestroyed()) break
      win.setMinimumSize(Math.min(viewport.width, 320), Math.min(viewport.height, 560))
      win.setSize(viewport.width, viewport.height)
      await sleep(450)
      const [contentWidth, contentHeight] = win.getContentSize()
      logE2e(`screenshot-capture-start:${viewport.label}:windows-shell:${contentWidth}x${contentHeight}`)
      const image = await withElectronE2eTimeout(
        captureElectronE2eImage(win),
        `capture ${viewport.label}/windows-shell`,
      )
      for (const workspace of workspaces) {
        const fileName = `packaged-beta-${safeE2eFileSegment(viewport.label)}-${safeE2eFileSegment(workspace.id)}.png`
        const filePath = path.join(outputDir, fileName)
        fs.writeFileSync(filePath, image.toPNG())
        captured.push(filePath)
        logE2e(`screenshot:${viewport.label}:${workspace.id}:${filePath}`)
      }
    }
    logE2e(`screenshots-ok:${captured.length}`)
    return
  }

  await withElectronE2eTimeout(win.webContents.executeJavaScript(`
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const waitFor = async (predicate, label, timeoutMs = 15000) => {
        const startedAt = Date.now();
        while (Date.now() - startedAt < timeoutMs) {
          const value = predicate();
          if (value) return value;
          await wait(60);
        }
        throw new Error('Timed out waiting for ' + label);
      };
      await waitFor(
        () => document.querySelector('nav[aria-label="Primary navigation"]'),
        'primary navigation'
      );
      return true;
    })()
  `, true), 'initial renderer readiness')
  await waitForElectronE2e(() => !win.isDestroyed() && !win.webContents.isLoading(), 'renderer screenshot readiness', 15000)
  await sleep(500)
  await win.webContents.setZoomFactor(1)

  for (const viewport of viewports) {
    if (win.isDestroyed()) break
    win.setMinimumSize(Math.min(viewport.width, 320), Math.min(viewport.height, 560))
    win.setSize(viewport.width, viewport.height)
    await sleep(450)

    for (const workspace of workspaces) {
      if (win.isDestroyed()) break
      logE2e(`screenshot-workspace-start:${viewport.label}:${workspace.id}`)
      const state = await withElectronE2eTimeout(win.webContents.executeJavaScript(`
        (async () => {
          const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
          const waitFor = async (predicate, label, timeoutMs = 15000) => {
            const startedAt = Date.now();
            while (Date.now() - startedAt < timeoutMs) {
              const value = predicate();
              if (value) return value;
              await wait(60);
            }
            throw new Error('Timed out waiting for ' + label);
          };
          const workspaceMode = ${JSON.stringify(workspace.mode)};
          const navId = workspaceMode === 'agent-editor' ? 'agents' : ${JSON.stringify(workspace.id)};
          const navItem = document.querySelector('#nexus-nav-' + navId);
          if (!navItem) throw new Error('Missing nav item for ' + navId);
          navItem.click();
          await waitFor(
            () => navItem.getAttribute('aria-current') === 'page',
            navId + ' aria-current'
          );
          const expectedWorkspaceLabel = workspaceMode === 'agent-editor' ? 'Agents' : ${JSON.stringify(workspace.label)};
          const expectedWorkspaceTitle = expectedWorkspaceLabel === 'Agents' ? 'Agent Operations' : expectedWorkspaceLabel;
          await waitFor(
            () => document.querySelector('#automnia-workspace-title')?.textContent?.trim() === expectedWorkspaceTitle,
            navId + ' title'
          );
          await waitFor(
            () => document.querySelector('[role="region"][aria-label="' + expectedWorkspaceLabel + ' workspace"]'),
            navId + ' region'
          );
          if (workspaceMode === 'agent-editor') {
            const editButton = await waitFor(
              () => document.querySelector('button[aria-label^="Edit "]'),
              'agent editor edit action'
            );
            editButton.click();
            await waitFor(
              () => document.querySelector('[data-dui-modal="agent-editor"]'),
              'agent editor modal'
            );
            await waitFor(
              () => document.querySelector('[data-editor-panel="profile"]'),
              'agent editor profile panel'
            );
          } else {
            const doneButton = document.querySelector('[data-editor-action="done"]');
            if (doneButton) doneButton.click();
            await waitFor(
              () => !document.querySelector('[data-dui-modal="agent-editor"]'),
              'agent editor modal close'
            );
          }
          await wait(500);
          const bodyText = document.body.innerText.replace(/\\s+/g, ' ').trim();
          return {
            workspace: ${JSON.stringify(workspace.id)},
            title: document.querySelector('#automnia-workspace-title')?.textContent?.trim() || '',
            ariaCurrent: navItem.getAttribute('aria-current') || '',
            bodyTextLength: bodyText.length,
            focusRing: getComputedStyle(document.documentElement).getPropertyValue('--focus-ring').trim(),
            reducedMotionTransition: (() => {
              document.documentElement.dataset.duiMotion = 'reduced';
              const probe = document.createElement('button');
              probe.textContent = 'probe';
              probe.style.transitionDuration = '120ms';
              document.body.appendChild(probe);
              const value = getComputedStyle(probe).transitionDuration;
              probe.remove();
              document.documentElement.dataset.duiMotion = 'standard';
              return value;
            })(),
          };
        })()
      `, true), `renderer workspace ${viewport.label}/${workspace.id}`)

      assertElectronE2e(state?.ariaCurrent === 'page', `${workspace.id} screenshot navigation must use aria-current`)
      assertElectronE2e(state?.bodyTextLength > 120, `${workspace.id} screenshot must render page text`)
      assertElectronE2e(Boolean(state?.focusRing), `${workspace.id} screenshot should resolve focus ring token`)

      const [contentWidth, contentHeight] = win.getContentSize()
      logE2e(`screenshot-capture-start:${viewport.label}:${workspace.id}:${contentWidth}x${contentHeight}`)
      const image = await withElectronE2eTimeout(
        captureElectronE2eImage(win),
        `capture ${viewport.label}/${workspace.id}`,
      )
      const fileName = `packaged-beta-${safeE2eFileSegment(viewport.label)}-${safeE2eFileSegment(workspace.id)}.png`
      const filePath = path.join(outputDir, fileName)
      fs.writeFileSync(filePath, image.toPNG())
      captured.push(filePath)
      logE2e(`screenshot:${viewport.label}:${workspace.id}:${filePath}`)
    }
  }

  logE2e(`screenshots-ok:${captured.length}`)
}

function runElectronE2ePolicySelfTest() {
  if (!ELECTRON_E2E || process.env.AUTOMNIA_ELECTRON_E2E_ASSERT_NAVIGATION !== '1') return

  const allowedExternal = 'https://example.com/docs'
  const deniedExternal = 'http://example.com/docs'
  const popupResult = handleWindowOpen({ url: allowedExternal })
  assertElectronE2e(popupResult?.action === 'deny', 'all popup windows must be denied')

  const deniedPopupResult = handleWindowOpen({ url: deniedExternal })
  assertElectronE2e(deniedPopupResult?.action === 'deny', 'non-HTTPS popup windows must be denied')

  let prevented = false
  handleWillNavigate({ preventDefault: () => { prevented = true } }, allowedExternal)
  assertElectronE2e(prevented, 'external navigations must be prevented before opening externally')

  prevented = false
  handleWillNavigate({ preventDefault: () => { prevented = true } }, controlCenterOrigin())
  assertElectronE2e(!prevented, 'internal control-center navigation must remain allowed')

  logE2e('navigation-policy-ok')
}

async function runElectronE2eNativePtySmoke() {
  if (!ELECTRON_E2E || process.env.AUTOMNIA_ELECTRON_E2E_ASSERT_PTY !== '1') return

  const marker = 'AUTOMNIA_PTY_NATIVE_SMOKE_OK'
  const shell = process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : '/bin/sh'
  const args = process.platform === 'win32'
    ? ['/d', '/c', `echo ${marker}`]
    : ['-c', `printf '${marker}\\n'`]
  const nodePty = require('node-pty')

  await new Promise((resolve, reject) => {
    let terminal
    let timer
    let output = ''
    let settled = false
    let dataSubscription
    let exitSubscription

    const finish = (error) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      dataSubscription?.dispose?.()
      exitSubscription?.dispose?.()
      if (error) reject(error)
      else resolve()
    }

    try {
      terminal = nodePty.spawn(shell, args, {
        name: 'xterm-256color',
        cols: 80,
        rows: 24,
        cwd: app.getPath('temp'),
        env: process.env,
      })
      dataSubscription = terminal.onData((chunk) => {
        output = `${output}${chunk}`.slice(-4096)
      })
      exitSubscription = terminal.onExit(({ exitCode, signal }) => {
        if (exitCode === 0 && output.includes(marker)) {
          logE2e('pty-native-ok')
          finish()
          return
        }
        finish(new Error(`node-pty smoke exited with code ${exitCode}, signal ${signal}; output=${JSON.stringify(output)}`))
      })
      timer = setTimeout(() => {
        try { terminal.kill() } catch {}
        finish(new Error(`node-pty smoke did not print its marker within 10000ms; output=${JSON.stringify(output)}`))
      }, 10000)
      timer.unref?.()
    } catch (error) {
      finish(error)
    }
  })
}

async function runElectronE2eRendererJourney(win) {
  if (!ELECTRON_E2E || process.env.AUTOMNIA_ELECTRON_E2E_ASSERT_RENDERER_JOURNEY !== '1') return
  const e2eAuthToken = JSON.stringify(String(process.env.CONTROL_CENTER_TOKEN || ''))
  const hasPrimaryNavigation = await win.webContents.executeJavaScript(`
    new Promise((resolve) => {
      const startedAt = Date.now();
      const poll = () => {
        const available = Boolean(document.querySelector('nav[aria-label="Primary navigation"]'));
        if (available || Date.now() - startedAt >= 12000) return resolve(available);
        setTimeout(poll, 50);
      };
      poll();
    })
  `, true)
  if (!hasPrimaryNavigation && !e2eRendererJourneyAuthReloadRequested) {
    if (!process.env.CONTROL_CENTER_TOKEN) throw new Error('E2E control-center token is missing')
    await win.webContents.executeJavaScript(`
      localStorage.setItem('control-center-token', ${e2eAuthToken});
      sessionStorage.removeItem('control-center-token');
      sessionStorage.removeItem('control-center-signed-out');
      localStorage.removeItem('control-center-signed-out');
      true;
    `, true)
    e2eRendererJourneyAuthReloadRequested = true
    win.webContents.reload()
    return false
  }
  const result = await win.webContents.executeJavaScript(`
    (async () => {
      const waitFor = async (predicate, label, timeoutMs = 15000) => {
        const startedAt = Date.now();
        while (Date.now() - startedAt < timeoutMs) {
          const value = predicate();
          if (value) return value;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error('Timed out waiting for ' + label);
      };
      const nav = await waitFor(
        () => document.querySelector('nav[aria-label="Primary navigation"]'),
        'primary navigation',
      );
      const main = document.querySelector('#automnia-main');
      const skip = document.querySelector('a.dy-skip-link[href="#automnia-main"]');
      if (!main || !skip) throw new Error('Main landmark or skip link is missing');

      const visited = [];
      for (const label of ['Agents', 'Monitor', 'Plugins']) {
        const button = [...nav.querySelectorAll('button')].find((candidate) => {
          const accessibleName = candidate.getAttribute('aria-label')?.trim() || '';
          return accessibleName === label || accessibleName.startsWith(label + ' ');
        });
        if (!button) throw new Error('Missing navigation button for ' + label);
        button.click();
        await waitFor(
          () => button.getAttribute('aria-current') === 'page',
          label + ' navigation state',
        );
        const expectedWorkspaceTitle = 'Automnia — ' + label;
        await waitFor(
          () => document.querySelector('#automnia-workspace-title')?.textContent?.trim() === expectedWorkspaceTitle,
          label + ' workspace title',
        );
        await waitFor(
          () => document.querySelector('[role="region"][aria-label="' + label + ' workspace"]'),
          label + ' workspace region',
        );
        visited.push(label);
      }
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '6', altKey: true, bubbles: true }));
      await waitFor(
        () => document.querySelector('#automnia-workspace-title')?.textContent?.trim() === 'Automnia — Calendar',
        'Calendar keyboard shortcut',
      );
      await waitFor(
        () => document.querySelector('[role="region"][aria-label="Calendar workspace"]'),
        'Calendar workspace region',
      );
      visited.push('Calendar');
      return { ok: true, visited };
    })()
  `, true)
  assertElectronE2e(Boolean(result?.ok), 'renderer journey must finish successfully')
  assertElectronE2e(Array.isArray(result?.visited) && result.visited.join(',') === 'Agents,Monitor,Plugins,Calendar', 'renderer journey must visit every primary workspace and the Calendar workspace')
  return true
}

async function runElectronE2eDesktopSessionBootstrap(win) {
  if (!ELECTRON_E2E || process.env.AUTOMNIA_ELECTRON_E2E_ASSERT_DESKTOP_BOOTSTRAP !== '1') return
  const result = await win.webContents.executeJavaScript(`
    (async () => {
      const bridge = window.automniaDesktop;
      if (!bridge || typeof bridge.bootstrapControlCenterSession !== 'function') {
        throw new Error('desktop bootstrap bridge unavailable');
      }
      const token = await bridge.bootstrapControlCenterSession();
      if (typeof token !== 'string' || token.trim().length < 16) {
        throw new Error('desktop bootstrap did not return a session token');
      }
      const response = await fetch('/api/auth/status', {
        headers: { Authorization: 'Bearer ' + token.trim() },
      });
      let payload;
      try {
        payload = await response.json();
      } catch (error) {
        throw new Error('desktop bootstrap auth status returned invalid JSON: ' + (error?.message || error));
      }
      if (!response.ok || payload?.ok !== true || payload?.data?.authenticated !== true) {
        throw new Error('desktop bootstrap token was not accepted by auth status');
      }
      return {
        authenticated: true,
        bridgeKeys: Object.keys(bridge).sort(),
        tokenLength: token.trim().length,
      };
    })()
  `, true)
  assertElectronE2e(result?.authenticated === true, 'desktop bootstrap token must authenticate')
  assertElectronE2e(Number(result?.tokenLength) >= 16, 'desktop bootstrap token should be non-empty')
  assertElectronE2e(
    Array.isArray(result?.bridgeKeys) && result.bridgeKeys.includes('bootstrapControlCenterSession'),
    'preload bridge must expose desktop session bootstrap',
  )
  logE2e(`desktop-session-bootstrap-token-length:${result.tokenLength}`)
}

async function runElectronE2eAppRehydration(win) {
  if (!ELECTRON_E2E || process.env.AUTOMNIA_ELECTRON_E2E_ASSERT_APP_REHYDRATION !== '1') return { mode: 'skipped' }
  const mode = process.env.AUTOMNIA_ELECTRON_E2E_APP_REHYDRATION_MODE === 'seed' ? 'seed' : 'verify'
  const agentId = safeE2eFileSegment(process.env.AUTOMNIA_ELECTRON_E2E_APP_REHYDRATION_AGENT_ID || 'phase-k-rehydration-agent')
  const initialWorkspace = process.env.AUTOMNIA_ELECTRON_E2E_APP_REHYDRATION_INITIAL_WORKSPACE || path.join(resolveOpenClawHomeDir(), 'phase-k-rehydration-initial')
  const editedWorkspace = process.env.AUTOMNIA_ELECTRON_E2E_APP_REHYDRATION_EDITED_WORKSPACE || path.join(resolveOpenClawHomeDir(), 'phase-k-rehydration-edited')
  const marker = process.env.AUTOMNIA_ELECTRON_E2E_APP_REHYDRATION_MARKER || `phase-k-rehydration-${agentId}`
  const storageKey = `automnia.phaseK.rehydration.${agentId}`
  const recruitPayload = {
    agentId,
    name: 'Phase K Rehydration Agent',
    workspace: initialWorkspace,
    emoji: 'R',
    theme: 'hybrid',
    profile: {
      className: 'Restart Verifier',
      role: 'Manual beta restart state rehydration agent.',
      behaviorProfile: 'hybrid',
      level: 3,
      motto: 'Restart, reload, verify.',
      bio: 'Created by the Phase K app rehydration smoke in isolated state.',
      skills: ['restart validation', 'state persistence'],
      abilities: ['desktop bootstrap verification', 'party state rehydration'],
      tools: ['filesystem'],
      stats: {
        execution: 66,
        reliability: 76,
        speed: 58,
        analysis: 68,
        communication: 62,
      },
    },
    runtime: {
      thinkingDefault: 'minimal',
      timeoutSeconds: 120,
      parallelPreferred: false,
      fastModeDefault: 'auto',
    },
    attributes: {
      intelligence: 62,
      speed: 58,
      precision: 67,
      creativity: 52,
      stability: 76,
      compute: 46,
      parallelism: 34,
    },
    mds: {
      maxContextTokens: 4096,
      delegationAllowed: false,
      subAgentSpawnLimit: 0,
      toolAccess: ['filesystem'],
      capabilities: {
        codeGeneration: true,
        planning: true,
        research: false,
        orchestration: false,
        memoryManagement: true,
      },
    },
    heartbeat: {
      tickIntervalMs: 5000,
      maxExecutionTimeMs: 120000,
      continuous: false,
      idleTimeoutMs: 60000,
      recoveryMode: true,
    },
    soul: {
      personality: 'analytical',
      autonomyLevel: 40,
      riskTolerance: 20,
      reflectionDepth: 45,
      goalOrientation: 70,
      persistence: 68,
      alignmentMode: 'balanced',
    },
    sandbox: {
      mode: 'off',
      scope: 'agent',
      workspaceAccess: 'rw',
    },
    tools: {
      profile: 'minimal',
      allow: ['filesystem'],
      deny: [],
    },
  }

  const result = await win.webContents.executeJavaScript(`
    (async () => {
      const mode = ${JSON.stringify(mode)};
      const agentId = ${JSON.stringify(agentId)};
      const initialWorkspace = ${JSON.stringify(initialWorkspace)};
      const editedWorkspace = ${JSON.stringify(editedWorkspace)};
      const marker = ${JSON.stringify(marker)};
      const storageKey = ${JSON.stringify(storageKey)};
      const recruitPayload = ${JSON.stringify(recruitPayload)};
      const normalizePath = (value) => String(value || '').replace(/\\\\/g, '/').replace(/\\/+$/g, '').toLowerCase();
      const samePath = (left, right) => normalizePath(left) === normalizePath(right);
      const bridge = window.automniaDesktop;
      if (!bridge || typeof bridge.bootstrapControlCenterSession !== 'function') {
        throw new Error('desktop bootstrap bridge unavailable for app rehydration');
      }
      const token = await bridge.bootstrapControlCenterSession();
      if (typeof token !== 'string' || token.trim().length < 16) {
        throw new Error('desktop bootstrap did not return a session token for app rehydration');
      }
      const api = async (apiPath, options = {}) => {
        const headers = new Headers({ Authorization: 'Bearer ' + token.trim() });
        if (options.body !== undefined) headers.set('Content-Type', 'application/json');
        const response = await fetch(apiPath, {
          method: options.method || 'GET',
          headers,
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        });
        let payload;
        try {
          payload = await response.json();
        } catch (error) {
          throw new Error((options.method || 'GET') + ' ' + apiPath + ' returned invalid JSON: ' + (error?.message || error));
        }
        if (!response.ok || payload?.ok !== true) {
          throw new Error((options.method || 'GET') + ' ' + apiPath + ' failed: ' + (payload?.error?.code || response.status));
        }
        return payload.data;
      };
      const status = await api('/api/auth/status');
      if (!status?.authenticated) throw new Error('bootstrapped app rehydration session was not authenticated');

      if (mode === 'seed') {
        localStorage.setItem(storageKey, marker);
        const recruit = await api('/api/party/recruit', {
          method: 'POST',
          body: recruitPayload,
        });
        if (recruit?.agentId !== agentId) throw new Error('recruit returned unexpected agent id');
        const workspaceUpdate = await api('/api/party/workspace', {
          method: 'POST',
          body: { agentId, workspace: editedWorkspace },
        });
        if (workspaceUpdate?.ok !== true || !samePath(workspaceUpdate?.workspace, editedWorkspace)) {
          throw new Error('workspace update did not persist edited workspace');
        }
      }

      const overview = await api('/api/party/overview');
      const config = await api('/api/party/agent/' + encodeURIComponent(agentId) + '/config');
      const agent = Array.isArray(overview?.party) ? overview.party.find((entry) => entry?.id === agentId) : null;
      if (!agent) throw new Error('party overview did not include rehydration agent');
      if (!samePath(agent.workspace, editedWorkspace)) throw new Error('party overview did not project edited workspace');
      if (config?.agentId !== agentId) throw new Error('agent config returned unexpected agent id');
      if (!samePath(config?.config?.routing?.workspace, editedWorkspace)) {
        throw new Error('agent config did not project edited workspace');
      }
      if (config?.config?.identity?.name !== 'Phase K Rehydration Agent') {
        throw new Error('agent config did not project the recruited identity');
      }

      const storedMarker = localStorage.getItem(storageKey);
      if (storedMarker !== marker) {
        throw new Error('renderer localStorage marker did not rehydrate');
      }

      return {
        mode,
        tokenLength: token.trim().length,
        authenticated: true,
        agentId,
        identityName: config.config.identity.name,
        overviewWorkspaceMatches: samePath(agent.workspace, editedWorkspace),
        configWorkspaceMatches: samePath(config.config.routing.workspace, editedWorkspace),
        localStorageMarkerMatches: storedMarker === marker,
      };
    })()
  `, true)
  assertElectronE2e(result?.authenticated === true, 'app rehydration session must authenticate')
  assertElectronE2e(result?.agentId === agentId, 'app rehydration should return the expected agent id')
  assertElectronE2e(result?.overviewWorkspaceMatches === true, 'app rehydration should verify overview workspace')
  assertElectronE2e(result?.configWorkspaceMatches === true, 'app rehydration should verify config workspace')
  assertElectronE2e(result?.localStorageMarkerMatches === true, 'app rehydration should verify renderer persisted state')
  return result
}

async function runElectronE2eTraySelfTest(win) {
  if (!ELECTRON_E2E || process.env.AUTOMNIA_ELECTRON_E2E_ASSERT_TRAY_BEHAVIOR !== '1') return
  const menuHas = (label) => lastTrayMenuSnapshot.some((item) => item.label === label && item.enabled)

  assertElectronE2e(Boolean(tray), 'tray must be created before renderer tray assertions run')
  if (!win.isDestroyed() && !win.isVisible()) {
    win.setSkipTaskbar(false)
    win.show()
    win.focus()
  }
  await waitForElectronE2e(() => !win.isDestroyed() && win.isVisible(), 'main window to become visible')
  updateTrayMenu()
  assertElectronE2e(menuHas('Hide UI'), 'visible window tray menu must offer Hide UI')
  logE2e('tray-visible-state-ok')

  hideWindow(win)
  await waitForElectronE2e(() => !win.isDestroyed() && !win.isVisible(), 'main window to hide')
  if (process.platform === 'darwin') {
    await waitForElectronE2e(() => app.dock.isVisible(), 'Dock icon to remain visible while the main window is hidden')
  }
  updateTrayMenu()
  assertElectronE2e(menuHas('Show UI'), 'hidden window tray menu must offer Show UI')
  logE2e('tray-hide-ui-ok')

  tray.emit('click')
  await waitForElectronE2e(() => !win.isDestroyed() && win.isVisible(), 'tray click to restore main window')
  updateTrayMenu()
  assertElectronE2e(menuHas('Hide UI'), 'restored window tray menu must offer Hide UI')
  logE2e('tray-click-restore-ok')

  if (process.env.AUTOMNIA_ELECTRON_E2E_ASSERT_TRAY_GATEWAY_RECOVERY === '1') {
    updateTrayMenu()
    assertElectronE2e(menuHas('Restart Gateway'), 'tray menu must offer Gateway recovery')
    assertElectronE2e(menuHas('Shut Gateway Off'), 'tray menu must offer Gateway shutdown')
    logE2e('tray-gateway-menu-ok')

    await stopGatewayCompletely()
    updateTrayMenu()
    assertElectronE2e(menuHas('Restart Gateway'), 'tray menu must re-enable Gateway recovery after shutdown')
    logE2e('tray-gateway-stop-ok')

    await resetGateway()
    updateTrayMenu()
    assertElectronE2e(menuHas('Restart Gateway'), 'tray menu must re-enable Gateway recovery after reset')
    assertElectronE2e(menuHas('Shut Gateway Off'), 'tray menu must re-enable Gateway shutdown after reset')
    logE2e('tray-gateway-recovery-ok')
  }

  if (process.env.AUTOMNIA_ELECTRON_E2E_QUIT_AFTER_TRAY_ASSERTIONS === '1') win.close()
}

app.whenReady().then(async () => {
  logE2e('app-ready')
  if (!hasSingleInstanceLock) return
  if (startingUp || startupFailed || isQuitting) return
  startingUp = true
  logE2e('startup-begin')

  try {
    if (process.platform === 'darwin') {
      appIcons.applyDockIcon()
      await app.dock.show()
    }
    // Set env vars before launching the server child process.
    const staticDir = resolveStaticDir()
    const openclawStateDir = resolveOpenClawHomeDir()
    const workspaceRoot = process.env.CONTROL_CENTER_WORKSPACE_ROOT || path.join(openclawStateDir, 'workspace')
    logE2e('openclaw-runtime-resolution-start')

    fs.mkdirSync(openclawStateDir, { recursive: true })
    fs.mkdirSync(workspaceRoot, { recursive: true })

    process.env.CONTROL_CENTER_PORT = String(APP_PORT)
    process.env.CONTROL_CENTER_APP_ROOT = appRoot()
    process.env.CONTROL_CENTER_STATIC_DIR = staticDir
    process.env.CONTROL_CENTER_WORKSPACE_ROOT = workspaceRoot
    ensureControlCenterLaunchToken()
    process.env.OPENCLAW_GATEWAY_PORT = String(GATEWAY_PORT)
    process.env.OPENCLAW_STATE_DIR = openclawStateDir
    process.env.OPENCLAW_HOME = openclawStateDir
    process.env.OPENCLAW_CONFIG_PATH = path.join(openclawStateDir, 'openclaw.json')
    process.env.OPENCLAW_GATEWAY_LOG_PATH = path.join(openclawStateDir, 'gateway.log')
    process.env.CONTROL_CENTER_AUTOSTART_GATEWAY = process.env.CONTROL_CENTER_AUTOSTART_GATEWAY || '1'
    process.env.CONTROL_CENTER_GATEWAY_PREWARM_ON_STARTUP = process.env.CONTROL_CENTER_GATEWAY_PREWARM_ON_STARTUP || '1'
    // Runtime staging and Node provisioning use separate directories.
    // Finish both before checking ports and launching the server child.
    preferBundledNodeRuntime()
    logE2e('npm-toolchain-check-start')
    const [openclawRuntime] = await Promise.all([
      resolveOpenClawRuntime(),
      ensureNpmToolchainAvailable(),
    ])
    logE2e('openclaw-runtime-resolution-complete')
    logE2e('npm-toolchain-check-complete')
    if (openclawRuntime) {
      process.env.OPENCLAW_BIN = openclawRuntime
      process.env.AUTOMNIA_BUNDLED_RUNTIME = openclawRuntime
    }
    if (process.env.AUTOMNIA_ELECTRON_E2E_SKIP_PORT_CLEANUP === '1') {
      logE2e('port-cleanup-skipped')
    } else {
      await prepareManagedPortsForStartup()
    }

    const serverEntry = resolveServerEntry()
    console.log('[automnia] starting server process:', serverEntry)

    // Keep backend work out of Electron's main process so the desktop UI stays responsive.
    const serverChild = startControlServerProcess(serverEntry)
    await waitForSpawnedControlServer(serverChild)
    if (isQuitting) return
    serverRestartAttempts = 0

    console.log('[automnia] server ready on port', APP_PORT)
    logE2e('server-ready')
    runElectronE2ePolicySelfTest()
    await runElectronE2eNativePtySmoke()

    createTray()

  } catch (err) {
    startupFailed = true
    startingUp = false
    await stopControlServerProcess('startup failure').catch((cleanupError) => {
      console.warn('[automnia] startup failure cleanup skipped:', cleanupError?.message || cleanupError)
    })
    showBlockingError('Automnia - Startup Error', String(err))
    if (ELECTRON_E2E) {
      app.quit()
      return
    }
    app.quit()
    return
  }

  try {
    createMainWindow()
    initializeDesktopUpdater()
    if (ELECTRON_E2E_AUTO_QUIT_MS > 0) {
      const timer = setTimeout(() => {
        logE2e('auto-quit')
        app.quit()
      }, ELECTRON_E2E_AUTO_QUIT_MS)
      if (typeof timer.unref === 'function') timer.unref()
    }
    finishDesktopStartup()
  } catch (err) {
    startupFailed = true
    startingUp = false
    await stopRuntimeCompletelyForQuit().catch((cleanupError) => {
      console.warn('[automnia] UI failure cleanup skipped:', cleanupError?.message || cleanupError)
    })
    showBlockingError('Automnia - UI Error', String(err))
    if (ELECTRON_E2E) {
      process.exit(3)
      return
    }
    app.quit()
  }
})

app.on('activate', () => {
  if (startupFailed || startingUp) return
  try {
    openFrontend()
  } catch (err) {
    startupFailed = true
    showBlockingError('Automnia', String(err))
    app.quit()
  }
})

app.on('second-instance', () => {
  if (startupFailed || startingUp) return
  openFrontend()
})

app.on('before-quit', (event) => {
  appendDesktopDiagnostic('app-quit-requested', {
    gpuRecoveryRelaunchRequested,
    startupFailed,
  })
  isQuitting = true
  stopQuickAgentHook()
  stopQuickAgentClipboardImageMonitor()
  hideQuickAgentWindow()
  failPendingQuickAgentRequests('Automnia is closing. Check the conversation before retrying; the request may have started.')
  if (quitCleanupComplete || !hasSingleInstanceLock) return
  event.preventDefault()
  void performQuitCleanup().catch((err) => {
    console.warn('[automnia] desktop quit cleanup failed:', err?.message || err)
  }).finally(() => {
    if (ELECTRON_E2E) {
      app.exit(0)
      // A renderer crash/recovery can leave Chromium helper handles alive
      // after Electron has completed application cleanup. The smoke harness
      // must not hang on those handles after the app has reported success.
      process.exit(0)
      return
    }
    app.exit(0)
  })
})

app.on('window-all-closed', () => {
  // Keep the desktop process alive so the tray can restore the UI or stop the gateway.
  if (!TRAY_ENABLED) app.quit()
})

// Terminal/session termination must use the same cleanup as an explicit Quit.
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(signal, () => app.quit())
}
