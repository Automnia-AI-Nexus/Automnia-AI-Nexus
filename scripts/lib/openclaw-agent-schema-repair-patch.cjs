const fs = require('node:fs')
const path = require('node:path')

function applyAgentSchemaRepair(distRoot) {
  fs.copyFileSync(path.join(__dirname, 'automnia-agent-schema-repair.cjs'), path.join(distRoot, 'automnia-agent-schema-repair.cjs'))
  const files = fs.readdirSync(distRoot).filter((name) => /^openclaw-agent-db-maintenance-.+\.mjs$/.test(name)
    && fs.readFileSync(path.join(distRoot, name), 'utf8').includes('async function migrateOpenClawAgentDatabaseForMaintenance('))
  if (files.length !== 1) throw new Error('[openclaw-vendor] Agent database maintenance bundle changed')
  const file = path.join(distRoot, files[0])
  let source = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  const marker = '// Automnia: repair verified agent schema metadata under Doctor maintenance ownership'
  const versionAssertion = '\t\tconst s = assertSupportedAgentSchemaVersion(o, r);'
  const versionLine = '\t\tconst c = a.schemaVersion;'
  const updatedWithVersionAssertion = '\t\t\tinvalidateSqliteSchemaFacts(o);\n\t\t\tassertOpenClawAgentDatabaseForMaintenance(o, { agentId: n, pathname: r });\n\t\t\treturn;\n\t\t}\n\t\tconst s = assertSupportedAgentSchemaVersion(o, r);\n\t\tconst c = a.schemaVersion;'
  const placeVersionAssertionAfterRepair = () => {
    let markerIndex = source.indexOf(marker)
    const assertionIndex = source.indexOf(versionAssertion)
    if (assertionIndex >= 0 && assertionIndex < markerIndex) {
      source = source.slice(0, assertionIndex) + source.slice(assertionIndex + versionAssertion.length)
      markerIndex = source.indexOf(marker)
    }
    const versionLineIndex = source.indexOf(versionLine, markerIndex)
    if (versionLineIndex < 0) throw new Error('[openclaw-vendor] Existing metadata repair version check changed')
    const assertionAfterMarker = source.indexOf(versionAssertion, markerIndex)
    if (assertionAfterMarker < 0 || assertionAfterMarker > versionLineIndex) {
      source = source.slice(0, versionLineIndex) + `${versionAssertion}\n` + source.slice(versionLineIndex)
    }
  }
  if (source.includes(marker)) {
    const old = '\t\t\tinvalidateSqliteSchemaFacts(o);\n\t\t}\n\t\tconst c = backup ? 38 : a.schemaVersion;'
    const updated = [
      '\t\t\tinvalidateSqliteSchemaFacts(o);',
      '\t\t\tassertOpenClawAgentDatabaseForMaintenance(o, { agentId: n, pathname: r });',
      '\t\t\treturn;',
      '\t\t}',
      versionAssertion,
      versionLine,
    ].join('\n')
    if (source.includes(old)) source = source.replace(old, updated)
    else if (!source.includes(updated) && !source.includes(updatedWithVersionAssertion)) {
      throw new Error('[openclaw-vendor] Existing metadata repair marker changed')
    }

    // The supported-version assertion rejects the old metadata before the
    // guarded helper can verify the current schema and repair that metadata.
    // Keep the helper ahead of the assertion, then preserve the original
    // assertion for databases that do not qualify for this narrow repair.
    placeVersionAssertionAfterRepair()
    fs.writeFileSync(file, source)
    return
  }
  const anchor = '\t\tconst c = a.schemaVersion;'
  if (source.split(anchor).length !== 2) throw new Error('[openclaw-vendor] Agent database metadata repair point changed')
  source = `import { repairAgentSchemaMetadata } from './automnia-agent-schema-repair.cjs';\n${source}`
  source = source.replace(anchor, `\t\t${marker}\n\t\tconst backup = repairAgentSchemaMetadata(o, {\n\t\t\tagentId: n,\n\t\t\tdatabasePath: r,\n\t\t\texpectedVersion: 38,\n\t\t\tassertOwned,\n\t\t\tvalidateSchema: () => assertOpenClawAgentSchemaContains(o, r, OPENCLAW_AGENT_SCHEMA_SQL, "current", false)\n\t\t});\n\t\tif (backup) {\n\t\t\tagentDbLog.info(\`Repaired verified agent schema metadata; backup: \${backup}\`);\n\t\t\tpublishAgentSchemaMetadata(o, { agentId: n, role: "agent", schemaVersion: 38 });\n\t\t\tinvalidateSqliteSchemaFacts(o);\n\t\t\tassertOpenClawAgentDatabaseForMaintenance(o, { agentId: n, pathname: r });\n\t\t\treturn;\n\t\t}\n\t\tconst c = a.schemaVersion;`)
  source = source.replace('import { r as readExistingAgentSchemaMeta }', 'import { n as publishAgentSchemaMetadata, r as readExistingAgentSchemaMeta }')
  placeVersionAssertionAfterRepair()
  fs.writeFileSync(file, source)
}

module.exports = { applyAgentSchemaRepair }
