// AUTOMNIA_UI_CHAT_HISTORY=1 AUTOMNIA_UI_SMOKE_VIEWPORTS=desktop node scripts/smoke-ui-render.mjs
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')

exports.inspectChatHistory = async (window, { outputDir, viewport }) => {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const js = code => window.webContents.executeJavaScript(code)
  const until = async code => {
    for (let i = 0; i < 100; i++) {
      if (await js(code)) return
      await wait(100)
    }
    throw Error('Expected ' + code + ' in ' + (await js('document.body.innerText.slice(0,800)')))
  }
  const click = async selector => {
    const target = 'document.querySelector(' + JSON.stringify(selector) + ')'
    await until('!!' + target)
    await js(target + '.click()')
    await wait(250)
  }
  const capture = async name => {
    await wait(450)
    await window.webContents.capturePage()
    window.webContents.invalidate()
    await wait(450)
    fs.writeFileSync(path.join(outputDir, 'history-' + name + '.png'), (await window.webContents.capturePage()).toPNG())
  }
  const send = async text => {
    await js(`{
      const input = document.querySelector('.dy-command-textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(text)})
      input.dispatchEvent(new Event('input', { bubbles:true }))
    }`)
    await click('button[aria-label="Send message"]:enabled')
    await until('document.querySelector(".dy-command-messages").innerText.includes("Review complete.")')
  }
  const stats = () => js("fetch('/api/ui-smoke/agent-turn-stream-stats').then(r=>r.json())")
  window.webContents.setBackgroundThrottling(false)
  try {
    await click('#nexus-nav-chat')
    await click('.dy-chat-profile:not(.dy-chat-profile--party)')
    await send('Please review the launch budget')
    await click('.au-history-tools button')
    assert.equal(await js('document.querySelectorAll(".dy-chat-turn").length'), 0)
    await send('Draft a product announcement')
    await click('.au-history-rows button:nth-child(2)')
    await until('document.querySelector(".dy-command-messages").innerText.includes("launch budget")')
    assert.equal(await js('document.querySelectorAll(".dy-chat-turn").length'), 1)
    await send('Keep going')
    await until('document.querySelectorAll(".dy-chat-turn").length === 2')
    const { sessions } = await stats()
    assert.ok(sessions[0] && sessions[0] !== sessions[1] && sessions[0] === sessions[2])
    assert.match(await js("document.querySelector('.au-credit-ring').ariaLabel"), /1,000 credits left.*50%/)
    const point = await js("(() => { const r = document.querySelector('.au-credit-ring').getBoundingClientRect(); return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) } })()")
    window.webContents.sendInputEvent({ type: 'mouseMove', ...point })
    await until("document.querySelector('.au-credit-tip')?.innerText.includes('50% remaining')")
    await capture('credit')
    window.webContents.sendInputEvent({ type: 'mouseMove', x: 360, y: 350 })
    assert.equal(await js("getComputedStyle(document.querySelector('.au-history-face')).borderRadius"), '50%')
    await js(`{
      const ids = [...document.querySelectorAll('#agent-chat-target-picker option')].slice(1).map(o => o.value)
      if (ids.length < 3) throw Error('Need three agents')
      localStorage.setItem('automnia:team-presets:v1',JSON.stringify([{ id:'launch', name:'Launch team', agentIds:ids.slice(1,3) }]))
    }`)
    await click('.au-team-button')
    for (let i = 0; i < 2; i++) {
      await js(`{
        const add = document.querySelector('[aria-label="Add teammate"]')
        add.selectedIndex = 1
        add.dispatchEvent(new Event('change', { bubbles:true }))
      }`)
      await wait(250)
    }
    assert.equal(await js("document.querySelectorAll('.au-team-order li').length"), 3)
    await click('.au-team-schedule')
    await js(`{
      const select = document.querySelector('[aria-label="Scheduled team"]')
      select.value = 'launch'
      select.dispatchEvent(new Event('change', { bubbles:true }))
      const input = document.querySelector('.au-team-body textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input,'Prepare release notes')
      input.dispatchEvent(new Event('input', { bubbles:true }))
    }`)
    await capture('schedule')
    assert.equal(await js("document.querySelectorAll('.au-team-order li').length"), 2)
    await click('.au-team-submit button:enabled')
    await until("fetch('/api/ui-smoke/agent-turn-stream-stats').then(r=>r.json()).then(s=>!!s.scheduled)")
    assert.deepEqual((await stats()).scheduled, await js("JSON.parse(localStorage.getItem('automnia:team-presets:v1'))[0].agentIds"))
    await click('.au-team-button')
    await send('Compare three launch strategies')
    await until("document.querySelectorAll('.au-history-group').length === 2")
    await capture('library')
    await window.loadURL(window.webContents.getURL())
    await wait(1300)
    if (await js('!!document.querySelector("input[type=email]")')) {
      await js(`{
        for (const [type,value] of [['email','ui-smoke@example.com'],['password','fixture-password-only']]) {
          const input = document.querySelector('input[type='+type+']')
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input,value)
          input.dispatchEvent(new Event('input',{bubbles:true}))
        }
      }`)
      await wait(150)
      await js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Sign in').click()")
    }
    await click('#nexus-nav-chat')
    await until('document.querySelectorAll(".au-history-group").length === 2')
    await click('.au-history-rows button')
    await until('document.querySelectorAll(".dy-chat-turn").length === 2')
    await until("document.querySelector('.au-history-rows [aria-current]')?.innerText.includes('launch budget')")
    assert.equal(await js("document.querySelector('.au-history-rows button').innerText.trim()"), 'Review the launch budget')
    await capture('restored')
    window.setContentSize(390, 844)
    await wait(400)
    await click('.au-history-toggle')
    await capture('mobile')
    assert.ok(await js("document.querySelector('.au-history aside').getBoundingClientRect().width > 200"))
    window.setContentSize(1440, 950)
    await wait(400)
    await click('.dy-command-console__clear')
    await js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Clear all conversations').click()")
    await until('!document.querySelector(".au-history-rows button")')
    await until(`(async () => {
      const [{ name }] = (await indexedDB.databases()).filter(db => db.name.startsWith('automnia-chats:'))
      return new Promise(resolve => {
        const request = indexedDB.open(name)
        request.onsuccess = () => {
          const db = request.result
          const count = db.transaction('messages').objectStore('messages').count()
          count.onsuccess = () => { db.close(); resolve(count.result === 0) }
        }
      })
    })()`)
    return { ok: true, label: viewport.label, sessions: sessions.length }
  } catch (error) {
    await capture('failure')
    throw error
  }
}
