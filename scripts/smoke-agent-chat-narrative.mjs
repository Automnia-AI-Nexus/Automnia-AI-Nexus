import { build } from 'esbuild'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const root = process.cwd()
const output = process.env.AUTOMNIA_NARRATIVE_OUTPUT || mkdtempSync(path.join(tmpdir(), 'automnia-narrative-'))
mkdirSync(output, { recursive: true })
const report = 'The configuration is valid. I checked the startup logs.\n\n| Check | Result |\n| :--- | :--- |\n| **`exec` (Shell)** | Passed |\n| File cleanup | Confirmed |\n\n---\n\nThe workspace is ready.'
const require = createRequire(import.meta.url)
await build({
  stdin: { contents: `
    import React, { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { AgentConversationWork } from './src/components/monitor/AgentConversationWork';
    import { GatewayNarrativeStream } from './server/services/gateway/gatewayNarrativeStream';
    import { upsertAgentNarrative } from './src/store/agentNarrative';
    import { clearChatActivity } from './src/store/chatActivityHistory';
    import { StreamedResponseMarkdown } from './src/components/monitor/ResponseMarkdown';
    import { formatPublicProgress, withoutPublicProgress } from './src/utils/publicAgentProgress';
    import './src/components/monitor/response-details.css';
    const projection = new GatewayNarrativeStream(text => text);
    function Fixture() {
      const [events, setEvents] = useState([]);
      const [streaming, setStreaming] = useState(true);
      const [writing, setWriting] = useState(false);
      const [restored, setRestored] = useState(false);
      const [legacyPrefix, setLegacyPrefix] = useState(null);
      window.progressDebug = () => ({events:events.map(event=>event.label),formatted:events.map(event=>formatPublicProgress(event.label))});
      window.narrate = (stream, data) => {
        const frame = projection.consume(stream, data);
        if (frame) setEvents(events => upsertAgentNarrative(events, frame.event, {...frame.data,runId:'fixture'}, () => crypto.randomUUID(), new Date().toISOString()));
      };
      window.tool = (type,toolId,command,output) => {
        if (type.endsWith('started')) projection.boundary();
        setEvents(events => [...events,{id:crypto.randomUUID(),type,label:'Command activity',timestamp:new Date().toISOString(),rawSource:'fixture',surface:'chat',severity:'info',collapsed:true,dedupeKey:crypto.randomUUID(),payload:{toolId,toolName:'exec',command,toolInput:{command,cwd:'/workspace'},toolOutput:output}}]);
      };
      window.telemetry = () => setEvents(events => [...events,{id:crypto.randomUUID(),type:'agent.working',label:'Atlas is working in usage.',timestamp:new Date().toISOString(),rawSource:'fixture',surface:'chat',severity:'info',collapsed:true,dedupeKey:crypto.randomUUID(),payload:{stream:'usage'}}]);
      window.write = () => setWriting(true);
      window.finish = () => setStreaming(false);
      window.restore = () => setRestored(true);
      window.clear = () => { clearChatActivity(); setEvents([]); };
      window.loadLegacyReplay = () => {
        const prefix=['Checking unit test files.','Counting the test files under tests/.','Polling the test process.','Testing the remaining files.','Running the final smoke checks.'];
        setLegacyPrefix(prefix); setStreaming(false); setWriting(false); setRestored(false);
        let next=[];
        for(const [index,text] of prefix.slice(-2).entries()) {
          next=upsertAgentNarrative(next,'commentary',{runId:'legacy',itemId:'legacy-'+index,text,sequence:1},()=>crypto.randomUUID(),new Date().toISOString());
          next.push({id:'legacy-tool-'+index,type:'command.finished',label:'Command completed',timestamp:new Date().toISOString(),rawSource:'fixture',surface:'chat',severity:'info',dedupeKey:'legacy-tool-'+index,payload:{toolId:'legacy-tool-'+index,command:'npm run verify',output:'Passed',exitCode:0}});
        }
        setEvents(next);
      };
      const updates = events.filter(event => event.type === 'message.block').map(event => event.label);
      const answer = withoutPublicProgress([...(legacyPrefix || ['I will read notes.md to check the test context.', ...updates]), ${JSON.stringify(report)}].join('\\n\\n'), updates, {recoverMissingPrefix:true});
      return <main id="narrative-fixture" className="dy-command-console" data-chat-panel="true" data-chat-design="modern"><p className="fixture-caption">AGENT CHAT · STREAM PREVIEW</p><article className="dy-command-message">
        <div className="fixture-identity"><span className="fixture-avatar">A</span><div><strong>Atlas</strong><small>Agent progress</small></div></div>
        <AgentConversationWork key={restored?'restored':'live'} responseId="narrative-fixture" agentId="atlas" events={restored?[]:events} progressLines={[]} streaming={streaming} writing={writing} agentName="Atlas" elapsed={12500}/>
        {(writing || !streaming) && <div className="fixture-final dy-command-message-body"><StreamedResponseMarkdown text={answer} streaming={streaming && writing}/></div>}
      </article></main>;
    }
    createRoot(document.getElementById('root')).render(<Fixture/>);
  `, resolveDir: root, loader: 'tsx' },
  bundle: true, outfile: path.join(output, 'fixture.js'), format: 'iife', jsx: 'automatic', define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'fixture-url-assets', setup(build) {
    build.onResolve({ filter: /\?url$/ }, args => ({ path: args.path, namespace: 'fixture-url-assets' }));
    build.onLoad({ filter: /.*/, namespace: 'fixture-url-assets' }, () => ({ contents: 'export default "/assets/fixture-worker.mjs"', loader: 'js' }));
  } }],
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
  const assets = path.resolve(process.env.AUTOMNIA_UI_SMOKE_DIST_DIR || 'dist', 'assets')
  const theme = readdirSync(assets).find(name => /^index-.*\.css$/.test(name))
  const server = createServer((req, res) => {
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.end(`<html class="dui-pro-overhaul dui-cohesive-ui"><head><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data:"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/fixture.css"><style>
        html,body{height:auto!important;overflow:auto!important;background:#252829!important}body{display:block!important;margin:0;padding:30px;color:#eef0ed}#root{display:block!important;min-height:100vh}#narrative-fixture{position:relative!important;inset:auto!important;display:block!important;max-width:820px!important;width:100%!important;height:auto!important;overflow:visible!important;margin:0 auto!important;transform:none!important}#narrative-fixture .dy-command-message{display:block!important;width:100%!important;max-width:none!important;overflow:visible!important;border:0!important;padding:0!important;background:transparent!important}.fixture-caption{font-size:10px;letter-spacing:.12em;color:#91a69f;margin-bottom:28px}.fixture-identity{display:flex;align-items:center;gap:12px;margin-bottom:18px}.fixture-identity small{display:block;margin-top:3px;color:#9ba5a0;font-size:11px}.fixture-avatar{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;background:#82b7a91c;color:#98cbbd}.fixture-final{margin-top:18px;border-top:1px solid #ffffff12;padding-top:12px}.dy-conversation-work{font-size:14px}
      </style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`)
    } else if (/^\/assets\/[\w.-]+\.woff2$/.test(req.url)) {
      res.setHeader('Content-Type', 'font/woff2'); res.end(readFileSync(path.join(assets, '..', req.url)))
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
    await js(`window.narrate('item',{kind:'preamble',itemId:'intro',progressText:'I’ll inspect'})`)
    await wait(1400)
    await js("window.statusProbe=[]; window.statusProbeTimer=setInterval(()=>window.statusProbe.push(document.querySelector('.dy-work-timeline__current-text').textContent),10)")
    await js(`window.narrate('item',{kind:'preamble',itemId:'intro',progressText:'I’ll inspect the Gateway configuration for the startup issue.'})`)
    await wait(160)
    const growing = await js("document.querySelector('.dy-work-timeline__current-text').textContent")
    assert.ok(growing.startsWith('Inspecting') && growing.length < 'Inspecting the Gateway configuration for the startup issue.'.length, `A growing update keeps its visible prefix while typing: ${JSON.stringify(growing)} ${JSON.stringify(await js('window.progressDebug()'))}`)
    await js('window.telemetry()')
    await js(`window.narrate('thinking',${JSON.stringify({ itemId: 'reason-1', text: 'Compare the startup configuration with the latest failure.\n\n- Confirm the configured port.\n- Check the most recent startup log.' })})`)
    await js(`window.tool('command.started','command-1','Get-Content openclaw.json','')`)
    await wait(300)
    assert.match(await js("getComputedStyle(document.querySelector('.dy-work-timeline__current-text')).animationName"), /sweep|glow/);
    assert.equal(await js("document.querySelector('.dy-work-timeline').open"), false, 'Only the current progress update is visible by default');
    assert.equal(await js("document.querySelector('.dy-work-timeline__body')"), null, 'Earlier updates and tool history are lazy until requested');
    const liveTypography = await js("(()=>{const s=getComputedStyle(document.querySelector('.dy-work-timeline__current-text'));return {fontSize:s.fontSize,fontWeight:s.fontWeight,lineHeight:s.lineHeight}})()");
    await click('.dy-work-timeline__heading');
    assert.match(await js("getComputedStyle(document.querySelector('.dy-conversation-work__narration p')).animationName"), /sweep/);
    assert.equal(await js("document.querySelectorAll('.dy-conversation-work__narration').length"), 1);
    assert.equal(await js("document.querySelector('.dy-work-timeline').open"), true);
    assert.ok(await js("document.querySelector('.dy-work-timeline__body') !== null"), 'Progress and its tools are visible in order');
    await js("window.progressSlot = document.querySelector('.dy-conversation-work__narration'); true");
    await wait(1300);
    assert.equal(await js("document.querySelector('.dy-work-timeline__current').title"), 'Inspecting the Gateway configuration for the startup issue.');
    assert.equal(await js("document.querySelector('.dy-work-timeline__current-text').textContent"), 'Inspecting the Gateway configuration for the startup issue.');
    assert.equal(await js("document.querySelector('.dy-conversation-work__narration').textContent"), 'Inspecting the Gateway configuration for the startup issue.', 'Expanded progress matches the direct-action status');
    const statusSamples = await js('clearInterval(window.statusProbeTimer);window.statusProbe');
    assert.ok(statusSamples.every(text=>text.startsWith('Inspecting')), `Appending a status never retypes the existing prefix: ${JSON.stringify([...new Set(statusSamples)].slice(0,12))}`);
    await click('.dy-work-timeline__heading');
    assert.equal(await js("document.querySelector('.dy-work-timeline').open"), false);
    assert.doesNotMatch(await js("document.querySelector('.dy-work-timeline__heading').textContent"), /working in usage/);
    await screenshot('live-collapsed.png');
    await click('.dy-work-timeline__heading');
    assert.deepEqual(await js("[...document.querySelector('.dy-work-timeline__body').children].map(e=>e.classList[0])"), ['dy-work-timeline__commentary','dy-reasoning-summary','dy-work-group']);
    assert.equal(await js("document.querySelector('.dy-reasoning-summary').open"), false);
    assert.equal(await js("document.querySelector('.dy-reasoning-summary__body')"), null);
    await click('.dy-reasoning-summary__heading');
    assert.equal(await js("document.querySelectorAll('.dy-reasoning-summary__body li').length"), 2);
    await js(`window.narrate('thinking',${JSON.stringify({ itemId: 'reason-1', text: 'Compare the startup configuration with the latest failure.\n\n- Confirm the configured port.\n- Check the most recent startup log.\n\nThe configuration and runtime must refer to the same port.' })})`);
    await wait();
    assert.equal(await js("document.querySelector('.dy-reasoning-summary').open"), true, 'Streaming preserves disclosure state');
    await js(`window.tool('command.finished','command-1','Get-Content openclaw.json',{content:[{type:'text',text:'Configuration loaded.'}],details:{exitCode:0}});window.tool('command.failed','failed-fixture','npm test','A fixture check failed.');window.narrate('item',{kind:'preamble',itemId:'next',phase:'end',progressText:'The configuration is valid. I’ll inspect the latest startup failure next.'})`);
    await wait(200);
    assert.equal(await js("document.querySelector('.dy-conversation-work__narration') === window.progressSlot"), true, 'The next message updates the same DOM slot');
    assert.equal(await js("document.querySelectorAll('.dy-conversation-work__narration').length"), 2);
    assert.match(await js("window.progressSlot.textContent"), /configuration for the startup issue/);
    await wait(1400);
    assert.match(await js("[...document.querySelectorAll('.dy-conversation-work__narration')].at(-1).textContent"), /configuration is valid/);
    assert.equal(await js("document.querySelector('.dy-work-timeline__current-text').textContent"), 'The configuration is valid. I’ll inspect the latest startup failure next.');
    window.setSize(390,920); await wait();
    assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true, 'The full public status fits a narrow screen');
    assert.equal(await js("getComputedStyle(document.querySelector('.dy-work-timeline__current-text')).whiteSpace"), 'normal', 'The status wraps instead of being cut off');
    assert.ok(await js("(()=>{const text=document.querySelector('.dy-work-timeline__current').getBoundingClientRect(),metrics=document.querySelector('.dy-work-timeline__metrics').getBoundingClientRect();return metrics.top>=text.bottom-1})()"), 'Counts sit below a wrapped mobile status');
    assert.doesNotMatch(await js("document.querySelector('.dy-work-timeline__metrics').textContent"), /failed|issues?/i, 'The progress header has no failure wording or issue count');
    assert.equal(await js("document.querySelectorAll('.dy-work-timeline__failure').length"), 0);
    assert.equal(await js("document.querySelectorAll('.dy-work-step[data-status=failed]').length"), 1, 'The individual tool result retains its error state');
    const attention = '.dy-work-step[data-status=failed] .dy-work-step__status'
    assert.equal(await js(`document.querySelector('${attention}').textContent`), 'Attention')
    assert.equal(await js(`getComputedStyle(document.querySelector('${attention}')).color`), 'rgb(241, 209, 111)')
    await screenshot('live-status-mobile.png');
    window.setSize(1040,920); await wait();
    assert.deepEqual(await js("[...document.querySelector('.dy-work-timeline__body').children].map(e=>e.classList[0])"), ['dy-work-timeline__commentary','dy-reasoning-summary','dy-work-group','dy-work-timeline__commentary']);
    await click('.dy-work-step > summary');
    assert.match(await js("document.querySelector('.dy-work-step__content').textContent"), /Configuration loaded/);
    assert.doesNotMatch(await js("document.querySelector('.dy-work-step__content').textContent"), /Started |Duration /, 'Expanded steps do not restore the removed timing row');
    assert.equal(await js("[...document.querySelectorAll('.dy-reply-code__header')].every(e=>getComputedStyle(e).backgroundColor==='rgba(0, 0, 0, 0)')"), true, 'Input and output headers are transparent');
    assert.equal(await js("getComputedStyle(document.querySelector('.dy-work-step > summary')).backgroundColor"), 'rgba(0, 0, 0, 0)', 'Command title is transparent');
    assert.equal(await js("[...document.querySelectorAll('.dy-reply-code__label')].map(e=>e.textContent).join(',')"), 'Command,Input,Output');
    assert.equal(await js("[...document.querySelectorAll('.dy-reply-code')].find(e=>e.querySelector('.dy-reply-code__label')?.textContent==='Output').querySelector('pre').textContent"), 'Configuration loaded.');
    assert.ok(await js("document.querySelector('.dy-work-step__raw') !== null"), 'Raw metadata stays available');
    await screenshot('live-expanded.png');
    await js('window.write()');
    await wait(1700);
    assert.equal(await js("document.querySelector('.dy-work-timeline__current-text').textContent"), 'Writing response', 'Final answer streaming has its own status');
    assert.deepEqual(await js("(()=>{const s=getComputedStyle(document.querySelector('.fixture-final p'));return {fontSize:s.fontSize,fontWeight:s.fontWeight,lineHeight:s.lineHeight}})()"), liveTypography, 'Typed progress uses the same typography as the final answer');
    assert.doesNotMatch(await js("document.querySelector('.fixture-final').textContent"), /I will read notes|I’ll inspect|latest startup failure/, 'The final answer does not repeat the accumulated progress');
    assert.equal(await js("document.querySelectorAll('.dy-conversation-work__narration').length"), 2, 'Final text preserves public work history');
    await js(`window.tool('command.started','pending','Get-Content gateway.log -Tail 30','');window.finish()`);
    await wait(700);
    assert.equal(await js("document.querySelectorAll('.fixture-final th').length"), 2);
    assert.equal(await js("document.querySelectorAll('.fixture-final td').length"), 4);
    assert.equal(await js("document.querySelectorAll('.fixture-final hr').length"), 1);
    assert.equal(await js("getComputedStyle(document.querySelector('.fixture-final code')).backgroundColor"), 'rgba(0, 0, 0, 0)');
    assert.equal(await js("document.querySelector('.dy-work-timeline').open"), true, 'Completion preserves the user’s disclosure state');
    await screenshot('completed-collapsed.png');
    assert.equal(await js("document.querySelectorAll('.dy-work-timeline__commentary').length"), 2, 'Earlier updates remain in history');
    assert.equal(await js("document.querySelector('.dy-reasoning-summary').dataset.active"), 'false');
    assert.equal(await js("[...document.querySelectorAll('.dy-work-step')].at(-1).dataset.status"), 'unconfirmed', 'Stopped work never becomes a claimed success');
    assert.equal(await js("document.querySelector('.dy-work-step').open"), true, 'Inspected tool details stay open at completion');
    await js('window.restore()');
    await wait();
    assert.equal(await js("document.querySelector('.dy-work-timeline').open"), false, 'Restored responses keep the work history tucked away');
    assert.equal(await js("document.querySelectorAll('.dy-work-timeline__commentary').length"), 0, 'Restoration does not dump earlier progress into the chat');
    await click('.dy-work-timeline__heading');
    assert.equal(await js("document.querySelectorAll('.dy-work-timeline__commentary').length"), 2, 'Stored history survives restoration');
    assert.equal(await js("document.querySelector('.dy-reasoning-summary').open"), false);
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
    await js('window.loadLegacyReplay()'); await wait();
    assert.doesNotMatch(await js("document.querySelector('.fixture-final').textContent"),/Counting the test files|Checking unit test files|Polling the test process|Running the final smoke checks/,'A restored final answer excludes the old work transcript');
    const cleanFinal=await js("document.querySelector('.fixture-final').textContent");
    await click('.dy-work-timeline__heading');
    assert.equal(await js("document.querySelector('.dy-work-timeline').open"),true);
    assert.equal(await js("document.querySelectorAll('.dy-work-timeline__commentary').length"),2);
    assert.equal(await js("document.querySelector('.fixture-final').textContent"),cleanFinal,'Expanding history cannot reinsert progress into the final answer');
    window.setSize(1040,920); await wait(); await screenshot('legacy-expanded-final.png');
    assert.deepEqual(errors, [])
    console.log(`PASS: public status typing, growing snapshots, telemetry filtering, wrapped status, chronological progress and tools, lazy reasoning disclosure, final answer separation, stable disclosures, tool I/O, cancellation state, restored history, keyboard, desktop/mobile layout, reduced motion. Screenshots: ${output}`)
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
