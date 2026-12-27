/* global document, getComputedStyle, innerWidth, innerHeight, Event, WheelEvent, KeyboardEvent, HTMLTextAreaElement */
const fs = require('node:fs')
const path = require('node:path')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

// Serialized into the isolated Electron renderer by the fixture runner.
function inspectFrame() {
  const bounds = element => {
    const rect = element?.getBoundingClientRect()
    return rect && { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }
  }
  const app = document.querySelector('.app-bg')
  const compact = app?.dataset.compactChat === 'true'
  const rail = document.querySelector('.dy-human-rail')
  const chat = document.querySelector('#nexus-workspace-chat [data-chat-panel=true]')
  const chatRect = bounds(chat)
  const railRect = bounds(rail)
  const composerRect = bounds(chat?.querySelector('.dy-command-composer__row'))
  const transcriptRect = bounds(chat?.querySelector('.dy-command-messages'))
  const controlRects = [...(chat?.querySelectorAll('.au-chat-actions > button, .dy-command-send, .dy-command-console__navigation-toggle') || [])]
    .filter(node => node.getClientRects().length).map(bounds)
  const expectedLeft = compact ? 0 : railRect?.right
  const fits = chatRect && Math.abs(chatRect.left - expectedLeft) < 1 && Math.abs(chatRect.right - innerWidth) < 1 && chatRect.top === 0 && Math.abs(chatRect.bottom - innerHeight) < 1
  const controlsFit = controlRects.every(rect => rect.left >= expectedLeft && rect.right <= innerWidth + 1 && rect.top >= 0 && rect.bottom <= innerHeight)
  const tools = [...(chat?.querySelectorAll('.au-chat-actions button') || [])].filter(el => el.getClientRects().length).map(bounds)
  const folded = chat?.dataset.compactPanel === 'closed'
  const compactHeader = bounds(chat?.querySelector('.dy-command-console__header'))
  const gear = bounds(chat?.querySelector('.au-model-actions'))
  const mic = bounds(chat?.querySelector('.dy-command-voice'))
  const send = bounds(chat?.querySelector('.dy-command-send'))
  const adjacent = mic && send && gear && mic.width > 0 && send.width > 0 && gear.width > 0 &&
    mic.right <= send.left + 1 && send.right <= gear.left + 1 && gear.right <= composerRect.right + 1 &&
    [mic, gear].every(rect => Math.abs(rect.top + rect.height / 2 - send.top - send.height / 2) < 2)
  const slim = !compact || (adjacent && folded && compactHeader?.height <= 65 && composerRect?.height <= 60 &&
    !chat.querySelector('.dy-chat-profiles').clientHeight && chat.querySelector('.dy-command-target-bar .au-team-button')?.clientHeight > 0)
  const separate = tools.every((a, index) => tools.slice(index + 1).every(b =>
    a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1))
  const composerFits = composerRect && composerRect.left >= expectedLeft && composerRect.right <= innerWidth && composerRect.bottom <= innerHeight && composerRect.height >= 40
  const jump = bounds(chat?.querySelector('.dy-command-jump-latest__button'))
  const transcriptFits = transcriptRect?.height >= 100 && (!jump || jump.top >= transcriptRect.bottom - 1)
  const navHidden = !compact || (rail.inert && getComputedStyle(rail).visibility === 'hidden')
  const contentFits = [...(chat?.querySelectorAll('.dy-command-message, pre') || [])].map(bounds).every(rect => rect.left >= expectedLeft - 1 && rect.right <= innerWidth + 1)
  const shellFits = document.documentElement.scrollWidth <= innerWidth
  return { ok: Boolean(slim && fits && controlsFit && separate && composerFits && transcriptFits && navHidden && contentFits && shellFits), viewport: { width: innerWidth, height: innerHeight }, compact, slim, fits, controlsFit, separate, composerFits, transcriptFits, navHidden, contentFits, shellFits, chatRect, railRect, composerRect, transcriptRect, controlRects, draft: chat?.querySelector('textarea')?.value }
}

async function inspectResponsiveChat(window, { outputDir, targetUrl }) {
  const run = fn => window.webContents.executeJavaScript(`(${fn.toString()})()`)
  const capture = async label => {
    window.webContents.invalidate()
    await wait(100)
    fs.writeFileSync(path.join(outputDir, `responsive-${label}.png`), (await window.webContents.capturePage()).toPNG())
  }
  window.showInactive()
  await run(() => {
    // Keep polling deterministic even if another application has desktop focus.
    document.hasFocus = () => true
    globalThis.dispatchEvent(new Event('focus'))
    document.querySelector('#nexus-nav-chat')?.click()
  })
  await wait(500)
  await run(async () => {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
    document.querySelector('.au-recipient-toggle').click(); await pause(200)
    document.querySelectorAll('.dy-chat-profile')[1]?.click(); await pause(200)
    const textarea = document.querySelector('.dy-command-textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'Check the compact conversation layout.')
    textarea.dispatchEvent(new Event('input', { bubbles: true })); await pause(150)
    document.querySelector('button[aria-label="Send message"]')?.click()
    for (let i = 0; i < 70; i++) {
      if (document.querySelector('.dy-command-message[data-message-state=complete]')?.textContent.includes('Your compact workspace is ready.')) return
      await pause(100)
    }
    throw new Error('The fixture chat did not complete its response')
  })
  const draft = await run(() => {
    const textarea = document.querySelector('.dy-command-textarea')
    if (!textarea) throw new Error('Missing chat composer')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'Keep this notepad draft while resizing.')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    return textarea.value
  })
  const layouts = []
  for (const [width, height] of [[1164, 860], [880, 860], [960, 720], [721, 680], [720, 680], [640, 720], [480, 700], [420, 600], [390, 600], [1200, 800]]) {
    window.setContentSize(width, height)
    await wait(400)
    let result = await run(inspectFrame)
    for (let i = 0; i < 12 && !result.navHidden; i++) {
      await wait(100)
      result = await run(inspectFrame)
    }
    result.draftPreserved = result.draft === draft
    result.ok &&= result.draftPreserved
    layouts.push(result)
    if ([1164, 880, 480, 420].includes(width)) await capture(String(width))
  }

  window.setContentSize(420, 600)
  await wait(400)
  const compactControls = await run(async () => {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
    const q = selector => document.querySelector(selector)
    const visible = selector => Boolean(q(selector)?.getBoundingClientRect().height)
    const field = q('.dy-command-textarea')
    const before = field.value
    q('.dy-compact-recipient').click()
    await pause(200)
    const agents = visible('.dy-chat-profiles') && visible('.dy-command-target-bar')
    q('[aria-label="Chat options"]').click()
    await pause(200)
    const tools = visible('.dy-command-target-bar .au-team-button') && visible('.au-conversation-tools #agent-chat-history-search-trigger') && visible('.au-chat-inline-tools [aria-label="Find chats"]') && visible('.dy-chat-composer-hint') && visible('.dui-project-folder-control__compact-trigger')
    q('[aria-label="Compose message"]').click()
    await pause(200)
    const focused = document.activeElement === field && before === field.value
    const list = q('.dy-command-messages')
    list.dispatchEvent(new WheelEvent('wheel', { deltaY: -400, bubbles: true }))
    list.scrollTop = 0
    await pause(350)
    const top = !list.hasAttribute('data-fade-start') && list.hasAttribute('data-fade-end')
    list.scrollTop = (list.scrollHeight - list.clientHeight) / 2
    await pause(500)
    const jump = q('.dy-command-jump-latest__button')
    const middle = list.hasAttribute('data-fade-start') && list.hasAttribute('data-fade-end') && getComputedStyle(list).maskImage.includes('linear-gradient')
    const arrow = Boolean(jump?.querySelector('svg') && !jump.textContent.includes('Latest') && jump.clientWidth === jump.clientHeight)
    return { agents, tools, focused, top, middle, arrow }
  })
  await capture('history')
  compactControls.bottom = await run(async () => {
    document.querySelector('.dy-command-jump-latest__button')?.click()
    const list = document.querySelector('.dy-command-messages')
    for (let i = 0; i < 40; i++) {
      if (!list.hasAttribute('data-fade-end') && list.scrollHeight - list.clientHeight - list.scrollTop < 3) return true
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    return false
  })
  await capture('bottom')
  window.setContentSize(420, 640)
  await wait(350)
  const navigation = await run(async () => {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
    const trigger = document.querySelector('button[aria-label="Open navigation"]')
    trigger.focus(); trigger.click(); await pause(350)
    const panel = document.querySelector('#nexus-navigation')
    const opened = panel.getAttribute('aria-modal') === 'true' && getComputedStyle(panel).visibility === 'visible' && panel.contains(document.activeElement)
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    for (let i = 0; i < 15 && (getComputedStyle(panel).visibility !== 'hidden' || document.activeElement !== trigger); i++) await pause(100)
    const closed = getComputedStyle(panel).visibility === 'hidden' && document.activeElement === trigger
    trigger.click(); await pause(350)
    document.querySelector('#nexus-nav-settings').click(); await pause(500)
    const menu = document.querySelector('#automnia-main[data-workspace=settings] .au-workspace-menu')
    const settingsReachable = Boolean(menu?.getClientRects().length) && panel.inert
    menu?.click(); await pause(350)
    const reopened = !panel.inert && panel.contains(document.activeElement)
    document.querySelector('#nexus-nav-chat').click(); await pause(350)
    const returned = reopened && Boolean(document.querySelector('#automnia-main[data-workspace=chat]')) && panel.inert
    const conversationPreserved = Boolean(document.querySelector('.dy-command-message[data-message-state=complete]'))
    return { ok: opened && closed && settingsReachable && returned && conversationPreserved, opened, closed, settingsReachable, returned, conversationPreserved }
  })

  // Verify the logo against actual runtime responses, including a failed startup.
  const gateway = []
  for (const [state, active] of [['starting', true], ['running', false], ['restarting', true], ['stopped', false]]) {
    await fetch(new URL(`/api/ui-smoke/responsive-gateway?state=${state}`, targetUrl))
    let observed = false
    for (let i = 0; i < 75; i++) {
      await wait(150)
      observed = await window.webContents.executeJavaScript(`document.querySelector('.dy-human-rail .dy-gateway-startup')?.dataset.active === ${JSON.stringify(String(active))}`)
      if (observed) break
    }
    await wait(650)
    const presentation = await run(() => {
      const indicator = document.querySelector('.dy-gateway-startup--inline')
      const style = getComputedStyle(indicator)
      return { active: indicator.dataset.active === 'true', width: indicator.getBoundingClientRect().width, transparent: style.backgroundColor === 'rgba(0, 0, 0, 0)', animation: getComputedStyle(indicator.querySelector('img')).animationName }
    })
    gateway.push({ state, ok: observed && presentation.transparent && (active ? presentation.width > 0 && presentation.animation === 'dy-gateway-startup-glow' : presentation.width === 0 && presentation.animation === 'none'), ...presentation })
    if (state === 'starting') await capture('gateway-starting')
    if (state === 'running') {
      await capture('gateway-ready')
      await run(() => { document.documentElement.dataset.duiTheme = 'white' })
      await wait(350)
      const contrast = await run(() => {
        const notice = document.querySelector('[data-gateway-startup-phase="healthy"]')?.closest('.dy-automnia-runtime-notifications')
        if (!notice || getComputedStyle(notice.closest('.dy-command-console')).backgroundColor !== 'rgb(255, 255, 255)') return []
        const text = notice.querySelectorAll(':scope > div:first-child span, .dy-automnia-runtime-head > *, .dy-automnia-runtime-copy > p, .dy-automnia-runtime-meta span')
        return [...text].map(node => {
          const [r, g, b, alpha = 1] = getComputedStyle(node).color.match(/[\d.]+/g).map(Number)
          const linear = value => {
            const channel = 1 - alpha * (1 - value / 255)
            return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4
          }
          return 1.05 / (.05 + .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b))
        })
      })
      gateway.push({ state: 'ready-white', ok: contrast.length >= 7 && contrast.every(ratio => ratio >= 4.5), contrast })
      await capture('gateway-ready-white')
      await run(() => { document.documentElement.dataset.duiTheme = 'dark' })
    }
  }

  // Explicit fullscreen keeps its existing dialog/focus behavior at both sizes.
  const fullscreen = []
  for (const width of [420, 1164]) {
    window.setContentSize(width, 720)
    await wait(350)
    const result = await run(async () => {
      const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
      document.querySelector('[aria-label="Chat options"]')?.click(); await pause(100)
      document.querySelector('button[aria-label="Open full-screen chat"]').click(); await pause(250)
      const panel = document.querySelector('[data-chat-fullscreen=true]')
      const rect = panel?.getBoundingClientRect()
      panel.querySelector('[aria-label="Chat options"]')?.click(); await pause(150)
      const links = panel.querySelector('#agent-chat-quick-links-trigger').getBoundingClientRect()
      const team = panel.querySelector('.au-team-button').getBoundingClientRect()
      const separate = links.width > 0 && team.width > 0 && (team.right <= links.left || links.right <= team.left || links.bottom <= team.top)
      panel.querySelector('[aria-label="Chat options"]')?.click(); await pause(150)
      const fits = rect?.left === 0 && rect?.right === innerWidth && rect?.top === 0 && rect?.bottom === innerHeight
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await pause(250)
      return { ok: Boolean(fits && separate && !document.querySelector('[data-chat-fullscreen=true]')), fits, separate }
    })
    fullscreen.push({ width, ...result })
  }

  await fetch(new URL('/api/ui-smoke/responsive-gateway?state=starting', targetUrl))
  if (!window.webContents.debugger.isAttached()) window.webContents.debugger.attach('1.3')
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await wait(5500)
  const reducedMotion = await run(() => {
    const indicator = document.querySelector('.dy-human-rail .dy-gateway-startup')
    return { active: indicator.dataset.active === 'true', noGlowAnimation: getComputedStyle(indicator.querySelector('img')).animationName === 'none', noTransition: getComputedStyle(indicator).transitionDuration === '0s' }
  })
  window.destroy()
  return { label: 'responsive-chat', compactControls, ok: Object.values(compactControls).every(Boolean) && layouts.every(result => result.ok) && navigation.ok && gateway.every(result => result.ok) && fullscreen.every(result => result.ok) && reducedMotion.active && reducedMotion.noGlowAnimation && reducedMotion.noTransition, layouts, navigation, gateway, fullscreen, reducedMotion }
}

module.exports = { inspectResponsiveChat }
