const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { DatabaseSync } = require('node:sqlite')

const script = path.resolve(__dirname, '../scripts/compact-control-center-ledger.cjs')

function withLedger(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'automnia-offline-compact-'))
  const file = path.join(dir, 'ledger.sqlite')
  try {
    const db = new DatabaseSync(file)
    try {
      db.exec(`PRAGMA journal_mode=WAL;
        CREATE TABLE gateway_events (message TEXT);
        CREATE TABLE control_center_state (payload TEXT);
        INSERT INTO gateway_events VALUES ('preserved event');
        INSERT INTO control_center_state VALUES ('preserved state');
        CREATE TABLE scratch (data BLOB);
        INSERT INTO scratch VALUES (zeroblob(4194304));
        DELETE FROM scratch;`)
    } finally { db.close() }
    run(file)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

test('offline ledger command previews without changes and reclaims free pages while preserving rows', () => {
  withLedger((file) => {
    const before = fs.statSync(file).size
    const preview = spawnSync(process.execPath, [script, file], { encoding: 'utf8' })
    assert.equal(preview.status, 0, preview.stderr)
    assert.equal(JSON.parse(preview.stdout).executed, false)
    assert.equal(fs.statSync(file).size, before)
    const noAcknowledgement = spawnSync(process.execPath, [script, file, '--execute'], { encoding: 'utf8' })
    assert.notEqual(noAcknowledgement.status, 0)
    assert.equal(fs.statSync(file).size, before)
    const compact = spawnSync(process.execPath, [script, file, '--execute', '--offline'], { encoding: 'utf8' })
    assert.equal(compact.status, 0, compact.stderr)
    assert.equal(JSON.parse(compact.stdout).executed, true)
    assert.ok(fs.statSync(file).size < before)
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      assert.equal(db.prepare('SELECT message FROM gateway_events').get().message, 'preserved event')
      assert.equal(db.prepare('SELECT payload FROM control_center_state').get().payload, 'preserved state')
      assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok')
    } finally { db.close() }
  })
})

test('offline compaction refuses a database held by another SQLite connection', () => {
  withLedger((file) => {
    const db = new DatabaseSync(file)
    try {
      db.prepare('SELECT * FROM gateway_events').all()
      const before = fs.statSync(file).size
      const compact = spawnSync(process.execPath, [script, file, '--execute', '--offline'], { encoding: 'utf8' })
      assert.notEqual(compact.status, 0)
      assert.match(compact.stderr, /busy|locked/i)
      assert.equal(fs.statSync(file).size, before)
      assert.equal(db.prepare('SELECT message FROM gateway_events').get().message, 'preserved event')
    } finally { db.close() }
  })
})

test('offline compaction rejects unrelated databases and does not create missing paths', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'automnia-invalid-compact-'))
  try {
    const unrelated = path.join(dir, 'unrelated.sqlite')
    const db = new DatabaseSync(unrelated)
    db.exec('CREATE TABLE important (value TEXT)')
    db.close()
    const wrong = spawnSync(process.execPath, [script, unrelated, '--execute', '--offline'], { encoding: 'utf8' })
    assert.notEqual(wrong.status, 0)
    assert.match(wrong.stderr, /expected Control Center ledger tables/)
    const missing = path.join(dir, 'missing.sqlite')
    const absent = spawnSync(process.execPath, [script, missing, '--execute', '--offline'], { encoding: 'utf8' })
    assert.notEqual(absent.status, 0)
    assert.equal(fs.existsSync(missing), false)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
