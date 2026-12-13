const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')

function inside(root, candidate) {
  const rel = path.relative(root, candidate)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}

// Resolve existing parents as well as the final entry. A junction to an
// independent OpenClaw profile must never turn into an Automnia write target.
function physicalPath(candidate) {
  const target = path.resolve(candidate)
  try {
    return fs.realpathSync.native(target)
  } catch (error) {
    if (error.code !== 'ENOENT' || path.dirname(target) === target) throw error
    try {
      if (fs.lstatSync(target).isSymbolicLink()) throw new Error('Dangling runtime directory link')
    } catch (statError) {
      if (statError.code !== 'ENOENT') throw statError
    }
    return path.join(physicalPath(path.dirname(target)), path.basename(target))
  }
}

function assertSeparateProfile(env, paths) {
  const home = path.resolve(env.USERPROFILE || env.HOME || os.homedir())
  const native = path.join(home, '.openclaw')
  const resolvedNative = physicalPath(native)
  for (const file of paths) {
    if (inside(native, file) || inside(resolvedNative, physicalPath(file))) {
      throw new Error('Automnia cannot use the independent OpenClaw profile. Choose a separate Automnia data directory.')
    }
  }
}

function managedState(env = process.env) {
  const home = path.resolve(env.USERPROFILE || env.HOME || os.homedir())
  const data = path.resolve(env.AUTOMNIA_USER_DATA_DIR || path.join(home, '.automnia-control-center'))
  const fixture = Boolean(env.CONTROL_CENTER_PORT && env.OPENCLAW_STATE_DIR &&
    inside(os.tmpdir(), path.resolve(env.OPENCLAW_STATE_DIR)) &&
    !env.AUTOMNIA_STATE_DIR &&
    (env.AUTOMNIA_ELECTRON_E2E === '1' || env.CONTROL_CENTER_WORKSPACE_ROOT))
  const state = path.resolve(env.AUTOMNIA_STATE_DIR || (fixture && env.OPENCLAW_STATE_DIR) || path.join(data, 'runtime-state'))
  const workspace = path.resolve(env.CONTROL_CENTER_WORKSPACE_ROOT || path.join(state, 'workspace'))
  const config = path.join(state, 'openclaw.json')
  const sessions = path.resolve(env.CONTROL_CENTER_SESSION_STORE_PATH || path.join(state, 'control-center', 'sessions.json'))
  const log = path.join(state, 'gateway.log')
  const directories = ['auth', 'agents', 'credentials', 'extensions', 'plugins', 'control-center', 'devices', 'identity', 'cron', 'browser', 'skills']
  assertSeparateProfile(env, [
    data, state, workspace, config, sessions, log, path.join(state, '.env'),
    path.join(data, 'runtimes'), path.join(data, 'auth'), path.join(workspace, '.openclaw'),
    ...directories.map(name => path.join(state, name)),
    ...(env.AUTOMNIA_CONTROL_CENTER_TOKEN_FILE ? [env.AUTOMNIA_CONTROL_CENTER_TOKEN_FILE] : []),
  ])
  const port = Number(env.AUTOMNIA_GATEWAY_PORT || (fixture && env.OPENCLAW_GATEWAY_PORT) || 19789)
  if (!Number.isInteger(port) || port < 1024 || port > 65532 || (port >= 18786 && port <= 18792)) {
    throw new Error('Choose a separate AUTOMNIA_GATEWAY_PORT outside the OpenClaw port range.')
  }
  return { data, state, workspace, config, sessions, log, port, relay: port + 3, fixture }
}

function configureManagedState(env = process.env) {
  const runtime = managedState(env)
  if (!runtime.fixture) {
    for (const key of Object.keys(env)) {
      if (/^OPENCLAW_(?:RUNTIME|GATEWAY_(?:TOKEN|URL|PASSWORD|HOST|BIND)|PROFILE|CONFIG_.+|STATE_.+|HOME|OAUTH_DIR|AGENT_DIR|WORKSPACE.*|PLUGINS?.*|SERVICE.*|BUNDLED_PLUGINS_DIR|CREDENTIALS_DIR|SHELL_ENV.*|MULTI_PROFILE)$/i.test(key)) delete env[key]
    }
    if (!env.AUTOMNIA_BUNDLED_RUNTIME && env.CONTROL_CENTER_ALLOW_EXTERNAL_OPENCLAW_RUNTIME !== '1') delete env.OPENCLAW_BIN
  }
  Object.assign(env, {
    AUTOMNIA_STATE_DIR: runtime.state,
    AUTOMNIA_GATEWAY_PORT: String(runtime.port),
    OPENCLAW_GATEWAY_PORT: String(runtime.port),
    OPENCLAW_BROWSER_RELAY_PORT: String(runtime.relay),
    OPENCLAW_STATE_DIR: runtime.state,
    OPENCLAW_STATE_ROOT: runtime.state,
    OPENCLAW_CONFIG_PATH: runtime.config,
    OPENCLAW_GATEWAY_LOG_PATH: runtime.log,
    OPENCLAW_HOME: runtime.state,
    OPENCLAW_WORKSPACE_ROOT: runtime.workspace,
    CONTROL_CENTER_SESSION_STORE_PATH: runtime.sessions,
    CONTROL_CENTER_WORKSPACE_ROOT: runtime.workspace,
  })
  return runtime
}
module.exports = { managedState, configureManagedState, assertSeparateProfile }
