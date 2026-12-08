import { build } from 'esbuild'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const root = process.cwd()
const output = process.env.AUTOMNIA_CHAT_REFERENCE_OUTPUT || mkdtempSync(path.join(tmpdir(), 'automnia-chat-reference-'))
mkdirSync(output, { recursive: true })
const require = createRequire(import.meta.url)
await build({
  stdin: { contents: `
    import React, {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {AgentConversationWork} from './src/components/monitor/AgentConversationWork';
    import {StreamedResponseMarkdown} from './src/components/monitor/ResponseMarkdown';
    import './src/components/monitor/response-details.css';
    const event = (id,type,payload={},label=id) => ({id,type,payload,label,timestamp:'2026-12-08T15:30:00Z',severity:'info',rawSource:'fixture',surface:'both',collapsed:false,dedupeKey:id});
    const initial = [
      event('intro','message.block',{},'I’m checking the layout and response flow, then I’ll verify the result.'),
      event('start','command.started',{toolId:'build',command:'npm run build:client'}),
      event('end','command.finished',{toolId:'build',output:'Build completed successfully. 🧑🏽‍💻'}),
      event('check','message.block',{},'The layout is ready. I’m checking keyboard navigation and history next.'),
      event('browser','browser.started',{toolId:'browser',url:'https://example.com/very-long-reference-page-to-test-truncation-and-responsive-layout'}),
    ];
    function Fixture() {
      const [events,setEvents] = useState(initial);
      const [streaming,setStreaming] = useState(true);
      const [projection,setProjection] = useState(0);
      window.finish = () => setStreaming(false);
      window.restart = () => setStreaming(true);
      window.restoreProjection = () => {setEvents([]);setProjection(previous=>previous+1)};
      window.completeBrowser = () => setEvents(previous => [...previous,event('browser-result','browser.finished',{toolId:'browser',result:{responsive:true}})]);
      window.showLongCommand = () => setEvents([...initial,event('long-command','command.started',{toolId:'long-command',command:'Get-ChildItem -Force | Select-Object Mode,Name; Get-ChildItem -Force -Directory | Select-Object FullName,LastWriteTime; Write-Output "finished checking the workspace"'})]);
      window.nextCommand = () => setEvents(previous => [...previous,event('long-result','command.finished',{toolId:'long-command'}),event('next-command','command.started',{toolId:'next-command',command:'Write-Output "A newer live command is running now"'}),event('finished-command','command.finished',{toolId:'finished-command',command:'Write-Output "completed later"'})]);
      window.resetEvents = () => setEvents(initial);
      window.failCommand = () => setEvents(previous => [...previous,event('failed','command.finished',{command:'npm run check:configuration',exitCode:1,output:'Missing workspace configuration.'})]);
      window.burst = () => setEvents(previous => [...previous,...Array.from({length:12},(_,i)=>event('note-'+i,'message.block',{},'Progress update '+i))]);
      return <main id="reference-fixture" className="dy-command-console" data-chat-panel="true" data-chat-design="modern">
        <header className="fixture-header"><span>AUTOMNIA</span><h1>Agent Chat</h1><p>Conversation and work history</p></header>
        <div className="fixture-user">Match the response flow and make the chat feel clean and professional.</div>
        <article className="dy-command-message">
          <div className="fixture-agent"><span>A</span><div><strong>Atlas</strong><small>Engineering assistant</small></div></div>
          <AgentConversationWork key={projection} responseId="reference-response" agentId="atlas" events={events} streaming={streaming} writing={false} progressLines={[]} agentName="Atlas" elapsed={24000}/>
          {!streaming && <StreamedResponseMarkdown streaming={false} text={'The changes are ready. Your conversation stays readable while the complete activity history is one click away.'}/>}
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
  const output = process.env.AUTOMNIA_CHAT_REFERENCE_OUTPUT
  app.setPath('userData', path.join(output, 'profile'))
  await app.whenReady()
  const theme = readdirSync(path.join(process.cwd(), 'dist/assets')).find(name => /^index-.*\.css$/.test(name))
  const server = createServer((req,res) => {
    if (req.url === '/') {
      res.setHeader('Content-Type','text/html')
      res.end(`<html class="dui-pro-overhaul dui-cohesive-ui"><head><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data:"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/fixture.css"><style>
        html,body{height:auto!important;overflow:auto!important;background:#191e20!important}body{display:block!important;margin:0;padding:32px;color:#edf1ef}#root{display:block!important;min-height:100vh}#reference-fixture{position:relative!important;inset:auto!important;display:block!important;width:100%!important;max-width:832px!important;height:auto!important;max-height:none!important;overflow:visible!important;margin:0 auto!important;transform:none!important;padding:0!important;border:0!important;background:transparent!important}#reference-fixture .dy-command-message{display:block!important;width:100%!important;max-width:none!important;overflow:visible!important;padding:0!important;border:0!important;background:transparent!important}.fixture-header{border-bottom:1px solid #ffffff14;padding-bottom:20px;margin-bottom:32px}.fixture-header>span{color:#a4d4c5;font-size:11px;letter-spacing:.12em}.fixture-header h1{font-size:22px;margin:8px 0 5px}.fixture-header p{font-size:12px;color:#9aa8a2;margin:0}.fixture-user{max-width:70%;margin:0 0 36px auto;border-radius:18px;padding:12px 16px;background:#2b3d38;font-size:14px;line-height:1.6}.fixture-agent{display:flex;gap:10px;align-items:center;margin-bottom:18px}.fixture-agent>span{display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:#a4d4c519;color:#b8d6ca}.fixture-agent strong{font-size:14px;font-weight:550}.fixture-agent small{display:block;color:#9aa8a2;font-size:11px}.dy-conversation-work{margin-bottom:20px}
      </style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`)
      return
    }
    const file = /^\/assets\/[\w.-]+\.woff2$/.test(req.url) ? path.join(process.cwd(),'dist',req.url)
      : req.url === '/theme.css' ? path.join(process.cwd(),'dist/assets',theme) : path.join(output,req.url === '/fixture.css' ? 'fixture.css' : 'fixture.js')
    res.setHeader('Content-Type',file.endsWith('.css') ? 'text/css' : file.endsWith('.woff2') ? 'font/woff2' : 'text/javascript')
    res.end(readFileSync(file))
  })
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const window = new BrowserWindow({width:1040,height:920,show:false,webPreferences:{backgroundThrottling:false}})
  const js = script => window.webContents.executeJavaScript(script)
  const wait = () => new Promise(resolve => setTimeout(resolve,220))
  const click = async selector => {await js(`document.querySelector(${JSON.stringify(selector)}).click()`);await wait()}
  const screenshot = async name => writeFileSync(path.join(output,name),(await window.webContents.capturePage()).toPNG())
  const errors = []
  window.webContents.on('console-message',event => {if (/error|warning|unique.*key/i.test(event.message) && !event.message.startsWith('Electron Security Warning')) errors.push(event.message)})
  try {
    await window.loadURL(`http://127.0.0.1:${server.address().port}`)
    await wait()
    await js('window.showLongCommand()')
    await new Promise(resolve => setTimeout(resolve,120))
    const activeCommand = ".dy-conversation-tool[data-kind=commands][data-active=true]"
    const early = await js(`document.querySelector('${activeCommand} .dy-conversation-tool__target').textContent`)
    assert.ok(early.length > 0 && early.length < 130, 'Active command types in progressively')
    assert.equal(await js("document.querySelector('.dy-conversation-work__feed').firstElementChild.dataset.kind"),'commands','The current command is at the top of the live feed')
    await new Promise(resolve => setTimeout(resolve,2700))
    window.setSize(390,920)
    await wait()
    const layout = await js(`(() => { const row=document.querySelector('${activeCommand}'); const code=row.querySelector('code'); const box=code.getBoundingClientRect(); return {text:code.textContent, width:code.clientWidth, scrollWidth:code.scrollWidth, height:box.height, lineHeight:parseFloat(getComputedStyle(code).lineHeight), label:row.querySelector('.dy-conversation-tool__label')?.textContent || '', icon:!!row.querySelector('svg'), caret:!!row.querySelector('.dy-conversation-tool__caret')}; })()`)
    assert.match(layout.text,/finished checking the workspace/)
    assert.ok(layout.scrollWidth <= layout.width + 1 && layout.height > layout.lineHeight * 1.5, 'Long commands wrap without clipping on narrow screens')
    assert.equal(layout.label,'')
    assert.ok(layout.icon && layout.caret, 'Command row shows a console icon and typing caret')
    await screenshot('command-mobile.png')
    await js('window.nextCommand()')
    await new Promise(resolve => setTimeout(resolve,120))
    const replacement = await js(`(() => {const row=document.querySelector('${activeCommand}');return {text:row.querySelector('code').textContent,title:row.querySelector('code').title,first:row.parentElement.firstElementChild===row};})()`)
    assert.match(replacement.title,/A newer live command/,'The active command wins over a later completed command')
    assert.ok(replacement.text.length < replacement.title.length && replacement.first,'The replacement starts typing at the top instead of appearing instantly')
    await js("document.documentElement.dataset.duiMotion='reduced'")
    await wait()
    assert.match(await js(`document.querySelector('${activeCommand} code').textContent`),/A newer live command is running now/,'Reduced motion reveals the entire command immediately')
    await js("delete document.documentElement.dataset.duiMotion")
    await wait()
    assert.match(await js(`document.querySelector('${activeCommand} code').textContent`),/A newer live command is running now/,'Re-enabling motion does not replay an already visible command')
    await new Promise(resolve => setTimeout(resolve,600))
    assert.match(await js(`document.querySelector('${activeCommand} code').textContent`),/A newer live command is running now/)
    await js('window.resetEvents()')
    window.setSize(1040,920)
    await wait()
    await js("document.documentElement.dataset.duiMotion='reduced'")
    await wait()
    assert.equal(await js("document.querySelector('.dy-work-timeline').open"),false)
    assert.equal(await js("document.querySelectorAll('.dy-work-step').length"),0,'Tool output stays lazy')
    assert.deepEqual(await js("[...document.querySelector('.dy-conversation-work__feed').children].map(e=>e.classList.contains('dy-conversation-work__narration')?'commentary':e.dataset.kind)"),['commentary','commands','commentary','browser'],'Live commentary and work retain their order')
    assert.equal(await js("document.querySelectorAll('.dy-conversation-work__narration [data-streaming=true]').length"),0,'Earlier commentary stops animating once tool work starts')
    assert.equal(await js("document.querySelector('.dy-conversation-tool[data-kind=commands] .dy-conversation-tool__label')"),null)
    assert.match(await js("document.querySelector('.dy-conversation-tool[data-kind=commands] .dy-conversation-tool__target').textContent"),/npm run build:client/)
    await click('.dy-conversation-tool__summary')
    await click('.dy-conversation-tool .dy-work-step > summary')
    assert.match(await js("document.querySelector('.dy-conversation-tool .dy-work-step__content').textContent"),/Build completed successfully/)
    await screenshot('live-details-desktop.png')
    await js('window.completeBrowser();window.failCommand()')
    await wait()
    assert.equal(await js("document.querySelector('.dy-conversation-tool[data-kind=browser]').dataset.active"),'false','Tool completion stops its working state')
    assert.match(await js("document.querySelector('.dy-conversation-tool__outcome[data-failed=true]').textContent"),/1 failed/)
    await screenshot('live-conversation-desktop.png')
    await js('window.finish()')
    await wait()
    assert.equal(await js("document.querySelector('.dy-conversation-work__feed')"),null,'The live feed settles into history on completion')
    assert.match(await js("document.querySelector('.dy-work-timeline__current-text').textContent"),/Worked for 24s/)
    await screenshot('completed-conversation-desktop.png')
    await click('.dy-work-timeline__heading')
    assert.equal(await js("document.querySelectorAll('.dy-work-timeline .dy-work-step').length"),3,'All tools remain in history after completion')
    assert.equal(await js("document.querySelectorAll('.dy-work-timeline__commentary').length"),2,'Narration remains in history')
    await screenshot('completed-history-desktop.png')
    window.setSize(390,920)
    await wait()
    assert.equal(await js('document.documentElement.scrollWidth<=innerWidth'),true,'Completed history fits narrow screens')
    await screenshot('completed-history-mobile.png')
    await js('window.restart();window.burst()')
    await wait()
    assert.equal(await js("document.querySelectorAll('.dy-conversation-work__narration').length"),5,'Live projection stays bounded during bursts')
    assert.equal(await js("document.querySelectorAll('.dy-work-timeline__commentary').length"),14,'Full history retains every commentary update')
    assert.equal(await js("document.querySelector('.dy-conversation-work').getAnimations({subtree:true}).filter(a=>a.playState==='running').length"),0,'App reduced motion stops feed and status animation')
    await js("delete document.documentElement.dataset.duiMotion")
    window.webContents.debugger.attach('1.3')
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
    await wait()
    assert.equal(await js("document.querySelector('.dy-conversation-work').getAnimations({subtree:true}).filter(a=>a.playState==='running').length"),0,'OS reduced motion stops feed and status animation')
    await js('window.finish()')
    await wait()
    await js('window.restoreProjection()')
    await wait()
    await click('.dy-work-timeline__heading')
    assert.equal(await js("document.querySelectorAll('.dy-work-timeline__commentary').length"),14,'A restored renderer projection recovers saved session activity')
    assert.equal(await js("document.querySelectorAll('.dy-work-timeline .dy-work-step').length"),3,'Recovered history includes prior tool lifecycles')
    assert.deepEqual(errors,[])
    console.log(`PASS: live chronology, lazy inline tool output, truthful running/failure states, completion, retained history, session recovery, bounded bursts, narrow layout and both reduced-motion settings. Screenshots: ${output}`)
  } finally {window.destroy();server.close();app.quit()}
}

writeFileSync(path.join(output,'main.cjs'),`(${run.toString()})().catch(error=>{console.error(error);require('electron').app.exit(1)})`)
const env = {...process.env,AUTOMNIA_CHAT_REFERENCE_OUTPUT:output}
delete env.ELECTRON_RUN_AS_NODE
const result = spawnSync(require('electron'),[path.join(output,'main.cjs')],{cwd:root,stdio:'inherit',env})
if(result.error) throw result.error
process.exitCode = result.status ?? 1
