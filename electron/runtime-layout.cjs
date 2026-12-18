const path = require('node:path')
const fs = require('node:fs')

function runtimeLayout(platform = process.platform, arch = process.arch) {
  if (!['win32', 'darwin', 'linux'].includes(platform) || !['x64', 'arm64'].includes(arch)) {
    throw new Error('Unsupported Automnia runtime target ' + platform + '/' + arch)
  }
  const windows = platform === 'win32'
  const cpu = arch === 'arm64' ? 'aarch64' : 'x86_64'
  const abi = { win32: 'pc-windows-msvc', linux: 'unknown-linux-musl', darwin: 'apple-darwin' }[platform]
  const codexPackage = path.join('node_modules', '@openai', 'codex-' + platform + '-' + arch)
  return {
    nodeSuffix: (windows ? 'win' : platform) + '-' + arch,
    archiveExtension: windows ? 'zip' : platform === 'darwin' ? 'tar.gz' : 'tar.xz',
    node: windows ? 'node.exe' : path.join('bin', 'node'),
    npm: windows ? 'npm.cmd' : path.join('bin', 'npm'),
    npmCli: path.join(windows ? '' : 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    codexPackage,
    codexBinary: path.join(codexPackage, 'vendor', cpu + '-' + abi, 'bin', windows ? 'codex.exe' : 'codex'),
  }
}

// Keep the CLI path in argv. Passing an absolute npm.cmd through cmd /s /c
// escapes its quotes a second time when Node serializes the command line.
function npmVersionCommand(node, fallback, platform = process.platform) {
  const { npmCli } = runtimeLayout(platform)
  const cliFor = (file) => {
    const bin = path.dirname(file)
    return path.join(platform === 'win32' ? bin : path.dirname(bin), npmCli)
  }
  if (path.isAbsolute(node) && fs.existsSync(cliFor(node))) {
    return { command: node, args: [cliFor(node), '--version'] }
  }
  const npm = fallback()
  if (path.isAbsolute(npm) && fs.existsSync(cliFor(npm))) {
    return { command: node, args: [cliFor(npm), '--version'] }
  }
  if (platform === 'win32' && npm === 'npm.cmd') {
    return { command: process.env.ComSpec || 'cmd.exe', args: ['/d', '/c', 'npm.cmd', '--version'] }
  }
  return { command: npm, args: ['--version'] }
}

// Old installs can leave a file at a cache root, or an unreadable directory
// owned by an earlier user. Continue looking for a usable local toolchain.
function toolchainDirectories(root, onError) {
  if (!root) return []
  try {
    return fs.readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory())
  } catch (error) {
    if (error.code !== 'ENOENT') onError?.(error.code)
    return []
  }
}

function usableRuntimeFile(file, executable = false, platform = process.platform) {
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile() || !stat.size) return false
    fs.accessSync(file, fs.constants.R_OK | (executable && platform !== 'win32' ? fs.constants.X_OK : 0))
    return true
  } catch { return false }
}

module.exports = { runtimeLayout, npmVersionCommand, toolchainDirectories, usableRuntimeFile }
