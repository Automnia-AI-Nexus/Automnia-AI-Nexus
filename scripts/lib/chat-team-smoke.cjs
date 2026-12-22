// Run with AUTOMNIA_UI_AGENTS_REFINEMENT=1 AUTOMNIA_UI_CHAT_TEAM=1.
exports.inspectTeamChat = async ({ run, capture, viewport, wait }) => {
  const screenshots = [await capture('registry')]
  await run(() => document.querySelector('#nexus-nav-chat').click())
  await wait(600)
  await run(() => document.querySelector('.dy-chat-profile--party').click())
  await wait(400)
  screenshots.push(await capture('party'))
  await run(() => {
    const trigger = document.querySelector('.au-team-button')
    if (!trigger.getBoundingClientRect().width) document.querySelector('button[aria-label="Chat options"]').click()
  })
  await wait(250)
  await run(() => document.querySelector('.au-team-button').click())
  screenshots.push(await capture('team'))
  const count = await run(() => {
    const modes = [...document.querySelectorAll('.au-team-modes button')]
    if (modes.length !== 5) throw new Error('Missing team modes')
    const popup = document.querySelector('.au-team-menu').getBoundingClientRect()
    const trigger = document.querySelector('.au-team-button').getBoundingClientRect()
    if (!trigger.width || popup.left < 0 || popup.right > innerWidth + 1 || popup.bottom > innerHeight + 1) throw new Error('Teamwork popup outside viewport')
    document.querySelector('.au-team-schedule').click()
    return document.querySelectorAll('.au-team-order span').length
  })
  await wait(200)
  await run(() => {
    const mode = document.querySelector('[aria-label="Scheduled team mode"]')
    mode.value = 'sequential'
    mode.dispatchEvent(new Event('change', { bubbles: true }))
    const select = [...document.querySelectorAll('.au-team-body select')].at(-1)
    select.value = 'continuous'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    const input = document.querySelector('.au-team-body textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Review the launch plan and share outstanding risks.')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  screenshots.push(await capture('schedule'))
  await run(() => document.querySelector('.au-team-back').click())
  await wait(150)
  await run(() => [...document.querySelectorAll('.au-team-modes button')].find(b => b.textContent.includes('Relay')).click())
  const send = async text => {
    await wait(450)
    await run(text === 'team' ? () => {
      const input = document.querySelector('.dy-command-textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Review the launch plan and share outstanding risks.')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    } : () => {
      const input = document.querySelector('.dy-command-textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Missing provider auth')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await wait(150)
    await run(() => document.querySelector('button[aria-label="Send message"]:enabled').click())
    await wait(1400)
  }
  await send('team')
  screenshots.push(await capture('relay'))
  const chat = await run(() => document.querySelector('.dy-chat-workspace').innerText)
  await run(() => document.querySelector('.dy-chat-profile:not(.dy-chat-profile--party)').click())
  await send('failure')
  screenshots.push(await capture('retry'))
  const retry = await run(() => [...document.querySelectorAll('.au-recovery button')].find(b => b.textContent === 'Retry')?.textContent)
  await run(() => [...document.querySelectorAll('.au-recovery button')].find(b => b.textContent === 'Retry')?.click())
  await wait(850)
  const retried = await run(() => document.querySelectorAll('.au-recovery').length === 2)
  if (viewport.label === 'desktop') {
    await run(() => document.querySelector('#nexus-nav-settings').click())
    await wait(650)
    await run(() => document.querySelector('[data-settings-section="agents"]').click())
    await wait(350)
    await run(() => document.querySelector('#settings-section-agents .pref-pages-nav button:nth-child(2)').click())
    await wait(200)
    await run(() => {
      const panel = document.querySelector('#settings-section-agents')
      const input = panel.querySelector('input[inputmode="decimal"]')
      if (!input || !panel.textContent.includes('minutes')) throw new Error('Missing minute-based settings')
      input.scrollIntoView({ block: 'center' })
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '1:30')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    screenshots.push(await capture('minutes'))
  }
  const ok = retried && count >= 2 && chat.includes('Verified stage ' + count) && !/Lost handoff|Working in usage|Preparing the workspace/.test(chat) && retry === 'Retry'
  return { ok, label: viewport.label, count, retry, retried, screenshots, ...(!ok && { chat }) }
}
