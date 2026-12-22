/* global document, getComputedStyle, innerWidth, Event,
   CustomEvent, KeyboardEvent, MouseEvent, HTMLInputElement, HTMLTextAreaElement */
const fs = require('node:fs')
const path = require('node:path')
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

function inspectAgentFrame() {
  const root = document.querySelector('[data-agent-workspace="refined"]')
  const grid = root?.querySelector('[data-agent-grid-mode]')
  const cards = [...(grid?.querySelectorAll('[data-agent-card]') || [])]
  const measure = element => {
    const rect = element.getBoundingClientRect()
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
  }
  const bounds = cards.map(card => {
    const rect = measure(card)
    const media = measure(card.querySelector('.agent-card-media'))
    const actions = measure(card.querySelector('.agent-card-actions'))
    const name = getComputedStyle(card.querySelector('.agent-card-name'))
    const role = getComputedStyle(card.querySelector('.agent-card-role'))
    const cleanHeading = !card.querySelector('.agent-card-kicker, .agent-card-specialty')
    const fields = [...card.querySelectorAll('.agent-card-details > div, .agent-card-simple-meta > div')]
    const aligned = fields.every(row => {
      const label = measure(row.querySelector('span'))
      const value = measure(row.querySelector('strong'))
      return Math.abs(label.left - measure(fields[0]).left) < 1 && Math.abs(value.right - measure(row).right) < 1 && label.right <= value.left
    })
    const buttonsFit = [...card.querySelectorAll('.agent-card-actions button')].every(button => {
      const buttonRect = measure(button)
      return buttonRect.left >= rect.left && buttonRect.right <= rect.right + 1 && button.scrollWidth <= button.clientWidth + 1
    })
    return { ...rect, mediaRatio: media.width / media.height, actionsBottom: actions.bottom, buttonsFit, cleanHeading, aligned, type: { name: name.fontSize, role: role.fontSize }, overflow: card.scrollWidth - card.clientWidth }
  })
  const statuses = [...document.querySelectorAll('[data-status-style="inline"] .dy-status-chip')].map(chip => ({
    text: chip.textContent,
    border: getComputedStyle(chip).borderTopWidth,
    background: getComputedStyle(chip).backgroundColor,
    width: chip.getBoundingClientRect().width,
  }))
  const slots = [...(root?.querySelectorAll('[data-slot-card]') || [])].map(slot => ({ width: slot.getBoundingClientRect().width, overflow: slot.scrollWidth - slot.clientWidth }))
  const partyPortraits = [...root.querySelectorAll('[data-slot-state="occupied"]')].map(slot => {
    const card = measure(slot)
    const portrait = measure(slot.querySelector('.active-party-avatar'))
    const image = slot.querySelector('.party-portrait-image')
    const css = getComputedStyle(slot)
    const gaps = { left: portrait.left - card.left - parseFloat(css.borderLeftWidth), top: portrait.top - card.top - parseFloat(css.borderTopWidth), bottom: card.bottom - portrait.bottom - parseFloat(css.borderBottomWidth) }
    const sharpCover = !image || (getComputedStyle(image).objectFit === 'cover' && getComputedStyle(image).filter === 'none' && image.naturalWidth > 0 && !slot.querySelector('.party-portrait-backdrop'))
    const centered = Math.abs(gaps.top - gaps.bottom) < 1 && Math.abs(portrait.width - portrait.height) < 1
    const fits = gaps.left >= 0 && gaps.top >= 0 && gaps.bottom >= 0 && portrait.right < card.right && portrait.width > 0
    return { gaps, aligned: (fits && centered) || Object.values(gaps).every(gap => Math.abs(gap) < 1), sharpCover, width: portrait.width, height: portrait.height }
  })
  const partyPortraitsAligned = partyPortraits.length > 0 && partyPortraits.every(portrait => portrait.aligned && portrait.sharpCover)
  const headerActionsFit = [...root.querySelectorAll('.active-party-actions button')].every(button => button.scrollWidth <= button.clientWidth + 1)
  const presentation = ['.agent-card-name', '.agent-card-heading', '.agent-card-simple-meta', '.agent-registry-pager-count', '[data-agent-view-choice]', '.active-party-actions button'].map(selector => {
    const node = root.querySelector(selector)
    if (!node) return { selector }
    const css = getComputedStyle(node)
    return { selector, height: css.height, minHeight: css.minHeight, maxHeight: css.maxHeight, padding: css.padding, border: css.border, background: css.background, shadow: css.boxShadow, after: getComputedStyle(node, '::after').content }
  })
  const mode = grid?.dataset.agentGridMode
  const alignedRows = mode === 'list' || bounds.every((card, index) => {
    const previous = bounds[index - 1]
    return !previous || Math.abs(card.top - previous.top) > 1 ||
      (Math.abs(card.bottom - previous.bottom) <= 1 && Math.abs(card.actionsBottom - previous.actionsBottom) <= 1)
  })
  const valid = alignedRows && bounds.length > 0 && bounds.every(card => card.width > 0 && card.height > 0 && card.cleanHeading && card.aligned && card.buttonsFit && card.actionsBottom <= card.bottom + 1 && card.overflow <= 1)
  const portraitLed = mode === 'list' || bounds.every(card => Math.abs(card.mediaRatio - .9) < .02)
  const flatStatus = statuses.length >= 6 && statuses.every(chip => chip.border === '0px' && chip.background === 'rgba(0, 0, 0, 0)')
  const shellFits = document.documentElement.scrollWidth <= innerWidth + 1
  return { ok: valid && portraitLed && flatStatus && shellFits && headerActionsFit && partyPortraitsAligned && slots.every(slot => slot.overflow <= 1), mode, alignedRows, shellFits, flatStatus, portraitLed, headerActionsFit, partyPortraitsAligned, partyPortraits, bounds, slots, statuses, presentation }
}

async function inspectAgentsWorkspace(window, { outputDir, viewport }) {
  const run = fn => window.webContents.executeJavaScript(`(${fn.toString()})()`)
  const capture = async label => {
    window.webContents.invalidate()
    await window.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
    await wait(400)
    const file = path.join(outputDir, `agents-${label}-${viewport.label}.png`)
    fs.writeFileSync(file, (await window.webContents.capturePage()).toPNG())
    return file
  }
  window.showInactive()
  window.webContents.setBackgroundThrottling(false)
  window.setContentSize(viewport.width, viewport.height)
  // Use the real controls in the authenticated fixture. Reloading would
  // cross the account boundary and reset its volatile sign-in session.
  const totalAgents = await run(async () => {
    document.hasFocus = () => true
    globalThis.dispatchEvent(new Event('focus'))
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
    for (let i = 0; i < 80 && !document.querySelector('#nexus-nav-agents'); i++) await pause(100)
    document.querySelector('#nexus-nav-agents').click()
    for (let i = 0; i < 80 && !document.querySelector('[data-agent-card]'); i++) await pause(100)
    if (document.querySelector('.dui-first-success')) throw new Error('Unexpected setup guide above the registry')
    ;[...document.querySelectorAll('[data-agent-view-choice]')].find(button => button.textContent.trim() === 'Simple')?.click()
    await pause(250)
    const cards = [...document.querySelectorAll('[data-agent-card]')]
    if (!cards.length) throw new Error('Missing fixture agents')
    for (const card of cards) {
      const pin = card.querySelector('[data-agent-pin-toggle]')
      for (const node of [pin, pin?.querySelector('svg')]) {
        if (!node) throw new Error('Missing star control')
        const style = getComputedStyle(node)
        if (style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.backgroundImage !== 'none' || parseFloat(style.borderWidth)) {
          throw new Error('Star surface: ' + [node.tagName, style.backgroundColor, style.backgroundImage, style.borderWidth].join(' '))
        }
      }
      if (pin?.getAttribute('aria-pressed') === 'false') pin.click()
      if (card.dataset.agentInParty === 'false') card.querySelector('.agent-card-action-primary').click()
    }
    return cards.length
  })
  await wait(1600)
  if (process.env.AUTOMNIA_UI_CHAT_TEAM === '1') {
    const { inspectTeamChat } = require('./chat-team-smoke.cjs')
    return inspectTeamChat({ run, capture, viewport, wait })
  }
  const modes = []
  const screenshots = []
  window.webContents.invalidate()
  await window.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
  await wait(400)
  const partyRect = await run(() => {
    const rect = document.querySelector('[data-dui-panel="active-party"]').getBoundingClientRect()
    return { x: Math.ceil(rect.left), y: Math.ceil(rect.top), width: Math.floor(rect.width), height: Math.floor(rect.height) }
  })
  const partyScreenshot = path.join(outputDir, `party-portraits-${viewport.label}.png`)
  fs.writeFileSync(partyScreenshot, (await window.webContents.capturePage(partyRect)).toPNG())
  screenshots.push(partyScreenshot)
  for (const label of ['Simple', 'Detailed', 'List']) {
    const mode = { Simple: 'grid8', Detailed: 'grid10', List: 'list' }[label]
    await window.webContents.executeJavaScript(`(async () => {
      for (let i = 0; i < 100; i++) {
        if (i % 10 === 0) {
          document.querySelector('#nexus-nav-agents')?.click()
          document.querySelectorAll('[data-agent-view-choice]').forEach(button => { if (button.textContent.trim() === ${JSON.stringify(label)}) button.click() })
        }
        if (document.querySelector('[data-agent-grid-mode="${mode}"] [data-agent-card]')) return
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      throw new Error('The ${label} registry view did not finish mounting')
    })()`)
    await wait(300)
    // Exercise every row as a user scrolls, including lazy portrait loading.
    await run(async () => {
      for (const card of document.querySelectorAll('[data-agent-card]')) {
        card.scrollIntoView({ block: 'nearest', behavior: 'instant' })
        await new Promise(resolve => setTimeout(resolve, 120))
      }
      document.querySelector('[data-agent-registry-scroll]')?.scrollTo({ top: 0, behavior: 'instant' })
      document.querySelector('#automnia-main')?.scrollTo({ top: 0, behavior: 'instant' })
      globalThis.scrollTo({ top: 0, behavior: 'instant' })
    })
    await wait(300)
    modes.push(await run(inspectAgentFrame))
    await run(async () => {
      const card = document.querySelector('[data-agent-card]')
      const before = card.getBoundingClientRect()
      const right = () => card.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }))
      right()
      await new Promise(resolve => setTimeout(resolve, 430))
      if (!document.querySelector('.registry-menu')) throw Error('Single right-click menu missing')
      document.querySelector('.registry-menu-layer').click()
      right()
      right()
      for (let i = 0; i < 40 && !card.querySelector('.agent-tty textarea'); i++) await new Promise(resolve => setTimeout(resolve, 70))
      await new Promise(resolve => setTimeout(resolve, 300))
      const tty = card.querySelector('.agent-tty')
      const box = tty?.getBoundingClientRect()
      if (!box || ['left','top','width','height'].some(key => Math.abs(box[key] - before[key]) > 2)
        || tty.scrollWidth > tty.clientWidth + 1 || tty.scrollHeight > tty.clientHeight + 1) throw Error('Terminal changed card geometry')
      tty.querySelector('[aria-label="Flip back"]').click()
      for (let i = 0; i < 40 && card.querySelector('.agent-tty'); i++) await new Promise(resolve => setTimeout(resolve, 70))
      if (card.querySelector('.agent-tty')) throw Error('Could not return to card')
      await new Promise(resolve => setTimeout(resolve, 250))
    })
    screenshots.push(await capture(label.toLowerCase()))
    await run(async () => {
      const pause = () => new Promise(resolve => setTimeout(resolve, 100))
      const [card, other] = document.querySelectorAll('[data-agent-card]')
      const dbl = node => node.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))
      const summaries = [...document.querySelectorAll('.registry-work')].map(node => node.title)
      for (const label of ['Telegram · Executing command', 'Cron · Reading file', 'Slack · Thinking']) {
        if (!summaries.includes(label)) throw new Error('Missing card work ' + label + ' in ' + summaries)
      }
      dbl(card.querySelector('button'))
      await pause()
      if (document.querySelector('.registry-quick')) throw new Error('Button opened composer')
      dbl(card)
      await pause()
      const field = card.querySelector('.registry-quick input')
      if (!field || document.activeElement !== field) throw new Error('Quick message missing focus')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'Quick message fixture')
      field.dispatchEvent(new Event('input', { bubbles: true }))
      dbl(other)
      await pause()
      if (other.querySelector('.registry-quick input').value) throw new Error('Draft crossed agents')
      dbl(card)
      await pause()
      if (card.querySelector('.registry-quick input').value !== 'Quick message fixture') throw new Error('Draft lost')
      if (card.scrollWidth > card.clientWidth + 1) throw new Error('Quick composer overflow')
    })
    screenshots.push(await capture(label.toLowerCase() + '-quick'))
    await run(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    await wait(100)
    if (viewport.label === 'desktop' && label === 'Detailed') {
      const tilt = await run(async () => {
        const card = document.querySelector('[data-agent-card]')
        const rect = card.getBoundingClientRect()
        card.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', bubbles: true, clientX: rect.right - 15, clientY: rect.top + 15 }))
        await new Promise(resolve => setTimeout(resolve, 210))
        const active = card.dataset.tilting
        const transform = getComputedStyle(card).transform
        card.dispatchEvent(new PointerEvent('pointerout', { pointerType: 'mouse', bubbles: true }))
        return { active, transform, reset: !card.dataset.tilting, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.duiMotion === 'reduced' }
      })
      if (!tilt.reset || (!tilt.reduced && (!tilt.active || !tilt.transform.startsWith('matrix3d')))) throw new Error('Tilt unavailable ' + JSON.stringify(tilt))
    }
  }
  if (process.env.AUTOMNIA_UI_PARTY_PORTRAITS_ONLY === '1') {
    window.destroy()
    return { label: viewport.label, ok: modes.every(mode => mode.ok), modes, screenshots }
  }

  const interactions = await run(async () => {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
    const setSearch = value => {
      const input = document.querySelector('input[aria-label="Search agents"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    ;[...document.querySelectorAll('[data-agent-view-choice]')].find(button => button.textContent.trim() === 'Simple').click()
    await pause(300)
    const card = document.querySelector('[data-agent-card]')
    const wasSelected = card.dataset.agentSelected
    card.focus()
    card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await pause(150)
    const keyboardSelection = card.dataset.agentSelected !== wasSelected
    const rosterCount = document.querySelectorAll('[data-agent-card]').length
    const targetId = card.dataset.agentId
    card.querySelector('.agent-card-action-primary').click(); await pause(200)
    const removed = document.querySelector(`[data-agent-card][data-agent-id="${targetId}"]`).dataset.agentInParty === 'false'
    document.querySelector(`[data-agent-card][data-agent-id="${targetId}"] .agent-card-action-primary`).click(); await pause(200)
    const deployed = document.querySelector(`[data-agent-card][data-agent-id="${targetId}"]`).dataset.agentInParty === 'true'
    document.querySelector('[data-agent-filter-pinned]').click(); await pause(200)
    const pinnedFiltered = document.querySelectorAll('[data-agent-card]').length === rosterCount
    for (let i = 0; i < rosterCount; i++) {
      document.querySelector('[data-agent-card][data-agent-pinned="true"] [data-agent-pin-toggle]')?.click()
      await pause(180)
    }
    const lastUnpinRecovers = document.querySelectorAll('[data-agent-card]').length === rosterCount && document.querySelector('[data-agent-filter-pinned]').getAttribute('aria-pressed') === 'false'
    setSearch('zzzxqv-no-agent-937')
    for (let i = 0; i < 50 && !document.querySelector('.agent-registry-empty'); i++) await pause(100)
    const empty = Boolean(document.querySelector('.agent-registry-empty'))
    document.querySelector('.agent-registry-empty button')?.click()
    for (let i = 0; i < 50 && document.querySelectorAll('[data-agent-card]').length !== rosterCount; i++) await pause(100)
    const clearFilters = document.querySelectorAll('[data-agent-card]').length === rosterCount
    const edit = document.querySelector('.agent-card-action-secondary')
    edit.click(); await pause(500)
    const editor = Boolean(document.querySelector('button[aria-label="Close agent settings"]')) && document.querySelector('input[placeholder="Agent name"]')?.value === document.querySelector('[data-agent-card] .agent-card-name')?.textContent.trim()
    document.querySelector('button[aria-label="Close agent settings"]')?.click(); await pause(300)
    document.documentElement.dataset.duiMotion = 'reduced'
    const reducedMotion = [...document.querySelectorAll('.party-agent-name')].every(name => getComputedStyle(name).animationName === 'none' && getComputedStyle(name).clipPath === 'none')
    return { keyboardSelection, deployed, removed, pinnedFiltered, lastUnpinRecovers, empty, clearFilters, editor, reducedMotion }
  })
  await run(() => { document.querySelector('.agent-card-action-secondary').click() })
  await wait(500)
  screenshots.push(await capture('settings'))
  await run(() => { document.querySelector('button[aria-label="Close agent settings"]').click() })
  await wait(300)
  // Check the same card and toolbar geometry at the larger accessibility size.
  await run(() => { document.documentElement.dataset.duiTextSize = 'extra-large' })
  await wait(200)
  const largeText = await run(inspectAgentFrame)
  screenshots.push(await capture('large-text'))
  const requestedAgent = await run(async () => {
    document.documentElement.dataset.duiTextSize = 'standard'
    const card = document.querySelector('[data-agent-card][data-agent-selected="false"]') || document.querySelector('[data-agent-card]')
    const name = card.querySelector('.agent-card-name').title
    card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await new Promise(resolve => setTimeout(resolve, 100))
    const field = card.querySelector('.registry-quick input')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'Direct registry turn')
    field.dispatchEvent(new Event('input', { bubbles: true }))
    const stats = async () => (await fetch('/api/ui-smoke/agent-turn-stream-stats')).json()
    const before = await stats()
    card.querySelector('.registry-quick button[type="submit"]').click()
    await new Promise(resolve => setTimeout(resolve, 900))
    const after = await stats()
    if (after.opened !== before.opened + 1 || after.agent !== card.dataset.agentId || card.querySelector('.registry-quick') || card.querySelector('.registry-work-source')?.textContent !== 'Chat') throw new Error('Quick message routing failed ' + JSON.stringify(after))
    card.querySelector('.agent-card-action-chat').click()
    return name
  })
  await wait(1000)
  const chat = await run(async () => {
    const composer = document.querySelector('.dy-command-textarea')
    const hadFocus = document.activeElement === composer
    const toggle = document.querySelector('.au-recipient-toggle')
    toggle.click()
    await new Promise(resolve => setTimeout(resolve, 300))
    const profiles = [...document.querySelectorAll('.dy-chat-profile')]
    const heights = profiles.map(profile => profile.getBoundingClientRect().height)
    toggle.click()
    const selectedAgent = document.querySelector('.dy-chat-profile[aria-pressed="true"] .dy-chat-profile__name')?.textContent
    if (!document.querySelector('.dy-chat-workspace')?.textContent.includes('Direct registry turn')) throw new Error('Missing quick message in Agent Chat')
    const typing = Boolean(composer && hadFocus && profiles.every(profile => profile.dataset.voicePhase === 'idle'))
    return { ok: profiles.length > 1 && heights.every(height => height > 0) && Math.max(...heights) - Math.min(...heights) < 1 && typing, selectedAgent, typing, heights, count: profiles.length }
  })
  screenshots.push(await capture('chat'))
  await run(async () => {
    const until = async predicate => {
      for (let i = 0; i < 60; i++) {
        if (predicate()) return
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      throw new Error('Timed out waiting for ' + predicate.toString())
    }
    if (!(await fetch('/api/ui-smoke/activity-finish', { method: 'POST' })).ok) throw new Error('Quick turn did not finish')
    const input = document.querySelector('.dy-command-textarea')
    await until(() => document.querySelector('.dy-chat-workspace')?.textContent.includes('Fixture completed.'))
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'Ordinary chat turn')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await until(() => document.querySelector('button[aria-label="Send message"]:enabled'))
    document.querySelector('button[aria-label="Send message"]').click()
    await until(() => document.querySelector('.dy-chat-workspace')?.textContent.includes('Private streaming answer continued'))
    const { agent } = await (await fetch('/api/ui-smoke/agent-turn-stream-stats')).json()
    document.querySelector('#nexus-nav-agents').click()
    const card = () => document.querySelector('[data-agent-card][data-agent-id="' + agent + '"]')
    await until(() => card()?.dataset.agentActivity === 'reply' && card()?.querySelector('.registry-work-action')?.textContent === 'Writing response')
    if (card().querySelector('.registry-work-source').textContent !== 'Chat' || card().textContent.includes('Private streaming answer')) throw new Error('Incorrect Agent Chat activity')
  })
  screenshots.push(await capture('chat-reply'))
  await run(async () => {
    if (!(await fetch('/api/ui-smoke/activity-finish', { method: 'POST' })).ok) throw new Error('Chat turn did not finish')
    for (let i = 0; i < 40; i++) {
      if (!document.querySelector('[data-agent-activity="reply"]') && document.querySelector('[data-agent-card] .registry-reply')) return
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    throw new Error('Missing registry notification after final answer')
  })
  window.destroy()
  return { label: viewport.label, ok: modes.every(mode => mode.ok) && largeText.ok && Object.values(interactions).every(Boolean) && chat.ok && chat.selectedAgent === requestedAgent && chat.count === totalAgents + 1, modes, largeText, interactions, chat, screenshots }
}

module.exports = { inspectAgentsWorkspace }
