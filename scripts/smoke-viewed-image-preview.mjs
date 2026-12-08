import { build } from 'esbuild'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const root = process.cwd()
const output = process.env.AUTOMNIA_IMAGE_PREVIEW_OUTPUT || mkdtempSync(path.join(tmpdir(), 'automnia-image-preview-'))
mkdirSync(output, { recursive: true })
const require = createRequire(import.meta.url)
await build({stdin:{contents:`
  import React,{useState} from 'react';
  import {createRoot} from 'react-dom/client';
  import {WorkStep} from './src/components/monitor/AgentResponseActivityTimeline';
  const item={id:'view-1',label:'view_image',action:'Using view_image',target:'',description:'Viewed image',timestamp:'2026-12-08T15:00:00Z',input:JSON.stringify({path:'/fixture/screenshot.png'}),output:JSON.stringify({details:{images:[{image:'/fixture/screenshot.png'}]}}),command:'',finished:true,failed:false,outcome:'done',truncated:false};
  function Fixture(){const [open,setOpen]=useState(false);return <main id="image-fixture" className="dy-command-console" data-chat-panel="true"><h1>Agent Chat</h1><section className="dy-work-timeline--polished"><WorkStep item={item} kind="tools" streaming={false} open={open} onOpenChange={(_,next)=>setOpen(next)}/></section></main>};
  createRoot(document.getElementById('root')).render(<Fixture/>);
`,resolveDir:root,loader:'tsx'},bundle:true,outfile:path.join(output,'fixture.js'),format:'iife',jsx:'automatic'})

async function run() {
  const {app,BrowserWindow}=require('electron')
  const {createServer}=require('node:http')
  const {readFileSync,readdirSync,writeFileSync}=require('node:fs')
  const path=require('node:path')
  const assert=require('node:assert/strict')
  const output=process.env.AUTOMNIA_IMAGE_PREVIEW_OUTPUT
  app.setPath('userData',path.join(output,'profile'))
  await app.whenReady()
  const theme=readdirSync(path.join(process.cwd(),'dist/assets')).find(name=>/^index-.*\.css$/.test(name))
  const png=readFileSync(path.join(process.cwd(),'build/icon.png'))
  const server=createServer((req,res)=>{
    if(req.url==='/api/files/viewed-image'&&req.method==='POST') {res.setHeader('Content-Type','image/png');res.end(png);return}
    if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(`<html class="dui-pro-overhaul dui-cohesive-ui"><head><meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' blob:; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data:"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/fixture.css"><style>html,body{height:auto!important;overflow:auto!important;background:#171c1e!important;color:#e9efeb}body{display:block!important;margin:0;padding:30px}#root{position:relative!important;display:block!important;width:100%!important;min-height:100vh}#image-fixture{position:relative!important;inset:auto!important;display:block!important;width:100%!important;max-width:780px!important;height:auto!important;max-height:none!important;overflow:visible!important;margin:0 auto!important;padding:20px!important;transform:none!important}#image-fixture h1{font-size:20px;margin:0 0 25px}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`);return}
    const file=/^\/assets\/[\w.-]+\.woff2$/.test(req.url)?path.join(process.cwd(),'dist',req.url):req.url==='/theme.css'?path.join(process.cwd(),'dist/assets',theme):path.join(output,req.url==='/fixture.css'?'fixture.css':'fixture.js')
    res.setHeader('Content-Type',file.endsWith('.css')?'text/css':file.endsWith('.woff2')?'font/woff2':'text/javascript');res.end(readFileSync(file))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const win=new BrowserWindow({width:1020,height:760,show:false,webPreferences:{backgroundThrottling:false}})
  const js=s=>win.webContents.executeJavaScript(s)
  const wait=()=>new Promise(resolve=>setTimeout(resolve,180))
  try {
    await win.loadURL(`http://127.0.0.1:${server.address().port}`)
    for(let i=0;i<20 && !await js("document.querySelector('.dy-viewed-image__thumbnail img')?.complete");i++) await wait()
    assert.equal(await js("document.querySelectorAll('.dy-viewed-image__thumbnail').length"),1,'A viewed image has one thumbnail')
    assert.ok(await js("document.querySelector('.dy-viewed-image__thumbnail img').naturalWidth")>1,'Thumbnail has decoded image content')
    assert.equal(await js("document.querySelector('.dy-work-step').open"),false,'Preview is visible while tool details are closed')
    writeFileSync(path.join(output,'thumbnail.png'),(await win.webContents.capturePage()).toPNG())
    await js("document.querySelector('.dy-viewed-image__thumbnail').click()")
    await wait()
    assert.ok(await js("document.querySelector('[role=dialog] img').naturalWidth")>1,'Click opens a decoded image in a dialog')
    writeFileSync(path.join(output,'expanded.png'),(await win.webContents.capturePage()).toPNG())
    await js("document.querySelector('[aria-label=\"Close dialog\"]').click()")
    await wait()
    assert.equal(await js("document.querySelector('[role=dialog]')"),null,'Dialog closes')
    await js("document.querySelector('.dy-work-step summary').click()")
    await wait()
    assert.ok(await js("document.querySelector('.dy-work-step__content').textContent.includes('Output')"),'Tool details remain available')
    console.log(`PASS: image thumbnail, click to expand and close, and tool details. Screenshots: ${output}`)
  } finally {win.destroy();server.close();app.quit()}
}
writeFileSync(path.join(output,'main.cjs'),`(${run.toString()})().catch(error=>{console.error(error);require('electron').app.exit(1)})`)
const env={...process.env,AUTOMNIA_IMAGE_PREVIEW_OUTPUT:output}
delete env.ELECTRON_RUN_AS_NODE
const result=spawnSync(require('electron'),[path.join(output,'main.cjs')],{cwd:root,stdio:'inherit',env})
if(result.error) throw result.error
process.exitCode=result.status??1
