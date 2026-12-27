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
    // Offscreen Chromium can invalidate its current frame during a resize.
    for (let attempt = 0; ; attempt++) {
      window.webContents.invalidate()
      await wait(450)
      try {
        const frame = await window.webContents.capturePage()
        fs.writeFileSync(path.join(outputDir, 'history-' + name + '.png'), frame.toPNG())
        return
      } catch (error) {
        if (attempt >= 2 || !String(error).includes('UnknownVizError')) throw error
      }
    }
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
    if (viewport.width > 1050) {
      await until("!!document.querySelector('.au-conversation-tools .au-team-button')")
      const toolbar = await js(`(() => {
        const actions = selector => [...document.querySelectorAll(selector + ' button')]
        const left = actions('.au-history-tools')
        const right = actions('.au-conversation-tools')
        return {
          left: left.map(button => button.getAttribute('aria-label')),
          right: right.map(button => button.classList.contains('au-team-button') ? 'team' : button.id),
          visible: [...left, ...right].every(button => {
            const rect = button.getBoundingClientRect()
            return rect.width >= 24 && rect.left >= 0 && rect.right <= innerWidth
          })
        }
      })()`)
      assert.deepEqual(toolbar.left, ['Bookmarks', 'Find chats', 'Open full-screen chat'])
      assert.deepEqual(toolbar.right, ['team', 'agent-chat-quick-links-trigger', 'agent-chat-history-search-trigger'])
      assert.ok(toolbar.visible, 'all six toolbar buttons should be visible')
      // Native editing changes textarea.value, not its child text node. Rewriting
      // that node for every key used to invalidate styles across the whole shell.
      const burst = 'Fast input across lines and repeated words. '.repeat(4)
      const draft = await js(`(async () => {
        const input = document.querySelector('.dy-command-textarea')
        const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
        const observer = new MutationObserver(() => {})
        observer.observe(input, { childList: true, subtree: true, characterData: true })
        for (const char of ${JSON.stringify(burst)}) {
          set.call(input, input.value + char)
          input.dispatchEvent(new Event('input', { bubbles: true }))
        }
        const rewrites = observer.takeRecords().length
        observer.disconnect()
        const live = input.value
        document.querySelector('[aria-label="Open full-screen chat"]').click()
        await new Promise(resolve => requestAnimationFrame(resolve))
        return { live, rewrites, restored: document.querySelector('[data-chat-fullscreen="true"] .dy-command-textarea')?.value }
      })()`)
      assert.equal(draft.live, burst)
      assert.equal(draft.rewrites, 0, 'typing should leave the textarea child list untouched')
      assert.equal(draft.restored, burst, 'full-screen should preserve the unsaved draft')
      await click('[aria-label="Exit full-screen chat"]')
      assert.equal(await js("document.querySelector('.dy-command-textarea').value"), burst)
    }
    assert.ok(await js("document.querySelector('.dy-chat-profiles').hidden"))
    await click('.au-recipient-toggle')
    await js(`{
      const ids = [...document.querySelectorAll('.dy-chat-profile[data-agent-id]')].slice(0, 3).map(el => el.dataset.agentId)
      localStorage.setItem('automnia:team-presets:v1', JSON.stringify([{ id: 'review', name: 'Review team', agentIds: ids }]))
      window.dispatchEvent(new Event('automnia:teams-changed'))
    }`)
    await until("!!document.querySelector('.au-history-faces .au-history-face:nth-child(3)')")
    await js("localStorage.removeItem('automnia:team-presets:v1'); window.dispatchEvent(new Event('automnia:teams-changed'))")
    await click('.dy-chat-profile:not(.dy-chat-profile--party)')
    await js("document.hasFocus = () => false; window.dispatchEvent(new Event('blur'))")
    await send('Please review the launch budget')
    await until("!!document.querySelector('.au-history-group .au-history-unread') && !!document.querySelector('.dy-chat-profile[data-unread=true]')")
    await until(`(() => {
      const list = document.querySelector('.dy-command-messages')
      const bottom = document.querySelector('.dy-chat-turn').getBoundingClientRect().bottom
      return Math.abs(list.getBoundingClientRect().bottom - bottom - parseFloat(getComputedStyle(list).paddingBottom)) < 2
    })()`)
    await click('.au-history-fold[aria-expanded=true]')
    assert.ok(await js("!!document.querySelector('.au-history-heading .au-history-unread') && !document.querySelector('.au-history-group .au-history-item')"))
    await click('.au-history-fold[aria-expanded=false]')
    await until("!!document.querySelector('.au-history-rows .au-history-unread')")
    const modelControlsFit = () => js("(() => { const buttons = [...document.querySelectorAll('.au-model-actions button,.dy-command-composer__actions .dy-command-voice')].map(el => el.getBoundingClientRect()); return buttons.length === 2 && buttons.every((b,i) => b.width > 0 && (!i || b.left >= buttons[i-1].right || b.top >= buttons[i-1].bottom)) })()")
    assert.ok(await modelControlsFit(), 'model tools and microphone have separate targets')
    assert.equal(await js("getComputedStyle(document.querySelector('.dy-chat-profile[data-unread=true] .dy-chat-profile__avatar'),'::before').animationName"), 'au-unread-breathe')
    await capture('unread')
    await js("document.hasFocus = () => true; Object.defineProperty(document, 'hidden', {value:false, configurable:true}); window.dispatchEvent(new Event('focus'))")
    await until("!document.querySelector('.au-history-unread') && !document.querySelector('.dy-chat-profile[data-unread=true]')")
    await click('.au-history-heading .au-history-add')
    assert.equal(await js('document.querySelectorAll(".dy-chat-turn").length'), 0)
    await send('Draft a product announcement')
    await click('.au-history-rows .au-sort-row:nth-child(2) .au-history-link')
    await until('document.querySelector(".dy-command-messages").innerText.includes("launch budget")')
    assert.equal(await js('document.querySelectorAll(".dy-chat-turn").length'), 1)
    await send('Keep going')
    await until('document.querySelectorAll(".dy-chat-turn").length === 2')
    const { sessions, recall } = await stats()
    assert.match(recall[2], /User: Please review the launch budget/)
    assert.doesNotMatch(recall[2], /product announcement|private-command/)
    assert.ok(sessions[0] && sessions[0] !== sessions[1] && sessions[0] === sessions[2])
    assert.match(await js("document.querySelector('.au-credit-ring').ariaLabel"), /1,000 credits left.*50%/)
    const point = await js("(() => { const r = document.querySelector('.au-credit-ring').getBoundingClientRect(); return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) } })()")
    window.webContents.sendInputEvent({ type: 'mouseMove', ...point })
    await until("document.querySelector('.au-credit-tip')?.innerText.includes('50% remaining')")
    await capture('credit')
    window.webContents.sendInputEvent({ type: 'mouseMove', x: 360, y: 350 })
    assert.equal(await js("getComputedStyle(document.querySelector('.au-history-face')).borderRadius"), '50%')
    await js(`{
      const ids = [...document.querySelectorAll('.dy-chat-profile[data-agent-id]')].map(o => o.dataset.agentId)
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
    const setStart = async value => {
      await js(`{
        const field = document.querySelector('[aria-label="Start time"]')
        field.value = ${JSON.stringify(value)}
        field.dispatchEvent(new Event('change', { bubbles: true }))
      }`)
      await wait(150)
    }
    await setStart('later')
    await js(`{
      const field = document.querySelector('[aria-label="Local time"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }`)
    await until("!!document.querySelector('.au-team-submit button:disabled')")
    await setStart('now')
    assert.equal(await js("document.querySelectorAll('.au-team-order li').length"), 2)
    await click('.au-team-submit button:enabled')
    await until("fetch('/api/ui-smoke/agent-turn-stream-stats').then(r=>r.json()).then(s=>!!s.scheduled)")
    assert.deepEqual((await stats()).scheduled, await js("JSON.parse(localStorage.getItem('automnia:team-presets:v1'))[0].agentIds"))
    await click('.au-team-button')
    await send('Compare three launch strategies')
    await until("document.querySelectorAll('.au-history-group').length === 2")
    assert.equal(await js("document.querySelectorAll('.au-recents .au-history-item').length"), 3)
    assert.equal(await js("document.querySelectorAll('.au-history-preview').length"), 0)
    assert.equal(await js("document.querySelectorAll('.au-history-tools button').length"), 3)
    assert.ok(await js("document.querySelector('.au-history-tools button:last-child').classList.contains('dy-command-console__fullscreen')"))
    assert.equal(await js("document.querySelector('.au-history-view')"), null)
    await until("document.querySelector('.au-history-tools .au-history-brand')?.naturalWidth > 0")
    assert.equal(await js("document.querySelectorAll('.dy-command-console__clear,.au-history-compose,.dy-chat-channels').length"), 0)
    assert.ok(await js("document.querySelector('.au-history-footer button').getBoundingClientRect().top > innerHeight - 80"))
    assert.equal(await js("document.querySelectorAll('.au-model-actions button').length"), 1)
    assert.ok(await js("document.querySelector('.au-conversation-tools button:last-child').id === 'agent-chat-history-search-trigger'"))
    assert.ok(await js("!!document.querySelector('.dy-command-target-bar .au-team-button')"))
    await click('.au-recipient-toggle')
    assert.equal((await stats()).titles.length, 3)
    const layout = await js(`['.au-history-brand','.au-history-tools','.au-history-tools svg','.dy-chat-profile__avatar','.dy-chat-profiles','.au-history aside'].map(name => {
      const el = document.querySelector(name)
      const css = getComputedStyle(el)
      return [name,el.clientWidth,el.clientHeight,css.maxWidth,css.backgroundImage.slice(0,40)]
    })`)
    fs.writeFileSync(path.join(outputDir, 'chat-layout.json'), JSON.stringify(layout))
    assert.ok(layout[3][1] >= 28 && layout[3][1] <= 48, 'compact picker portraits')
    assert.ok(layout[4][2] > 0 && layout[4][2] <= viewport.height * .75, 'picker opens within the window')
    assert.ok(layout[1][2] < 40, 'one toolbar row')
    assert.ok(layout[2][1] >= 16, 'toolbar icons are legible')
    assert.ok(layout[0][1] > 40 && layout[0][1] + 72 <= layout[1][1], 'wordmark fits beside the three controls')
    assert.equal(await js("document.querySelector('.au-history select, .au-history-rows .au-history-more')"), null)
    await click('.au-recents .au-history-label[aria-expanded=true]')
    assert.equal(await js("document.querySelectorAll('.au-recents .au-history-item').length"), 0)
    await click('.au-recents .au-history-label[aria-expanded=false]')
    assert.equal(await js("document.querySelectorAll('.au-recents .au-history-item').length"), 3)
    const bars = `[...document.querySelectorAll('.au-history-list, .dy-chat-profiles, .dy-command-messages')]`
    const sizes = await js(bars + '.map(el => [el.clientWidth, el.clientHeight])')
    assert.equal(sizes.length, 3)
    // Read transient styles in the same renderer task as the simulated scroll.
    assert.ok(await js(`(async () => {
      const bars = ${bars}
      bars.forEach(el => el.dispatchEvent(new Event('scroll')))
      await new Promise(resolve => setTimeout(resolve, 180))
      return bars.every(el => el.hasAttribute('data-scrolling') && getComputedStyle(el).scrollbarColor.includes('183'))
    })()`))
    await wait(1000)
    assert.ok(await js(bars + ".every(el => !el.hasAttribute('data-scrolling') && getComputedStyle(el).scrollbarColor === 'rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)')"))
    assert.deepEqual(await js(bars + '.map(el => [el.clientWidth, el.clientHeight])'), sizes)
    await click('.au-recipient-toggle')
    await capture('library')
    const reload = async () => {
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
    }
    await click('.au-history-fold[aria-expanded=true]')
    await reload()
    await click('.au-history-fold[aria-expanded=false]')
    await until('document.querySelectorAll(".au-history-group .au-history-item").length === 3')
    await js("document.hasFocus = () => true; Object.defineProperty(document,'hidden',{value:false,configurable:true}); window.dispatchEvent(new Event('focus'))")
    await click('.au-history-rows button')
    await until('document.querySelectorAll(".dy-chat-turn").length === 2')
    await until("document.querySelector('.au-history-rows [aria-current]')?.innerText.includes('launch budget')")
    assert.equal(await js("document.querySelector('.au-history-subject').innerText.trim()"), 'Check the launch budget')
    const resizeKey = async key => {
      await js("document.querySelector('.au-history-resize').dispatchEvent(new KeyboardEvent('keydown', { key: " + JSON.stringify(key) + ", bubbles: true }))")
      await wait(150)
    }
    await resizeKey('End')
    assert.equal(await js("localStorage.getItem('automnia:chat-history-width')"), '460')
    await resizeKey('ArrowLeft')
    assert.equal(await js("localStorage.getItem('automnia:chat-history-width')"), '450')
    await resizeKey('Enter')
    assert.equal(await js("localStorage.getItem('automnia:chat-history-width')"), null)
    assert.ok(await js(`(() => {
      const list = document.querySelector('.dy-command-messages')
      return document.querySelector('.dy-chat-turn').getBoundingClientRect().top - list.getBoundingClientRect().top < 100
    })()`), 'restored messages start near the top')
    await capture('restored')
    await click('.dy-work-timeline__heading')
    await until("!!document.querySelector('.dy-work-timeline__body .dy-work-group')")
    assert.ok(!await js("document.querySelector('.dy-work-timeline__body').innerText.includes('private-command')"))
    await capture('worked')
    const press = async (selector, name) => {
      const button = '[...document.querySelectorAll(' + JSON.stringify(selector) + ')].find(b => b.textContent.trim() === ' + JSON.stringify(name) + ')'
      await until('!!' + button)
      await js(button + '.click()')
      await wait(300)
    }
    const type = async (selector, value) => {
      await js("Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(document.querySelector(" + JSON.stringify(selector) + "), " + JSON.stringify(value) + ")")
      await js("document.querySelector(" + JSON.stringify(selector) + ").dispatchEvent(new Event('input',{bubbles:true}))")
      await wait(300)
    }
    const menu = async name => {
      await click('.au-history-item[data-selected=true] .au-history-options')
      await press('.au-history-menu button', name)
    }
    await menu('Pin chat')
    await menu('Rename')
    await type('[aria-label="Chat title"]', 'Quarterly budget')
    await press('.au-conversation-dialog button', 'Save title')
    await until("document.querySelector('.au-history-link').innerText.includes('Quarterly budget')")
    await click('[aria-label="Find chats"]')
    await type('.au-history input[type=search]', 'Keep going')
    await until("document.querySelectorAll('.au-history-group .au-history-item').length === 1")
    await click('[aria-label="Find chats"]')
    await menu('Archive chat')
    const twoGrouped = "document.querySelectorAll('.au-history-group .au-history-item').length === 2"
    const pinnedCount = "document.querySelectorAll('.au-recents[aria-label=\"Pinned chats\"] .au-history-item').length"
    await until(twoGrouped + " && " + pinnedCount + " === 0")
    await press('button', 'Undo')
    await until(twoGrouped + " && " + pinnedCount + " === 1")
    await click('.au-history-link')
    await menu('Delete chat')
    await press('.au-conversation-dialog button', 'Cancel')
    assert.equal(await js('document.querySelectorAll(".dy-chat-turn").length'), 2)
    await click('#nexus-nav-monitor')
    await click('#monitor-tab-performance')
    await until("document.querySelectorAll('.au-performance-bars button').length === 24")
    await click('.au-agent-performance summary')
    await until("!!document.querySelector('.au-agent-breakdown li')")
    await capture('performance')
    await until("document.querySelector('.dy-gateway-restart-button .dui-button__label').scrollWidth <= document.querySelector('.dy-gateway-restart-button').clientWidth")
    window.setContentSize(390, 844)
    await wait(450)
    await capture('mobile-performance')
    await until("document.querySelector('.au-performance-filters').getBoundingClientRect().right <= innerWidth")
    await until("document.querySelector('.dy-gateway-restart-button').getBoundingClientRect().right <= innerWidth")
    window.setContentSize(1440, 950)
    await wait(400)
    const filterRuns = async source => {
      await js(`{
        const select = document.querySelector('[aria-label="Run source"]')
        select.value = ${JSON.stringify(source)}
        select.dispatchEvent(new Event('change', { bubbles: true }))
      }`)
      await wait(200)
    }
    await filterRuns('team')
    assert.equal(await js("document.querySelector('.au-performance-metrics dd').innerText"), '3')
    await filterRuns('scheduled')
    assert.equal(await js("document.querySelector('.au-performance-metrics dd').innerText"), '0')
    await click('#nexus-nav-chat')
    await click('.au-history-link')
    window.setContentSize(390, 844)
    await wait(400)
    await click('.au-history-phone')
    await capture('mobile')
    await until("document.elementFromPoint(innerWidth - 24, innerHeight / 2)?.classList.contains('au-history-shade')")
    await click('.au-history-shade')
    await until("!document.querySelector('.au-history-shade')")
    await click('.au-history-phone')
    assert.ok(await js("document.querySelector('.au-history aside').getBoundingClientRect().width > 200"))
    window.setContentSize(1440, 950)
    await wait(400)
    await menu('Delete chat')
    await capture('delete')
    await press('.au-conversation-dialog button', 'Delete chat')
    await until(twoGrouped + " && " + pinnedCount + " === 0")
    assert.ok(!await js("document.querySelector('.au-history-list').innerText.includes('Quarterly budget')"))
    await click('.au-history-link')
    await until('document.querySelector(".dy-command-messages").innerText.includes("product announcement")')
    const counts = await js(`(async () => {
      const [{ name }] = (await indexedDB.databases()).filter(db => db.name.startsWith('automnia-chats:'))
      return new Promise(resolve => {
        const request = indexedDB.open(name)
        request.onsuccess = () => {
          const db = request.result
          const names = ['threads', 'messages', 'runs', 'removed']
          const tx = db.transaction(names)
          const counts = names.map(name => tx.objectStore(name).count())
          tx.oncomplete = () => { db.close(); resolve(counts.map(count => count.result)) }
        }
      })
    })()`)
    assert.deepEqual(counts, [2, 4, 4, 2])
    await reload()
    await until("document.querySelectorAll('.au-history-group .au-history-item').length === 2")
    assert.ok(!await js("document.querySelector('.au-history-list').innerText.includes('Quarterly budget')"))
    window.setContentSize(390, 844)
    await wait(400)
    await click('.au-history-phone')
    await click('.au-history-link')
    await until("document.querySelector('.dy-command-messages').innerText.includes('product announcement')")
    await click('[aria-label="Compose message"]')
    await send('Refine the announcement for a small screen')
    await until('document.querySelectorAll(".dy-chat-turn").length === 2')
    await capture('mobile-chat')
    await click('.dy-command-console__navigation-toggle')
    await until("document.querySelector('#nexus-nav-settings').getBoundingClientRect().width > 130")
    await until("document.querySelector('#nexus-nav-settings .dy-human-nav-copy').getBoundingClientRect().width > 25")
    await capture('navigation')
    await click('#nexus-nav-settings')
    await until("!!document.querySelector('.dui-settings-panel')")
    await until("document.querySelector('.dui-settings-search').offsetTop === document.querySelector('.dui-settings-compact-nav').offsetTop")
    await capture('settings')
    window.setContentSize(320, 640)
    await wait(400)
    await until("document.querySelector('.dui-settings-search').getBoundingClientRect().right <= innerWidth")
    await capture('small')
    window.setContentSize(390, 844)
    await wait(400)
    await click('.au-workspace-menu')
    await click('#nexus-nav-chat')
    await until("!!document.querySelector('.au-history-phone')")
    assert.equal(await js("document.querySelectorAll('.dy-chat-turn').length"), 2)
    await click('[aria-label="Chat options"]')
    await until("document.querySelector('.au-model-actions').getBoundingClientRect().width > 0")
    assert.ok(await modelControlsFit(), 'mobile tools do not overlap')
    await capture('mobile-options')
    await click('[aria-label="Chat options"]')
    await click('.au-history-phone')
    await menu('Delete chat')
    await press('.au-conversation-dialog button', 'Cancel')
    assert.equal(await js("document.querySelectorAll('.au-history-tools .au-history-clear-all').length"), 0)
    if (!await js("document.querySelector('.au-history-scopes') !== null")) await click('.au-history-find')
    assert.equal(await js("document.querySelectorAll('.au-history-scopes button').length"), 4)
    await capture('history-menu')
    await click('.au-history-clear-all')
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
    // Exercise the real upgrade transaction in Chromium with a separate
    // generated account and a thread longer than the live console buffer.
    const archive = require('esbuild').buildSync({
      entryPoints: [path.resolve(__dirname, '../../src/store/chatArchive.ts')],
      bundle: true, platform: 'browser', globalName: 'archive', write: false,
    }).outputFiles[0].text
    const upgrade = await js(`(async () => {
      ${archive}
      const account = 'fixture-' + crypto.randomUUID()
      const name = 'automnia-chats:' + account
      const timestamp = new Date().toISOString()
      await new Promise((resolve, reject) => {
        const request = indexedDB.open(name, 1)
        request.onerror = () => reject(request.error)
        request.onsuccess = () => { request.result.close(); resolve() }
        request.onupgradeneeded = () => {
          const db = request.result
          const directory = db.createObjectStore('threads', { keyPath: 'id' })
          const messages = db.createObjectStore('messages', { keyPath: 'id' })
          messages.createIndex('thread', 'thread')
          directory.put({ id: 'old', title: 'Campaign', ids: ['a','b'], updated: timestamp })
          for (let i = 0; i < 125; i++) messages.put({
            id: 'row-' + i, thread: 'old', timestamp, agentId: 'a', ok: true,
            prompt: 'Review budget', response: 'Café ' + i, durationMs: 200,
          })
        }
      })
      const db = await archive.openChatArchive(account)
      try {
        const index = await archive.loadDirectory(db)
        const rows = await archive.readRunSamples(db, 0)
        const hits = await archive.searchTranscripts(db, 'cafe 121', new AbortController().signal)
        const removed = await archive.eraseThread(db, 'old', [])
        const after = await archive.loadDirectory(db)
        return [index.threads[0].replies, index.completed.size, rows.length, rows[0].source, hits.has('old'),
          removed.size, after.removed.size, after.threads.length, (await archive.readRunSamples(db, 0)).length,
          (await archive.readReplies(db, 'old')).length]
      } finally {
        db.close()
        indexedDB.deleteDatabase(name)
      }
    })()`)
    assert.deepEqual(upgrade, [125, 125, 125, 'team', true, 125, 125, 0, 0, 0])
    const recovery = await js(`(async () => {
      ${archive}
      const account = 'fixture-' + crypto.randomUUID()
      const id = crypto.randomUUID()
      const timestamp = new Date().toISOString()
      const thread = { id, ids: ['a'], title: 'Resume', updated: timestamp, status: 'running' }
      const request = { id: 'r', timestamp, agentId: 'a', userTurnId: 'chat:' + id + ':1', streaming: true,
        prompt: 'Review budget', response: 'partial', activity: [{ type: 'tool.call' }], steers: ['Use euros'] }
      let db = await archive.openChatArchive(account)
      try {
        await archive.saveOpenRequest(db, thread, request)
        db.close()
        db = await archive.openChatArchive(account)
        const pending = await archive.loadDirectory(db)
        const [saved] = await archive.readReplies(db, id)
        await archive.saveChats(db, [{ ...thread, status: 'complete' }], [{
          id: 'r', timestamp, agentId: 'a', sessionKey: 'a:control-center:console:' + id, ok: true,
          prompt: '', response: 'Reviewed',
        }])
        await archive.saveOpenRequest(db, thread, request)
        const done = await archive.readReplies(db, id)
        const final = await archive.loadDirectory(db)
        await archive.eraseThread(db, id, [])
        await archive.saveOpenRequest(db, thread, request)
        return [pending.completed.size, pending.threads[0].status, saved.prompt, saved.failureKind,
          !!(saved.streaming || saved.activity || saved.response.includes('partial')), done.length,
          done[0].prompt, done[0].steers, done[0].response, done[0].userTurnId === request.userTurnId,
          final.completed.size, (await archive.readReplies(db, id)).length]
      } finally {
        db.close()
        indexedDB.deleteDatabase(db.name)
      }
    })()`)
    assert.deepEqual(recovery, [0, 'cancelled', 'Review budget', 'interrupted', false, 1,
      'Review budget', ['Use euros'], 'Reviewed', true, 1, 0])
    const visibility = await js(`(async () => {
      ${archive}
      const db = await archive.openChatArchive('fixture-' + crypto.randomUUID())
      try {
        const title = 'Memory Dreaming Promotion'
        const tx = db.transaction(['threads', 'messages'], 'readwrite')
        for (const [id, source] of [['turn:cron:old:1', 'Cron'], ['turn:cron:old:2'], ['conversation']]) {
          tx.objectStore('threads').put({ id, source, title, ids: ['main'], updated: '0' })
          tx.objectStore('messages').put({
            id, thread: id, prompt: title, response: 'Done',
            job: id === 'conversation' ? undefined : { source: 'Cron', name: title },
          })
        }
        const directory = await archive.loadDirectory(db)
        const hits = await archive.searchTranscripts(db, title, new AbortController().signal)
        return [directory.threads.map(thread => thread.id), [...hits]]
      } finally {
        db.close()
        indexedDB.deleteDatabase(db.name)
      }
    })()`)
    assert.deepEqual(visibility, [['conversation'], ['conversation']])
    return { ok: true, label: viewport.label, sessions: sessions.length, migrated: upgrade[0] }
  } catch (error) {
    await capture('failure')
    throw error
  }
}
