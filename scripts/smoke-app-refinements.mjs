import { build } from 'esbuild'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import path from 'node:path'

const require = createRequire(import.meta.url)
const output = path.resolve('.codex-artifacts/app-refinement-regressions')
mkdirSync(output, { recursive: true })
await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React, {useRef, useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {RecruitAgentModal} from './src/components/recruit/RecruitAgentModal';
    import {SettingsSearchMatches} from './src/components/settings/SettingsSearchMatches';
    import {LiveOperationMonitor} from './src/components/monitor/LiveOperationMonitor';
    import {AgentConversationWork} from './src/components/monitor/AgentConversationWork';
    import {LicenseContext} from './src/context/licenseContextValue';
    import {useNexusStore} from './src/store/nexusStore';
    window.createdAgents=[]; window.closeCount=0;
    useNexusStore.setState({agents:[],activePartyIds:[],recruitAgent:async payload=>{window.createdAgents.push(payload);return {agentId:payload.agentId,warnings:[]}}});
    function Fixture(){
      const root=useRef(null);const [query,setQuery]=useState('');const [asyncField,setAsyncField]=useState(false);const [open,setOpen]=useState(false);const [monitor,setMonitor]=useState(false);const [history,setHistory]=useState(false);
      window.search=setQuery;window.addAsyncField=()=>setAsyncField(true);window.openRecruit=()=>setOpen(true);
      window.roster=count=>useNexusStore.setState({activePartyIds:Array.from({length:count},(_,i)=>'agent-'+i)});
      window.showMonitor=()=>setMonitor(true);window.monitorRefreshes=window.monitorRefreshes||0;
      window.showHistory=setHistory;
      const historyEvents=[{id:'latest-work',type:'command.started',label:'Latest work',timestamp:new Date().toISOString(),payload:{toolId:'latest-work',command:'npm run check'},severity:'info',surface:'chat',rawSource:'fixture',dedupeKey:'latest-work'}];
      const monitorStatus={gateway:{state:'running',healthy:true,processRunning:true,logs:[],activity:{active:true,inboundCount:1,outboundCount:2,systemCount:0,lastEventAt:new Date().toISOString(),events:Array.from({length:14},(_,i)=>({id:i,timestamp:new Date().toISOString(),channel:i===0?'internal':'telegram',direction:'outbound',level:i===1?'error':'info',message:i===1?'send failed':i===2?'message delivered':'Observed outbound activity'}))}},shifts:{active:[],activeCount:3},diagnostics:{doctor:{lastRun:null}}};
      return <LicenseContext.Provider value={{license:{active:true,tier:'pro',byokAllowed:true}}}>
        <main ref={root}>
          <SettingsSearchMatches query={query} root={root}/>
          <section data-search-section-name="account" data-search-section-label="Account" data-search-section-keywords="billing credits"><h3>Account</h3><p>Manage billing</p></section>
          <section data-search-section-name="appearance" data-search-section-label="Appearance" data-search-section-keywords="theme color"><h3>Appearance</h3><label data-setting-label="Contrast"><input aria-label="Contrast"/></label></section>
          <section data-search-section-name="agents" data-search-section-label="Agent Behavior" data-search-section-keywords="agents timing"><h3>Agent Behavior</h3>{asyncField&&<label data-setting-label="Response latency"><input aria-label="Response latency"/></label>}</section>
          {history&&<AgentConversationWork responseId="unmount-test" agentId="agent" events={historyEvents} streaming writing={false} agentName="Test" elapsed={100}/>}
        </main>
        <RecruitAgentModal isOpen={open} onClose={()=>{window.closeCount++;setOpen(false)}}/>
        {monitor&&<LiveOperationMonitor status={monitorStatus} error="" onRefresh={()=>window.monitorRefreshes++}/>}
      </LicenseContext.Provider>
    }
    createRoot(document.getElementById('root')).render(<Fixture/>);
  ` },
  bundle: true, outfile: path.join(output, 'fixture.js'), format: 'iife', jsx: 'automatic', define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'fixture-worker-url', setup(builder) {
    builder.onResolve({ filter: /pdf\.worker\.min\.mjs\?url$/ }, () => ({ path: 'packaged-pdf-worker', namespace: 'fixture-url' }))
    builder.onLoad({ filter: /.*/, namespace: 'fixture-url' }, () => {
      const asset = readdirSync(path.resolve('dist/assets')).find(name => /^pdf\.worker\.min-.*\.mjs$/u.test(name))
      if (!asset) throw new Error('Build the app before running the refinement fixture.')
      return { contents: `export default ${JSON.stringify(`/assets/${asset}`)}`, loader: 'js' }
    })
  } }],
})

async function run() {
  const { app, BrowserWindow } = require('electron')
  const { createServer } = require('node:http')
  const { readFileSync, readdirSync, writeFileSync } = require('node:fs')
  const path = require('node:path')
  const assert = require('node:assert/strict')
  const output = process.env.AUTOMNIA_REFINEMENT_OUTPUT
  app.setPath('userData', path.join(output, 'profile'))
  await app.whenReady()
  const assets = path.join(process.cwd(), 'dist/assets')
  const theme = readdirSync(assets).find(name => /^index-.*\.css$/.test(name))
  const paused = new Set()
  const jobs = Array.from({length:3}, (_,i) => ({id:'job-'+i,cronId:'job-'+i,name:'Fixture job '+i,agent:'agent',every:'15m',source:'openclaw',status:'active'}))
  const server = createServer((req, res) => {
    if (req.url === '/api/shifts/stop') {
      let body = ''
      req.on('data', chunk => { body += chunk })
      req.on('end', () => {
        const {shiftId} = JSON.parse(body)
        res.setHeader('Content-Type', 'application/json')
        if (shiftId === 'job-1') { res.statusCode = 500; res.end(JSON.stringify({error:{code:'fixture_pause_failed',message:'Fixture job cannot be paused'}})) }
        else { paused.add(shiftId); res.end(JSON.stringify({ok:true,shiftId,cronId:shiftId})) }
      })
    } else if (req.url.startsWith('/api/openclaw/runtime/activity')) {
      const entries=Array.from({length:13},(_,index)=>({id:index+1,timestamp:new Date().toISOString(),stream:'channel',channel:'telegram',direction:'outbound',level:index===0?'error':'info',message:index===0?'send failed':index===1?'message delivered':'Observed outbound activity'}))
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify({generatedAt:new Date().toISOString(),storage:'durable-ledger',entries,nextCursor:null}))
    } else if (req.url === '/api/shifts') {
      res.setHeader('Content-Type', 'application/json');res.end(JSON.stringify({shifts:jobs.filter(job=>!paused.has(job.id))}))
    } else if (req.url.startsWith('/api/')) {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ ok: true, models: [], providers: [], templates: [] }))
    } else if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html')
      res.end('<html class="dui-pro-overhaul dui-cohesive-ui"><head><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/fixture.css"><style>body{background:#191e20;color:#e8eeeb}main{padding:24px}[data-search-section=false]{display:none}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>')
    } else if (req.url.startsWith('/assets/')) {
      res.end(readFileSync(path.join(process.cwd(), 'dist', req.url)))
    } else if (req.url.startsWith('/icons/')) {
      res.end(readFileSync(path.join(process.cwd(), 'public', req.url)))
    } else {
      const file = req.url === '/theme.css' ? path.join(assets, theme) : path.join(output, req.url === '/fixture.css' ? 'fixture.css' : 'fixture.js')
      res.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : 'text/javascript')
      res.end(readFileSync(file))
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const window = new BrowserWindow({ width: 1100, height: 900, show: false, webPreferences: { backgroundThrottling: false } })
  const js = script => window.webContents.executeJavaScript(script)
  const wait = (ms = 120) => new Promise(resolve => setTimeout(resolve, ms))
  const until = async (script) => {
    for (let i = 0; i < 60; i++) { if (await js(script)) return; await wait(50) }
    throw new Error(`Timed out waiting for ${script}`)
  }
  const errors = []
  window.webContents.on('console-message', event => { if (/error|unique.*key/i.test(event.message) && !event.message.startsWith('Electron Security Warning')) errors.push(event.message) })
  const click = async selector => { await js(`document.querySelector(${JSON.stringify(selector)}).click()`); await wait() }
  const screenshot = async name => {
    window.showInactive()
    window.webContents.invalidate()
    await wait(200)
    writeFileSync(path.join(output, name), (await window.webContents.capturePage()).toPNG())
    window.hide()
  }
  try {
    await window.loadURL(`http://127.0.0.1:${server.address().port}`)
    await wait()
    await js("window.search('billing')")
    await until("!!document.querySelector('[data-settings-search-results] button')")
    assert.equal(await js("document.querySelector('[data-settings-search-results] button').textContent"), 'Account', 'A matching category is a result even without matching field metadata')
    assert.doesNotMatch(await js("document.querySelector('[data-settings-search-results]').textContent"), /No settings match/)
    await js("window.search('latency')")
    await until("document.querySelector('[data-settings-search-results]')?.textContent.includes('No settings match')")
    assert.match(await js("document.querySelector('[data-settings-search-results]').textContent"), /No settings match/)
    await js('window.addAsyncField()')
    await until("!!document.querySelector('[data-settings-search-results] button')")
    assert.match(await js("document.querySelector('[data-settings-search-results] button').textContent"), /Response latency/)
    await click('[data-settings-search-results] button')
    assert.equal(await js("document.activeElement.getAttribute('aria-label')"), 'Response latency')
    await js("window.search('')")
    await wait()
    assert.equal(await js("document.querySelectorAll('[data-search-section=false]').length"), 0, 'Clearing search restores every normal section')
    assert.equal(await js("!!document.querySelector('[data-settings-search-results]')"), false, 'Clearing search removes its results')
    await js('window.showHistory(true)')
    await wait(60)
    await js('window.showHistory(false)')
    await wait(60)
    assert.match(await js("sessionStorage.getItem('automnia:chat-activity-history:v1') || ''"), /latest-work/, 'Switching away before the debounce expires still saves the newest tool history')
    await js('window.showHistory(true)')
    await wait(60)
    await js("window.dispatchEvent(new CustomEvent('automnia:console-clear-result',{detail:{ok:true}}))")
    await wait(700)
    assert.equal(await js("sessionStorage.getItem('automnia:chat-activity-history:v1')"), null, 'A pending save cannot undo a successful conversation clear')
    await js('window.showHistory(false)')
    await wait(60)
    assert.equal(await js("sessionStorage.getItem('automnia:chat-activity-history:v1')"), null, 'Clearing the conversation cannot be undone by unmounting its history')

    await js('window.openRecruit()')
    await wait(300)
    await click('.dui-recruit-primary')
    window.webContents.debugger.attach('1.3')
    await js("document.querySelector('input[placeholder=\"Nova Builder\"]').focus()")
    await window.webContents.debugger.sendCommand('Input.insertText', { text: 'Draft Keeper' })
    await wait()
    await js('window.roster(6)')
    await wait()
    assert.equal(await js("document.querySelector('input[placeholder=\"Nova Builder\"]').value"), 'Draft Keeper', 'A live party update preserves identity and wizard position')
    await click('.dui-recruit-advanced > summary')
    assert.equal(await js("document.querySelector('input[placeholder=\"nova-builder\"]').value"), 'draft-keeper')
    const detailChoice = await js("document.querySelector('.dui-recruit-personality-depth-scale button[aria-pressed=true]').textContent")
    assert.equal(detailChoice, 'Detailed')
    await screenshot('recruit-identity.png')
    await click('.dui-recruit-primary')
    assert.deepEqual(await js("(()=>{const c=document.querySelector('.dui-recruit-toggle input');return {disabled:c.disabled,checked:c.checked}})()"), { disabled: true, checked: false }, 'A full party cannot remain selected for automatic recruitment')
    await click('.dui-recruit-primary')
    await click('.dui-recruit-instructions > summary')
    await js("document.querySelector('.dui-recruit-code-input').focus()")
    await window.webContents.debugger.sendCommand('Input.insertText', { text: '\nDraft must survive roster changes.\n' })
    await js('window.roster(5)')
    await wait()
    assert.match(await js("document.querySelector('.dui-recruit-code-input').value"), /Draft must survive roster changes/)
    await js('window.roster(6)')
    await wait()
    await click('.dui-recruit-primary')
    assert.equal(await js('window.createdAgents.length'), 1)
    assert.equal(await js('window.createdAgents[0].addToParty'), false)
    await click('[aria-label="Close recruit agent"]')
    await js('window.openRecruit()')
    await wait(1100)
    assert.equal(await js("!!document.querySelector('[data-dui-modal=\"recruit-agent\"]')"), true, 'The previous recruit success timer cannot close a newly opened draft')
    assert.equal(await js('window.closeCount'), 1)
    await click('.dui-recruit-primary')
    window.setSize(390, 844)
    await wait()
    assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true)
    await screenshot('recruit-mobile.png')
    await click('[aria-label="Close recruit agent"]')
    window.setSize(1100,900)
    await js('window.showMonitor()')
    await until("document.querySelectorAll('[data-cron-job]').length===3")
    assert.match(await js("document.querySelector('.gw-traffic').textContent"), /13 events/, 'Internal traffic does not inflate the public feed count')
    assert.equal(await js("document.querySelectorAll('.gw-event__status')[2].textContent"), 'Sent', 'Observed traffic does not claim a delivery receipt')
    assert.deepEqual(await js("[...document.querySelectorAll('.gw-event__status')].slice(0,3).map(node=>node.textContent)"), ['Failed','Delivered','Sent'], 'Send failures, explicit receipts, and observed sends have distinct outcomes')
    await click('.gw-heading-actions .gw-text-button')
    await click('[aria-label="Pause 3 scheduled runs"]')
    await until("document.querySelectorAll('[data-cron-job]').length===1")
    assert.match(await js("document.querySelector('.dy-gateway-panel').textContent"), /Paused 2 scheduled runs/)
    assert.match(await js("document.querySelector('.dy-gateway-panel [role=alert]').textContent"), /1 scheduled run could not be paused.*Fixture job 1/)
    assert.ok(await js('window.monitorRefreshes>0'))
    await screenshot('monitor-partial-success.png')
    assert.deepEqual(errors, [])
    console.log('PASS: settings category results, asynchronous indexing, focused matches, search reset, Recruit draft preservation, party capacity, personality selection, explicit success acknowledgement, Monitor partial successes and traffic counts, desktop/mobile rendering.')
  } catch (error) {
    console.error('Renderer messages:', errors)
    throw error
  } finally { window.destroy(); server.close(); app.quit() }
}

writeFileSync(path.join(output, 'main.cjs'), `(${run.toString()})().catch(error=>{console.error(error);require('electron').app.exit(1)})`)
const env = { ...process.env, AUTOMNIA_REFINEMENT_OUTPUT: output }
delete env.ELECTRON_RUN_AS_NODE
const result = spawnSync(require('electron'), [path.join(output, 'main.cjs')], { cwd: process.cwd(), stdio: 'inherit', env, windowsHide: true })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
