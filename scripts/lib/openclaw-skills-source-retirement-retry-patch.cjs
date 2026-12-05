const fs = require('node:fs')
const path = require('node:path')

const PATCH_MARKER = '// Automnia: retry selected skill discovery after its source generation is retired'
const ORIGINAL_PUBLISHER = [
  'async function publishRegisteredSource(e) {',
  '\tconst { source: t } = e;',
  '\tif (t.dirty || !t.sources) await scanDirtySources();',
  '\treturn readRegisteredSource(e);',
  '}',
].join('\n')

const RETRY_PUBLISHER = [
  'async function publishRegisteredSource(e) {',
  `\t${PATCH_MARKER}`,
  '\tlet current = e;',
  '\tfor (let attempt = 0; attempt < 4; attempt += 1) {',
  '\t\tconst { source } = current;',
  '\t\tif (source.dirty || !source.sources) await scanDirtySources();',
  '\t\ttry {',
  '\t\t\treturn readRegisteredSource(current);',
  '\t\t} catch (error) {',
  '\t\t\tif (!(error instanceof Error) || error.message !== "Skills discovery was retired before publication" || attempt === 3) throw error;',
  '\t\t\tcurrent = await registerSource(source.selection, source.watch);',
  '\t\t}',
  '\t}',
  '\tthrow new Error("Skills discovery was retired before publication");',
  '}',
].join('\n')

function patchOpenClawSkillsSourceRetirementSource(source) {
  if (source.includes(PATCH_MARKER)) {
    if (!source.includes('current = await registerSource(source.selection, source.watch);')) {
      throw new Error('[openclaw-vendor] Existing Skills source retirement retry patch changed')
    }
    return source
  }

  const normalized = source.replaceAll('\r\n', '\n')
  if (normalized.split(ORIGINAL_PUBLISHER).length !== 2) {
    throw new Error('[openclaw-vendor] Skills source publisher changed; refusing retirement retry patch')
  }

  const patched = normalized.replace(ORIGINAL_PUBLISHER, RETRY_PUBLISHER)
  return source.includes('\r\n') ? patched.replaceAll('\n', '\r\n') : patched
}

function ensureOpenClawSkillsSourceRetirementRetry(vendorRoot) {
  const distRoot = path.join(vendorRoot, 'dist')
  const candidates = fs.readdirSync(distRoot)
    .filter((name) => /^refresh-[^/]+\.mjs$/.test(name))
    .map((name) => ({ file: path.join(distRoot, name), source: fs.readFileSync(path.join(distRoot, name), 'utf8') }))
    .filter(({ source }) => source.includes('function readRegisteredSource(') && source.includes('async function publishRegisteredSource('))

  if (candidates.length !== 1) {
    throw new Error(`[openclaw-vendor] Expected one Skills source publisher bundle, found ${candidates.length}`)
  }

  const { file, source } = candidates[0]
  const patched = patchOpenClawSkillsSourceRetirementSource(source)
  if (patched === source) return false
  fs.writeFileSync(file, patched)
  return true
}

module.exports = { ensureOpenClawSkillsSourceRetirementRetry, patchOpenClawSkillsSourceRetirementSource }
