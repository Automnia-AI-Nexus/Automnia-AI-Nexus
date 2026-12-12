const fs = require('node:fs')
const path = require('node:path')

// OpenClaw copies each dependency tree into a private generation before
// loading a plugin. The pinned Codex runtime ships compiled JS, plus thousands
// of development inputs. Keep this filter identical in worker and host.
// Only filter the managed npm project's dependencies, never other plugins.
function automniaCodexRuntimeEntries(directory, names) {
  if (process.platform !== 'win32' || process.env.AUTOMNIA_CODEX_FULL_CAPTURE === '1') return names
  const normalized = directory.replaceAll('\\', '/')
  const match = /\/npm\/projects\/openclaw-codex-[a-f0-9]+\/node_modules\/(zod|typebox|@openclaw\/fs-safe)(\/.*)?$/u.exec(normalized)
  if (!match || match[2]?.includes('/node_modules/')) return names
  const [ , dependency, subfolder ] = match
  return names.filter(name => {
    if (/\.d\.[cm]?ts$/u.test(name)) return false
    if (!subfolder && dependency === 'zod' && name === 'src') return false
    if (!subfolder && dependency === '@openclaw/fs-safe' && name === 'docs') return false
    return true
  })
}

function applyManagedCodexCapture(distRoot) {
  const host = fs.readdirSync(distRoot).find(name => /^plugin-generation-artifact-[\w-]+\.mjs$/u.test(name))
  if (!host) return
  const files = [path.join(distRoot, host), path.join(distRoot, 'plugins', 'plugin-generation-preparation.worker.js')]
  const marker = /function readPluginSourceDirectory\(e\)\s*\{\s*return ([\w$]+\.readdirSync\(e\)\.filter\(isPluginSourceEntry\)\.toSorted\(\));?\s*\}/u
  const changes = files.map(file => {
    const source = fs.readFileSync(file, 'utf8')
    if (source.includes(automniaCodexRuntimeEntries.toString())) return null
    if (!marker.test(source)) throw new Error('OpenClaw plugin capture format changed')
    return { file, content: source.replace(marker, (_, list) =>
      automniaCodexRuntimeEntries.toString() + '\nfunction readPluginSourceDirectory(e){return automniaCodexRuntimeEntries(e,' + list + ')}') }
  })
  for (const change of changes) if (change) fs.writeFileSync(change.file, change.content)
}

module.exports = { automniaCodexRuntimeEntries, applyManagedCodexCapture }
