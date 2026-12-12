import { build } from 'esbuild'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import path from 'node:path'

const require = createRequire(import.meta.url)
const output = process.env.AUTOMNIA_RECRUIT_OUTPUT || mkdtempSync(path.join(tmpdir(), 'automnia-recruit-guided-'))
mkdirSync(output, { recursive: true })
await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React, {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {RecruitAgentModal} from './src/components/recruit/RecruitAgentModal';
    import {LicenseContext} from './src/context/licenseContextValue';
    import {useNexusStore} from './src/store/nexusStore';
    import {makeSeedAgents} from './src/data/seeds';
    window.createdAgents=[];
    useNexusStore.setState({agents:[],activePartyIds:['a','b'],recruitAgent:async payload=>{
      window.createdAgents.push(payload);
      await new Promise(resolve=>setTimeout(resolve,80));
      if(window.partyFillsDuringRecruit) window.roster(6);
      useNexusStore.setState(state=>({activePartyIds:payload.addToParty&&state.activePartyIds.length<6?[...state.activePartyIds,payload.agentId]:state.activePartyIds}));
      return {agentId:payload.agentId,warnings:[]};
    }});
    window.roster=count=>useNexusStore.setState({activePartyIds:Array.from({length:count},(_,i)=>'agent-'+i)});
    window.addDuplicate=id=>useNexusStore.setState({agents:[{...makeSeedAgents()[0],id,name:'Existing agent'}]});
    function Fixture(){
      const [open,setOpen]=useState(true);
      window.openRecruit=()=>setOpen(true);
      return <LicenseContext.Provider value={{license:{active:true,tier:'pro',byokAllowed:true}}}>
        <main className="fixture-workspace"><span>AUTOMNIA</span><h1>Your team, ready for work.</h1><button onClick={()=>setOpen(true)}>Recruit agent</button></main>
        {open&&<RecruitAgentModal isOpen={open} onClose={()=>setOpen(false)}/>}
      </LicenseContext.Provider>;
    }
    createRoot(document.getElementById('root')).render(<Fixture/>);
  ` },
  bundle: true, outfile: path.join(output, 'fixture.js'), format: 'iife', jsx: 'automatic', define: { 'import.meta.env': '{}' },
})

async function run() {
  const { app, BrowserWindow } = require('electron')
  const { createServer } = require('node:http')
  const { readFileSync, writeFileSync } = require('node:fs')
  const assert = require('node:assert/strict')
  const path = require('node:path')
  const output = process.env.AUTOMNIA_RECRUIT_OUTPUT
  app.setPath('userData', path.join(output, 'profile'))
  await app.whenReady()
  const dist = path.resolve(process.env.AUTOMNIA_UI_SMOKE_DIST_DIR || 'dist')
  const assets = path.join(dist, 'assets')
  const theme = readFileSync(path.join(dist,'index.html'),'utf8').match(/href="\/assets\/(index-[^"]+\.css)"/)?.[1]
  assert.ok(theme, 'Missing production entry stylesheet')
  const swift = 'automnia-cloud/gemini-3.8-flash'
  const template = (id, name, division, role) => ({
    id, slug: id, name, division, divisionLabel: division, description: role, color: '#a8dcca', relativePath: id+'.md',
    defaults: { agentId:id, name, className:division, role, behaviorProfile:'researcher', level:22, tools:['read','web_search'], capabilities:{planning:true,research:true,memoryManagement:true} },
    documents: [{file:'IDENTITY.md',content:'# Identity\n\nPrepared specialist instructions.\n'}, {file:'SOUL.md',content:'# Soul\n\nBe accurate and clear.\n'}],
  })
  const templates = [
    template('research-analyst','Research analyst','Research','Find reliable sources, compare evidence, and turn complex information into clear recommendations.'),
    template('content-strategist','Content strategist','Marketing','Build evidence-based marketing plans, review campaign performance, write clear content briefs, and coordinate launches with the team. Explain recommendations and verify results.'),
    template('frontend-developer','Frontend developer','Engineering','Build accessible interfaces and verify changes with focused tests.'),
    template('quality-auditor','Quality auditor','Engineering','Review changes for correctness, security, and regressions.'),
    template('project-planner','Project planner','Planning','Break projects into clear tasks, track progress, and manage handoffs.'),
    template('support-specialist','Support specialist','Support','Investigate customer issues and write helpful, accurate replies.'),
  ]
  let forgeCount = 0
  const server = createServer((req, res) => {
    const json = payload => { res.setHeader('Content-Type','application/json');res.end(JSON.stringify(payload)) }
    if (req.url.startsWith('/api/party/recruit/templates/')) {
      const id=decodeURIComponent(req.url.split('/').at(-1));return json({ok:true,template:templates.find(t=>t.id===id)})
    }
    if (req.url.startsWith('/api/party/recruit/templates')) return json({ok:true,templates})
    if (req.url.startsWith('/api/models/available')) return json({models:[{id:swift,provider:'automnia-cloud',name:'Automnia Swift',alias:'Automnia Swift'},{id:'openai/gpt-6.2-sol',provider:'openai',name:'GPT 6.2 Sol',alias:'GPT 6.2 Sol'}]})
    if (req.url.startsWith('/api/auth/providers')) return json({providers:[{provider:'automnia-cloud',label:'Automnia',configured:true},{provider:'openai',label:'OpenAI',configured:false,envKeys:['OPENAI_API_KEY']}]})
    if (req.url === '/api/party/recruit/auto-markdown') {
      forgeCount++
      return json({ok:true,modelId:swift,personalityDepth:3,files:[{file:'SOUL.md',content:'# Soul\n\nPersonalized fixture instructions.\n'}]})
    }
    if (req.url.startsWith('/api/')) return json({ok:true})
    if (req.url === '/') {
      res.setHeader('Content-Type','text/html')
      return res.end('<html class="dui-pro-overhaul dui-cohesive-ui"><head><meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\' \'unsafe-eval\'; style-src \'self\' \'unsafe-inline\'; font-src \'self\' data:; img-src \'self\' data: blob:"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/fixture.css"><style>body{background:#171e20;color:#e8efeb}.fixture-workspace{padding:36px;font-family:sans-serif}.fixture-workspace span{color:#a8dcca;font-size:10px;letter-spacing:.15em}.fixture-workspace h1{font-size:24px;font-weight:500}</style></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>')
    }
    if (req.url.startsWith('/assets/')) return res.end(readFileSync(path.join(dist,req.url)))
    if (req.url.startsWith('/icons/')) return res.end(readFileSync(path.join(process.cwd(),'public',req.url)))
    const file = req.url === '/theme.css' ? path.join(assets,theme) : path.join(output,req.url === '/fixture.css' ? 'fixture.css' : 'fixture.js')
    res.setHeader('Content-Type',file.endsWith('.css')?'text/css':'text/javascript');res.end(readFileSync(file))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const win = new BrowserWindow({width:1240,height:960,show:false,webPreferences:{backgroundThrottling:false}})
  const js = code=>win.webContents.executeJavaScript(code)
  const wait = (ms=100)=>new Promise(resolve=>setTimeout(resolve,ms))
  const until = async code=>{for(let i=0;i<70;i++){if(await js(code))return;await wait(50)}throw new Error('Timed out: '+code)}
  const click = async selector=>{await js(`document.querySelector(${JSON.stringify(selector)}).click()`);await wait()}
  const fill = async(selector,text)=>{await js(`document.querySelector(${JSON.stringify(selector)}).focus();document.querySelector(${JSON.stringify(selector)}).select()`);await win.webContents.debugger.sendCommand('Input.insertText',{text});await wait()}
  const shot = async name=>{await win.webContents.capturePage();await wait(70);writeFileSync(path.join(output,name),(await win.webContents.capturePage()).toPNG())}
  const step = number=>until(`document.querySelector('.dui-recruit-step-window')?.dataset.step==='${number}'`)
  const errors=[]
  win.webContents.on('console-message',event=>{if(/error|unique.*key/i.test(event.message)&&!event.message.startsWith('Electron Security Warning'))errors.push(event.message)})
  try {
    await win.loadURL(`http://127.0.0.1:${server.address().port}`)
    win.webContents.debugger.attach('1.3')
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
    await until("document.querySelectorAll('[data-template-id]').length===6")
    assert.ok(await js("!!document.querySelector('[data-recruit-design=guided]')"))
    await wait(1000);await shot('01-templates-desktop.png')
    await click('[data-template-id="content-strategist"]')
    await until("document.querySelector('.dui-recruit-guide__identity strong > [aria-hidden=true]')?.textContent==='Content strategist'")
    await js("[...document.querySelectorAll('.dui-recruit-category-chips button')].find(e=>e.textContent.includes('Engineering')).click()")
    await wait()
    assert.equal(await js("document.querySelector('.dui-recruit-guide__identity strong > [aria-hidden=true]').textContent"),'Content strategist','Browsing categories keeps the chosen template')
    await click('.dui-recruit-template-card-blank')
    assert.equal(await js("document.querySelector('.dui-recruit-guide__identity strong').textContent"),'Your agent','Starting from scratch clears the previous persona')
    await click('.dui-recruit-primary');await step(2)
    await click('.dui-recruit-primary')
    await until("document.activeElement===document.querySelector('input[placeholder=\"Nova Builder\"]')")
    await fill('input[placeholder="Nova Builder"]','Nora Research')
    const purpose='Find reliable sources, compare competing claims, and write clear reports with citations. Explain uncertainty and help the team make informed decisions.'
    await fill('.dui-recruit-purpose textarea',purpose)
    await click('input[type=radio][value=auditor]')
    assert.equal(await js("document.querySelector('.dui-recruit-purpose textarea').value"),purpose,'Changing style preserves a custom purpose')
    await js('window.roster(6)');await wait()
    assert.equal(await js("document.querySelector('input[placeholder=\"Nova Builder\"]').value"),'Nora Research','Roster updates preserve the draft')
    await js("window.addDuplicate('nora-research')");await wait()
    await click('.dui-recruit-primary')
    await until("document.activeElement===document.querySelector('input[placeholder=\"nova-builder\"]')")
    await fill('input[placeholder="nova-builder"]','nora-research-2')
    assert.doesNotMatch(await js("document.querySelector('.dui-recruit-footer p').textContent"),/already in|Give your agent a name/,'Resolved errors clear immediately')
    await click('.dui-recruit-advanced > summary')
    await click('.dui-recruit-personality-depth-scale button:nth-child(4)')
    assert.ok(await js("(()=>{const e=document.querySelector('.dui-recruit-behaviors');return e.scrollHeight<=e.clientHeight+2})()"),'Working styles are not clipped by old tab styling')
    await wait(1000);await shot('02-profile-desktop.png')
    assert.ok(await js("(()=>{const e=document.querySelector('.dui-recruit-purpose textarea');return e.scrollHeight<=e.clientHeight+2})()"),'The full role is visible')
    await click('[aria-label="Close recruit agent"]')
    await js('window.openRecruit()');await step(2)
    assert.equal(await js("document.querySelector('input[placeholder=\"Nova Builder\"]').value"),'Nora Research','Reopening resumes the identity and step')
    await click('.dui-recruit-primary');await step(3)
    assert.equal(await js("document.querySelector('.dui-recruit-model-recommendation').getAttribute('aria-pressed')"),'true','Swift is selected by default')
    assert.deepEqual(await js("(()=>{const e=document.querySelector('.dui-recruit-toggle input');return {disabled:e.disabled,checked:e.checked}})()"),{disabled:true,checked:false},'A full party is reflected accurately')
    await wait(1000);await shot('03-tools-desktop.png')
    await click('.dui-recruit-policy-panel .dui-recruit-choice-trigger')
    await js("[...document.querySelectorAll('[role=option]')].find(e=>e.textContent.includes('Full access')).click()")
    await click('.dui-recruit-policy-panel .dui-recruit-advanced > summary')
    assert.equal(await js("[...document.querySelectorAll('.dui-recruit-policy-tools textarea')].every(e=>e.disabled)"),true,'Unapplied tool lists cannot be edited in full-access mode')
    await click('.dui-recruit-policy-panel .dui-recruit-choice-trigger')
    await js("[...document.querySelectorAll('[role=option]')].find(e=>e.textContent.includes('Ask for approval')).click()")
    await wait()
    assert.equal(await js("[...document.querySelectorAll('.dui-recruit-policy-tools textarea')].every(e=>!e.disabled)"),true)
    await fill('.dui-recruit-policy-tools label:last-child textarea','browser')
    await click('.dui-recruit-primary');await step(4)
    assert.equal(await js('window.createdAgents.length'),0,'Continue never creates an agent')
    assert.match(await js("document.querySelector('.dui-recruit-review-facts').textContent"),/Roster · party is full/)
    assert.equal(await js("document.querySelector('.dui-recruit-instructions').open"),false,'Editing instructions is optional')
    await shot('04-review-desktop.png')
    await click('.dui-recruit-review-strip .dui-recruit-edit-link');await step(2)
    await js("document.querySelector('.dui-recruit-step-rail button:nth-child(4)').click()");await step(4)
    await click('.dui-recruit-auto-button')
    await until("document.querySelector('.dui-recruit-code-input')?.value.includes('Personalized fixture instructions')")
    assert.equal(forgeCount,1)
    await fill('.dui-recruit-code-input','# Soul\n\nUser-edited instructions stay intact.\n')
    await js('window.roster(4)');await wait()
    assert.match(await js("document.querySelector('.dui-recruit-code-input').value"),/User-edited instructions/)
    await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
    await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
    assert.equal(await js("document.activeElement.getAttribute('role')"),'tab','Escape leaves the inline editor without closing recruitment')
    for(const width of [760,390]){
      win.setSize(width,880);await wait(150)
      assert.equal(await js('document.documentElement.scrollWidth<=innerWidth'),true,'Recruit fits narrower windows')
      assert.ok(await js("(()=>{const m=document.querySelector('[data-recruit-design]').getBoundingClientRect(),c=document.querySelector('.dui-recruit-wizard').getBoundingClientRect();return c.width>=m.width*.7})()"),'Narrow content uses the available width')
      assert.ok(await js("(()=>{const r=document.querySelector('.dui-recruit-footer').getBoundingClientRect();return r.bottom<=innerHeight+1&&r.left>=0})()"),'Footer stays visible')
      assert.ok(await js("(()=>{const h=document.querySelector('.dui-recruit-header').getBoundingClientRect(),r=document.querySelector('.dui-recruit-step-rail').getBoundingClientRect(),b=document.querySelector('.dui-recruit-body').getBoundingClientRect();return r.bottom<=h.bottom+1&&b.top>=h.bottom-1})()"),'Header and progress never overlap the form')
      await shot(`review-${width}.png`)
    }
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
    await js("document.documentElement.dataset.duiMotion='reduced';document.querySelector('.dui-recruit-step-rail button:nth-child(2)').click()")
    await step(2)
    await shot('02-profile-mobile.png')
    assert.deepEqual(await js("document.querySelector('[data-recruit-design]').getAnimations({subtree:true}).filter(a=>a.playState==='running').map(a=>({name:a.animationName,target:a.effect.target.className}))"),[])
    await js("document.querySelector('.dui-recruit-step-rail button:nth-child(4)').click()");await step(4)
    await js('window.partyFillsDuringRecruit=true')
    await click('.dui-recruit-primary')
    await until("!!document.querySelector('.dui-recruit-created')")
    assert.equal(await js('window.createdAgents.length'),1)
    assert.equal(await js('window.createdAgents[0].primaryModel'),swift)
    assert.equal(await js('window.createdAgents[0].commandAccess'),'ask')
    assert.deepEqual(await js('window.createdAgents[0].toolsPolicy.deny'),['browser'])
    assert.match(await js("document.querySelector('.dui-recruit-created > p').textContent"),/in the roster/,'Success reflects the actual placement when the party fills during creation')
    assert.match(await js("window.createdAgents[0].resourceFiles.find(f=>f.file==='SOUL.md').content"),/User-edited instructions/)
    await wait(1300)
    assert.ok(await js("!!document.querySelector('.dui-recruit-created')"),'Success remains visible until acknowledged')
    await shot('05-success-mobile.png')
    await click('.dui-recruit-primary')
    await js('window.openRecruit()');await step(1)
    assert.equal(await js("document.querySelector('.dui-recruit-guide__identity strong').textContent"),'Your agent','Successful recruitment clears the cached draft')
    assert.deepEqual(errors,[])
    console.log(`PASS: template browsing and reset, profile validation and focus, custom purpose preservation, live roster changes, draft resume, Swift default, party capacity, review edits, generated and edited files, one recruitment, persistent success, responsive layout, and reduced motion. Screenshots: ${output}`)
  } catch(error){console.error('Renderer messages:',errors);throw error}
  finally{win.destroy();server.close();app.quit()}
}

writeFileSync(path.join(output,'main.cjs'),`(${run.toString()})().catch(error=>{console.error(error);require('electron').app.exit(1)})`)
const env={...process.env,AUTOMNIA_RECRUIT_OUTPUT:output};delete env.ELECTRON_RUN_AS_NODE
const result=spawnSync(require('electron'),[path.join(output,'main.cjs')],{cwd:process.cwd(),stdio:'inherit',env,windowsHide:true})
if(result.error)throw result.error
process.exitCode=result.status??1
