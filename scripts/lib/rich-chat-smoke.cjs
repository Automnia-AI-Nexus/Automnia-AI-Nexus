async function inspectRichChat(window, { viewport, outputDir }) {
  const captures = []
  const capture = (details) => {
    if (!/^review-(working|response|plugins|channels|logs|model|permissions|recruit|steps)$/.test(details.message)) return
    void window.webContents.capturePage()
    window.webContents.invalidate()
    captures.push(new Promise(resolve => setTimeout(resolve, 110)).then(() => window.webContents.capturePage()).then(image => {
      require('node:fs').writeFileSync(require('node:path').join(outputDir, details.message + '-' + viewport.label + '.png'), image.toPNG())
    }))
  }
  window.webContents.on('console-message', capture)
  const result = await window.webContents.executeJavaScript(`(${(async function () {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
    const until = async predicate => {
      for (let index = 0; index < 100; index++) {
        const found = predicate()
        if (found) return found
        await pause(50)
      }
    }
    document.querySelector('#nexus-nav-chat')?.click()
    await pause(400)
    document.querySelector('.au-recipient-toggle')?.click()
    const profile = await until(() => document.querySelectorAll('.dy-chat-profile')[1])
    profile?.click()
    await pause(250)
    const composer = await until(() => document.querySelector('textarea[aria-label="Command console message"]'))
    if (!composer) throw new Error('Agent Chat did not open')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(composer, 'Check the assets')
    composer.dispatchEvent(new Event('input', { bubbles: true }))
    const send = await until(() => document.querySelector('button[aria-label="Send message"]:not(:disabled)'))
    send?.click()
    const timeline = await until(() => document.querySelector('.dy-work-timeline--live'))
    if (!timeline) throw new Error('Live activity did not appear')
    await fetch('/api/ui-smoke/response-polish?phase=tools', { method: 'POST' })
    await until(() => timeline.querySelector('.dy-work-timeline__announcement')?.textContent.includes('Editing'))
    await pause(400)
    console.log('review-working')
    await pause(250)
    const collapsed = !timeline.querySelector('.dy-work-timeline__count')
    const portrait = Boolean(document.querySelector('[data-agent-active="true"] .dy-command-message-avatar img'))
    const avatar = document.querySelector('[data-agent-active="true"] .dy-command-message-avatar')
    if (avatar && avatar.getBoundingClientRect().left - avatar.closest('.dy-command-message').getBoundingClientRect().left < 2) throw new Error('Avatar ring clipped')
    const noLiveDetails = !timeline.querySelector('.dy-chat-response-details')
    timeline.querySelector('summary').click()
    const expanded = Boolean(await until(() => timeline.querySelector('.dy-work-timeline__count')))
    await fetch('/api/ui-smoke/response-polish?phase=final', { method: 'POST' })
    const image = await until(() => {
      const node = document.querySelector('.dy-artifact-image img')
      return node?.naturalWidth ? node : undefined
    })
    let clipboard = false
    if (image && navigator.clipboard) {
      Object.defineProperty(navigator.clipboard, 'write', { configurable: true, value: async ([item]) => {
        clipboard = (await item.getType('image/png')).size > 0
      } })
      image.closest('.dy-chat-image-frame').querySelector('button[aria-label="Copy image"]').click()
      await until(() => clipboard)
    }
    const tasks = document.querySelectorAll('.dy-reply-task input').length
    const callout = Boolean(document.querySelector('.dy-reply-callout[data-kind="note"]'))
    const audio = Boolean(document.querySelector('audio.dy-chat-media-player'))
    const completed = await until(() => timeline.matches('[data-status-kind="finished"]') && timeline)
    if (!completed) throw new Error('Completed activity missing')
    const heading = completed.querySelector('.dy-work-timeline__heading')
    if (completed.open) {
      heading.click()
      await until(() => !completed.querySelector('.dy-work-timeline__body'))
    }
    heading.click()
    const details = await until(() => completed.querySelector('.dy-work-timeline__body > .dy-chat-response-details:last-child'))
    const bookmark = details?.querySelector('.dy-response-bookmark button')
    if (!bookmark) throw new Error('Bookmark missing from response details')
    const finishedDetails = !details.querySelector('summary') && bookmark.getClientRects().length > 0
    if (!finishedDetails) throw new Error('Worked must reveal response details below activity in one click')
    bookmark.click()
    if (!await until(() => bookmark.getAttribute('aria-pressed') === 'true')) throw new Error('Response bookmark failed to save')
    bookmark.click()
    await until(() => bookmark.getAttribute('aria-pressed') === 'false')
    const accessControl = document.querySelector('.dui-project-folder-control__compact-trigger')
    const access = accessControl?.textContent.trim()
    const fullAccessStyled = access === 'Full access' && accessControl.dataset.access === 'full'
    const step = completed.querySelector('details.dy-work-step')
    if (step) {
      step.querySelector('summary').click()
      // Capture the expanded content after Electron has painted the disclosure.
      await until(() => step.querySelector('.dy-work-step__content'))
      await Promise.allSettled(completed.getAnimations({ subtree: true })
        .filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime))
        .map(animation => animation.finished))
      step.scrollIntoView({ block: 'center', behavior: 'instant' })
      console.log('review-steps')
      await pause(300)
      step.open = false
    }
    completed.removeAttribute('open')
    await pause(380)
    console.log('review-response')
    await pause(300)
    document.querySelector('.dy-chat-composer-hint').click()
    const modelSwitch = await until(() => document.querySelector('.dy-chat-model-menu__switch'))
    if (!modelSwitch || getComputedStyle(modelSwitch).backgroundColor !== 'rgba(0, 0, 0, 0)') throw new Error('Model background is not clear')
    await pause(200)
    console.log('review-model')
    await pause(300)
    modelSwitch.click()
    const back = await until(() => document.querySelector('.dy-chat-model-menu__back'))
    back.click()
    await pause(70)
    document.querySelector('.dy-chat-model-menu').dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}))
    accessControl.click()
    await until(() => document.querySelector('.dui-project-folder-control__panel.is-floating'))
    await pause(250)
    console.log('review-permissions')
    await pause(300)
    document.querySelector('.dui-project-folder-control__head button')?.click()
    document.querySelector('#nexus-nav-plugins')?.click()
    const plugin = await until(() => document.querySelector('.dy-plugins-panel--compact .dy-plugin-row'))
    const compactPlugin = Boolean(plugin && !plugin.querySelector('.dy-plugin-card-stat'))
    if (document.querySelector('.dy-plugins-update-all')) throw new Error('Bulk plugin updates must not be offered')
    plugin?.querySelector('.dy-plugin-row-manage')?.click()
    const pluginManagement = Boolean(await until(() => plugin?.querySelector('.dy-plugin-row-setup') && plugin.querySelector('.dy-plugin-row-refresh')))
    await pause(300)
    console.log('review-plugins')
    await pause(250)
    const registryInput = document.querySelector('[data-plugin-search]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(registryInput, 'calendar')
    registryInput.dispatchEvent(new Event('input', { bubbles: true }))
    await pause(80)
    const scopes = document.querySelectorAll('[aria-label="Plugin search scope"] button')
    scopes[1].click()
    if (!await until(() => document.querySelector('.dy-plugin-search-results')?.textContent.includes('Calendar fixture'))) throw new Error('ClawHub query not transferred')
    scopes[0].click()
    if (!await until(() => !document.querySelector('.dy-plugin-search-results') && registryInput.value === 'calendar')) throw new Error('Registry query not restored')
    document.querySelector('#nexus-nav-monitor')?.click()
    const gateway = await until(() => document.querySelector('#monitor-tab-gateway'))
    gateway?.click()
    const receipt = await until(() => document.querySelector('.gw-event__details summary'))
    if (!receipt) throw new Error('Channel history did not load')
    receipt.click()
    if (!await until(() => document.querySelector('.gw-event__body button[aria-label="Copy message"]'))) throw new Error('Message copy unavailable')
    await pause(500)
    console.log('review-channels')
    await pause(350)
    const logs = document.querySelector('#monitor-tab-logs')
    logs?.click()
    if (!await until(() => document.querySelector('.dy-monitor-log-surface__head img')) || document.querySelector('.dy-monitor-logs-hero__stats')) throw new Error('Logs header did not render')
    await pause(420)
    console.log('review-logs')
    await pause(350)
    document.querySelector('#nexus-nav-agents')?.click()
    const recruit = await until(() => document.querySelector('button[data-tone="recruit"]'))
    if (recruit) {
      recruit.click()
      const modal = await until(() => document.querySelector('[data-dui-modal="recruit-agent"]'))
      if (modal) {
        const template = await until(() => modal.querySelector('button[data-template-id="academic-geographer"]'))
        if (!template) throw new Error('Geographer not listed')
        template.click()
        if (!await until(() => modal.querySelector('.dui-recruit-guide__avatar')?.textContent.includes('🗺'))) throw new Error('Missing template emoji')
        await pause(1600)
        console.log('review-recruit')
        await pause(300)
      }
    }
    return { collapsed, expanded, portrait, clipboard, tasks, callout, audio, access, fullAccessStyled, compactPlugin, pluginManagement, noLiveDetails, finishedDetails }
  }).toString()})()`)
  window.webContents.off('console-message', capture)
  await Promise.all(captures)
  return { viewport, ...result, ok: result.collapsed && result.expanded && result.portrait && result.clipboard && result.tasks === 2 && result.callout && result.audio && (['Access', 'Ask for approval'].includes(result.access) || result.fullAccessStyled) && result.compactPlugin && result.pluginManagement && result.noLiveDetails && result.finishedDetails }
}

module.exports = { inspectRichChat }
