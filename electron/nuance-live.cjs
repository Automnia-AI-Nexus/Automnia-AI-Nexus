'use strict'
const { app, ipcMain, safeStorage, shell, systemPreferences } = require('electron')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')

function requireEncryption() {
  if (!safeStorage.isEncryptionAvailable() ||
      (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
    throw new Error('Unlock your operating system keychain to use Nuance Labs.')
  }
}

function profileFile(id) {
  if (typeof id !== 'string' || !/^[a-z0-9-]{3,60}$/.test(id)) throw new Error('Invalid agent ID.')
  return path.join(app.getPath('userData'), 'nuance-live', 'agent-' + id + '.bin')
}

async function read(id) {
  const bytes = await fs.readFile(profileFile(id)).catch(error => {
    if (error.code !== 'ENOENT') throw new Error('Cannot read Nuance settings.')
  })
  if (!bytes) return null
  requireEncryption()
  try { return JSON.parse(safeStorage.decryptString(bytes)) }
  catch { throw new Error('Unlock your keychain or remove the old Nuance key and enter it again.') }
}

const publicProfile = ({ prompt, camera, microphone }) => ({ prompt, camera, microphone })

async function save(id, options) {
  const file = profileFile(id)
  requireEncryption()
  const previous = await read(id)
  const apiKey = options.apiKey?.trim() || previous?.apiKey
  if (!apiKey || !/^nk_[!-~]{4,512}$/.test(apiKey)) throw new Error('Enter a Nuance API key beginning with nk_.')
  const prompt = String(options.prompt || '').trim()
  if (!prompt || prompt.length > 1500) throw new Error('Enter up to 1,500 characters of instructions.')
  const data = { apiKey, prompt, microphone: options.microphone === true, camera: options.camera === true }
  const encrypted = safeStorage.encryptString(JSON.stringify(data))
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = file + '.' + randomUUID()
  try {
    await fs.writeFile(temp, encrypted, { flag: 'wx', mode: 0o600 })
    await fs.rename(temp, file)
  } finally { await fs.rm(temp, { force: true }).catch(() => {}) }
  return publicProfile(data)
}

async function clientId() {
  const file = path.join(app.getPath('userData'), 'nuance-live', 'client-id')
  await fs.writeFile(file, randomUUID(), { flag: 'wx', mode: 0o600 }).catch(e => {
    if (e.code !== 'EEXIST') throw e
  })
  const id = await fs.readFile(file, 'utf8')
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid Nuance installation identifier.')
  return id
}

async function mint(data, name) {
  const body = {
    end_user_id: await clientId(),
    personality: {
      persona_id: 'mira',
      system_prompt: 'You are ' + String(name).slice(0,80) + ', an AI conversation partner. Speak English. ' +
        'Do not claim to see a screen, open files or perform actions outside this call. ' + data.prompt,
    },
    interface_setup: {
      delegation: { type: 'responses', responses: { tools: [] } },
      video: { input: { camera: data.camera } },
    },
  }
  const response = await fetch('https://api.nuancelabs.ai/session-tokens', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { Authorization: 'Bearer ' + data.apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => { throw new Error('Cannot reach Nuance Labs. Check your connection.') })
  if ([401,403].includes(response.status)) throw new Error('Check the Nuance key and API access in Agent settings.')
  if ([400,422].includes(response.status)) throw new Error('Nuance declined this setup. Review your English instructions and persona availability.')
  if (response.status === 429) throw new Error('Nuance account limit reached. Check your usage before retrying.')
  if (!response.ok) throw new Error('Nuance is unavailable. Please try again later.')
  const result = await response.json().catch(() => null)
  if (typeof result?.token !== 'string' || !result.token.startsWith('st_')) throw new Error('Nuance returned no session token.')
  return result.token
}

exports.registerNuanceLive = function registerNuanceLive(trusted) {
  let active
  const handle = (action, fn) => ipcMain.handle('nuance:' + action, (event, ...args) => {
    if (!trusted(event)) throw new Error('Untrusted renderer.')
    return fn(event.sender, ...args)
  })
  handle('profile', async (_, id) => {
    const data = await read(id)
    return data && publicProfile(data)
  })
  handle('save', (_, id, options) => save(id, options))
  handle('forget', async (_, id) => {
    if (active?.id === id) active = undefined
    await fs.rm(profileFile(id), { force: true })
  })
  handle('open', (_, page) => shell.openExternal(page === 'emma'
    ? 'https://emma.nuancelabs.ai/' : 'https://platform.nuancelabs.ai/'))
  handle('start', async (owner, id, name) => {
    const data = await read(id)
    if (!data) throw new Error('Add your Nuance key in Agent settings first.')
    const token = await mint(data, name)
    const ticket = randomUUID()
    active = { ticket, id, owner, camera: data.camera, until: 0 }
    return { token, ticket, ...publicProfile(data) }
  })
  handle('end', (owner, ticket) => {
    if (active?.owner === owner && active.ticket === ticket) active = undefined
  })
  handle('camera', async (owner, ticket) => {
    const call = active
    if (!call?.camera || call.owner !== owner || call.ticket !== ticket) return false
    if (process.platform === 'darwin' && !(await systemPreferences.askForMediaAccess('camera'))) return false
    if (call !== active) return false
    call.until = Date.now() + 10000
    return true
  })
  const cameraAllowed = owner => active?.owner === owner && active.until > Date.now()
  return { cameraAllowed, consumeCamera(owner) {
    if (!cameraAllowed(owner)) return false
    active.until = 0
    return true
  } }
}
