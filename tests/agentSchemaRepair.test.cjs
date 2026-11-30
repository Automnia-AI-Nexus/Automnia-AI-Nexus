const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { DatabaseSync } = require('node:sqlite')
const { repairAgentSchemaMetadata } = require('../scripts/lib/automnia-agent-schema-repair.cjs')

function fixture(context) {
  const directory = mkdtempSync(path.join(tmpdir(), 'automnia-schema-repair-'))
  const databasePath = path.join(directory, 'agent.sqlite')
  const db = new DatabaseSync(databasePath)
  db.exec("CREATE TABLE schema_meta (meta_key TEXT PRIMARY KEY, role TEXT, agent_id TEXT, schema_version INTEGER); INSERT INTO schema_meta VALUES ('primary', 'agent', 'agent-one', 1); PRAGMA user_version = 38")
  context.after(() => { db.close(); rmSync(directory, { recursive: true, force: true }) })
  return { db, databasePath }
}

test('repairs matching metadata after validation and preserves a pre-repair snapshot', (context) => {
  const { db, databasePath } = fixture(context)
  const options = { agentId: 'agent-one', databasePath, expectedVersion: 38, assertOwned() {}, validateSchema() {} }
  const backup = repairAgentSchemaMetadata(db, options)
  assert.equal(db.prepare('SELECT schema_version FROM schema_meta').get().schema_version, 38)
  const snapshot = new DatabaseSync(backup, { readOnly: true })
  assert.equal(snapshot.prepare('SELECT schema_version FROM schema_meta').get().schema_version, 1)
  snapshot.close()
  assert.equal(repairAgentSchemaMetadata(db, options), false)
})

test('does not change metadata when schema validation fails or owner differs', (context) => {
  const { db, databasePath } = fixture(context)
  const options = { agentId: 'agent-one', databasePath, expectedVersion: 38, assertOwned() {}, validateSchema() { throw new Error('schema mismatch') } }
  assert.throws(() => repairAgentSchemaMetadata(db, options), /schema mismatch/)
  assert.equal(db.prepare('SELECT schema_version FROM schema_meta').get().schema_version, 1)
  assert.equal(repairAgentSchemaMetadata(db, { ...options, agentId: 'someone-else' }), false)
})
