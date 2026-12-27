import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

const require = createRequire(import.meta.url)
const { createAppIcons } = require('../electron/app-icons.cjs')
const { brandWindowsExecutable } = require('../scripts/lib/windows-app-branding.cjs')
const { checkAppIconAssets } = require('../scripts/generate-app-icons.cjs')
const { NtExecutable, NtExecutableResource, Data, Resource } = require('resedit')
const sharp = require('sharp')
const root = process.cwd()
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))

function iconHash(item: { isRaw: () => boolean; bin?: ArrayBuffer; generate?: () => ArrayBuffer }) {
  const data = item.isRaw() ? item.bin : item.generate?.()
  assert.ok(data)
  return createHash('sha256').update(Buffer.from(data)).digest('hex')
}

function fixture(t: { after: (fn: () => void) => void }) {
  const directory = mkdtempSync(path.join(tmpdir(), 'automnia-icons-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

function createRuntime(platform: string, appRoot = root, resourcesPath = path.join(root, 'build'), isPackaged = false) {
  const calls: Record<string, unknown> = {}
  const image = {
    isEmpty: () => false,
    setTemplateImage: (value: boolean) => { calls.template = value },
    resize: (value: object) => { calls.resize = value; return image },
  }
  const app = {
    getAppPath: () => appRoot,
    getPath: () => path.join(resourcesPath, '..', 'electron.exe'),
    isPackaged,
    setName: (value: string) => { calls.name = value },
    setAppUserModelId: (value: string) => { calls.appId = value },
    setDesktopName: (value: string) => { calls.desktopName = value },
    dock: { setIcon: (value: string) => { calls.dock = value } },
  }
  const nativeImage = {
    createFromPath: (value: string) => { calls.image = value; return image },
    createEmpty: () => ({ isEmpty: () => true }),
  }
  return { icons: createAppIcons({ app, nativeImage, platform, resourcesPath, isPackaged }), calls, image }
}

test('Windows runtime uses the native ICO and pins the installed launcher', (t) => {
  const directory = fixture(t)
  const resources = path.join(directory, 'resources')
  mkdirSync(resources)
  cpSync(path.join(root, 'build', 'icon.ico'), path.join(resources, 'icon.ico'))
  const launcher = path.join(directory, `${pkg.build.productName}.exe`)
  writeFileSync(launcher, '')
  const { icons, calls } = createRuntime('win32', '/unavailable/app.asar', resources, true)
  icons.setAppIdentity()
  icons.applyDockIcon()
  icons.applyWindowIcon({
    setIcon: (value: string) => { calls.window = value },
    setAppDetails: (value: object) => { calls.details = value },
  })
  assert.equal(calls.appId, pkg.build.appId)
  assert.equal(calls.window, path.join(resources, 'icon.ico'))
  assert.equal(icons.createTrayIcon(), path.join(resources, 'icon.ico'))
  assert.equal(calls.resize, undefined, 'native ICO representations must survive DPI changes')
  assert.equal(calls.dock, undefined)
  assert.deepEqual(calls.details, {
    appId: pkg.build.appId, appIconPath: launcher, appIconIndex: 0,
    relaunchCommand: `"${launcher}"`, relaunchDisplayName: pkg.build.productName,
  })
})

test('macOS development and packaged launches set a Dock icon and a template tray image', () => {
  for (const isPackaged of [false, true]) {
    const { icons, calls, image } = createRuntime('darwin', root, path.join(root, 'build'), isPackaged)
    icons.setAppIdentity()
    icons.applyDockIcon()
    assert.equal(calls.name, pkg.build.productName)
    assert.equal(calls.dock, path.join(root, 'build', 'icon.png'))
    assert.equal(icons.createTrayIcon(), image)
    assert.equal(calls.image, path.join(root, 'build', 'trayTemplate.png'))
    assert.equal(calls.template, true)
    assert.equal(calls.resize, undefined, 'resizing a template discards its Retina representation')
  }
})

test('Linux uses the app PNG and a bounded tray size', () => {
  const { icons, calls } = createRuntime('linux')
  icons.setAppIdentity()
  icons.applyWindowIcon({ setIcon: (value: string) => { calls.window = value } })
  icons.createTrayIcon()
  assert.equal(calls.window, path.join(root, 'build', 'icon.png'))
  assert.equal(calls.desktopName, pkg.desktopName)
  assert.equal(pkg.desktopName, `${pkg.build.appId}.desktop`)
  assert.equal(pkg.build.linux.syncDesktopName, true)
  assert.deepEqual(calls.resize, { width: 24, height: 24 })
})

test('runtime identity loads when packaged metadata has no build configuration', (t) => {
  const directory = fixture(t)
  mkdirSync(path.join(directory, 'electron'))
  const helper = path.join(directory, 'electron', 'app-icons.cjs')
  cpSync(path.join(root, 'electron', 'app-icons.cjs'), helper)
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name: pkg.name, version: pkg.version }))
  const { createAppIcons: packagedFactory } = require(helper)
  const identity: string[] = []
  packagedFactory({
    app: { getAppPath: () => directory, setName: (value: string) => identity.push(value), setAppUserModelId: (value: string) => identity.push(value) },
    nativeImage: {}, platform: 'win32', isPackaged: true, resourcesPath: directory,
  }).setAppIdentity()
  assert.deepEqual(identity, [pkg.build.productName, pkg.build.appId])
})

test('native icons have transparent margins while the in-app atom keeps the brand color', async () => {
  for (const name of ['icon.png', 'appx/Square44x44Logo.png', 'appx/Square44x44Logo.targetsize-16.png', 'trayTemplate.png', 'trayTemplate@2x.png']) {
    const { data, info } = await sharp(path.join(root, 'build', name)).extractChannel('alpha').raw().toBuffer({ resolveWithObject: true })
    const start = Math.floor(data.findIndex(alpha => alpha > 100) / info.width)
    const end = Math.floor(data.findLastIndex(alpha => alpha > 100) / info.width)
    assert.ok(start >= info.height * .05 && start <= info.height * .12, name)
    assert.equal(start, info.height - end - 1, name)
  }
  const emblem = sharp(path.join(root, 'public/brand/automnia-ai-nexus-emblem-v2.png'))
  const { data, info } = await emblem.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const center = (info.height / 2 * info.width + info.width / 2) * 4
  assert.deepEqual([...data.subarray(center, center + 4)], [121, 244, 214, 255])
  assert.equal(data[3], 0)
})

test('icon generation preserves every Windows DPI representation and macOS native size', async () => {
  checkAppIconAssets(root)
  const ico = Data.IconFile.from(readFileSync(path.join(root, 'build', 'icon.ico')))
  assert.deepEqual(ico.icons.map((entry: { data: { width: number } }) => entry.data.width), [16, 20, 24, 32, 40, 48, 64, 128, 256])
  const icns = readFileSync(path.join(root, 'build', 'icon.icns'))
  assert.equal(icns.toString('ascii', 0, 4), 'icns')
  assert.equal(icns.readUInt32BE(4), icns.length)
  const sizes: number[] = []
  for (let offset = 8; offset < icns.length;) {
    const length = icns.readUInt32BE(offset + 4)
    assert.ok(length > 8 && offset + length <= icns.length)
    const metadata = await sharp(icns.subarray(offset + 8, offset + length)).metadata()
    assert.equal(metadata.width, metadata.height)
    sizes.push(metadata.width)
    offset += length
  }
  assert.deepEqual([...new Set(sizes)].sort((a, b) => a - b), [16, 32, 64, 128, 256, 512, 1024])
  for (const [name, size, density] of [['trayTemplate.png', 16, 72], ['trayTemplate@2x.png', 32, 144]] as const) {
    const file = path.join(root, 'build', name)
    const metadata = await sharp(file).metadata()
    assert.equal(metadata.width, size)
    assert.equal(metadata.height, size)
    assert.equal(metadata.density, density)
    const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const alpha = Array.from({ length: info.width * info.height }, (_, index) => data[index * 4 + 3])
    assert.ok(alpha.some((value) => value === 0) && alpha.some((value) => value > 200), 'template needs a visible mark on a transparent background')
  }
})

test('packaging supplies native app, installer, runtime, and Store tile assets', async () => {
  assert.equal(pkg.build.win.icon, 'build/icon.ico')
  assert.equal(pkg.build.mac.icon, 'build/icon.icns')
  assert.equal(pkg.build.linux.icon, 'build/icon.png')
  for (const setting of ['installerIcon', 'uninstallerIcon', 'installerHeaderIcon']) assert.equal(pkg.build.nsis[setting], 'build/icon.ico')
  for (const name of ['icon.png', 'icon.ico', 'trayTemplate.png', 'trayTemplate@2x.png']) {
    assert.ok(pkg.build.extraResources.some((entry: { from: string; to: string }) => entry.from === `build/${name}` && entry.to === name))
  }
  for (const [name, width, height] of [['StoreLogo.png', 50, 50], ['Square44x44Logo.png', 44, 44], ['Square150x150Logo.png', 150, 150], ['Wide310x150Logo.png', 310, 150]] as const) {
    const metadata = await sharp(path.join(root, 'build', 'appx', name)).metadata()
    assert.equal(metadata.width, width)
    assert.equal(metadata.height, height)
  }
})

test('packaging rejects changed source icons, missing assets, and corrupt generated files', (t) => {
  const directory = fixture(t)
  cpSync(path.join(root, 'build'), path.join(directory, 'build'), { recursive: true })
  cpSync(path.join(root, 'public', 'brand'), path.join(directory, 'public', 'brand'), { recursive: true })
  checkAppIconAssets(directory)
  for (const name of ['icon.svg', 'icon-wordmark.svg', '../public/brand/automnia-ai-nexus-app-icon.png', 'icon.png', 'trayTemplate.svg', 'icon.ico', 'icon.icns', 'trayTemplate@2x.png', 'appx/StoreLogo.png']) {
    const file = path.join(directory, 'build', name)
    const original = readFileSync(file)
    writeFileSync(file, 'broken')
    assert.throws(() => checkAppIconAssets(directory), /icons:generate/)
    writeFileSync(file, original)
  }
  rmSync(path.join(directory, 'build', 'icon.ico'))
  assert.throws(() => checkAppIconAssets(directory), /icons:generate/)
})

test('Windows branding replaces existing runtime icons and brands a fresh launcher PE', (t) => {
  const directory = fixture(t)
  const iconPath = path.join(root, 'build', 'icon.ico')
  const expected = Data.IconFile.from(readFileSync(iconPath)).icons.map((entry: { data: Parameters<typeof iconHash>[0] }) => iconHash(entry.data))
  for (const filename of ['electron.exe', `${pkg.build.productName}.exe`]) {
    const file = path.join(directory, filename)
    const executable = NtExecutable.createEmpty(false, false)
    if (filename === 'electron.exe') {
      const resources = NtExecutableResource.from(executable)
      const oldIcon = Data.IconFile.from(readFileSync(iconPath)).icons.slice(0, 1).map((entry: { data: object }) => entry.data)
      Resource.IconGroupEntry.replaceIconsForResource(resources.entries, 1, 1033, oldIcon)
      Resource.IconGroupEntry.replaceIconsForResource(resources.entries, 2, 1033, oldIcon)
      const oldVersion = Resource.VersionInfo.createEmpty()
      for (const lang of [1033, 1041]) oldVersion.setStringValues({ lang, codepage: 1200 }, { ProductName: 'Electron', FileDescription: 'Electron' })
      oldVersion.outputToResourceEntries(resources.entries)
      resources.outputResource(executable)
    }
    writeFileSync(file, Buffer.from(executable.generate()))
    brandWindowsExecutable(file, iconPath, { productName: pkg.build.productName, productFilename: pkg.build.productName, version: pkg.version })
    const resources = NtExecutableResource.from(NtExecutable.from(readFileSync(file)))
    const groups = Resource.IconGroupEntry.fromEntries(resources.entries)
    assert.equal(groups.length, filename === 'electron.exe' ? 2 : 1)
    for (const group of groups) {
      const hashes = group.getIconItemsFromEntries(resources.entries).map(iconHash)
      assert.deepEqual(hashes, expected)
    }
    const [version] = Resource.VersionInfo.fromEntries(resources.entries)
    const languages = version.getAllLanguagesForStringValues()
    assert.ok(languages.length > 0)
    for (const language of languages) {
      const values = version.getStringValues(language)
      assert.equal(values.ProductName, pkg.build.productName)
      assert.equal(values.FileDescription, pkg.build.productName)
      assert.equal(values.OriginalFilename, filename)
    }
    assert.ok(existsSync(file))
  }
})
