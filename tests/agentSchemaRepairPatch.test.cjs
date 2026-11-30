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
  mkdirSync(distRoot)
  writeFileSync(bundlePath, [
    "import { r as readExistingAgentSchemaMeta } from './agent-db.mjs';",
    'async function migrateOpenClawAgentDatabaseForMaintenance() {',
    '\t\tconst s = assertSupportedAgentSchemaVersion(o, r);',
    '\t\tconst c = a.schemaVersion;',
    '}',
  ].join('\n'))
  try {
    return run(distRoot, bundlePath)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('Agent Schema repair vendor patch is idempotent after moving the version assertion', () => {
  withMaintenanceBundle((distRoot, bundlePath) => {
    applyAgentSchemaRepair(distRoot)
    const firstPass = readFileSync(bundlePath, 'utf8')
    const marker = '// Automnia: repair verified agent schema metadata under Doctor maintenance ownership'
    const versionAssertion = '\t\tconst s = assertSupportedAgentSchemaVersion(o, r);'
    const versionLine = '\t\tconst c = a.schemaVersion;'

    assert.equal(firstPass.split(marker).length - 1, 1)
    assert.equal(firstPass.split(versionAssertion).length - 1, 1)
    assert.equal(firstPass.split("import { repairAgentSchemaMetadata }").length - 1, 1)
    assert.ok(firstPass.indexOf(marker) < firstPass.indexOf(versionAssertion))
    assert.ok(firstPass.indexOf(versionAssertion) < firstPass.indexOf(versionLine))

    applyAgentSchemaRepair(distRoot)

    const source = readFileSync(bundlePath, 'utf8')
    assert.equal(source, firstPass)
  })
})
