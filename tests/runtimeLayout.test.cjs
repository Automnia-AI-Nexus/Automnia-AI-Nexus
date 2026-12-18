const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { runtimeLayout, npmVersionCommand } = require('../electron/runtime-layout.cjs')

for (const [platform, arch, suffix, triple] of [
  ['win32', 'x64', 'win-x64', 'x86_64-pc-windows-msvc'],
  ['linux', 'x64', 'linux-x64', 'x86_64-unknown-linux-musl'],
  ['linux', 'arm64', 'linux-arm64', 'aarch64-unknown-linux-musl'],
  ['darwin', 'x64', 'darwin-x64', 'x86_64-apple-darwin'],
  ['darwin', 'arm64', 'darwin-arm64', 'aarch64-apple-darwin'],
]) {
  test('bundled CLI paths work with spaces and no global tools on ' + suffix, (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Automnia AI & 100% (é) '))
    t.after(() => fs.rmSync(root, { recursive: true, force: true }))
    const layout = runtimeLayout(platform, arch)
    assert.equal(layout.nodeSuffix, suffix)
    const windows = platform === 'win32'
    assert.equal(layout.codexBinary, path.join('node_modules', '@openai', 'codex-' + platform + '-' + arch,
      'vendor', triple, 'bin', windows ? 'codex.exe' : 'codex'))
    const cli = path.join(root, windows ? '' : 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
    fs.mkdirSync(path.dirname(cli), { recursive: true })
    fs.writeFileSync(cli, 'console.log(process.argv[2])')
    const node = path.join(root, layout.node)
    const spec = npmVersionCommand(node, () => assert.fail('queried external npm'), platform)
    assert.equal(spec.command, node)
    assert.deepEqual(spec.args, [cli, '--version'])
    const result = spawnSync(process.execPath, spec.args, {
      cwd: root, shell: false, windowsHide: true, encoding: 'utf8', env: { PATH: '', SystemRoot: process.env.SystemRoot },
    })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), '--version')
  })
}

test('managed npm can repair an incomplete Node bundle', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Automnia recovered '))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const layout = runtimeLayout()
  const cli = path.join(root, layout.npmCli)
  fs.mkdirSync(path.dirname(cli), { recursive: true })
  fs.writeFileSync(cli, '')
  const node = path.join(root, 'old', layout.node)
  assert.deepEqual(npmVersionCommand(node, () => path.join(root, layout.npm)), {
    command: node, args: [cli, '--version'],
  })
})

test('runtime discovery skips missing roots, legacy cache files, truncated tools and non-executable Unix stubs', t => {
  const { toolchainDirectories, usableRuntimeFile } = require('../electron/runtime-layout.cjs')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'Automnia setup '))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = path.join(root, 'toolchain')
  assert.deepEqual(toolchainDirectories(file), [])
  fs.writeFileSync(file, '')
  assert.deepEqual(toolchainDirectories(file), [])
  assert.equal(usableRuntimeFile(file), false)
  fs.writeFileSync(file, 'npm')
  assert.equal(usableRuntimeFile(file, true, 'win32'), true)
  if (process.platform !== 'win32') {
    fs.chmodSync(file, 0o600)
    assert.equal(usableRuntimeFile(file, true), false)
    fs.chmodSync(file, 0o700)
    assert.equal(usableRuntimeFile(file, true), true)
  }
  fs.mkdirSync(path.join(root, 'new'))
  assert.deepEqual(toolchainDirectories(root).map(item => item.name), ['new'])
})
