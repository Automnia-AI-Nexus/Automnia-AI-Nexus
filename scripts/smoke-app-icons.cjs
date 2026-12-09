const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

if (!process.versions.electron) {
  const { checkAppIconAssets } = require('./generate-app-icons.cjs')
  checkAppIconAssets(path.resolve(__dirname, '..'))
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'automnia-icon-smoke-'))
  let status
  try {
    env.AUTOMNIA_ICON_SMOKE_USER_DATA = userData
    const result = spawnSync(require('electron'), [__filename], { env, stdio: 'inherit', timeout: 30_000 })
    if (result.error) throw result.error
    status = result.status ?? 1
  } finally {
    fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
  process.exit(status)
}

const { app, BrowserWindow, Tray, nativeImage } = require('electron')
const { createAppIcons } = require('../electron/app-icons.cjs')
const root = path.resolve(__dirname, '..')
const userData = process.env.AUTOMNIA_ICON_SMOKE_USER_DATA
assert.ok(userData, 'Launch this check with npm run smoke:app-icons')
app.setPath('userData', userData)
app.whenReady().then(async () => {
  let tray
  let win
  try {
    // Verify the same resource paths used inside an installed app, independently
    // of the development project's build directory.
    const resourcesPath = path.join(userData, 'resources')
    fs.mkdirSync(resourcesPath)
    for (const name of ['icon.png', 'icon.ico', 'trayTemplate.png', 'trayTemplate@2x.png']) {
      fs.copyFileSync(path.join(root, 'build', name), path.join(resourcesPath, name))
    }
    const icons = createAppIcons({ app, nativeImage, isPackaged: true, resourcesPath, appRoot: path.join(userData, 'app.asar') })
    icons.setAppIdentity()
    icons.applyDockIcon()
    const fullIcon = nativeImage.createFromPath(path.join(resourcesPath, 'icon.png'))
    assert.equal(fullIcon.isEmpty(), false)
    assert.deepEqual(fullIcon.getSize(), { width: 1024, height: 1024 })
    const trayIcon = icons.createTrayIcon()
    if (process.platform === 'darwin') {
      assert.equal(trayIcon.isTemplateImage(), true)
      assert.deepEqual(trayIcon.getSize(), { width: 16, height: 16 })
      assert.ok(trayIcon.getScaleFactors().includes(2), 'Retina tray representation must be loaded')
      const converted = spawnSync('/usr/bin/iconutil', ['-c', 'iconset', '-o', path.join(userData, 'app-icon.iconset'), path.join(root, 'build', 'icon.icns')], { encoding: 'utf8' })
      assert.equal(converted.status, 0, `macOS must decode the native bundle icon: ${converted.stderr}`)
    }
    if (process.platform === 'win32') {
      assert.equal(typeof trayIcon, 'string')
      assert.equal(nativeImage.createFromPath(trayIcon).isEmpty(), false)
    }
    tray = new Tray(trayIcon)
    win = new BrowserWindow({ show: false, icon: icons.resolveAppIcon() })
    icons.applyWindowIcon(win)
    assert.equal(win.getNativeWindowHandle().length > 0, true)
    console.log(`[icons] ${process.platform}: packaged app icon, window, Dock/taskbar identity, and tray loaded successfully`)
  } finally {
    tray?.destroy()
    win?.destroy()
  }
}).then(() => app.exit(0)).catch((error) => {
  console.error(error)
  app.exit(1)
})
