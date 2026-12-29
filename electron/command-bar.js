const field = document.querySelector('input')
const mic = document.querySelector('#voice')
const send = document.querySelector('#send')
const stopTask = document.querySelector('#stop')
const info = document.querySelector('#status')
let state, serial = 0, pending, timer, draftTarget
function action(kind, text) {
  window.commandBar.send({ kind, text, serial, agentId: state.agentId, target: kind === 'send' ? draftTarget ?? state.target : state.target })
}
function render() {
  const busy = state.voice || pending
  const changed = draftTarget != null && draftTarget !== state.target
  field.setAttribute('aria-label', 'Command for ' + state.name)
  field.title = 'Send to ' + state.name
  field.placeholder = state.voice || ((state.target ? 'Steer ' : 'Ask ') + state.name + '…')
  field.readOnly = !!busy
  mic.disabled = !state.recording && (!!pending || !!field.value || state.blocked || !state.microphone || !!state.voice)
  mic.classList.toggle('recording', !!state.recording)
  mic.title = state.recording ? 'Finish speaking' : !state.microphone ? 'Enable microphone in Voice settings' : 'Speak command'
  mic.setAttribute('aria-label', mic.title)
  send.disabled = !!busy || state.blocked || !field.value.trim() || changed
  stopTask.hidden = !state.target
  info.textContent = changed ? 'Task changed · Edit your draft to confirm the new target' : state.voice || state.status || (state.target ? state.name + ' is working' : '')
  info.title = info.textContent + ' · Open Automnia'
}
window.commandBar.listen(next => {
  state = next
  document.body.className = [next.whiteTheme && 'light', next.highContrast && 'contrast', next.textSize].filter(Boolean).join(' ')
  document.body.dataset.accent = next.accentMode
  document.body.dataset.chrome = next.formChrome
  if (pending && next.ack === pending) {
    clearTimeout(timer)
    pending = null
    if (next.accepted) { field.value = ''; draftTarget = undefined }
  }
  if (next.transcript && next.transcript.id !== field.dataset.dictation) {
    field.dataset.dictation = next.transcript.id
    field.value = next.transcript.text
    draftTarget = next.transcript.target
  }
  render()
})
field.oninput = () => { draftTarget = field.value ? state.target : undefined; render() }
document.querySelector('form').onsubmit = e => {
  e.preventDefault()
  if (send.disabled || pending || !state) return
  pending = ++serial
  action('send', field.value.trim())
  render()
  timer = setTimeout(() => {
    pending = null
    render()
    info.textContent = 'Delivery uncertain · Check Agent Chat before resending'
  }, 25000)
}
mic.onclick = () => action('voice')
info.onclick = () => action('open')
stopTask.onclick = () => action('stop')
document.onkeydown = e => {
  if (e.key === 'Escape' && state.voice) action('discard')
  else if (e.key === 'Escape' && !pending) {
    field.value = ''
    draftTarget = undefined
    render()
    field.blur()
  }
}
