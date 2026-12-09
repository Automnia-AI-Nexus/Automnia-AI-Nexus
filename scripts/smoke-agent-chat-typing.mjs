import { build } from 'esbuild'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const root = process.cwd()
const output = process.env.AUTOMNIA_TYPING_OUTPUT || mkdtempSync(path.join(tmpdir(), 'automnia-chat-typing-'))
mkdirSync(output, { recursive: true })
const require = createRequire(import.meta.url)
await build({
  stdin: { contents: `
    import React, {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {AgentResponseActivityTimeline} from './src/components/monitor/AgentResponseActivityTimeline';
    import {StreamedResponseMarkdown} from './src/components/monitor/ResponseMarkdown';
    import './src/components/monitor/response-details.css';
    const events = [];
    const event = (id, type, payload, second) => ({id,type,payload,label:id,timestamp:new Date(Date.UTC(2026,11,8,16,30,second)).toISOString(),severity:'info',rawSource:'fixture',surface:'both',collapsed:false,dedupeKey:id});
    const workEvents = [
      event('command-start','command.started',{toolId:'command',command:'powershell -Command "Get-ChildItem -Path C:/Projects/Automnia -Recurse | Select-Object Name, LastWriteTime, Length"'},0),
      event('command-end','command.finished',{toolId:'command',output:'Completed successfully.'},11),
      event('command-pending','command.started',{toolId:'pending',command:'npm run verify --with-a-very-long-command-that-must-truncate-cleanly'},12),
      event('tool-start','tool.started',{toolId:'tool-a',toolName:'process'},14),
      event('tool-end','tool.finished',{toolId:'tool-a',output:'Done'},44),
      event('tool-active','tool.started',{toolId:'tool-b',toolName:'process'},45),
      event('tool-failed','tool.failed',{toolName:'process',output:'Could not complete'},46),
      event('file-finished','file.finished',{path:'src/components/monitor/a-very-long-file-name-for-narrow-layout-verification.tsx'},47),
    ];
    function Fixture() {
      const [streaming, setStreaming] = useState(true);
      const [progress, setProgress] = useState([]);
      const [text, setText] = useState('');
      const [alignment, setAlignment] = useState(false);
      window.setProgress = value => setProgress([value]);
      window.setReply = setText;
      window.finish = value => { setText(value); setStreaming(false) };
      window.restart = value => { setText(value); setStreaming(true) };
      window.showAlignment = () => setAlignment(true);
      return <main id="typing-fixture" className="dy-command-console fixture" data-chat-panel="true" data-chat-design="modern">
        <div className="fixture-header"><span>AGENT CHAT</span><h1>Workspace review</h1><p>Live response and activity</p></div>
        <article className="dy-command-message">
          <div className="fixture-agent"><div className="fixture-avatar">A</div><div><strong>Atlas</strong><small>Engineering assistant</small></div></div>
          {alignment ? <div id="alignment"><AgentResponseActivityTimeline events={workEvents} progressLines={[]} streaming={true} writing={false} agentName="Atlas" elapsed={12500}/></div> : <>
            <AgentResponseActivityTimeline events={events} progressLines={progress} streaming={streaming} writing={false} agentName="Atlas" elapsed={12500}/>
            <div className="dy-command-message-body"><StreamedResponseMarkdown text={text} streaming={streaming}/></div>
          </>}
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
  const { readFileSync, readdirSync, statSync, writeFileSync } = require('node:fs')
  const path = require('node:path')
  const assert = require('node:assert/strict')
  const output = process.env.AUTOMNIA_TYPING_OUTPUT
  app.setPath('userData', path.join(output, 'profile'))
  await app.whenReady()
  const dist = process.env.AUTOMNIA_TYPING_DIST || path.join(process.cwd(), 'dist')
  const assets = path.join(dist, 'assets')
  const newest = (pattern) => readdirSync(assets).filter((name) => pattern.test(name)).sort((a, b) => statSync(path.join(assets, b)).mtimeMs - statSync(path.join(assets, a)).mtimeMs)[0]
  const theme = newest(/^index-.*\.css$/)
  const agentTheme = newest(/^AgentResponseConsole-.*\.css$/)
  const sharedTheme = newest(/^Bookmarks-.*\.css$/)
  assert.ok(theme && agentTheme && sharedTheme, 'Built client styles exist; run the client build first')
  const server = createServer((req, res) => {
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.end(`<html class="dui-pro-overhaul dui-cohesive-ui"><head><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data:"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/shared.css"><link rel="stylesheet" href="/agent.css"><style>
        html,body{height:auto!important;overflow:auto!important;background:#202428!important}body{display:block!important;margin:0;padding:24px;color:#edf1ef}#root{position:relative!important;display:block!important;width:100%!important;max-width:none!important;min-height:100vh}#typing-fixture{position:relative!important;inset:auto!important;display:block!important;max-width:860px!important;width:100%!important;height:auto!important;max-height:none!important;overflow:visible!important;margin:0 auto!important;transform:none!important}#typing-fixture .dy-command-message{display:block!important;width:100%!important;max-width:none!important;overflow:visible!important;border:0!important;padding:0!important;background:transparent!important}.fixture-header{display:block!important;border-bottom:1px solid #ffffff14;padding-bottom:18px;margin-bottom:24px}.fixture-header span{color:#a4d4c5;font-size:11px;letter-spacing:.12em}.fixture-header h1{font-size:21px;margin:8px 0 4px}.fixture-header p{color:#a6b2ac;font-size:12px;margin:0}.fixture-agent{display:flex;gap:10px;align-items:center;margin-bottom:14px;font-size:14px}.fixture-avatar{width:32px;height:32px;border-radius:50%;background:#a4d4c51c;display:grid;place-items:center;color:#a4d4c5}.fixture-agent small{display:block;color:#a6b2ac;font-size:11px}#typing-fixture .dy-command-message-body{border:0!important;padding:0!important;background:transparent!important}
      </style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`)
      return
    }
    if (/^\/assets\/[\w.-]+\.woff2$/.test(req.url)) {
      res.setHeader('Content-Type', 'font/woff2')
      res.end(readFileSync(path.join(dist, req.url)))
      return
    }
    const file = req.url === '/theme.css' ? path.join(assets, theme) : req.url === '/shared.css' ? path.join(assets, sharedTheme) : req.url === '/agent.css' ? path.join(assets, agentTheme) : path.join(output, 'fixture.js')
    res.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : 'text/javascript')
    res.end(readFileSync(file))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const window = new BrowserWindow({ width: 1040, height: 760, show: false, webPreferences: { backgroundThrottling: false } })
  const js = (script) => window.webContents.executeJavaScript(script)
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const screenshot = async (name) => {
    // A hidden Chromium window can return its preceding compositor frame first.
    await window.webContents.capturePage()
    await wait(80)
    writeFileSync(path.join(output, name), (await window.webContents.capturePage()).toPNG())
  }
  const status = () => js("document.querySelector('.dy-work-timeline__current-text').textContent")
  const reply = () => js("document.querySelector('.dy-reply-markdown').textContent")
  const errors = []
  window.webContents.on('console-message', (event) => { if (/error|warning|unique.*key/i.test(event.message) && !event.message.startsWith('Electron Security Warning')) errors.push(event.message) })
  try {
    await window.loadURL(`http://127.0.0.1:${server.address().port}`)
    await wait(120)
    const initial = await status();
    assert.ok(initial.length > 0 && initial.length < 'Thinking'.length && 'Thinking'.startsWith(initial), 'Initial status types in');
    await wait(240)
    const sample = 'I am reviewing the changes carefully 👩🏽‍💻 and checking the important details before sharing the result with you.'
    await js(`window.setReply(${JSON.stringify(sample)}); window.setProgress('Reviewing the code carefully')`)
    await js("window.revealSnapshots = []; window.revealProbe = setInterval(() => window.revealSnapshots.push(document.querySelector('.dy-reply-markdown').textContent), 10)")
    await wait(110)
    const first = await reply()
    assert.ok(first.length > 0 && first.length < sample.length, 'First reply chunk appears progressively')
    await js("window.setProgress('Running the relevant checks')")
    await wait(110)
    await js("window.setProgress('Preparing the final response')")
    assert.equal(await status(), 'Thinking', 'Rapid activity updates do not flash through the label')
    await wait(200)
    const second = await reply()
    assert.ok(second.length > first.length && second.length < sample.length, 'The response continues to reveal between provider updates')
    assert.equal(second.includes('\ufffd'), false, 'No replacement character is introduced')
    await wait(380)
    const middle = await status()
    assert.ok(middle.length > 0 && middle.length < 'Preparing the final response'.length && 'Preparing the final response'.startsWith(middle), `Latest activity types in gradually: ${middle}`)
    assert.match(await js("document.querySelector('.dy-work-timeline__announcement').textContent"), /Preparing the final response/, 'Accessible status stays current while visual text is paced')
    await screenshot('typing-desktop.png')
    await wait(1100)
    assert.equal(await status(), 'Preparing the final response')
    assert.equal(await reply(), sample)
    const snapshots = await js('clearInterval(window.revealProbe); window.revealSnapshots')
    const boundaries = new Set(Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(sample), (part) => part.index))
    boundaries.add(sample.length)
    assert.ok(snapshots.some((value) => value.length > sample.indexOf('👩')), 'The probe covers the emoji while the reply streams')
    assert.ok(snapshots.every((value) => sample.startsWith(value) && boundaries.has(value.length)), 'The reveal never splits a grapheme cluster')

    const burst = sample + 'A'.repeat(900) + ' 👩🏽‍💻 end of burst'
    await js(`window.setReply(${JSON.stringify(burst)})`)
    await wait(120)
    const burstVisible = await reply()
    assert.ok(burstVisible.length >= burst.length - 200 && burstVisible.length < burst.length, 'Large bursts keep only a bounded tail hidden')
    const correction = 'An authoritative correction replaces the streamed response.'
    await js(`window.setReply(${JSON.stringify(correction)})`)
    await wait(60)
    assert.equal(await reply(), correction, 'A corrected response replaces the old text immediately')
    const final = 'Finished with **readable formatting** and [a safe link](https://example.com).'
    await js(`window.finish(${JSON.stringify(final)})`)
    await wait(30)
    assert.equal(await js("document.querySelector('.dy-reply-markdown strong').textContent"), 'readable formatting')
    assert.equal(await js("document.querySelector('.dy-reply-markdown a').href"), 'https://example.com/')
    assert.match(await reply(), /^Finished with readable formatting and a safe link\.$/, 'Completion renders the complete Markdown immediately')

    await js("document.documentElement.dataset.duiMotion='reduced'; window.restart('Reduced motion shows this response immediately.'); window.setProgress('Reduced motion shows this status immediately')")
    await wait(100)
    assert.equal(await reply(), 'Reduced motion shows this response immediately.')
    assert.equal(await status(), 'Reduced motion shows this status immediately')
    await js("delete document.documentElement.dataset.duiMotion")
    window.webContents.debugger.attach('1.3')
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await js("window.setReply('OS reduced motion is immediate.'); window.setProgress('OS reduced motion is immediate')")
    await wait(100)
    assert.equal(await reply(), 'OS reduced motion is immediate.')
    assert.equal(await status(), 'OS reduced motion is immediate')
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] })
    await wait(100)
    assert.equal(await status(), 'OS reduced motion is immediate', 'Returning to motion does not replay an old status')
    assert.equal(await reply(), 'OS reduced motion is immediate.', 'Returning to motion does not replay old reply text')
    await js("window.showAlignment()")
    await wait(100)
    await js("document.querySelector('#alignment .dy-work-timeline').open = true")
    await wait(300)
    assert.equal(await js("document.querySelector('#alignment .dy-work-timeline').open"), true, 'Activity history opens')
    const alignment = `(() => {
      const rows = [...document.querySelectorAll('#alignment .dy-work-step > summary')];
      const rect = (row, selector) => row.querySelector(selector)?.getBoundingClientRect();
      return rows.map(row => {
        const box = row.getBoundingClientRect(), identity = rect(row, '.dy-work-step__identity'), status = rect(row, '.dy-work-step__status'), time = rect(row, '.dy-work-step__time'), caret = rect(row, '.dy-work-timeline__chevron');
        return {left:box.left, right:box.right, identityRight:identity.right, statusLeft:status.left, statusRight:status.right, timeLeft:time?.left, timeRight:time?.right, caretLeft:caret.left, caretRight:caret.right};
      });
    })()`
    const checkRows = async (compact) => {
      const rows = await js(alignment)
      assert.ok(rows.length >= 6, 'Mixed activity states are present')
      const aligned = (values) => Math.max(...values) - Math.min(...values) < 1.5
      assert.ok(aligned(rows.map(row => row.caretLeft)), `Disclosure arrows share one column: ${JSON.stringify(rows)}`)
      assert.ok(aligned(rows.map(row => row.statusRight)), `Status labels share one column: ${JSON.stringify(rows)}`)
      assert.ok(aligned(rows.filter(row => row.timeRight != null).map(row => row.timeRight)), `Durations share one column: ${JSON.stringify(rows)}`)
      for (const row of rows) {
        assert.ok(row.caretRight <= row.right + 1 && row.statusLeft >= row.left - 1, 'Status and arrow stay inside the row')
        if (!compact) assert.ok(row.identityRight <= row.statusLeft + 1 && (row.timeLeft == null || row.statusRight <= row.timeLeft + 1), 'Long identities do not overlap status or duration')
      }
    }
    await screenshot('alignment-desktop.png')
    await checkRows(false)
    await js("document.querySelector('#alignment').style.maxWidth='320px'")
    await wait(200)
    await checkRows(true)
    await screenshot('alignment-narrow-panel.png')
    await js("document.querySelector('#alignment').style.maxWidth='200px'")
    await wait(150)
    await checkRows(true)
    await js("document.querySelector('#alignment').style.maxWidth=''")
    window.setSize(390, 760)
    await wait(150)
    await checkRows(true)
    assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true, 'No overflow at narrow width')
    await screenshot('alignment-mobile.png')
    assert.deepEqual(errors, [])
    console.log(`PASS: paced activity, progressive reply, bounded bursts, corrections, final Markdown, both reduced-motion settings, motion restoration, and aligned activity columns on desktop, mobile and a narrow panel. Screenshots: ${output}`)
  } finally { window.destroy(); server.close(); app.quit() }
}

writeFileSync(path.join(output, 'main.cjs'), `(${run.toString()})().catch(error => {console.error(error);require('electron').app.exit(1)})`)
const env = { ...process.env, AUTOMNIA_TYPING_OUTPUT: output }
delete env.ELECTRON_RUN_AS_NODE
const result = spawnSync(require('electron'), [path.join(output, 'main.cjs')], { cwd: root, stdio: 'inherit', env })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
