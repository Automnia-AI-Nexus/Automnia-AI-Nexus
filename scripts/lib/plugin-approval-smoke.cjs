// AUTOMNIA_UI_PLUGIN_APPROVAL_FIXTURE=1 AUTOMNIA_UI_SMOKE_VIEWPORTS=desktop node scripts/smoke-ui-render.mjs
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')

exports.inspectPluginApproval = async (window, { outputDir, viewport }) => {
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
        fs.writeFileSync(path.join(outputDir, viewport.label + '-plugin-' + name + '.png'), frame.toPNG())
        return
      } catch (error) {
        if (attempt >= 2 || !String(error).includes('UnknownVizError')) throw error
      }
    }
  }
  const send = async (text, state = 'review') => {
    await js(`{
      const input = document.querySelector('.dy-command-textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(text)})
      input.dispatchEvent(new Event('input', { bubbles:true }))
    }`)
    await click('button[aria-label="Send message"]:enabled')
    await until("!!document.querySelector('.plugin-card[data-stage=" + state + "]')")
  }
  const stats = () => js("fetch('/api/ui-smoke/agent-turn-stream-stats').then(r=>r.json())")
  window.webContents.setBackgroundThrottling(false)
  try {
    await click('#nexus-nav-chat')
    await click('.au-recipient-toggle')
    await click('.dy-chat-profile:not(.dy-chat-profile--party)')
    const before = (await stats()).installs?.length || 0
    if (viewport.width < 600) await js("document.documentElement.dataset.duiTheme = 'white'")
    await send('Find a YouTube plugin')
    await capture('review')
    await click('.plugin-card[data-stage=review] button:not([data-primary])')
    await until("!!document.querySelector('.plugin-card[data-stage=declined]')")
    assert.equal((await stats()).installs?.length || 0, before)
    await send('Show the package')
    await click('.plugin-card[data-stage=review] [data-primary]')
    await until("!!document.querySelector('.plugin-consent')")
    await capture('consent')
    assert.equal(await js("[...document.querySelectorAll('.plugin-consent button')].every(b => b.getBoundingClientRect().right <= innerWidth)"), true)
    await click('.plugin-consent [data-primary]')
    await until("!!document.querySelector('.plugin-card[data-stage=installed]')")
    const installs = (await stats()).installs.slice(before)
    assert.equal(installs.length, 2)
    assert.equal(installs[0].spec, 'clawhub:@agntdata/openclaw-youtube')
    assert.equal(installs[0].acceptCapabilities, false)
    assert.deepEqual(installs[1], { ...installs[0], acceptCapabilities: true })
    await js("document.hasFocus = () => true; Object.defineProperty(document, 'hidden', {value:false}); true")
    await send('Install YouTube API', 'countdown')
    await until("!!document.querySelector('.plugin-consent')")
    await click('.plugin-consent button:not([data-primary])')
    assert.deepEqual((await stats()).installs.slice(before + 2), [installs[0]])
    return { ok: true, label: viewport.label, consent: true }
  } catch (error) {
    await capture('failure')
    throw error
  }
}
