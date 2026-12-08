import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import postcss from 'postcss'

const tokenFile = path.resolve('src/styles/tokens.css')
const paletteProperty = /^--(?:surface-|text-|accent-|border-|focus-ring|shadow-glow|operator-(?!radius)|horizon-(?!radius|shadow)|dy-flat-(?:nav-blue|shell-)|ink-|dui-(?:gray|bg|canvas$|panel(?:-|$)|line|text|muted|faint|accent|action-rgb|form|cyan|blue|dim|glow|shadow|violet|amber|rose|green))/
const owned = new Set()
postcss.parse(readFileSync(tokenFile, 'utf8')).walkDecls(decl => {
  if (paletteProperty.test(decl.prop)) owned.add(decl.prop)
})
const visited = new Set(), failures = []
function inspect(file, required = true) {
  if (visited.has(file)) return
  const source = readFileSync(file, 'utf8')
  // Some archived, unreferenced theme placeholders are binary-filled files.
  if (source.includes('\0')) {
    assert.ok(!required, `Active stylesheet is not valid text: ${file}`)
    return
  }
  visited.add(file)
  const root = postcss.parse(source, { from:file })
  root.walkAtRules('import', rule => {
    const spec = rule.params.match(/['"]([^'"]+)['"]/)?.[1]
    if (spec?.startsWith('.')) inspect(path.resolve(path.dirname(file), spec))
  })
  if (file === tokenFile) return
  root.walkRules(rule => {
    if (!rule.selectors.some(selector => /^(?::root|html[^ >+~]*)$/.test(selector.trim()))) return
    rule.walkDecls(decl => {
      if (owned.has(decl.prop)) failures.push(`${path.relative(process.cwd(),file)}:${decl.source.start.line} redefines ${decl.prop}`)
    })
  })
}
inspect(path.resolve('src/automnia-app-theme.css'))
function inspectDirectory(directory) {
  for (const entry of readdirSync(directory, { withFileTypes:true })) {
    const file = path.join(directory,entry.name)
    if (entry.isDirectory()) inspectDirectory(file)
    else if (entry.isFile() && file.endsWith('.css')) inspect(file, false)
  }
}
inspectDirectory(path.resolve('src'))
assert.deepEqual(failures, [], `Palette belongs in tokens.css:\n${failures.join('\n')}`)
console.log(`theme ownership ok: ${owned.size} palette roles, ${visited.size} stylesheets`)
