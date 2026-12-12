const fs = require('node:fs')
const path = require('node:path')

async function runGatewayWorkspaceChecks(window, { outputDir, viewport }) {
  const overview = await window.webContents.executeJavaScript(`(${async function () {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
    const waitFor = async (condition, label) => {
      for (let attempt = 0; attempt < 100; attempt++) { if (condition()) return; await pause(80) }
      throw new Error(`Gateway check timed out: ${label}`)
    }
    const input = (element, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true })) }
    const select = (element, value) => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(element, value); element.dispatchEvent(new Event('change', { bubbles: true })) }
    const events = () => Array.from(document.querySelectorAll('.gw-event'))
    await fetch('/api/ui-smoke/gateway-workspace-reset', { method: 'POST' })
    localStorage.setItem('automnia-channel-activity-settings-v1', JSON.stringify({ retentionLimit: 50, autoTrim: true }))
    window.dispatchEvent(new Event('automnia-channel-activity-settings-changed'))
    document.querySelector('#nexus-nav-monitor')?.click()
    await waitFor(() => document.querySelector('#monitor-tab-gateway'), 'Monitor navigation')
    document.querySelector('#monitor-tab-gateway').click()
    await waitFor(() => events().length === 50 && document.querySelectorAll('[data-cron-job]').length === 8, 'first history and schedule pages')
    const tabs = [...document.querySelectorAll('[data-monitor-tab]')]
    const roundedSingleRowTabs = tabs.length === 4 && tabs.every(tab => {
      const text = tab.querySelector('.dui-button__label')
      return Math.abs(tab.getBoundingClientRect().top - tabs[0].getBoundingClientRect().top) < 2
        && parseFloat(getComputedStyle(tab).borderTopLeftRadius) >= 16
        && text && text.scrollWidth <= text.clientWidth + 1
    })
    const firstIds = events().map(event => event.dataset.eventId)
    document.querySelector('[aria-label="Older messages"]').click()
    await waitFor(() => events()[0]?.dataset.eventId === '9050', 'older history page')
    const olderPageWorks = events().length === 50 && events().every(event => !firstIds.includes(event.dataset.eventId))
    document.querySelector('[aria-label="Newer messages"]').click()
    await waitFor(() => events()[0]?.dataset.eventId === '9000', 'newer history page')
    const search = document.querySelector('input[placeholder="Search messages"]')
    input(search, 'quarterly revenue report')
    await waitFor(() => events().length === 1 && events()[0].dataset.eventId === '9065', 'search beyond the first page')
    const archiveSearchWorks = true
    input(search, '')
    await waitFor(() => events().length === 50, 'clear history search')
    select(document.querySelector('[aria-label="Filter channel"]'), 'telegram')
    select(document.querySelector('[aria-label="Filter direction"]'), 'outbound')
    await waitFor(() => events().length === 50 && events().every(event => event.dataset.direction === 'outbound' && event.querySelector('.gw-event__meta strong').textContent === 'Telegram'), 'channel and direction filters')
    const channelFiltersWork = true
    select(document.querySelector('[aria-label="Filter channel"]'), '')
    select(document.querySelector('[aria-label="Filter direction"]'), '')
    await waitFor(() => events()[0]?.dataset.eventId === '9000' && events().length === 50, 'restore live history')
    const details = events()[0].querySelector('details')
    details.querySelector('summary').click()
    const fullMessageVisible = details.open && details.textContent.includes('the full breakdown')
    details.querySelector('summary').click()
    const toggle = Array.from(document.querySelectorAll('.gw-traffic button')).find(button => button.textContent === 'Pause updates')
    toggle.click()
    await waitFor(() => toggle.textContent === 'Resume updates', 'pause live updates')
    const pauseWorks = toggle.getAttribute('aria-pressed') === 'true'
    toggle.click()
    const jobSearch = document.querySelector('input[placeholder="Find a schedule…"]')
    input(jobSearch, 'automated job 20')
    await waitFor(() => document.querySelectorAll('[data-cron-job]').length === 1 && document.querySelector('.gw-job h4').textContent.includes('20'), 'schedule search')
    input(jobSearch, '')
    await waitFor(() => document.querySelectorAll('[data-cron-job]').length === 8, 'clear schedule search')
    document.querySelector('[aria-label="Next scheduled runs"]').click()
    await waitFor(() => document.querySelector('.gw-page-indicator').textContent.includes('Page 2 of 3'), 'second schedule page')
    document.querySelector('[aria-label="Next scheduled runs"]').click()
    await waitFor(() => document.querySelectorAll('[data-cron-job]').length === 4, 'last schedule page')
    const schedulePaginationWorks = document.querySelector('.gw-page-indicator').textContent.includes('Page 3 of 3')
    document.querySelector('[aria-label="Previous scheduled runs"]').click()
    await pause(60)
    document.querySelector('[aria-label="Previous scheduled runs"]').click()
    await waitFor(() => document.querySelector('.gw-job h4')?.textContent.endsWith('1'), 'restore first schedule page')
    const jobDetails = document.querySelector('.gw-job__details')
    jobDetails.querySelector('summary').click()
    await waitFor(() => jobDetails.querySelector('[data-run-status="ok"]')?.textContent === 'Succeeded', 'recent scheduled runs')
    jobDetails.querySelector('summary').click()
    document.querySelector('[aria-label^="Run UI smoke automated job 1 now"]').click()
    await waitFor(() => document.querySelector('[role="status"]')?.textContent.includes('Finished scheduled run') || document.body.textContent.includes('Finished scheduled run UI smoke automated job 1.'), 'manual run')
    const list = document.querySelector('.gw-event-list')
    list.scrollTop = list.scrollHeight
    const historyScrolls = list.scrollTop > 0
    list.scrollTop = 0
    const traffic = document.querySelector('.gw-traffic').getBoundingClientRect()
    const schedules = document.querySelector('.gw-schedules').getBoundingClientRect()
    const responsive = innerWidth <= 1000 ? schedules.top >= traffic.bottom - 1 : schedules.left >= traffic.right - 1
    const noOverflow = document.documentElement.scrollWidth <= innerWidth + 2 && Array.from(document.querySelectorAll('.gw-surface')).every(element => element.scrollWidth <= element.clientWidth + 2)
    const footersVisible = innerWidth <= 1000 || Array.from(document.querySelectorAll('.gw-surface > footer')).every(element => element.getBoundingClientRect().bottom <= innerHeight)
    await waitFor(() => events().length === 50 && events()[0]?.dataset.eventId === '9000', 'unfiltered overview')
    const results = { roundedSingleRowTabs, olderPageWorks, archiveSearchWorks, channelFiltersWork, fullMessageVisible, pauseWorks, schedulePaginationWorks, historyScrolls, responsive, noOverflow, footersVisible }
    const layout = Array.from(document.querySelectorAll('.gw-layout,.gw-gateway-panel,.gw-surface,.gw-list-footer,.dy-monitor-body,.dy-monitor-shell,.dy-monitor-tabs')).map(element => { const rect = element.getBoundingClientRect(), css = getComputedStyle(element); return { class: element.className, top: rect.top, bottom: rect.bottom, height: rect.height, width: rect.width, scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, minHeight: css.minHeight, flex: css.flex, overflow: css.overflow } })
    await waitFor(() => !document.querySelector('.gw-job__actions [aria-label^="Edit schedule"]').disabled, 'manual run refresh settled')
    return { ...results, layout }
  }})()`)
  await new Promise(resolve => setTimeout(resolve, 180))
  const screenshotPath = path.join(outputDir, `gateway-workspace-${viewport.label}.png`)
  fs.writeFileSync(screenshotPath, (await window.webContents.capturePage()).toPNG())
  await window.webContents.executeJavaScript(`document.querySelector('.gw-job__actions [aria-label^="Edit schedule"]').click()`)
  await new Promise(resolve => setTimeout(resolve, 180))
  const editorScreenshot = path.join(outputDir, `gateway-editor-${viewport.label}.png`)
  fs.writeFileSync(editorScreenshot, (await window.webContents.capturePage()).toPNG())
  const editor = await window.webContents.executeJavaScript(`(${async function () {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
    const waitFor = async (condition, label) => { for (let attempt = 0; attempt < 100; attempt++) { if (condition()) return; await pause(80) }; throw new Error(`Gateway editor timed out: ${label}`) }
    const input = (element, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true })) }
    const dialog = () => document.querySelector('.gw-cron-editor')
    const save = () => dialog().querySelector('button[type="submit"]')
    const unchangedDisabled = save().disabled
    const name = dialog().querySelector('.gw-field input')
    input(name, 'Renamed schedule for smoke review')
    await waitFor(() => !save().disabled, 'name change')
    save().click()
    await waitFor(() => !dialog() && document.querySelector('.gw-job h4')?.textContent === 'Renamed schedule for smoke review', 'saved schedule refresh')
    const edits = (await (await fetch('/api/ui-smoke/gateway-workspace-edits')).json()).edits
    const dirtyFieldsOnly = edits.length === 1 && edits[0].name === 'Renamed schedule for smoke review' && !('schedule' in edits[0]) && !('message' in edits[0])
    document.querySelector('.gw-job__actions [aria-label^="Edit schedule"]').click()
    await waitFor(() => dialog(), 'reopen editor')
    input(dialog().querySelector('.gw-mono-input'), '0m')
    await waitFor(() => save().disabled, 'invalid interval rejected')
    const invalidIntervalBlocked = Boolean(dialog().querySelector('[role="status"]')?.textContent.includes('interval'))
    dialog().querySelector('input[value="cron"]').click()
    await waitFor(() => dialog().querySelector('input[placeholder="Gateway default"]'), 'cron fields')
    input(dialog().querySelector('input[placeholder="Gateway default"]'), 'Not/AZone')
    await waitFor(() => save().disabled, 'invalid timezone rejected')
    const invalidTimezoneBlocked = true
    input(dialog().querySelector('input[placeholder="Gateway default"]'), 'America/New_York')
    await waitFor(() => !save().disabled, 'valid timezone')
    const focused = dialog().querySelector('.gw-field input')
    focused.focus()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await waitFor(() => dialog()?.querySelector('.gw-discard'), 'unsaved change review')
    const focusContained = dialog().contains(document.activeElement)
    Array.from(dialog().querySelectorAll('button')).find(button => button.textContent === 'Keep editing').click()
    const dialogFits = dialog().getBoundingClientRect().width <= innerWidth && dialog().getBoundingClientRect().height <= innerHeight
    const bodyScrolls = dialog().querySelector('.dui-dialog__body').scrollHeight >= dialog().querySelector('.dui-dialog__body').clientHeight
    return { unchangedDisabled, dirtyFieldsOnly, invalidIntervalBlocked, invalidTimezoneBlocked, focusContained, dialogFits, bodyScrolls }
  }})()`)
  await new Promise(resolve => setTimeout(resolve, 180))
  const cronScreenshot = path.join(outputDir, `gateway-cron-${viewport.label}.png`)
  fs.writeFileSync(cronScreenshot, (await window.webContents.capturePage()).toPNG())
  await window.webContents.executeJavaScript(`(async () => { const pause = ms => new Promise(resolve => setTimeout(resolve, ms)); const dialog = document.querySelector('.gw-cron-editor'); dialog.querySelector('[aria-label="Close dialog"]').click(); for (let n = 0; n < 30 && !dialog.querySelector('.gw-discard'); n++) await pause(30); Array.from(dialog.querySelectorAll('button')).find(button => button.textContent === 'Discard')?.click(); for (let n = 0; n < 30 && document.querySelector('.gw-cron-editor'); n++) await pause(30); if (document.querySelector('.gw-cron-editor')) throw new Error('Schedule editor did not close after discarding changes') })()`)
  const { layout, ...overviewChecks } = overview
  const checks = { ...overviewChecks, ...editor }
  window.destroy()
  return { ok: Object.values(checks).every(Boolean), viewport: viewport.label, checks, layout, screenshotPath, editorScreenshot, cronScreenshot }
}

async function inspectGatewayWorkspace(window, options) {
  try { return await runGatewayWorkspaceChecks(window, options) } catch (error) {
    fs.writeFileSync(path.join(options.outputDir, `gateway-failure-${options.viewport.label}.png`), (await window.webContents.capturePage()).toPNG())
    const state = await window.webContents.executeJavaScript(`({ events: Array.from(document.querySelectorAll('.gw-event')).slice(0, 2).map(event => ({ id: event.dataset.eventId, text: event.textContent })), footer: document.querySelector('.gw-traffic .gw-list-footer')?.textContent, error: document.querySelector('.gw-inline-notice')?.textContent })`)
    console.error('[gateway-smoke]', JSON.stringify(state))
    throw error
  }
}
module.exports = { inspectGatewayWorkspace }
