import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import AdmZip from 'adm-zip'
import { entries } from 'tar'
import { host, readNocaSpeed, type Build } from '../../../plugins/automnia-noca/platform.mjs'

export { readNocaSpeed }

export async function saveNocaSpeed(speed: 'fast' | 'standard', build = host) {
  if (!build.supported) throw new Error('NOCA is unavailable.')
  const dir = path.dirname(build.installDir)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  if (!(await lstat(dir)).isDirectory()) throw new Error('Invalid NOCA directory.')
  const temp = path.join(dir, '.speed-' + randomUUID())
  try {
    await writeFile(temp, speed, { flag: 'wx', mode: 0o600 })
    await rename(temp, path.join(dir, 'speed'))
  } finally { await rm(temp, { force: true }) }
}

export const nocaSupported = host.supported
const notices = ['LICENSE', 'NOTICE', 'THIRD-PARTY.txt', 'THIRD_PARTY_NOTICES.md']
let downloaded = 0

export function nocaPluginPath() {
  // The desktop builds this module into resources/dist-server/index.cjs.
  const root = import.meta.url.startsWith('file:')
    ? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
    : path.dirname(path.dirname(import.meta.url))
  return path.resolve(root, 'plugins', 'automnia-noca')
}

type Controller = {
  installed(service?: string, forDisplay?: boolean): Promise<boolean>
  launch(): Promise<{ stop(): Promise<void> }>
}

async function controller(): Promise<Controller> {
  return import(pathToFileURL(path.join(nocaPluginPath(), 'controller.mjs')).href)
}

async function download(build: Build) {
  const signal = AbortSignal.timeout(450_000)
  const bytes = Buffer.allocUnsafe(build.size)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(build.release, { signal })
      if (!response.ok || !response.body) {
        await response.body?.cancel()
        if (response.status >= 500 && !attempt) continue
        throw new Error('NOCA download failed (HTTP ' + response.status + '). Check access to GitHub Releases.')
      }
      let offset = 0
      downloaded = 0
      for await (const chunk of response.body) {
        if (offset + chunk.length > bytes.length) throw new Error('NOCA download exceeded the published size.')
        bytes.set(chunk, offset)
        offset += chunk.length
        downloaded = offset
      }
      if (offset === bytes.length) return bytes
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('NOCA ')) throw error
      if (signal.aborted) break
    }
  }
  throw new Error('NOCA download was interrupted. Check your connection and retry.')
}

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export async function installNocaArchive(bytes: Buffer, dir: string, build = host) {
  if (!build.supported || bytes.length !== build.size || digest(bytes) !== build.archiveHash) {
    throw new Error('NOCA download failed integrity verification.')
  }
  // Only copy the three controllers and notices. Never use archive paths as destinations.
  const controllers = Object.entries(build.hashes).map(([service, hash]) => ({
    name: build.executable.replace('computer', service), hash,
  }))
  const names = [...notices, ...controllers.map(c => c.name)]
  const files = new Map<string, Uint8Array>()
  if (build.release.endsWith('.zip')) {
    const archive = new AdmZip(bytes)
    for (const name of names) {
      const data = archive.readFile(name)
      if (data) files.set(name, data)
    }
  } else {
    for await (const entry of entries(bytes)) {
      const name = entry.path.replace(/^\.\//, '')
      if (entry.type === 'File' && names.includes(name)) files.set(name, await entry.bytes())
    }
  }
  if (files.size !== names.length || controllers.some(c => digest(files.get(c.name)!) !== c.hash)) {
    throw new Error('NOCA controller failed integrity verification.')
  }
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const info = await lstat(dir)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('NOCA installation path is not a regular directory.')
  for (const name of names) {
    const dest = path.join(dir, name)
    const temp = dest + '.' + randomUUID()
    try {
      await writeFile(temp, files.get(name)!, { flag: 'wx', mode: notices.includes(name) ? 0o600 : 0o700 })
      await rename(temp, dest)
    } finally {
      await rm(temp, { force: true })
    }
  }
}

export async function removeNocaInstallation(build: Build) {
  const dir = build.installDir
  const info = await lstat(dir).catch(error => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  if (!info) return
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('NOCA installation path is not a regular directory.')
  // Only remove the files this version installs. Leave user files and other versions alone.
  for (const name of [...Object.keys(build.hashes).map(service => build.executable.replace('computer', service)), ...notices]) await rm(path.join(dir, name), { force: true })
  await rmdir(dir).catch(error => {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error
  })
}

type Operation = 'install' | 'test' | 'uninstall'
let pending: { action: Operation; done: Promise<void> } | undefined

async function perform(action: Operation, build: Build, runtime: Controller) {
  if (action === 'uninstall') return removeNocaInstallation(build)
  if (action === 'install') {
    if (!(await Promise.all(Object.keys(build.hashes).map(s => runtime.installed(s)))).every(Boolean)) await installNocaArchive(await download(build), build.installDir, build)
    return
  }
  if (!await runtime.installed()) throw new Error('NVIDIA NOCA is missing or damaged. Install it again in Settings.')
  if (action === 'test') {
    const session = await runtime.launch()
    await session.stop()
  }
}

export async function nocaSetup(action: 'status' | Operation) {
  const { supported, version, issue } = host
  const builtin = process.platform === 'win32' || process.platform === 'linux'
    || (process.platform === 'darwin' && Boolean(process.env.OPENCLAW_CUA_DRIVER_ENDPOINT))
  if (action === 'test' && issue) throw new Error(issue)
  if (!host.supported && action !== 'status') throw new Error('NVIDIA NOCA is unavailable on this computer.')
  if (!host.supported) return { supported, installed: false, version, issue, builtin }
  const runtime = await controller()
  if (action !== 'status') {
    if (pending && pending.action !== action) throw new Error('NOCA setup is busy. Wait for it to finish.')
    if (!pending) {
      downloaded = 0
      pending = { action, done: perform(action, host, runtime).finally(() => { pending = undefined }) }
    }
    await pending.done
  }
  const [installed, browserInstalled, terminalInstalled] = pending?.action === 'install'
    ? [false, false, false] : await Promise.all(['computer', 'browser', 'terminal'].map(s => runtime.installed(s, action === 'status')))
  return {
    supported, installed, browserInstalled, terminalInstalled, version, issue, builtin, label: host.label, hint: host.hint, downloadMB: Math.ceil(host.size / 1_000_000),
    operation: pending?.action, progress: pending?.action === 'install' ? Math.floor(downloaded * 100 / host.size) : undefined,
  }
}
