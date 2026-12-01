const assert = require('node:assert/strict')
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { applyAgentSchemaRepair } = require('../scripts/lib/openclaw-agent-schema-repair-patch.cjs')

function withMaintenanceBundle(run) {
  const root = mkdtempSync(path.join(tmpdir(), 'automnia-agent-schema-repair-patch-'))
  const distRoot = path.join(root, 'dist')
  const bundlePath = path.join(distRoot, 'openclaw-agent-db-maintenance-test.mjs')
  const schemaBundlePath = path.join(distRoot, 'openclaw-agent-db-schema-test.mjs')
  const mediaBundlePath = path.join(distRoot, 'state-migrations.media-persistence-test.mjs')
  mkdirSync(distRoot)
  writeFileSync(bundlePath, [
    "import { r as readExistingAgentSchemaMeta } from './agent-db.mjs';",
    'async function migrateOpenClawAgentDatabaseForMaintenance() {',
    '\t\tconst s = assertSupportedAgentSchemaVersion(o, r);',
    '\t\tconst c = a.schemaVersion;',
    '}',
  ].join('\n'))
  writeFileSync(schemaBundlePath, [
    'import { r as readExistingAgentSchemaMeta } from "./openclaw-agent-db-metadata-DAI6qsjQ.mjs";',
    'function* ensureOpenClawAgentDatabaseSchemaSteps(e, t) {',
    '\tensureAgentSchema(e, n, i, 38, withRegistrationFence, t.onMigrationWarning, t.versionMigrationOnly, t.integrityCheck);',
    '}',
  ].join('\n'))
  writeFileSync(mediaBundlePath, [
    'import { D as requireNativeDatabaseFile } from "./sqlite-schema-facts-DxiDsfao.mjs";',
    'import { r as readExistingAgentSchemaMeta } from "./openclaw-agent-db-metadata-DAI6qsjQ.mjs";',
    'async function migrateAgentDatabase(e) {',
    '\tconst prepareSchema = async () => {',
    '\t\t\tif (a.schemaVersion !== o) throw new Error(`${e.pathname} metadata schema version ${a.schemaVersion ?? "invalid"} does not match ${o}`);',
    '\t};',
    '}',
  ].join('\n'))
  try {
    return run(distRoot, bundlePath, schemaBundlePath, mediaBundlePath)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('Agent Schema repair vendor patches all schema gates and is idempotent', () => {
  withMaintenanceBundle((distRoot, bundlePath, schemaBundlePath, mediaBundlePath) => {
    applyAgentSchemaRepair(distRoot)
    const firstPass = readFileSync(bundlePath, 'utf8')
    const schemaFirstPass = readFileSync(schemaBundlePath, 'utf8')
    const mediaFirstPass = readFileSync(mediaBundlePath, 'utf8')
    const marker = '// Automnia: repair verified agent schema metadata under Doctor maintenance ownership'
    const versionAssertion = '\t\tconst s = assertSupportedAgentSchemaVersion(o, r);'
    const versionLine = '\t\tconst c = a.schemaVersion;'

    assert.equal(firstPass.split(marker).length - 1, 1)
    assert.equal(firstPass.split(versionAssertion).length - 1, 1)
    assert.equal(firstPass.split("import { repairAgentSchemaMetadata }").length - 1, 1)
    assert.ok(firstPass.indexOf(marker) < firstPass.indexOf(versionAssertion))
    assert.ok(firstPass.indexOf(versionAssertion) < firstPass.indexOf(versionLine))

    const schemaMarker = '// Automnia: repair verified schema-38 agent metadata during Doctor migration'
    const schemaRepairAnchor = '\tensureAgentSchema(e, n, i, 38, withRegistrationFence, t.onMigrationWarning, t.versionMigrationOnly, t.integrityCheck);'
    assert.equal(schemaFirstPass.split(schemaMarker).length - 1, 1)
    assert.equal(schemaFirstPass.split("import { repairAgentSchemaMetadata }").length - 1, 1)
    assert.equal(schemaFirstPass.split('repairAgentSchemaMetadata(e, {').length - 1, 1)
    assert.ok(schemaFirstPass.indexOf(schemaMarker) < schemaFirstPass.indexOf(schemaRepairAnchor))
    assert.ok(schemaFirstPass.includes('scope.assertDatabaseAccess(i);'))
    assert.ok(schemaFirstPass.includes('validateSchema: () => assertOpenClawAgentSchemaContains(e, i, OPENCLAW_AGENT_SCHEMA_SQL, "current", false)'))

    const mediaMarker = '// Automnia: repair verified schema-38 metadata before agent media migration'
    const mediaRepairAnchor = '\t\t\tif (a.schemaVersion !== o) throw new Error(`${e.pathname} metadata schema version ${a.schemaVersion ?? "invalid"} does not match ${o}`);'
    assert.equal(mediaFirstPass.split(mediaMarker).length - 1, 1)
    assert.equal(mediaFirstPass.split('repairAgentSchemaMetadata(t, {').length - 1, 1)
    assert.ok(mediaFirstPass.indexOf(mediaMarker) < mediaFirstPass.indexOf(mediaRepairAnchor))
    assert.ok(mediaFirstPass.includes('e.maintenance.assertOwned();'))
    assert.ok(mediaFirstPass.includes('validateSchema: () => assertOpenClawAgentSchemaContains(t, e.pathname, getOpenClawAgentMigrationSchema(38), "current", false)'))

    applyAgentSchemaRepair(distRoot)

    const source = readFileSync(bundlePath, 'utf8')
    const schemaSource = readFileSync(schemaBundlePath, 'utf8')
    const mediaSource = readFileSync(mediaBundlePath, 'utf8')
    assert.equal(source, firstPass)
    assert.equal(schemaSource, schemaFirstPass)
    assert.equal(mediaSource, mediaFirstPass)
  })
})
