const field = document.querySelector('input')
const mic = document.querySelector('#voice')
const send = document.querySelector('#send')
const stopTask = document.querySelector('#stop')
const info = document.querySelector('#status')
const panel = document.querySelector('#question')
const promptText = document.querySelector('#prompt')
const choices = document.querySelector('#choices')
let state, serial = 0, pending, timer, draftTarget, draftQuestion
let page = 0, answers = [], selected = [], displayed, animation, warning = ''
const item = () => state.question?.items[page]
function action(kind, text, answer) {
  window.commandBar.send({ kind, text, answer, serial, agentId: state.agentId,
    questionId: state.question?.id, target: kind === 'send' ? draftTarget ?? state.target : state.target })
}
function clearField() {
  field.value = ''
  draftTarget = draftQuestion = undefined
  selected = []
}
function bindDraft() {
  draftTarget = field.value ? state.target : undefined
  draftQuestion = field.value ? state.question?.id : undefined
}
function typeQuestion(text) {
  cancelAnimationFrame(animation)
  promptText.setAttribute('aria-label', text)
  const finish = () => {
    cancelAnimationFrame(animation)
    promptText.classList.remove('typing')
    promptText.textContent = text
  }
  promptText.onclick = finish
  if (state.motion === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches) return finish()
  const chars = Array.from(text)
  const start = performance.now()
  const duration = Math.min(2300, chars.length * 18)
  promptText.classList.add('typing')
  function tick() {
    const count = Math.max(1, Math.ceil(chars.length * (performance.now() - start) / duration))
    if (count >= chars.length) return finish()
    promptText.textContent = chars.slice(0, count).join('')
    animation = requestAnimationFrame(tick)
  }
  tick()
}
function showQuestion() {
  const q = item()
  const key = q && JSON.stringify([state.question.id, page, q, state.motion])
  if (displayed === key) return
  displayed = key
  cancelAnimationFrame(animation)
  panel.hidden = !q
  choices.replaceChildren()
  if (!q) { promptText.textContent = ''; return }
  panel.scrollTop = 0
  const total = state.question.items.length
  document.querySelector('#who').textContent = state.name + (total > 1 ? ' · ' + (page + 1) + ' of ' + total : '') + (q.multiple ? ' · Select any' : '')
  typeQuestion(q.text)
  for (const option of q.options) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = option.label
    button.title = option.description || option.label
    button.onclick = () => {
      if (q.multiple) {
        selected = selected.includes(option.label) ? selected.filter(x => x !== option.label) : [...selected, option.label]
      } else selected = [option.label]
      field.value = selected.join(', ')
      bindDraft()
      warning = ''
      render()
      field.focus({ preventScroll: true })
    }
    choices.append(button)
  }
}
function render() {
  const busy = state.voice || pending
  const changed = draftTarget != null && (draftTarget !== state.target || draftQuestion !== state.question?.id)
  const q = item()
  showQuestion()
  for (const button of choices.children) {
    button.disabled = !!busy
    button.setAttribute('aria-pressed', String(selected.includes(button.textContent)))
  }
  field.setAttribute('aria-label', (q ? 'Answer for ' : 'Command for ') + state.name)
  field.title = 'Send to ' + state.name
  field.placeholder = state.voice || (pending ? 'Sending…' : q ? q.custom ? 'Your answer…' : 'Choose below…' : (state.target ? 'Steer ' : 'Ask ') + state.name + '…')
  field.readOnly = !!busy || (!!q && !q.custom && !changed)
  mic.disabled = !state.recording && (!!pending || !!field.value || state.blocked || !state.microphone || !!state.voice || (!!q && !q.custom))
  mic.classList.toggle('recording', !!state.recording)
  mic.title = state.recording ? 'Finish speaking' : !state.microphone ? 'Enable microphone in Voice settings' : 'Speak command'
  mic.setAttribute('aria-label', mic.title)
  send.disabled = !!busy || state.blocked || !field.value.trim() || changed || (!!q && !q.custom && !selected.length)
  send.title = q && page + 1 < state.question.items.length ? 'Next question · Enter' : 'Send · Enter'
  send.setAttribute('aria-label', send.title.split(' · ')[0])
  stopTask.hidden = !state.target
  info.textContent = changed ? 'Task changed · Edit your draft to confirm the new target' : warning || state.voice || (pending ? '' : state.status || '')
  info.title = info.textContent + ' · Open Automnia'
}
window.commandBar.listen(next => {
  if (state?.question?.id !== next.question?.id || state?.target !== next.target) {
    page = 0
    answers = []
    selected = []
  }
  state = next
  document.body.className = [next.whiteTheme && 'light', next.highContrast && 'contrast', next.motion === 'reduced' && 'reduced', next.textSize].filter(Boolean).join(' ')
  document.body.dataset.accent = next.accentMode
  document.body.dataset.chrome = next.formChrome
  if (pending && next.ack === pending.serial) {
    clearTimeout(timer)
    if (!next.accepted) {
      field.value = pending.text
      draftTarget = pending.target
      draftQuestion = pending.questionId
      selected = pending.selected
    }
    pending = null
  }
  if (next.transcript && next.transcript.id !== field.dataset.dictation) {
    field.dataset.dictation = next.transcript.id
    field.value = next.transcript.text
    draftTarget = next.transcript.target
    draftQuestion = next.transcript.questionId
  }
  render()
})
field.oninput = () => { selected = []; warning = ''; bindDraft(); render() }
document.querySelector('form').onsubmit = e => {
  e.preventDefault()
  if (send.disabled || pending || !state) return
  const text = field.value.trim()
  let answer
  if (item()) {
    answers[page] = selected.length ? selected : [text]
    if (page + 1 < state.question.items.length) {
      page++
      clearField()
      render()
      field.focus()
      return
    }
    answer = { id: state.question.id, values: answers }
  }
  pending = { serial: ++serial, text, target: draftTarget, questionId: draftQuestion, selected }
  action('send', text, answer)
  clearField()
  render()
  timer = setTimeout(() => {
    if (!pending) return
    field.value = pending.text
    draftTarget = pending.target
    draftQuestion = pending.questionId
    selected = pending.selected
    pending = null
    warning = 'Delivery uncertain · Check Agent Chat before resending'
    render()
  }, 25000)
}
stopTask.onclick = () => action('stop')
mic.onclick = () => action('voice')
info.onclick = document.querySelector('#open').onclick = () => action('open')
document.querySelector('#close').onclick = () => action('disable')
new ResizeObserver(() => {
  if (state) window.commandBar.send({ kind: 'resize', agentId: state.agentId, height: document.body.offsetHeight })
}).observe(document.body)
document.onkeydown = e => {
  if (e.key === 'Escape' && state?.voice) action('discard')
  else if (e.key === 'Escape' && !pending && state) {
    clearField()
    warning = ''
    render()
    field.blur()
  }
}
