import { build } from 'esbuild'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const root = process.cwd()
const output = process.env.AUTOMNIA_CHAT_POLISH_OUTPUT || mkdtempSync(path.join(tmpdir(), 'automnia-chat-polish-'))
mkdirSync(output, { recursive: true })
const require = createRequire(import.meta.url)
await build({
  stdin: { contents: `
    import React, {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {AgentResponseActivityTimeline} from './src/components/monitor/AgentResponseActivityTimeline';
    import {ResponseMarkdown} from './src/components/monitor/ResponseMarkdown';
    window.automniaDesktop = {copyText: async text => {window.copiedText = text; if(window.failCopy) throw Error('Denied')}};
    const event = (id, type, payload = {}, label = id, seconds = 0) => ({id,type,payload,label,timestamp:new Date(Date.UTC(2026,11,8,16,30,seconds)).toISOString(),severity:'info',rawSource:'fixture',surface:'both',collapsed:false,dedupeKey:id});
    const events = [
      event('note', 'message.block', {}, 'I’m reviewing the implementation and checking the results as I go.'),
      event('read', 'file.finished', {toolName:'read',toolInput:{file_path:'src/components/monitor/AgentResponseConsole.tsx'},result:{lines:2800}}, 'Inspect chat layout',1),
      event('build', 'command.started', {toolId:'build',command:'npm run build:client -- --verify-responsive-layout-and-accessible-work-history'} ,'Verify the client',2),
      event('built','command.finished',{toolId:'build',output:'Production build completed successfully. '+ 'Verified responsive layout. '.repeat(24)},'Build passed',5),
      event('browser','browser.finished',{url:'https://example.com/design-system',toolName:'browser'},'Inspect layout',6),
      event('tests','tool.finished',{toolName:'test',result:{passed:21,failed:0}},'Check lifecycle coverage',7),
      event('failure','command.finished',{command:'npm run verify:configuration',exitCode:1,output:'Missing configuration file. Select a workspace to continue.'},'Configuration needs attention',8),
      event('skip','file.skipped',{path:'src/styles/legacy.css'},'Already up to date',9),
      event('cancel','tool.cancelled',{toolName:'preview'},'Preview cancelled',10),
      event('active-a','tool.started',{toolId:'active-a',toolName:'review'},'Reviewing keyboard behavior',11),
      event('active-b','tool.started',{toolId:'active-b',toolName:'inspect'},'Inspecting final spacing',12),
    ];
    function Fixture() {
      const [streaming,setStreaming] = useState(true); window.setStreaming = setStreaming;
      return <main id="polish-fixture" className="dy-command-console fixture-surface" data-chat-panel="true" data-chat-design="modern" style={{width:'100%',maxWidth:920,margin:'0 auto',padding:0,border:0,boxShadow:'none'}}>
        <div style={{padding:'8px 0 20px',borderBottom:'1px solid #ffffff14',marginBottom:20}}><span style={{color:'#a4d4c5',fontSize:12}}>AUTOMNIA</span><h1 style={{fontSize:20,margin:'8px 0 4px',fontWeight:550}}>Agent Chat</h1><p style={{color:'#a6b2ac',fontSize:12,margin:0}}>Work history · interaction and layout verification</p></div>
        <article className="dy-command-message" style={{padding:0,border:0,background:'transparent'}}>
          <div style={{display:'flex',gap:10,alignItems:'center',marginBottom:16}}><div style={{width:30,height:30,borderRadius:'50%',background:'#a4d4c51c',display:'grid',placeItems:'center',color:'#a4d4c5'}}>A</div><div><strong style={{fontSize:14}}>Atlas</strong><div style={{fontSize:11,color:'#a6b2ac'}}>Engineering · Workspace review</div></div></div>
          <AgentResponseActivityTimeline events={events} progressLines={[]} streaming={streaming} writing={false} agentName="Atlas" elapsed={12500}/>
          <div style={{marginTop:20}}><ResponseMarkdown text={'The chat layout is ready for review. Details stay grouped by task, with clear outcomes and readable tool output.'}/></div>
        </article>
      </main>;
    }
    createRoot(document.getElementById('root')).render(<Fixture/>);
  `, resolveDir: root, loader: 'tsx' },
  bundle: true, outfile: path.join(output, 'fixture.js'), format: 'iife', jsx: 'automatic',
})

async function run() {
  const { app, BrowserWindow } = require('electron')
  const { createServer } = require('node:http')
  const { readFileSync, readdirSync, writeFileSync } = require('node:fs')
  const path = require('node:path')
  const assert = require('node:assert/strict')
  const output = process.env.AUTOMNIA_CHAT_POLISH_OUTPUT
  app.setPath('userData', path.join(output, 'profile'))
  await app.whenReady()
  const theme = readdirSync(path.join(process.cwd(), 'dist/assets')).find((name) => /^index-.*\.css$/.test(name))
  const server = createServer((req, res) => {
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html')
      res.end('<html class="dui-pro-overhaul dui-cohesive-ui"><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\' \'unsafe-eval\'; style-src \'self\' \'unsafe-inline\'; font-src \'self\' data:"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/fixture.css"><style>html,body{height:auto!important;overflow:auto!important;background:#202428!important}#root{display:block!important;min-height:100vh}#polish-fixture{position:relative!important;inset:auto!important;display:block!important;width:100%!important;max-width:920px!important;height:auto!important;max-height:none!important;overflow:visible!important;margin:0 auto!important;transform:none!important}#polish-fixture .dy-command-message{display:block!important;width:100%!important;max-width:none!important;overflow:visible!important}</style></head><body style="background:#202428;color:#edf1ef;margin:0;padding:24px;min-height:100vh;display:block"><div id="root"></div><script src="/fixture.js"></script></body></html>')
      return
    }
    if (/^\/assets\/[\w.-]+\.woff2$/.test(req.url)) {
      res.setHeader('Content-Type', 'font/woff2')
      res.end(readFileSync(path.join(process.cwd(), 'dist', req.url)))
      return
    }
    const file = req.url === '/theme.css' ? path.join(process.cwd(), 'dist/assets', theme) : path.join(output, req.url === '/fixture.css' ? 'fixture.css' : 'fixture.js')
    res.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : 'text/javascript')
    res.end(readFileSync(file))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const window = new BrowserWindow({ width: 1040, height: 1000, show: false, webPreferences: { backgroundThrottling: false } })
  const js = (script) => window.webContents.executeJavaScript(script)
  const wait = () => new Promise((resolve) => setTimeout(resolve, 250))
  const click = async (selector) => { await js(`document.querySelector(${JSON.stringify(selector)}).click()`); await wait() }
  const screenshot = async (name) => writeFileSync(path.join(output, name), (await window.webContents.capturePage()).toPNG())
  const errors = []
  window.webContents.on('console-message', (event) => { if (/error|warning|unique.*key/i.test(event.message) && !event.message.startsWith('Electron Security Warning')) errors.push(event.message) })
  try {
    await window.loadURL(`http://127.0.0.1:${server.address().port}`)
    await wait()
    assert.equal(await js("document.querySelector('.dy-work-timeline').open"), false)
    assert.equal(await js("document.querySelectorAll('.dy-work-step').length"), 0, 'History is lazy until first inspection')
    await screenshot('chat-collapsed-desktop.png')
    await click('.dy-work-timeline__heading')
    assert.equal(await js("document.querySelectorAll('.dy-work-step').length"), 9)
    assert.equal(await js("document.querySelector('.dy-work-timeline__active').textContent"), '2 active')
    assert.equal(await js("document.querySelector('[data-status=cancelled] .dy-work-step__status').textContent"), 'Cancelled')
    await screenshot('chat-history-desktop.png')

    await click('.dy-work-timeline__toolbar button[aria-pressed]')
    assert.equal(await js("document.querySelectorAll('.dy-work-step').length"), 1)
    assert.equal(await js("document.querySelector('.dy-work-step').dataset.status"), 'failed')
    await screenshot('chat-history-failures.png')
    await click('.dy-work-timeline__toolbar button[aria-pressed]')
    window.webContents.debugger.attach('1.3')
    await js("document.querySelector('input[type=search]').focus()")
    await window.webContents.debugger.sendCommand('Input.insertText', { text: 'missing configuration' })
    await wait()
    assert.equal(await js("document.querySelectorAll('.dy-work-step').length"), 1, 'Search includes tool output')
    await js("document.querySelector('input').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))")
    await wait()
    assert.equal(await js("document.querySelectorAll('.dy-work-step').length"), 9)

    await click('.dy-work-step > summary')
    await click('.dy-work-timeline__heading')
    await click('.dy-work-timeline__heading')
    assert.equal(await js("document.querySelector('.dy-work-step').open"), true, 'Reopening history retains nested disclosures')
    await click('.dy-work-timeline__toolbar button:not([aria-pressed])')
    assert.equal(await js("document.querySelectorAll('.dy-work-step[open]').length"), 9)
    await js("document.querySelector('[data-status=done] .dy-reply-wrap').click()")
    await wait()
    assert.equal(await js("getComputedStyle(document.querySelector('[data-status=done] .dy-reply-code pre')).whiteSpace"), 'pre-wrap')
    await click('[data-status=done] .dy-reply-copy-detail')
    assert.equal(await js("document.querySelector('[data-status=done] .dy-reply-copy-detail').dataset.feedback"), 'copied')
    assert.ok(await js('window.copiedText'))
    await js('window.failCopy = true')
    await click('[data-status=done] .dy-reply-copy-detail')
    assert.equal(await js("document.querySelector('[data-status=done] .dy-reply-copy-detail').dataset.feedback"), 'error')
    await click('.dy-work-timeline__toolbar button:not([aria-pressed])')
    assert.equal(await js("document.querySelectorAll('.dy-work-step[open]').length"), 0, 'Bulk collapse closes every step')
    await js("window.setStreaming(false)")
    await wait()
    assert.equal(await js("document.querySelectorAll('[data-status=running]').length"), 0, 'Unconfirmed work never masquerades as completed')
    assert.equal(await js("document.querySelectorAll('[data-status=unconfirmed]').length"), 2)

    for (const width of [1040, 390]) {
      window.setSize(width, 1000)
      await wait()
      assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true, 'No page overflow')
      assert.ok(await js("document.querySelector('.fixture-surface').getBoundingClientRect().width >= Math.min(900,innerWidth-50)"), 'Fixture uses the available chat width')
      const aligned = await js("Array.from(document.querySelectorAll('.dy-work-step > summary')).every(s => {const c=s.querySelector('.dy-work-timeline__chevron').getBoundingClientRect(),r=s.getBoundingClientRect();return c.right<=r.right+1 && c.left>=r.left})")
      assert.equal(aligned, true, 'All carets remain in the intended row')
      await js("document.querySelector('.dy-work-timeline__heading').focus()")
      await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
      assert.equal(await js("document.activeElement.type"), 'search', 'Keyboard enters the history controls')
      await screenshot(`chat-history-${width}.png`)
    }
    await js("window.setStreaming(true);document.documentElement.dataset.duiMotion='reduced'")
    await wait()
    const animations = "document.querySelector('.dy-work-timeline').getAnimations({subtree:true}).filter(a=>a.playState==='running').length"
    assert.equal(await js(animations), 0, 'App reduced motion disables all history animations')
    await js("delete document.documentElement.dataset.duiMotion")
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await wait()
    assert.equal(await js(animations), 0, 'OS reduced motion disables all history animations')
    assert.deepEqual(errors, [])
    console.log(`PASS: chronology, lazy disclosure, 9 retained steps, search, failed filter, bulk controls, disclosure retention, wrap, clipboard success/failure, terminal states, keyboard, desktop/mobile overflow, caret alignment and both reduced-motion preferences. Screenshots: ${output}`)
  } finally { window.destroy(); server.close(); app.quit() }
}
writeFileSync(path.join(output, 'main.cjs'), `(${run.toString()})().catch(error => {console.error(error);require('electron').app.exit(1)})`)
const env = { ...process.env, AUTOMNIA_CHAT_POLISH_OUTPUT: output }
delete env.ELECTRON_RUN_AS_NODE
const result = spawnSync(require('electron'), [path.join(output, 'main.cjs')], { cwd: root, stdio: 'inherit', env })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
