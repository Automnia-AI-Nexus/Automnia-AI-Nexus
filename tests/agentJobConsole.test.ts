import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { createAgentJobConsole } from '../server/services/agents/agentJobConsole'

const name = 'Memory Dreaming Promotion'
const declarationKey = 'memory-core:memory-dreaming-promotion'
type Options = Parameters<typeof createAgentJobConsole>[0]

function fixture(overrides: Partial<Options>) {
  return createAgentJobConsole({
    open: () => undefined, read: () => null, save: () => {}, visible: () => true,
    sanitize: text => text, missions: new Map(), shifts: new Map(), connected: () => false,
    publish: () => {}, warn: error => { throw error }, ...overrides,
  })
}

test('Dreaming starts and sparse finishes bypass chat polling, persistence and publication', () => {
  const unexpected = () => assert.fail('maintenance should not trigger chat work')
  const feed = fixture({ open: unexpected, read: unexpected, save: unexpected, publish: unexpected })
  for (const [i, job] of [
    { name }, { name: 'Renamed', declarationKey },
    { description: '[managed-by=memory-core.short-term-promotion]' },
    { payload: { text: '__openclaw_memory_core_short_term_promotion_dream__' } },
  ].entries()) {
    const run = { jobId: 'dream-' + i, agentId: 'main', runAtMs: 100 }
    feed.observe('cron', { ...run, action: 'started', job })
    feed.observe('cron', { ...run, action: 'finished', status: 'error', durationMs: 10 })
  }
  assert.deepEqual(feed.values(), [])
})

test('recovery skips Dreaming receipts, task history and saved requests while keeping scheduled work', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`
    CREATE TABLE cron_jobs(store_key, job_id, name, description, job_json);
    CREATE TABLE cron_run_receipts(store_key, job_id, started_at_ms, agent_id, status, finished_at_ms, error_text);
    CREATE TABLE task_runs(task_id, runtime, source_id, agent_id, label, task, status, started_at, created_at,
      ended_at, error, terminal_summary, terminal_outcome, last_tool_name, child_session_key, run_id, detail_json);
    INSERT INTO cron_jobs VALUES ('s','dream','Renamed',NULL,'{"declarationKey":"memory-core:memory-dreaming-promotion"}'),
      ('s','legacy','Memory Dreaming Promotion',NULL,'{}'), ('s','report','Daily report',NULL,'{}');
    INSERT INTO cron_run_receipts VALUES ('s','dream',100,'main','running',NULL,NULL),
      ('s','deleted',101,'main','ok',120,NULL), ('s','report',102,'main','ok',130,NULL);
    INSERT INTO task_runs(runtime, source_id, agent_id, status, started_at, ended_at, detail_json)
      VALUES ('cron','legacy','main','ok',99,120,'{"kind":"cron-run","storeKey":"s"}');
  `)
  const published: string[] = []
  let saved: string[] = []
  const feed = fixture({
    open: () => ({ prepare: sql => db.prepare(sql) }),
    read: () => ({ since: 0, cleared: {}, requests: [
      ['cron:deleted:101', { job: { source: 'Cron', name }, agentId: 'main', prompt: name, userTurnId: 'cron:deleted:101' }],
    ] }),
    save: state => { saved = state.requests.map(([key]) => key) },
    publish: frame => published.push(frame.entry.id),
  })
  t.after(() => feed.stop())
  feed.start()
  feed.observe('cron', { action: 'finished', jobId: 'dream', agentId: 'main', runAtMs: 100, status: 'ok' })
  assert.deepEqual(published, ['cron:report:102'])
  assert.deepEqual(saved, published)
  assert.deepEqual(feed.values().map(frame => frame.entry.job?.name), ['Daily report'])
})

test('a partial gateway schema during first boot remains retryable', t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const feed = fixture({ open: () => ({ prepare: sql => db.prepare(sql) }) })
  t.after(() => feed.stop())
  feed.start()
  assert.deepEqual(feed.values(), [])
  db.exec(`
    CREATE TABLE cron_jobs(store_key, job_id, name, description, job_json);
    CREATE TABLE cron_run_receipts(store_key, job_id, started_at_ms, agent_id, status, finished_at_ms, error_text);
    CREATE TABLE task_runs(task_id, runtime, source_id, agent_id, label, task, status, started_at, created_at,
      ended_at, error, terminal_summary, terminal_outcome, last_tool_name, child_session_key, run_id, detail_json);
    INSERT INTO cron_run_receipts VALUES ('s','report',100,'main','running',NULL,NULL);
  `)
  feed.stop()
  feed.start()
  assert.equal(feed.values()[0]?.entry.id, 'cron:report:100')
})
