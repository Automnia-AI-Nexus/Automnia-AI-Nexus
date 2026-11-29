#!/usr/bin/env node
// Explicit offline maintenance only. Never run automatically during startup.
const { DatabaseSync } = require('node:sqlite')
const { statSync } = require('node:fs')
const path = require('node:path')

function ledgerStats(db) {
  const pageSize = Number(db.prepare('PRAGMA page_size').get().page_size)
  const pageCount = Number(db.prepare('PRAGMA page_count').get().page_count)
  const freePages = Number(db.prepare('PRAGMA freelist_count').get().freelist_count)
  return { pageSize, pageCount, freePages, reclaimableBytes: pageSize * freePages }
}

function validateLedger(db) {
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name))
  if (!tables.has('gateway_events') || !tables.has('control_center_state')) {
    throw new Error('This database does not have the expected Control Center ledger tables')
  }
}

function compactLedger(file, execute) {
  const resolved = path.resolve(file)
  if (!statSync(resolved).isFile()) throw new Error('Database path must be an existing file')
  // Check the target read-only before opening a writable connection.
  const inspection = new DatabaseSync(resolved, { readOnly: true })
  try { validateLedger(inspection) } finally { inspection.close() }
  const db = new DatabaseSync(resolved, { readOnly: !execute })
  try {
    db.exec('PRAGMA busy_timeout = 0')
    if (execute) {
      // Fail immediately when another connection holds a conflicting lock.
      // This cannot prove the app is stopped: in WAL mode readers may coexist,
      // and an app launched later may encounter a lock until maintenance ends.
      db.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT')
    }
    validateLedger(db)
    const before = ledgerStats(db)
    if (execute && before.freePages > 0) db.exec('VACUUM')
    const after = ledgerStats(db)
    return { database: resolved, executed: execute, before, after }
  } finally {
    db.close()
  }
}

if (require.main === module) {
  const args = process.argv.slice(2)
  const execute = args.includes('--execute')
  const offline = args.includes('--offline')
  const values = args.filter((arg) => arg !== '--execute' && arg !== '--offline')
  if (values.length !== 1 || values[0].startsWith('--') || (execute && !offline)) {
    console.error('Usage: node scripts/compact-control-center-ledger.cjs <ledger.sqlite> [--execute --offline]')
    console.error('Close Automnia and all other database users, and keep them closed until maintenance finishes. --offline acknowledges this requirement; locks cannot establish that the app is stopped. Without --execute, only size statistics are read.')
    process.exitCode = 2
  } else {
    try {
      console.log(JSON.stringify(compactLedger(values[0], execute), null, 2))
    } catch (error) {
      console.error(`Ledger maintenance failed: ${error.message}`)
      process.exitCode = 1
    }
  }
}

module.exports = { compactLedger }
