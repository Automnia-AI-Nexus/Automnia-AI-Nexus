import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const root = process.cwd()
const output = mkdtempSync(path.join(tmpdir(), 'automnia-code-changes-'))
const require = createRequire(import.meta.url)
await build({
  stdin: { contents: `
    import React, {useRef, useState} from 'react';
    import { createRoot } from 'react-dom/client';
    import { AgentResponseCodeChanges } from './src/components/monitor/AgentResponseCodeChanges';
    import { CopyResponseButton } from './src/components/monitor/CopyResponseButton';
    import { useDialogFocus } from './src/components/ui/Dialog';
    window.automniaDesktop = {copyText: async text => { if(window.failCopy) throw new Error('clipboard denied'); window.copiedText = text }};
    const events = Array.from({length: 8}, (_, i) => ({id:String(i), type:'file.writing', label:'Write', rawSource:'', timestamp:'', severity:'info', surface:'agent', collapsed:false, dedupeKey:String(i), payload:{toolInput:{path:'src/components/long-file-name-' + i + '.tsx'}}}));
    function Fixture() { const ref = useRef(null); const [closed, setClosed] = useState(false); useDialogFocus({open: !closed, rootRef:ref, panelRef:ref, onClose:() => setClosed(true)}); return <section ref={ref} data-dui-panel="command-console" data-closed={closed}><main className="dy-command-messages"><article className="dy-command-message"><AgentResponseCodeChanges events={events}/><CopyResponseButton text="Fixture response"/></article></main></section> }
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
  const output = process.env.AUTOMNIA_CODE_CHANGES_FIXTURE
  app.setPath('userData', path.join(output, 'profile'))
  await app.whenReady()
  const theme = readdirSync(path.join(process.cwd(), 'dist/assets')).find(name => /^index-.*\.css$/.test(name))
  const server = createServer((req, res) => {
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html')
      res.end('<html class="dui-pro-overhaul dui-cohesive-ui"><head><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/activity.css"></head><body style="background:#202326;margin:0;padding:24px"><div id="root"></div><script src="/fixture.js"></script></body></html>')
      return
    }
    const file = req.url === '/theme.css' ? path.join(process.cwd(), 'dist/assets', theme) : req.url === '/activity.css' ? path.join(process.cwd(), 'src/styles/automnia-theme/162-agent-response-activity.css') : path.join(output, 'fixture.js')
    res.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : 'text/javascript')
    res.end(readFileSync(file))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const window = new BrowserWindow({ width: 900, height: 700, show: false, webPreferences: { backgroundThrottling: false } })
  const js = script => window.webContents.executeJavaScript(script)
  const wait = () => new Promise(resolve => setTimeout(resolve, 150))
  try {
    await window.loadURL(`http://127.0.0.1:${server.address().port}`)
    await wait()
    window.webContents.debugger.attach('1.3')
    const copyRect = await js("(() => { const r=document.querySelector('.dy-response-copy').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2} })()")
    await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {type:'mouseMoved', x:copyRect.x, y:copyRect.y})
    await new Promise(resolve => setTimeout(resolve, 1200))
    assert.equal(await js("document.querySelector('.dy-response-tooltip')?.textContent"), 'Copy response')
    assert.equal(await js("!!document.querySelector('[data-dui-panel=command-console] .dy-response-tooltip')"), true)
    assert.equal(await js("(() => {const r=document.querySelector('.dy-response-tooltip').getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight})()"), true)
    assert.equal(await js("(() => {const t=document.querySelector('.dy-response-tooltip'), r=t.getBoundingClientRect(); return t.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()"), true)
    writeFileSync(path.join(output, 'copy-tooltip.png'), (await window.webContents.capturePage()).toPNG())
    await js("document.querySelector('.dy-response-copy').click()")
    await wait()
    assert.equal(await js('window.copiedText'), 'Fixture response')
    assert.equal(await js("document.querySelector('.dy-response-copy').getAttribute('aria-label')"), 'Response copied')
    assert.equal(await js("document.querySelector('.dy-response-tooltip')?.textContent"), 'Response copied')
    await js("window.failCopy = true; document.querySelector('.dy-response-copy').click()")
    await wait()
    assert.equal(await js("document.querySelector('.dy-response-copy').getAttribute('aria-label')"), 'Could not copy response')
    await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))")
    await wait()
    assert.equal(await js("document.querySelector('[data-dui-panel=command-console]').getAttribute('data-closed')"), 'false')
    assert.equal(await js("document.querySelector('.dy-response-copy').hasAttribute('data-popup-open')"), false)
    await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {type:'mouseMoved', x:1, y:1})
    await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true})); document.querySelector('.dy-response-copy').focus()")
    await wait()
    assert.equal(await js("document.querySelector('.dy-response-copy').hasAttribute('data-popup-open')"), true)
    window.setSize(390, 700)
    await wait()
    assert.equal(await js("(() => {const r=document.querySelector('.dy-response-tooltip').getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight})()"), true)
    writeFileSync(path.join(output, 'copy-tooltip-mobile.png'), (await window.webContents.capturePage()).toPNG())
    await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))")
    await wait()
    for (const width of [900, 390]) {
      window.setSize(width, 700)
      await wait()
      assert.equal(await js("document.querySelectorAll('.dy-code-changes__files li').length"), 3)
      assert.equal(await js("getComputedStyle(document.querySelector('.dy-code-changes')).backgroundColor"), 'rgba(0, 0, 0, 0)')
      window.webContents.focus()
      await js("document.querySelector('.dy-code-changes__toggle').focus()")
      assert.equal(await js("document.activeElement === document.querySelector('.dy-code-changes__toggle')"), true)
      await js("document.querySelector('.dy-code-changes__toggle').click()")
      await wait()
      assert.equal(await js("document.querySelector('.dy-code-changes__toggle').getAttribute('aria-expanded')"), 'true')
      assert.equal(await js("document.querySelectorAll('.dy-code-changes__files li').length"), 8)
      assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true)
      writeFileSync(path.join(output, `expanded-${width}.png`), (await window.webContents.capturePage()).toPNG())
      await js("document.querySelector('.dy-code-changes__toggle').click()")
      await wait()
      assert.equal(await js("document.querySelector('.dy-code-changes__toggle').getAttribute('aria-expanded')"), 'false')
      assert.equal(await js("document.querySelectorAll('.dy-code-changes__files li').length"), 3)
    }
    console.log(`Edited-file disclosure and copy tooltip: focus, activation, status feedback, transparency, file retention and desktop/mobile overflow passed. Screenshots: ${output}`)
  } finally { window.destroy(); server.close(); app.quit() }
}
writeFileSync(path.join(output, 'main.cjs'), `(${run.toString()})().catch(error => { console.error(error); require('electron').app.exit(1) })`)
const result = spawnSync(require('electron'), [path.join(output, 'main.cjs')], { cwd: root, stdio: 'inherit', env: { ...process.env, AUTOMNIA_CODE_CHANGES_FIXTURE: output } })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
