import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clearChatActivity, readChatActivity, saveChatActivity } from '../src/store/chatActivityHistory'
import { buildWorkParts } from '../src/components/monitor/agentWorkTimeline'
import type { AgentActivityEvent } from '../src/types/nexus'

function storage() {
  let value: string | null = null
  return { getItem: () => value, setItem: (_: string, next: string) => { value = next }, removeItem: () => { value = null } }
}
const event = (id: string, type: string, payload = {}): AgentActivityEvent => ({ id, type, label: id, timestamp: '2026-12-08T15:00:00Z', rawSource: 'test', severity: 'info', surface: 'both', collapsed: false, dedupeKey: id, payload })

test('session history recovers command lifecycles and narration for the same response and agent', () => {
  const session = storage()
  saveChatActivity('response','agent',[
    event('note','message.block'),
    event('start','command.started',{toolId:'cmd',command:'npm run build:client'}),
    event('done','command.finished',{toolId:'cmd',output:'Build passed'}),
  ],session)
  const recovered = readChatActivity('response','agent',session)
  assert.equal(recovered.length,3)
  const parts = buildWorkParts(recovered)
  assert.equal(parts.length,2)
  assert.equal(parts[1].kind === 'group' && parts[1].group.items[0].output,'Build passed')
  assert.deepEqual(readChatActivity('response','other-agent',session),[])
  assert.deepEqual(readChatActivity('other-response','agent',session),[])
  clearChatActivity(session)
  assert.deepEqual(readChatActivity('response','agent',session),[])
})

test('session history validates records and redacts diagnostic payloads', () => {
  const session = storage()
  saveChatActivity('response','agent',[
    event('done','tool.finished',{toolId:'cmd',toolOutput:'api_key=sk-test-secret-12345678901234567890',password:'never save this'}), // secret-scan: allow -- synthetic redaction fixture
    {...event('bad','tool.finished'),timestamp:'invalid'},
  ],session)
  const recovered = readChatActivity('response','agent',session)
  assert.equal(recovered.length,1)
  assert.equal(recovered[0].payload?.password,undefined)
  assert.doesNotMatch(JSON.stringify(recovered),/sk-test-secret/)
})

test('saving a shared response ID preserves each agents own activity', () => {
  const session = storage()
  saveChatActivity('party-turn', 'first-agent', [event('first', 'tool.started')], session)
  saveChatActivity('party-turn', 'second-agent', [event('second', 'tool.finished')], session)
  saveChatActivity('party-turn', 'first-agent', [event('first-updated', 'tool.finished')], session)
  assert.equal(readChatActivity('party-turn', 'first-agent', session)[0].id, 'first-updated')
  assert.equal(readChatActivity('party-turn', 'second-agent', session)[0].id, 'second')
})

test('recovered history preserves Markdown, structured results, file targets and failed exit codes', () => {
  const session = storage()
  const note = { ...event('note','message.block'), label: 'Checked the files.\n\n- Layout\n- Motion' }
  saveChatActivity('response','agent',[
    note,
    event('read','file.finished',{file_path:'src/example.ts',result:false}),
    event('command','command.finished',{cmd:'npm run check',exitCode:1,output:'Missing configuration'}),
  ],session)
  const recovered = readChatActivity('response','agent',session)
  assert.equal(recovered[0].label,note.label)
  const parts = buildWorkParts(recovered)
  assert.equal(parts[1].kind === 'group' && parts[1].group.items[0].target,'src/example.ts')
  assert.equal(parts[1].kind === 'group' && parts[1].group.items[0].output,'false')
  assert.equal(parts[2].kind === 'group' && parts[2].group.items[0].failed,true)
})

test('history retention is bounded and damaged or unavailable storage is harmless', () => {
  const session = storage()
  for(let i=0;i<45;i++) saveChatActivity('response-'+i,'agent',[event('one','tool.finished')],session)
  assert.deepEqual(readChatActivity('response-0','agent',session),[])
  assert.equal(readChatActivity('response-44','agent',session).length,1)
  const unavailable = {getItem:()=>{throw Error('Denied')},setItem:()=>{throw Error('Quota')},removeItem:()=>{throw Error('Denied')}}
  assert.deepEqual(readChatActivity('response','agent',unavailable),[])
  assert.doesNotThrow(()=>saveChatActivity('response','agent',[event('one','tool.finished')],unavailable))
  assert.doesNotThrow(()=>clearChatActivity(unavailable))
  session.setItem('', '{broken')
  assert.deepEqual(readChatActivity('response','agent',session),[])
})

test('clearing prior sessions preserves turns received during the reset', () => {
  const session = storage()
  for (const id of ['old','new']) saveChatActivity(id, 'agent', [event(id, 'tool.started')], session)
  clearChatActivity(session, new Set(['new']))
  assert.deepEqual(readChatActivity('old', 'agent', session), [])
  assert.equal(readChatActivity('new', 'agent', session)[0]?.id, 'new')
})

test('a reload preserves failed tool results, shell aliases and approval identity', () => {
  const session = storage()
  saveChatActivity('r','a',[
    event('open','tool.started',{callId:'cmd',shellCommand:'pwd'}),
    event('done','tool.finished',{tool_call_id:'cmd',isError:true,result:'unavailable'}),
    event('pending','approval.pending',{requestId:'a'}),
    event('accepted','approval.allowed',{approvalId:'a'}),
    event('exit','command.finished',{exitCode:'2'}),
    event('read','tool.finished',{name:'read',params:{file_path:'src/App.tsx'}}),
  ],session)
  const items = buildWorkParts(readChatActivity('r','a',{...session})).flatMap(p=>p.kind==='group'?p.group.items:[])
  assert.deepEqual(items.map(i=>i.outcome), ['failed','done','failed','done'])
  assert.equal(items[0].command,'pwd')
  assert.equal(items[3].target,'src/App.tsx')
})

test('oversized turns retain recent results after reopening, with honest truncation flags', () => {
  const session = storage()
  saveChatActivity('r','a',Array.from({length:210},(_,i)=>event(String(i),'tool.finished',{toolOutput:'z'.repeat(8100),toolOutputTruncated:false})),session)
  const saved = readChatActivity('r','a',{...session})
  assert.ok(saved.length>0 && saved.length<210)
  assert.ok(session.getItem()!.length<=1_500_000)
  assert.equal(saved.at(-1)?.id,'209')
  assert.equal(saved.at(-1)?.payload?.toolOutputTruncated,true)
  saveChatActivity('next','a',[{...event('n','message.block'),label:'a'.repeat(13_000)}],session)
  assert.equal(readChatActivity('next','a',session)[0].payload?.truncated,true)
})
