const { randomUUID } = require('node:crypto')

// Called only while OpenClaw Doctor owns the agent database maintenance lock.
function repairAgentSchemaMetadata(db, options) {
  const { agentId, databasePath, expectedVersion, validateSchema, assertOwned } = options
  const current = db.prepare("SELECT role, agent_id, schema_version FROM schema_meta WHERE meta_key = 'primary'").get()
  const version = db.prepare('PRAGMA user_version').get().user_version
  if (version !== expectedVersion || current?.schema_version !== 1 || current.role !== 'agent' || current.agent_id !== agentId) return false

  assertOwned()
  validateSchema()
  const integrity = db.prepare('PRAGMA integrity_check').all()
  if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').all().length) {
    throw new Error(`Agent database integrity verification failed for ${agentId}`)
  }

  const backupPath = `${databasePath}.automnia-schema-repair-${randomUUID()}.sqlite`
  db.prepare('VACUUM INTO ?').run(backupPath)
  assertOwned()
  db.exec('BEGIN IMMEDIATE')
  try {
    const row = db.prepare("SELECT role, agent_id, schema_version FROM schema_meta WHERE meta_key = 'primary'").get()
    if (db.prepare('PRAGMA user_version').get().user_version !== expectedVersion || row?.role !== 'agent' || row.agent_id !== agentId || row.schema_version !== 1) {
      throw new Error(`Agent database changed while preparing repair for ${agentId}`)
    }
    validateSchema()
    assertOwned()
    const result = db.prepare("UPDATE schema_meta SET schema_version = ? WHERE meta_key = 'primary' AND schema_version = 1 AND role = 'agent' AND agent_id = ?").run(expectedVersion, agentId)
    if (Number(result.changes) !== 1) throw new Error(`Agent database metadata update failed for ${agentId}`)
    assertOwned()
    db.exec('COMMIT')
  } catch (error) {
    try { db.exec('ROLLBACK') } catch { /* Preserve the original failure. */ }
    throw error
  }
  return backupPath
}

module.exports = { repairAgentSchemaMetadata }
