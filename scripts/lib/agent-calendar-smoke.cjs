const fs = require('node:fs')
const path = require('node:path')

async function inspectAgentCalendar(window, { outputDir, viewport }) {
  const run = fn => window.webContents.executeJavaScript(`(${fn.toString()})()`)
  await run(async function () {
    await fetch('/api/ui-smoke/gateway-workspace-reset', { method: 'POST' })
    document.querySelector('#nexus-nav-monitor')?.click()
    for (let i = 0; i < 80 && !document.querySelector('#monitor-tab-heartbeat'); i++) await new Promise(resolve => setTimeout(resolve, 60))
    document.querySelector('#monitor-tab-heartbeat')?.click()
    for (let i = 0; i < 80 && !document.querySelector('.dy-agent-calendar__event'); i++) await new Promise(resolve => setTimeout(resolve, 60))
    if (document.querySelector('#monitor-tab-heartbeat')?.getAttribute('aria-label') !== 'Calendar') throw new Error('Calendar tab is missing')
    if (!document.querySelector('.dy-agent-calendar__event')) throw new Error('Calendar did not display existing jobs')
  })
  await new Promise(resolve => setTimeout(resolve, 300))
  fs.writeFileSync(path.join(outputDir, `agent-calendar-month-${viewport.label}.png`), (await window.webContents.capturePage()).toPNG())
  let dayCapture
  const captureDay = details => {
    if (details.message === 'capture-day') dayCapture = window.webContents.capturePage().then(image =>
      fs.writeFileSync(path.join(outputDir, 'agent-calendar-day-' + viewport.label + '.png'), image.toPNG()))
  }
  window.webContents.on('console-message', captureDay)
  const details = await run(async function () {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
    const wait = async (check, label) => {
      for (let i = 0; i < 100; i++) { if (check()) return; await pause(40) }
      throw new Error(label)
    }
    const calendar = document.querySelector('.dy-agent-calendar')
    const click = (text) => Array.from(calendar.querySelectorAll('button')).find(button => button.textContent.trim().startsWith(text))?.click()
    const fill = (input, value) => {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set
      setter.call(input, value)
      input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    }
    async function saveTask({ title, hourly } = {}) {
      await wait(() => document.querySelector('.dy-agent-calendar__form'), 'Task form did not open')
      const form = document.querySelector('.dy-agent-calendar__form')
      fill(form.querySelector('textarea'), 'Inspect calendar fixture only.')
      fill(form.querySelector('input[maxlength="80"]'), title)
      if (hourly) fill(form.querySelector('option[value="hourly"]').parentElement, 'hourly')
      const button = document.querySelector(`button[form="${CSS.escape(form.id)}"]`)
      await wait(() => button && !button.disabled, 'Task form stayed disabled')
      button.click()
      await wait(() => !document.querySelector('.dy-agent-calendar__form'), 'Task form did not save')
    }
    const center = calendar.querySelectorAll('.dy-agent-calendar__cell[data-outside="false"] .dy-calendar-open-day')[12]
    const chosen = center.parentElement.dataset.date
    center.scrollIntoView({ block: 'center', behavior: 'instant' })
    const rect = center.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    if (hit !== center) throw new Error('Calendar center covered by ' + hit.outerHTML.slice(0, 150))
    center.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await pause(40)
    if (document.querySelector('.dy-agent-calendar__form')) throw new Error('First click opened schedule form')
    center.focus()
    center.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight', bubbles:true}))
    if (document.activeElement?.parentElement !== center.parentElement.nextElementSibling) throw new Error('Keyboard calendar navigation failed')
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowLeft', bubbles:true}))
    if (document.activeElement !== center) throw new Error('Keyboard calendar navigation did not restore focus')
    center.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))
    await wait(() => calendar.querySelector('[data-day="true"]'), 'Double click did not open Day')
    const dayCells = [...calendar.querySelectorAll('[data-day="true"] .dy-agent-calendar__cell')]
    if (dayCells.length < 23 || dayCells.length > 25 || dayCells.some(cell => cell.dataset.date !== chosen)) throw new Error('Wrong day or incomplete hourly view')
    await pause(440)
    const dayGrid = calendar.querySelector('[data-day="true"]')
    const target = dayGrid.querySelector('[data-current="true"]') || dayGrid.querySelector('[data-hour="8"]')
    const rectDay = dayGrid.getBoundingClientRect()
    if (target && (target.getBoundingClientRect().bottom <= rectDay.top || target.getBoundingClientRect().top >= rectDay.bottom)) throw new Error('Day did not scroll to useful hours')
    console.log('capture-day')
    await pause(240)
    click('Month')
    await wait(() => calendar.querySelector('.dy-calendar-open-day'), 'Could not return to selected month')
    const monthSlots = [...calendar.querySelectorAll('.dy-agent-calendar__slot:not(:disabled)')]
    if (calendar.parentElement.querySelector('.dy-agent-calendar__heartbeat')) throw new Error('Unexpected heartbeat panel')
    if (!document.querySelector('#nexus-nav-monitor').getClientRects().length) throw new Error('Monitor navigation disappeared')
    const title = 'Inspect assets ' + innerWidth
    monthSlots[Math.min(5, monthSlots.length - 1)].click()
    await saveTask({ title })
    const dated = (await (await fetch('/api/shifts')).json()).shifts.find(job => job.name === title)
    if (dated?.scheduleKind !== 'at' || !Number.isFinite(Date.parse(dated.schedule))) throw new Error('Dated task was not persisted')
    const eventIn = slot => [...slot.parentElement.querySelectorAll('.dy-agent-calendar__event')].find(button => button.textContent.includes(title))
    const context = element => element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    const command = async label => {
      const find = () => [...document.querySelectorAll('.dy-calendar-menu button')].find(button => button.textContent.startsWith(label))
      await wait(find, label + ' missing')
      find().click()
    }
    if (monthSlots.length >= 6) {
      await wait(() => eventIn(monthSlots[5]), 'Saved task is missing')
      context(eventIn(monthSlots[5]))
      await command('Copy task')
      await pause(50)
      context(monthSlots[2])
      await command('Paste task')
      await wait(() => eventIn(monthSlots[2]), 'Paste failed')
      const drag = async (from, to, shiftKey) => {
        const dataTransfer = new DataTransfer()
        const options = { dataTransfer, shiftKey, bubbles: true, cancelable: true }
        eventIn(monthSlots[from]).dispatchEvent(new DragEvent('dragstart', options))
        monthSlots[to].dispatchEvent(new DragEvent('drop', options))
        await wait(() => eventIn(monthSlots[to]), 'Drag failed')
        if (Boolean(eventIn(monthSlots[from])) !== shiftKey) throw new Error('Drag mode mismatch')
      }
      await drag(2, 3, false)
      await drag(3, 4, true)
      context(eventIn(monthSlots[4]))
      await command('Delete job')
      await wait(() => document.querySelector('[role="dialog"] button'), 'Delete confirmation missing')
      ;[...document.querySelectorAll('[role="dialog"] button')].find(button => button.textContent.trim() === 'Delete job').click()
      await wait(() => !eventIn(monthSlots[4]), 'Delete failed')
    }
    click('12 hours')
    await wait(() => calendar.querySelectorAll('[data-view="hours"] .dy-agent-calendar__slot').length === 12, '12-hour view is incomplete')
    click('Select hours')
    await wait(() => calendar.textContent.includes('Select all upcoming'), 'Hour selection mode did not open')
    click('Select all upcoming')
    await wait(() => calendar.querySelectorAll('.dy-agent-calendar__slot[aria-pressed="true"]').length === 11, 'Upcoming hours were not selected')
    const selected = calendar.querySelectorAll('.dy-agent-calendar__slot[aria-pressed="true"]').length
    if (selected !== 11) throw new Error('Upcoming hourly selection is incorrect')
    click('Schedule selected')
    await saveTask({ title: 'Slot sweep' })
    await wait(() => calendar.textContent.includes('11 tasks scheduled.'), 'Selected hourly tasks did not save')
    click('+ Schedule task')
    await saveTask({ title: 'Hourly agent sweep', hourly: true })
    const jobs = (await (await fetch('/api/shifts')).json()).shifts
    const recurring = jobs.find(job => job.name === 'Hourly agent sweep')
    return { selected, recurring: recurring?.scheduleKind === 'cron', earliest: recurring?.schedule, noHorizontalOverflow: document.documentElement.scrollWidth <= innerWidth + 1 }
  })
  await new Promise(resolve => setTimeout(resolve, 300))
  fs.writeFileSync(path.join(outputDir, `agent-calendar-hours-${viewport.label}.png`), (await window.webContents.capturePage()).toPNG())
  window.webContents.off('console-message', captureDay)
  await dayCapture
  return { ok: details.recurring && details.noHorizontalOverflow, viewport, ...details }
}

module.exports = { inspectAgentCalendar }
