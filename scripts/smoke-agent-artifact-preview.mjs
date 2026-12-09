import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const root = process.cwd()
const output = mkdtempSync(path.join(tmpdir(), 'automnia-artifact-preview-'))
const require = createRequire(import.meta.url)
await build({
  stdin: { contents: `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { ResponseMarkdown } from './src/components/monitor/ResponseMarkdown';
    window.automniaDesktop={openArtifact:async value=>{window.openedArtifact=value;return {ok:true}}};
    createRoot(document.getElementById('root')).render(<main className="dy-command-message"><ResponseMarkdown agentId="agent" text={'![Diagram](chart.png)\\n\\n[Report](report.pdf)\\n\\n[Source](src/app.ts:3:2)'}/></main>);
  `, resolveDir: root, loader: 'tsx' },
  bundle: true, outfile: path.join(output, 'fixture.js'), format: 'iife', jsx: 'automatic',
  plugins: [{ name: 'pdf-worker', setup(build) {
    build.onResolve({ filter: /pdf\.worker\.min\.mjs\?url$/ }, () => ({ path: 'pdf-worker-url', namespace: 'fixture' }))
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: 'export default "/pdf.worker.mjs"', loader: 'js' }))
  } }],
})

async function run() {
  const { app, BrowserWindow } = require('electron')
  const { createServer } = require('node:http')
  const { readFileSync } = require('node:fs')
  const path = require('node:path')
  const assert = require('node:assert/strict')
  const output = process.env.AUTOMNIA_ARTIFACT_PREVIEW_OUTPUT
  app.setPath('userData', path.join(output, 'profile'))
  await app.whenReady()
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 4 0 R >>',
    '<< /Length 34 >>\nstream\n0 0 1 rg 20 20 150 150 re f\nendstream',
  ]
  let pdf = '%PDF-1.4\n', offsets = [0]
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const xref = Buffer.byteLength(pdf)
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  const server = createServer((req, res) => {
    if (req.url.startsWith('/api/files/agent-artifact/')) {
      let body = ''
      req.on('data', chunk => { body += chunk })
      req.on('end', () => {
        const requested = JSON.parse(body).path
        if (req.url.endsWith('/resolve')) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ ok: true, data: { path: `/fixture/${requested}` } })); return }
        if (requested === 'chart.png') { res.setHeader('Content-Type', 'image/png'); res.end(readFileSync(path.join(process.cwd(), 'build/icon.png'))); return }
        if (requested === 'report.pdf') { res.setHeader('Content-Type', 'application/pdf'); res.end(pdf); return }
        if (requested === 'src/app.ts') { res.setHeader('Content-Type', 'text/plain'); res.end('const answer: number = 42'); return }
        res.statusCode = 404; res.end()
      })
      return
    }
    if (req.url === '/') { res.setHeader('Content-Type', 'text/html'); res.end('<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; img-src \'self\' blob:; script-src \'self\'; style-src \'self\' \'unsafe-inline\'; worker-src \'self\' blob:"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>'); return }
    const file = req.url === '/pdf.worker.mjs' ? path.join(process.cwd(), 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs') : path.join(output, req.url === '/fixture.css' ? 'fixture.css' : 'fixture.js')
    res.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : 'text/javascript')
    res.end(readFileSync(file))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const win = new BrowserWindow({ width: 960, height: 760, show: false, webPreferences: { backgroundThrottling: false } })
  const js = expression => win.webContents.executeJavaScript(expression)
  const until = async (expression, message) => {
    for (let i = 0; i < 80; i++) { if (await js(expression)) return; await new Promise(resolve => setTimeout(resolve, 150)) }
    throw new Error(message)
  }
  try {
    await win.loadURL(`http://127.0.0.1:${server.address().port}`)
    await until("document.querySelector('.dy-artifact-image img')?.naturalWidth > 1", 'Image did not decode')
    await js("document.querySelector('[aria-label=\"Preview image Diagram\"]').click()")
    await until("document.querySelector('[role=dialog] img')?.naturalWidth > 1", 'Image dialog did not open')
    await js("document.querySelector('[aria-label=\"Close dialog\"]').click()")
    await js("[...document.querySelectorAll('button')].find(el=>el.textContent==='Report').click()")
    await until("document.querySelector('.dy-artifact-pdf canvas')?.width > 300", 'PDF page did not render')
    assert.ok(await js("document.querySelector('.dy-artifact-pdf__controls').textContent.includes('Page 1 of 1')"))
    await until("(()=>{const c=document.querySelector('.dy-artifact-pdf canvas');const p=c.getContext('2d').getImageData(100,350,1,1).data;return p[2]>p[0]})()", 'PDF content was not painted')
    const pixel = await js("Array.from(document.querySelector('.dy-artifact-pdf canvas').getContext('2d').getImageData(100, 350, 1, 1).data)")
    assert.ok(pixel[2] > pixel[0], 'PDF content was painted to the canvas')
    await js("document.querySelector('[aria-label=\"Close dialog\"]').click()")
    await js("[...document.querySelectorAll('button')].find(el=>el.textContent==='Source').click()")
    await until("document.querySelector('.dy-artifact-preview__text .hljs-keyword')", 'Syntax highlighting did not load')
    await js("[...document.querySelectorAll('button')].find(el=>el.textContent==='Open in VS Code').click()")
    await until("window.openedArtifact?.path === '/fixture/src/app.ts'", 'VS Code handoff did not run')
    assert.deepEqual(await js('window.openedArtifact'), { path: '/fixture/src/app.ts', mode: 'editor', line: 3, column: 2 })
    console.log('PASS: inline image, PDF canvas, syntax colors, and VS Code handoff')
  } finally { win.destroy(); server.close(); app.quit() }
}

writeFileSync(path.join(output, 'main.cjs'), `(${run.toString()})().catch(error=>{console.error(error);require('electron').app.exit(1)})`)
const env = { ...process.env, AUTOMNIA_ARTIFACT_PREVIEW_OUTPUT: output }
delete env.ELECTRON_RUN_AS_NODE
const result = spawnSync(require('electron'), [path.join(output, 'main.cjs')], { cwd: root, stdio: 'inherit', env })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
