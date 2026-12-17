const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { runtimeLayout, npmVersionCommand } = require('../../electron/runtime-layout.cjs')

function verifyBundledTools(resources, nodeDir) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'Automnia clean profile '))
  try {
    const node = path.join(nodeDir, runtimeLayout().node)
    const npm = npmVersionCommand(node, () => assert.fail('Packaged npm required an external fallback'))
    const openclaw = path.join(resources, 'openclaw')
    const launcher = ['openclaw.mjs', 'dist/entry.js', 'dist/entry.mjs']
      .map((name) => path.join(openclaw, name)).find((file) => fs.existsSync(file))
    assert.ok(launcher, 'Missing packaged OpenClaw launcher')
    const codex = path.join(openclaw, 'dist', 'extensions', 'codex', 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
    const env = {
      PATH: path.dirname(node), HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
      TEMP: home, TMP: home, TMPDIR: home, SystemRoot: process.env.SystemRoot,
      OPENCLAW_STATE_DIR: path.join(home, 'state'), CODEX_HOME: home,
    }
    for (const [tool, command, args] of [
      ['npm', npm.command, npm.args],
      ['OpenClaw', node, [launcher, '--version']],
      ['Codex', node, [codex, '--version']],
    ]) {
      const result = spawnSync(command, args, {
        cwd: home, env, encoding: 'utf8', timeout: 30_000, shell: false, windowsHide: true,
      })
      if (result.error) throw result.error
      assert.equal(result.status, 0, tool + ' failed without global tools: ' + result.stderr)
      assert.match(result.stdout, /\d+\.\d+\.\d+/, tool + ' returned no version')
      console.log('[afterPack]', tool, result.stdout.trim())
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  }
}

module.exports = { verifyBundledTools }
