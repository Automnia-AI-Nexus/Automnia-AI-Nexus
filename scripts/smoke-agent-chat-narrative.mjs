import { build } from 'esbuild'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const root = process.cwd()
const output = process.env.AUTOMNIA_NARRATIVE_OUTPUT || mkdtempSync(path.join(tmpdir(), 'automnia-narrative-'))
mkdirSync(output, { recursive: true })
const require = createRequire(import.meta.url)
await build({
  stdin: { contents: `
    import React, { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { AgentConversationWork } from './src/components/monitor/AgentConversationWork';
    import { GatewayNarrativeStream } from './server/services/gateway/gatewayNarrativeStream';
    import { upsertAgentNarrative } from './src/store/agentNarrative';
    import { clearChatActivity } from './src/store/chatActivityHistory';
    import { ResponseMarkdown } from './src/components/monitor/ResponseMarkdown';
    const projection = new GatewayNarrativeStream(text => text);
    function Fixture() {
      const [events, setEvents] = useState([]);
      const [streaming, setStreaming] = useState(true);
      const [restored, setRestored] = useState(false);
      window.narrate = (stream, data) => {
        const frame = projection.consume(stream, data);
        if (frame) setEvents(events => upsertAgentNarrative(events, frame.event, {...frame.data,runId:'fixture'}, () => crypto.randomUUID(), new Date().toISOString()));
      };
      window.tool = (type,toolId,command,output) => {
        if (type.endsWith('started')) projection.boundary();
        setEvents(events => [...events,{id:crypto.randomUUID(),type,label:'Command activity',timestamp:new Date().toISOString(),rawSource:'fixture',surface:'chat',severity:'info',collapsed:true,dedupeKey:crypto.randomUUID(),payload:{toolId,toolName:'exec',command,toolOutput:output}}]);
      };
      window.finish = () => setStreaming(false);
      window.restore = () => setRestored(true);
      window.clear = () => { clearChatActivity(); setEvents([]); };
      return <main id="narrative-fixture"><p className="fixture-caption">AGENT CHAT · STREAM PREVIEW</p><article className="dy-command-message">
        <div className="fixture-identity"><span className="fixture-avatar">A</span><div><strong>Atlas</strong><small>Agent progress</small></div></div>
        <AgentConversationWork key={restored?'restored':'live'} responseId="narrative-fixture" agentId="atlas" events={restored?[]:events} progressLines={[]} streaming={streaming} writing={false} agentName="Atlas" elapsed={12500}/>
        {!streaming && <div className="fixture-final"><ResponseMarkdown text="The configuration is valid. I checked the startup logs and found the next step."/></div>}
      </article></main>;
    }
    createRoot(document.getElementById('root')).render(<Fixture/>);
  `, resolveDir: root, loader: 'tsx' },
  bundle: true, outfile: path.join(output, 'fixture.js'), format: 'iife', jsx: 'automatic', define: { 'import.meta.env': '{}' },
})

async function run() {
  const { app, BrowserWindow } = require('electron')
  const { createServer } = require('node:http')
  const { readFileSync, readdirSync, writeFileSync } = require('node:fs')
  const assert = require('node:assert/strict')
  const path = require('node:path')
  const output = process.env.AUTOMNIA_NARRATIVE_OUTPUT
  app.setPath('userData', path.join(output, 'profile'))
  await app.whenReady()
  const assets = path.join(process.cwd(), 'dist/assets')
  const theme = readdirSync(assets).find(name => /^index-.*\.css$/.test(name))
  const server = createServer((req, res) => {
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html')
      res.end(`<html class="dui-pro-overhaul dui-cohesive-ui"><head><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data:"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/fixture.css"><style>
        html,body{height:auto!important;overflow:auto!important;background:#252829!important}body{display:block!important;margin:0;padding:30px;color:#eef0ed}#root{display:block!important;min-height:100vh}#narrative-fixture{position:relative!important;inset:auto!important;display:block!important;max-width:820px!important;width:100%!important;height:auto!important;overflow:visible!important;margin:0 auto!important;transform:none!important}#narrative-fixture .dy-command-message{display:block!important;width:100%!important;max-width:none!important;overflow:visible!important;border:0!important;padding:0!important;background:transparent!important}.fixture-caption{font-size:10px;letter-spacing:.12em;color:#91a69f;margin-bottom:28px}.fixture-identity{display:flex;align-items:center;gap:12px;margin-bottom:18px}.fixture-identity small{display:block;margin-top:3px;color:#9ba5a0;font-size:11px}.fixture-avatar{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;background:#82b7a91c;color:#98cbbd}.fixture-final{margin-top:18px;border-top:1px solid #ffffff12;padding-top:12px}.dy-conversation-work{font-size:14px}
      </style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`)
    } else if (/^\/assets\/[\w.-]+\.woff2$/.test(req.url)) {
      res.setHeader('Content-Type', 'font/woff2'); res.end(readFileSync(path.join(process.cwd(), 'dist', req.url)))
    } else {
      const file = req.url === '/theme.css' ? path.join(assets, theme) : path.join(output, req.url === '/fixture.css' ? 'fixture.css' : 'fixture.js')
      res.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : 'text/javascript'); res.end(readFileSync(file))
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const window = new BrowserWindow({ width: 1040, height: 920, show: false, webPreferences: { backgroundThrottling: false } })
  const js = script => window.webContents.executeJavaScript(script)
  const wait = (ms = 100) => new Promise(resolve => setTimeout(resolve, ms))
  const errors = []
  window.webContents.on('console-message', event => { if (/error|unique.*key/i.test(event.message) && !event.message.startsWith('Electron Security Warning')) errors.push(event.message) })
  const screenshot = async name => { await window.webContents.capturePage(); await wait(80); writeFileSync(path.join(output, name), (await window.webContents.capturePage()).toPNG()) }
  const click = async selector => { await js(`document.querySelector(${JSON.stringify(selector)}).click()`); await wait() }
  try {
    await window.loadURL(`http://127.0.0.1:${server.address().port}`)
    await wait()
    await js(`window.narrate('item',{kind:'preamble',itemId:'intro',progressText:'I’ll inspect the Gateway configuration first, then check the startup logs.'})`)
    await js(`window.narrate('thinking',${JSON.stringify({ itemId: 'reason-1', text: 'Compare the startup configuration with the latest failure.\n\n- Confirm the configured port.\n- Check the most recent startup log.' })})`)
    await js(`window.tool('command.started','command-1','Get-Content openclaw.json','')`)
    await wait(300)
    assert.deepEqual(await js("Array.from(document.querySelector('.dy-conversation-work__feed').children).map(e=>e.classList[0])"), ['dy-conversation-work__narration','dy-reasoning-summary','dy-conversation-tool'])
    assert.equal(await js("document.querySelector('.dy-reasoning-summary').open"), false)
    assert.equal(await js("document.querySelector('.dy-reasoning-summary__body')"), null, 'Collapsed summaries are not parsed or rendered')
    await screenshot('live-collapsed.png')
    await click('.dy-reasoning-summary__heading')
    assert.equal(await js("document.querySelectorAll('.dy-reasoning-summary__body li').length"), 2)
    await js(`window.narrate('thinking',${JSON.stringify({ itemId: 'reason-1', text: 'Compare the startup configuration with the latest failure.\n\n- Confirm the configured port.\n- Check the most recent startup log.\n\nThe configuration and runtime must refer to the same port.' })})`)
    await wait()
    assert.equal(await js("document.querySelector('.dy-reasoning-summary').open"), true, 'Streaming preserves disclosure state')
    await js(`window.tool('command.finished','command-1','Get-Content openclaw.json','Configuration loaded.');window.narrate('item',{kind:'preamble',itemId:'next',phase:'end',progressText:'The configuration is valid. I’ll inspect the latest startup failure next.'})`)
    await wait(200)
    await click('.dy-conversation-tool__summary')
    await click('.dy-work-step > summary')
    assert.match(await js("document.querySelector('.dy-work-step__content').textContent"), /Configuration loaded/)
    await screenshot('live-expanded.png')
    await js(`window.tool('command.started','pending','Get-Content gateway.log -Tail 30','');window.finish()`)
    await wait(700)
    assert.equal(await js("document.querySelectorAll('.dy-conversation-work__narration').length"), 2, 'Commentary remains directly in the completed conversation')
    assert.equal(await js("document.querySelector('.dy-reasoning-summary').dataset.active"), 'false')
    await click('.dy-conversation-tool:last-child > summary')
    assert.equal(await js("document.querySelector('.dy-conversation-tool:last-child .dy-work-step').dataset.status"), 'unconfirmed', 'Stopped work never becomes a claimed success')
    await js('window.restore()')
    await wait()
    assert.equal(await js("document.querySelectorAll('.dy-conversation-work__narration').length"), 2, 'Stored commentary restores in place')
    assert.equal(await js("document.querySelector('.dy-reasoning-summary').open"), false)
    window.webContents.debugger.attach('1.3')
    await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    await js("document.querySelector('.dy-reasoning-summary__heading').focus()")
    await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
    await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
    await wait()
    assert.equal(await js("document.querySelector('.dy-reasoning-summary').open"), true, 'Reasoning disclosure supports the keyboard')
    for (const width of [1040, 390]) {
      window.setSize(width, 920); await wait()
      assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true, 'Chat fits narrow screens')
      await screenshot(`completed-${width}.png`)
    }
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await wait()
    assert.equal(await js("document.querySelector('.dy-conversation-work').getAnimations({subtree:true}).filter(a=>a.playState==='running').length"), 0)
    assert.deepEqual(errors, [])
    console.log(`PASS: chronological narration, lazy reasoning disclosure, streaming updates, tool I/O, retained commentary, cancellation state, restored history, keyboard, desktop/mobile layout, reduced motion. Screenshots: ${output}`)
  } catch (error) {
    console.error('Renderer messages:', errors)
    throw error
  } finally { window.destroy(); server.close(); app.quit() }
}
writeFileSync(path.join(output, 'main.cjs'), `(${run.toString()})().catch(error=>{console.error(error);require('electron').app.exit(1)})`)
const env = { ...process.env, AUTOMNIA_NARRATIVE_OUTPUT: output }
delete env.ELECTRON_RUN_AS_NODE
const result = spawnSync(require('electron'), [path.join(output, 'main.cjs')], { cwd: root, stdio: 'inherit', env, windowsHide: true })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
