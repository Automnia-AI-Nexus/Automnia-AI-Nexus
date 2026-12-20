const fs = require('node:fs')
const path = require('node:path')

// Keep this at the common command boundary. Routing the alias through a chat
// prompt or a Telegram custom command would skip OpenClaw directive handling.
function ensureElevateAlias(dist) {
  const files = fs.readdirSync(dist)
  const edits = []
  for (const [prefix, before, after] of [
    // Preserve Telegram's @bot suffix check and native-command enablement.
    ['progress-draft-preview-', 'const a = e.nativeCommandNames?.get(r);', 'const a = e.nativeCommandNames?.get(r === "elevate" || r === "elev" ? "elevated" : r);'],
    ['commands-registry.data-', 'textAliases: ["/elevated", "/elev"]', 'textAliases: ["/elevated", "/elev", "/elevate"]'],
    ['get-reply-', 'createLevelDirectiveExtractor(["elevated", "elev"],', 'createLevelDirectiveExtractor(["elevated", "elev", "elevate"],'],
  ]) {
    let found = false
    for (const file of files.filter(name => name.startsWith(prefix) && name.endsWith('.mjs'))) {
      const target = path.join(dist, file)
      const source = fs.readFileSync(target, 'utf8')
      if (source.includes(after)) found = true
      if (!source.includes(before)) continue
      found = true
      edits.push([target, source.replaceAll(before, after)])
    }
    if (!found) throw new Error('OpenClaw elevation alias marker changed in ' + prefix)
  }
  for (const [target, source] of edits) fs.writeFileSync(target, source)
}
module.exports = { ensureElevateAlias }
