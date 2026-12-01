const fs = require('node:fs')
const path = require('node:path')

function patchStateMediaMigrationBundle(distRoot) {
  const files = fs.readdirSync(distRoot).filter((name) => /^state-migrations\.media-persistence-.+\.mjs$/.test(name)
    && fs.readFileSync(path.join(distRoot, name), 'utf8').includes('if (a.schemaVersion !== o) throw new Error('))
  if (files.length !== 1) throw new Error('[openclaw-vendor] Agent media migration bundle changed')
  const file = path.join(distRoot, files[0])
  let source = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  const marker = '// Automnia: repair verified schema-38 metadata before agent media migration'
  const anchor = '\t\t\tif (a.schemaVersion !== o) throw new Error(`${e.pathname} metadata schema version ${a.schemaVersion ?? "invalid"} does not match ${o}`);'
  if (source.includes(marker)) {
    const markerIndex = source.indexOf(marker)
    const anchorIndex = source.indexOf(anchor)
    if (anchorIndex < 0 || markerIndex > anchorIndex) throw new Error('[openclaw-vendor] Existing media migration repair marker changed')
    const outdatedValidator = 'assertOpenClawAgentSchemaContains(t, e.pathname, _(38), "current", false)'
    if (source.includes(outdatedValidator)) {
      source = source.replace(outdatedValidator, 'assertOpenClawAgentSchemaContains(t, e.pathname, getOpenClawAgentMigrationSchema(38), "current", false)')
      fs.writeFileSync(file, source)
    }
    return
  }
  if (source.split(anchor).length !== 2) throw new Error('[openclaw-vendor] Agent media migration repair point changed')
  source = `import { repairAgentSchemaMetadata } from './automnia-agent-schema-repair.cjs';\n${source}`
  source = source.replace('import { D as requireNativeDatabaseFile } from "./sqlite-schema-facts-DxiDsfao.mjs";', 'import { d as invalidateSqliteSchemaFacts, D as requireNativeDatabaseFile } from "./sqlite-schema-facts-DxiDsfao.mjs";')
  source = source.replace('import { r as readExistingAgentSchemaMeta } from "./openclaw-agent-db-metadata-DAI6qsjQ.mjs";', 'import { n as publishAgentSchemaMetadata, r as readExistingAgentSchemaMeta } from "./openclaw-agent-db-metadata-DAI6qsjQ.mjs";')
  const repair = [
    `\t\t\t// ${marker.slice(3)}`,
    '\t\t\tif (o === 38 && a.schemaVersion === 1) {',
    '\t\t\t\tconst backup = repairAgentSchemaMetadata(t, {',
    '\t\t\t\t\tagentId: e.agentId,',
    '\t\t\t\t\tdatabasePath: e.pathname,',
    '\t\t\t\t\texpectedVersion: 38,',
    '\t\t\t\t\tassertOwned: () => {',
    '\t\t\t\t\t\tassertAgentDatabaseMaintenanceAuthority(e.maintenance);',
    '\t\t\t\t\t\te.maintenance.assertOwned();',
    '\t\t\t\t\t},',
    '\t\t\t\t\tvalidateSchema: () => assertOpenClawAgentSchemaContains(t, e.pathname, getOpenClawAgentMigrationSchema(38), "current", false)',
    '\t\t\t\t});',
    '\t\t\t\tif (backup) {',
    '\t\t\t\t\te.changes.push(`Repaired verified schema-38 metadata for agent ${e.agentId}; pre-repair snapshot saved.`);',
    '\t\t\t\t\tpublishAgentSchemaMetadata(t, { agentId: e.agentId, role: "agent", schemaVersion: 38 });',
    '\t\t\t\t\tinvalidateSqliteSchemaFacts(t);',
    '\t\t\t\t\ta = assertOpenClawAgentDatabaseOwner(t, e);',
    '\t\t\t\t\to = readSqliteUserVersion(t);',
    '\t\t\t\t}',
    '\t\t\t}',
    anchor,
  ].join('\n')
  source = source.replace(anchor, repair)
  fs.writeFileSync(file, source)
}

function patchSchemaMigrationBundle(distRoot) {
  const files = fs.readdirSync(distRoot).filter((name) => /^openclaw-agent-db-schema-.+\.mjs$/.test(name)
    && fs.readFileSync(path.join(distRoot, name), 'utf8').includes('function* ensureOpenClawAgentDatabaseSchemaSteps('))
  if (files.length !== 1) throw new Error('[openclaw-vendor] Agent database schema migration bundle changed')
  const file = path.join(distRoot, files[0])
  let source = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  const marker = '// Automnia: repair verified schema-38 agent metadata during Doctor migration'
  const anchor = '\tensureAgentSchema(e, n, i, 38, withRegistrationFence, t.onMigrationWarning, t.versionMigrationOnly, t.integrityCheck);'
  if (source.includes(marker)) {
    const markerIndex = source.indexOf(marker)
    const anchorIndex = source.indexOf(anchor)
    if (anchorIndex < 0 || markerIndex > anchorIndex) throw new Error('[openclaw-vendor] Existing schema repair marker changed')
    return
  }
  if (source.split(anchor).length !== 2) throw new Error('[openclaw-vendor] Agent schema migration repair point changed')
  source = `import { repairAgentSchemaMetadata } from './automnia-agent-schema-repair.cjs';\n${source}`
  source = source.replace("import { r as readExistingAgentSchemaMeta } from \"./openclaw-agent-db-metadata-DAI6qsjQ.mjs\";", "import { n as publishAgentSchemaMetadata, r as readExistingAgentSchemaMeta } from \"./openclaw-agent-db-metadata-DAI6qsjQ.mjs\";")
  const repair = [
    `\t// ${marker.slice(3)}`,
    '\tif (agentDatabaseMaintenanceAuthority.getStore()) {',
    '\t\tconst backup = repairAgentSchemaMetadata(e, {',
    '\t\t\tagentId: n,',
    '\t\t\tdatabasePath: i,',
    '\t\t\texpectedVersion: 38,',
    '\t\t\tassertOwned: () => {',
    '\t\t\t\tassertAgentDatabaseMaintenanceAuthority();',
    '\t\t\t\tconst scope = getOpenClawDatabaseMaintenanceScope();',
    '\t\t\t\tif (!scope?.ownsSchemaMaintenance) throw new Error("Agent schema metadata repair requires Doctor maintenance ownership.");',
    '\t\t\t\tscope.assertDatabaseAccess(i);',
    '\t\t\t},',
    '\t\t\tvalidateSchema: () => assertOpenClawAgentSchemaContains(e, i, OPENCLAW_AGENT_SCHEMA_SQL, "current", false)',
    '\t\t});',
    '\t\tif (backup) {',
    '\t\t\tagentDbLog.info(`Repaired verified agent schema metadata; backup: ${backup}`);',
    '\t\t\tpublishAgentSchemaMetadata(e, { agentId: n, role: "agent", schemaVersion: 38 });',
    '\t\t\tinvalidateSqliteSchemaFacts(e);',
    '\t\t}',
    '\t}',
    anchor,
  ].join('\n')
  source = source.replace(anchor, repair)
  fs.writeFileSync(file, source)
}

function applyAgentSchemaRepair(distRoot) {
  fs.copyFileSync(path.join(__dirname, 'automnia-agent-schema-repair.cjs'), path.join(distRoot, 'automnia-agent-schema-repair.cjs'))
  patchStateMediaMigrationBundle(distRoot)
  patchSchemaMigrationBundle(distRoot)
  const files = fs.readdirSync(distRoot).filter((name) => /^openclaw-agent-db-maintenance-.+\.mjs$/.test(name)
    && fs.readFileSync(path.join(distRoot, name), 'utf8').includes('async function migrateOpenClawAgentDatabaseForMaintenance('))
  if (files.length !== 1) throw new Error('[openclaw-vendor] Agent database maintenance bundle changed')
  const file = path.join(distRoot, files[0])
  let source = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  const marker = '// Automnia: repair verified agent schema metadata under Doctor maintenance ownership'
  const versionAssertion = '\t\tconst s = assertSupportedAgentSchemaVersion(o, r);'
  const versionLine = '\t\tconst c = a.schemaVersion;'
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
    else if (!source.includes(updated)) {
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
