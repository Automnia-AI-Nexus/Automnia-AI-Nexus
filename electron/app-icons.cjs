const fs = require('node:fs')
const path = require('node:path')
// electron-builder removes the build configuration from packaged package.json.
// Keep the runtime identity available inside app.asar as well as in development.
const appId = 'ai.automnia.nexus'
const productName = 'Automnia AI Nexus'

function createAppIcons({ app, nativeImage, platform = process.platform, resourcesPath = process.resourcesPath, isPackaged = app.isPackaged, appRoot = app.getAppPath() }) {
  function resolveAsset(name) {
    return [
      ...(isPackaged ? [path.join(resourcesPath, name)] : []),
      path.join(appRoot, 'build', name),
    ].find((candidate) => fs.existsSync(candidate))
  }

  function resolveAppIcon() {
    return (platform === 'win32' && resolveAsset('icon.ico')) || resolveAsset('icon.png')
  }

  function setAppIdentity() {
    app.setName(productName)
    // Match the installed shortcuts so Windows groups the running Electron
    // process under Automnia, including notifications and pinned taskbar items.
    if (platform === 'win32') app.setAppUserModelId(appId)
    if (platform === 'linux') app.setDesktopName(`${appId}.desktop`)
  }

  function applyDockIcon() {
    if (platform !== 'darwin') return
    const icon = resolveAsset('icon.png')
    if (icon) app.dock?.setIcon(icon)
  }

  function applyWindowIcon(win) {
    if (platform === 'darwin') return
    const icon = resolveAppIcon()
    if (icon) win.setIcon(icon)
    if (platform !== 'win32') return
    const launcher = isPackaged ? path.join(path.dirname(app.getPath('exe')), `${productName}.exe`) : null
    if (launcher && fs.existsSync(launcher)) {
      // The app runs inside electron.exe behind our short-lived launcher. A
      // taskbar pin must reopen that launcher and use its embedded app icon.
      win.setAppDetails({
        appId,
        appIconPath: launcher,
        appIconIndex: 0,
        relaunchCommand: `"${launcher}"`,
        relaunchDisplayName: productName,
      })
    } else {
      win.setAppDetails({ appId, ...(icon ? { appIconPath: icon, appIconIndex: 0 } : {}) })
    }
  }

  function createTrayIcon() {
    // Passing the ICO path lets Windows select the right native representation
    // at the current DPI instead of permanently shrinking the image to 16px.
    if (platform === 'win32') {
      const ico = resolveAsset('icon.ico')
      if (ico) return ico
    }
    if (platform === 'darwin') {
      const template = resolveAsset('trayTemplate.png')
      if (template) {
        const image = nativeImage.createFromPath(template)
        if (!image.isEmpty()) {
          image.setTemplateImage(true)
          return image
        }
      }
    }
    const icon = resolveAsset('icon.png')
    const image = icon ? nativeImage.createFromPath(icon) : nativeImage.createEmpty()
    return image.isEmpty() ? image : image.resize({ width: platform === 'darwin' ? 16 : 24, height: platform === 'darwin' ? 16 : 24 })
  }

  return { resolveAppIcon, setAppIdentity, applyDockIcon, applyWindowIcon, createTrayIcon }
}

module.exports = { createAppIcons }
