const fs = require('node:fs')
const path = require('node:path')

async function inspectAgentCalendar(window, { outputDir, viewport }) {
  const run = fn => window.webContents.executeJavaScript(`(${fn.toString()})()`)
  await run(async function () {
    await fetch('/api/ui-smoke/gateway-workspace-reset', { method: 'POST' })
    for (let i = 0; i < 100 && !document.querySelector('#nexus-nav-calendar'); i++) await new Promise(resolve => setTimeout(resolve, 80))
    const buttons = [...document.querySelectorAll('button[id^="nexus-nav-"]')]
    const calendar = document.querySelector('#nexus-nav-calendar')
    if (!calendar || !calendar.querySelector('svg') || buttons[buttons.indexOf(calendar) + 1]?.id !== 'nexus-nav-monitor') {
      throw new Error('Calendar should have its own icon immediately above Monitor')
    }
    calendar.click()
    for (let i = 0; i < 120 && !document.querySelector('.dy-agent-calendar__event'); i++) await new Promise(resolve => setTimeout(resolve, 75))
    if (!document.querySelector('.dy-agent-calendar__event')) throw new Error('Calendar did not display existing jobs')
  })
  await new Promise(resolve => setTimeout(resolve, 300))
  fs.writeFileSync(path.join(outputDir, `agent-calendar-month-${viewport.label}.png`), (await window.webContents.capturePage()).toPNG())
  // Use native pointer events to exercise hit testing, cancellation and click suppression.
  async function dragRange(cancel = false) {
    const points = await run(function () {
      const slots = [...document.querySelectorAll('.dy-agent-calendar__slot:not(:disabled)')]
      const middle = slots[Math.floor(slots.length / 2)]
      middle.scrollIntoView({ block: 'center', behavior: 'instant' })
      const grid = middle.closest('.dy-agent-calendar__grid').getBoundingClientRect()
      const visible = slots.map(slot => slot.getBoundingClientRect()).filter(r => r.top >= grid.top + 22 && r.bottom < grid.bottom - 22)
      if (visible.length < 3) throw new Error('Not enough visible calendar slots for drag')
      return [visible[2], visible[0]].map(r => ({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }))
    })
    const send = (type, point) => window.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1, modifiers: type === 'mouseMove' ? ['leftButtonDown'] : [] })
    send('mouseDown', points[0])
    send('mouseMove', points[1])
    await new Promise(resolve => setTimeout(resolve, 100))
    if (cancel) window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
    send('mouseUp', points[1])
    await new Promise(resolve => setTimeout(resolve, 120))
    const count = await run(function () {
      if (document.querySelector('.dy-agent-calendar__form')) throw new Error('Drag caused a stray click')
      return document.querySelectorAll('.dy-agent-calendar__slot[aria-pressed="true"]').length
    })
    if (cancel ? count !== 0 : count < 3) throw new Error('Unexpected drag selection size ' + count)
  }
  await run(function () { document.querySelector('[aria-label="Next calendar period"]').click() })
  await new Promise(resolve => setTimeout(resolve, 240))
  await dragRange(true)
  await dragRange()
  // Persist the dragged dates, then reuse that same task across dragged hours.
  async function saveDragged() {
    await run(async function () {
      const waitFor = async check => {
        for (let i = 0; i < 100; i++) {
          if (check()) return
          await new Promise(resolve => setTimeout(resolve, 40))
        }
        throw new Error('Dragged task not ready')
      }
      const get = selector => document.querySelector(selector)
      const slots = document.querySelectorAll('.dy-agent-calendar__slot[aria-pressed=true]')
      const count = slots.length
      const hours = get('.dy-agent-calendar__grid').dataset.view === 'hours'
      const title = hours ? 'Dragged hours' : 'Dragged dates'
      const set = (el, value) => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value)
        el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
      }
      const open = [...document.querySelectorAll('.dy-agent-calendar button')].find(b => b.textContent.startsWith('Schedule selected'))
      open.click()
      await waitFor(() => get('.dy-agent-calendar__form'))
      const form = get('.dy-agent-calendar__form')
      if (form.querySelectorAll('.dy-calendar-run-list time').length !== count) throw new Error('Wrong range preview')
      const message = form.querySelector('textarea')
      if (hours) {
        const copy = [...form.querySelectorAll('option')].find(option => option.textContent.includes('Dragged dates'))
        if (!copy) throw new Error('Existing task missing')
        set(copy.parentElement, copy.value)
        await waitFor(() => message.value === 'Review the range.')
      } else set(message, 'Review the range.')
      set(form.querySelector('input[maxlength="80"]'), title)
      const submit = document.querySelector('button[form="' + CSS.escape(form.id) + '"]')
      await waitFor(() => !submit.disabled)
      submit.click()
      await waitFor(() => !form.isConnected)
      const jobs = (await (await fetch('/api/shifts')).json()).shifts.filter(job => job.name === title)
      if (jobs.length !== count || new Set(jobs.map(job => job.schedule)).size !== count ||
          jobs.some(job => job.message !== 'Review the range.' || job.scheduleKind !== 'at')) throw new Error('Dragged batch mismatch')
    })
  }
  await saveDragged()
  await run(function () { [...document.querySelectorAll('.dy-agent-calendar__views button')].find(b => b.textContent === '12 hours').click() })
  await new Promise(resolve => setTimeout(resolve, 250))
  await dragRange()
  await saveDragged()
  await run(function () { document.querySelector('.dy-agent-calendar__views button').click() })
  await new Promise(resolve => setTimeout(resolve, 120))
  await run(function () { document.querySelector('[aria-label="Previous calendar period"]').click() })
  await new Promise(resolve => setTimeout(resolve, 180))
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
    const hour = calendar.querySelectorAll('[data-view="hours"] .dy-agent-calendar__cell')[3]
    hour.click()
    await wait(() => hour.dataset.selected === 'true', 'Clicking the hour did not select the row')
    if (document.querySelector('.dy-agent-calendar__form')) throw new Error('First click should only select the hour')
    click('Schedule at')
    await wait(() => document.querySelector('.dy-agent-calendar__form'), 'Selected hour did not open the composer')
    const selectedTime = hour.dataset.hour.padStart(2, '0') + ':00'
    if (document.querySelector('.dy-agent-calendar__form input[type=time]').value !== selectedTime ||
        document.querySelector('.dy-agent-calendar__form input[type=date]').value !== hour.dataset.date) throw new Error('Selected time not preserved')
    await saveTask({ title: 'Single hour' })
    const single = (await (await fetch('/api/shifts')).json()).shifts.find(job => job.name === 'Single hour')
    if (single?.scheduleKind !== 'at' || new Date(single.schedule).getHours() !== Number(hour.dataset.hour)) throw new Error('Selected hour was not saved')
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
  // The entire day row, including elapsed hours, should accept a real click.
  const point = await run(async function () {
    document.documentElement.dataset.duiTheme = 'white'
    document.querySelector('.dy-agent-calendar__views button:nth-child(2)').click()
    await new Promise(resolve => setTimeout(resolve, 120))
    document.querySelector('[aria-label="Previous calendar period"]').click()
    await new Promise(resolve => setTimeout(resolve, 180))
    const cell = document.querySelector('[data-day=true] [data-hour="10"]')
    cell.scrollIntoView({ block: 'center', behavior: 'instant' })
    const rect = cell.getBoundingClientRect()
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }
  })
  for (const type of ['mouseDown', 'mouseUp']) {
    window.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 })
  }
  await new Promise(resolve => setTimeout(resolve, 180))
  await run(async function () {
    const cell = document.querySelector('[data-day=true] [data-hour="10"]')
    if (cell.dataset.selected !== 'true') throw new Error('Day row not selected')
    cell.querySelector('.dy-calendar-add-hour').click()
    await new Promise(resolve => setTimeout(resolve, 180))
    const form = document.querySelector('.dy-agent-calendar__form')
    if (form?.querySelector('input[type=time]').value !== '10:00' || form.querySelector('input[type=date]').value !== cell.dataset.date ||
        !form.textContent.includes('time has passed')) throw new Error('Elapsed hour lost its date, time or warning')
  })
  return { ok: details.recurring && details.noHorizontalOverflow, viewport, ...details }
}

module.exports = { inspectAgentCalendar }
