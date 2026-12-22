const root = document.getElementById('quick-agent')
const bubble = document.querySelector('.quick-agent__bubble')
const promptInput = document.getElementById('prompt')
const form = document.getElementById('quick-agent-form')
const fileInput = document.getElementById('file-input')
const fileList = document.getElementById('file-list')
const contextBox = document.getElementById('clipboard-context')
const statusText = document.getElementById('quick-agent-status')
const sendButton = document.getElementById('send-button')
const sendLabel = document.getElementById('send-label')
const agentName = document.getElementById('agent-name')
const addButton = document.querySelector('.quick-agent__add')
const bridge = window.automniaQuickAgent
const meter = document.getElementById('composer-meter')
const refreshButton = document.getElementById('refresh-context')
const imagePreview = document.getElementById('image-preview')
const previewImage = document.getElementById('preview-image')
const closePreviewButton = document.getElementById('close-preview')
const mib = 1024 * 1024
const pendingFiles = []
let clipboardContext = null
let imageObjectUrl = ''
let submitting = false
let collapseTimer = 0
let contextPending = false
let readingFiles = 0
let composerGeneration = 0
let previewUrls = []
let notice = ''
let noticeTone = ''
let lastCaptureRevision = -1
let captureGeneration = 0
let fileReadGeneration = 0
let expandedText = false
let dismissedText = ''
let previewReturnFocus = null
let session = 0
const live = document.getElementById('live')
const face = document.getElementById('live-face')
const reviews = document.getElementById('live-reviews')
const team = document.getElementById('team')
const caption = document.getElementById('live-caption')
const liveState = document.getElementById('live-state')
const mark = document.getElementById('automnia-mark')
const headerLogo = document.querySelector('.quick-agent__logo')
for (const action of ['mic', 'start', 'interrupt', 'sound']) {
  document.getElementById('live-' + action).onclick = () => bridge.control(session, action)
}

function renderLive(data) {
  if (data.frame) { if (!face.hidden) face.src = data.frame; return }
  if (data.status) liveState.title = liveState.textContent = data.status
  if (data.answer || typeof data.caption === 'string') {
    caption.textContent = data.answer || data.caption
    caption.scrollTop = caption.scrollHeight
  }
  if (data.ended || data.ready || data.connecting) {
    document.getElementById('live-start').hidden = !data.ended
    document.getElementById('live-mic').hidden = !data.ready
    document.getElementById('live-interrupt').hidden = !data.ready
  }
  if (data.ended || typeof data.blocked === 'boolean') document.getElementById('live-sound').hidden = !data.blocked
  if (data.ended || typeof data.mic === 'boolean') {
    const button = document.getElementById('live-mic')
    button.textContent = data.mic ? 'Mic on' : 'Mic off'
    button.setAttribute('aria-pressed', String(!!data.mic))
  }
  if (data.ended) { face.src = headerLogo.src; data.reviews = [] }
  if (data.reviews) {
    reviews.hidden = !data.reviews.length
    reviews.replaceChildren()
    for (const item of data.reviews) {
      const row = document.createElement('div')
      const text = document.createElement('p')
      text.textContent = item.name + (item.id ? ' (' + item.id + ')' : '') + ' · ' + item.task
      row.append(text)
      for (const action of ['decline', 'approve']) {
        const button = document.createElement('button')
        button.textContent = action === 'approve' ? 'Approve' : 'Decline'
        button.type = 'button'
        button.setAttribute('aria-label', button.textContent + ' request from ' + item.name)
        const reviewSession = session
        button.onclick = () => {
          if (reviewSession !== session || !composerOpen() || button.disabled) return
          for (const control of row.querySelectorAll('button')) control.disabled = true
          bridge.control(reviewSession, action, item.key)
        }
        row.append(button)
      }
      reviews.append(row)
    }
  }
}

function updateControls() {
  const busy = submitting || readingFiles > 0 || contextPending
  const hasContent = promptInput.value.trim() || clipboardContext || pendingFiles.length
  const tooLong = promptInput.value.length > 2000
  team.disabled = busy || !promptInput.value.trim() || tooLong
  team.title = tooLong ? 'Nuance accepts up to 2,000 characters. Shorten the message or use Send.' : 'Send typed instructions directly to Nuance without attachments'
  sendButton.disabled = busy || !hasContent
  sendLabel.textContent = submitting ? 'Sending…' : 'Send'
  addButton.disabled = submitting
  promptInput.readOnly = submitting
  fileList.querySelectorAll('button').forEach((button) => { button.disabled = submitting })
  contextBox.querySelectorAll('button').forEach((button) => { button.disabled = submitting })
  root.querySelectorAll('[data-prompt]').forEach((button) => { button.disabled = submitting })
  if (refreshButton) refreshButton.disabled = busy
  form.setAttribute('aria-busy', String(busy))
  if (meter) {
    const count = pendingFiles.length + (clipboardContext?.image ? 1 : 0)
    const bytes = pendingFiles.reduce((total, file) => total + file.size, clipboardContext?.image?.size || 0)
    const attachments = count ? `${count}/8 files · ${formatSize(bytes)}` : ''
    const liveCount = promptInput.value.length ? promptInput.value.length.toLocaleString() + ' / 2,000 live' : ''
    meter.setAttribute('data-over-limit', String(!live.hidden && tooLong))
    meter.textContent = live.hidden ? [`${promptInput.value.length.toLocaleString()} / 16,000`, attachments].filter(Boolean).join(' · ') : [liveCount, attachments].filter(Boolean).join(' · ')
    meter.title = live.hidden ? 'Prompt characters · attachment count · size before processing' : 'Nuance character limit · attachment count · size before processing'
  }
}

function formatSize(size) {
  return size < mib ? `${Math.max(1, Math.ceil(size / 1024))} KB` : `${(size / mib).toFixed(1)} MB`
}

function bytesOf(value) {
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  return new Uint8Array()
}

function attachmentIssue(size) {
  if (pendingFiles.length + (clipboardContext?.image ? 1 : 0) >= 8) return 'Attach up to 8 files, including any clipboard image.'
  if (pendingFiles.reduce((total, file) => total + file.size, size + (clipboardContext?.image?.size || 0)) > 100 * mib) return 'Attachments can total up to 100 MB before processing.'
  return ''
}

function fileSizeIssue(size, mimeType) {
  // Images can be resized during handoff. Other files must already fit the upload limit.
  const limit = mimeType.startsWith('image/') ? 25 : 18
  return size > limit * mib ? `Each ${mimeType.startsWith('image/') ? 'image' : 'file'} can be up to ${limit} MB.` : ''
}

function updateStatus() {
  const progress = submitting ? 'Sending to your agent…' : readingFiles ? 'Reading attachments…' : contextPending ? 'Reading selected content…' : ''
  statusText.textContent = progress || notice
  statusText.setAttribute('data-tone', progress ? 'progress' : noticeTone)
}

function showNotice(message, tone = '') {
  notice = message
  noticeTone = tone
  updateStatus()
}

function removeButton(label, remove) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'quick-agent__remove'
  button.setAttribute('aria-label', label)
  button.title = label
  button.textContent = '×'
  button.addEventListener('click', () => {
    if (submitting) return
    remove()
    promptInput.focus()
  })
  return button
}

function renderContext() {
  closeImagePreview()
  contextBox.replaceChildren()
  if (imageObjectUrl) URL.revokeObjectURL(imageObjectUrl)
  imageObjectUrl = ''
  contextBox.hidden = !clipboardContext
  if (!clipboardContext) return

  const header = document.createElement('div')
  header.className = 'quick-agent__context-head'
  const label = document.createElement('span')
  const textLabel = {
    selection: 'Selected text',
    'selection+clipboard': 'Selected and copied text',
  }[clipboardContext.textSource] || 'Copied text'
  label.textContent = clipboardContext.image && clipboardContext.text ? `${textLabel} and image` : clipboardContext.image ? 'Screenshot / copied image' : textLabel
  header.append(label)
  if (clipboardContext.image && clipboardContext.text) header.append(removeButton('Clear captured context', () => {
    dismissedText = clipboardContext?.text || ''
    captureGeneration += 1
    clipboardContext = null
    renderContext()
    updateControls()
  }))
  contextBox.append(header)

  const preview = document.createElement('div')
  preview.className = 'quick-agent__context-preview'
  if (clipboardContext.image) {
    imageObjectUrl = URL.createObjectURL(new Blob([bytesOf(clipboardContext.image.data)], { type: clipboardContext.image.mimeType }))
    const image = document.createElement('img')
    image.className = 'quick-agent__context-image'
    image.alt = 'Image copied to clipboard'
    image.src = imageObjectUrl
    const imageButton = document.createElement('button')
    imageButton.type = 'button'
    imageButton.className = 'quick-agent__image-button'
    imageButton.title = 'Enlarge image'
    imageButton.setAttribute('aria-label', 'Enlarge captured image')
    imageButton.addEventListener('click', () => openImagePreview(image.src, imageButton))
    imageButton.append(image)
    const imageRow = document.createElement('div')
    imageRow.className = 'quick-agent__image-row'
    const detail = document.createElement('span')
    detail.textContent = `${clipboardContext.image.name} · ${formatSize(clipboardContext.image.size)}`
    imageRow.append(imageButton, detail, removeButton('Remove captured image', () => {
      delete clipboardContext.image
      if (!clipboardContext.text) clipboardContext = null
      renderContext()
      updateControls()
    }))
    preview.append(imageRow)
  }
  if (clipboardContext.text) {
    const text = document.createElement('p')
    text.className = 'quick-agent__context-text'
    if (expandedText) text.className += ' quick-agent__context-text--expanded'
    text.tabIndex = 0
    text.textContent = clipboardContext.text
    const textRow = document.createElement('div')
    textRow.className = 'quick-agent__text-row'
    textRow.append(text, removeButton('Remove captured text', () => {
      dismissedText = clipboardContext.text
      delete clipboardContext.text
      if (!clipboardContext.image) clipboardContext = null
      renderContext()
      updateControls()
    }))
    preview.append(textRow)
    if (clipboardContext.text.length > 220) {
      const expand = document.createElement('button')
      expand.type = 'button'
      expand.className = 'quick-agent__expand'
      expand.textContent = expandedText ? 'Show less' : `Show all ${clipboardContext.text.length.toLocaleString()} characters`
      expand.setAttribute('aria-expanded', String(expandedText))
      expand.addEventListener('click', () => { expandedText = !expandedText; renderContext(); updateControls() })
      preview.append(expand)
    }
  }
  contextBox.append(preview)
}

function renderFiles() {
  closeImagePreview()
  for (const url of previewUrls) URL.revokeObjectURL(url)
  previewUrls = []
  fileList.replaceChildren()
  for (const file of pendingFiles) {
    const chip = document.createElement('div')
    chip.className = 'quick-agent__file'
    if (file.mimeType.startsWith('image/')) {
      const image = document.createElement('img')
      image.className = 'quick-agent__file-preview'
      image.alt = ''
      const url = URL.createObjectURL(new Blob([file.data], { type: file.mimeType }))
      previewUrls.push(url)
      image.src = url
      image.addEventListener('error', () => { image.hidden = true })
      const imageButton = document.createElement('button')
      imageButton.type = 'button'
      imageButton.className = 'quick-agent__image-button'
      imageButton.title = `Preview ${file.name}`
      imageButton.setAttribute('aria-label', `Preview ${file.name}`)
      imageButton.addEventListener('click', () => openImagePreview(image.src, imageButton))
      imageButton.append(image)
      chip.append(imageButton)
    }
    const detail = document.createElement('div')
    detail.className = 'quick-agent__file-detail'
    const name = document.createElement('span')
    name.className = 'quick-agent__file-name'
    name.textContent = file.name
    name.title = file.sourcePath || file.name
    const size = document.createElement('span')
    size.className = 'quick-agent__file-size'
    size.textContent = formatSize(file.size)
    detail.append(name, size)
    chip.append(detail, removeButton(`Remove ${file.name}`, () => {
      pendingFiles.splice(pendingFiles.indexOf(file), 1)
      renderFiles()
      updateControls()
    }))
    fileList.append(chip)
  }
}

function clearCapturedContext() {
  captureGeneration += 1
  clipboardContext = null
  for (let index = pendingFiles.length - 1; index >= 0; index -= 1) {
    if (pendingFiles[index].captured) pendingFiles.splice(index, 1)
  }
}

function applyContext(context) {
  if (context?.session !== undefined && context.session !== session) return
  if (!context?.appearanceOnly && Number.isFinite(context?.captureRevision) && context.captureRevision < lastCaptureRevision) return
  if (context?.agentRarity) root.setAttribute('data-rarity', context.agentRarity)
  if (context?.appearance) {
    root.setAttribute('data-theme', context.appearance.whiteTheme === true ? 'white' : 'dark')
    root.setAttribute('data-motion', context.appearance.motion === 'reduced' ? 'reduced' : 'standard')
    root.setAttribute('data-high-contrast', String(context.appearance.highContrast === true))
  }
  if (typeof context?.agentPortrait === 'string') {
    headerLogo.src = context.agentPortrait || mark.src
    headerLogo.classList.toggle('is-portrait', Boolean(context.agentPortrait))
  }
  if (context?.live) { if (composerOpen()) renderLive(context.live); return }
  if (context?.appearanceOnly) return
  if (Number.isFinite(context?.captureRevision)) {
    lastCaptureRevision = context.captureRevision
  }
  contextPending = context?.contextPending === true
  if (typeof context?.agentName === 'string' && context.agentName) {
    agentName.textContent = context.agentName
    agentName.title = context.agentName
  }
  if (submitting) return

  let issue = context?.message || ''
  const replaces = context?.replaceCapture || context?.text || context?.image
  if (replaces) {
    captureGeneration += 1
    expandedText = false
    clipboardContext = null
    for (let index = pendingFiles.length - 1; index >= 0; index -= 1) {
      if (pendingFiles[index].pasted) pendingFiles.splice(index, 1)
    }
  }
  const bytes = bytesOf(context?.image?.data)
  const image = bytes.byteLength ? { ...context.image, size: bytes.byteLength } : null
  const text = context?.text === dismissedText ? '' : context?.text
  if (image && (fileSizeIssue(image.size, image.mimeType || 'image/png') || attachmentIssue(image.size))) {
    issue ||= 'The clipboard image could not fit with your existing attachments.'
  } else if (text || image) {
    clipboardContext = { text, textSource: context.textSource, image: image || undefined }
  }
  if (text && !clipboardContext) clipboardContext = { text, textSource: context.textSource }

  for (const attachment of Array.isArray(context?.attachments) ? context.attachments : []) {
    const bytes = bytesOf(attachment?.data)
    if (!attachment?.name || !bytes.byteLength) continue
    const name = String(attachment.name).slice(0, 240)
    const mimeType = attachment.mimeType || 'application/octet-stream'
    if (pendingFiles.some((file) => file.name === name && file.size === bytes.byteLength)) continue
    const limitIssue = fileSizeIssue(bytes.byteLength, mimeType) || attachmentIssue(bytes.byteLength)
    if (limitIssue) {
      issue ||= `${name} could not be attached. ${limitIssue}`
      continue
    }
    pendingFiles.push({
      name,
      mimeType,
      size: bytes.byteLength,
      data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      sourcePath: attachment.sourcePath,
      captured: true,
    })
  }
  showNotice(issue, issue ? 'error' : '')
  renderContext()
  renderFiles()
}

function composerOpen() {
  return root.classList.contains('quick-agent--open') && !root.classList.contains('quick-agent--closing')
}

function openComposer(context) {
  // A handoff or file read can finish after a fresh popup has opened.
  if (submitting) {
    submitting = false
    promptInput.value = ''
    pendingFiles.length = 0
  }
  fileReadGeneration++
  readingFiles = 0
  session = context.session
  live.hidden = !['voice', 'video'].includes(context.nuanceMode)
  team.hidden = live.hidden
  team.textContent = context.orchestrate ? 'Team' : 'Live'
  face.hidden = context.nuanceMode !== 'video'
  if (collapseTimer) window.clearTimeout(collapseTimer)
  collapseTimer = 0
  const generation = ++composerGeneration
  dismissedText = ''
  lastCaptureRevision = -1
  if (!submitting) {
    clearCapturedContext()
    showNotice('')
  }
  const origin = context?.popupOrigin || {}
  root.style.setProperty('--popup-origin-x', origin.x || '14px')
  root.style.setProperty('--popup-origin-y', origin.y || '14px')
  root.classList.remove('quick-agent--trail', 'quick-agent--closing', 'quick-agent--entered', 'quick-agent--fading', 'quick-agent--dragover')
  root.classList.add('quick-agent--open')
  bubble.hidden = false
  applyContext(context)
  renderLive({ ended: true, status: 'Automnia Nuance · ' + (face.hidden ? 'Voice' : 'Video') + ' · 5 min max', caption: 'Send uses your model. ' + team.textContent + ' sends text directly to Nuance.' })
  updateControls()
  updateStatus()
  promptInput.focus()
  window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
    if (composerGeneration === generation && composerOpen()) root.classList.add('quick-agent--entered')
  }))
}

bridge?.onLogo((dataUrl) => {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return
  mark.src = dataUrl
  if (!headerLogo.classList.contains('is-portrait')) headerLogo.src = dataUrl
})
bridge?.onOpen(openComposer)
bridge?.onFade((fading) => root.classList.toggle('quick-agent--fading', fading))
bridge?.onContext((context) => {
  if (context?.appearanceOnly || context?.live) { applyContext(context); return }
  if (!composerOpen()) return
  applyContext(context)
  updateControls()
  updateStatus()
})
bridge?.onCollapse(() => {
  renderLive({ ended: true, caption: '' })
  fileReadGeneration += 1
  readingFiles = 0
  closeImagePreview()
  if (collapseTimer) window.clearTimeout(collapseTimer)
  root.classList.remove('quick-agent--entered', 'quick-agent--dragover')
  root.classList.add('quick-agent--closing')
  collapseTimer = window.setTimeout(() => {
    collapseTimer = 0
    root.classList.remove('quick-agent--open', 'quick-agent--closing')
    root.classList.add('quick-agent--trail')
    bubble.hidden = true
    contextPending = false
    if (!submitting) {
      clearCapturedContext()
      renderContext()
      renderFiles()
    }
    updateControls()
    updateStatus()
  }, 180)
})

document.querySelector('.quick-agent__close').addEventListener('click', () => { void bridge?.close() })
addButton.addEventListener('click', () => {
  if (submitting) return
  bridge?.setFileDialogOpen(true)
  fileInput.click()
})

async function addFiles(selected) {
  if (submitting || !selected.length) return
  readingFiles += 1
  const generation = fileReadGeneration
  updateControls()
  updateStatus()
  let issue = ''
  try {
    for (const file of selected) {
      const mimeType = file.type || 'application/octet-stream'
      const name = file.name.slice(0, 240)
      const isDuplicate = () => pendingFiles.some((entry) => entry.name === name && entry.size === file.size && (entry.captured || entry.lastModified === file.lastModified))
      if (isDuplicate()) continue
      if (!file.size) {
        issue ||= `${name} is empty.`
        continue
      }
      const limitIssue = fileSizeIssue(file.size, mimeType) || attachmentIssue(file.size)
      if (limitIssue) {
        issue ||= limitIssue
        continue
      }
      try {
        const data = await file.arrayBuffer()
        if (generation !== fileReadGeneration) break
        if (isDuplicate()) continue
        const currentIssue = fileSizeIssue(data.byteLength, mimeType) || attachmentIssue(data.byteLength)
        if (currentIssue || !data.byteLength) {
          issue ||= currentIssue || `${name} is empty.`
          continue
        }
        pendingFiles.push({ name, mimeType, size: data.byteLength, data, sourcePath: live.hidden ? undefined : bridge?.filePath?.(file), lastModified: file.lastModified })
      } catch {
        issue ||= `Could not read ${name}. Choose it again to retry.`
      }
    }
  } finally {
    if (generation === fileReadGeneration) readingFiles = Math.max(0, readingFiles - 1)
    renderFiles()
    if (issue && generation === fileReadGeneration) showNotice(issue, 'error')
    updateControls()
    updateStatus()
  }
}

fileInput.addEventListener('change', () => {
  bridge?.setFileDialogOpen(false)
  const selected = Array.from(fileInput.files || [])
  fileInput.value = ''
  void addFiles(selected)
  promptInput.focus()
})
fileInput.addEventListener('cancel', () => {
  bridge?.setFileDialogOpen(false)
  promptInput.focus()
})

root.addEventListener('dragenter', (event) => {
  event.preventDefault()
  if (composerOpen() && !submitting && Array.from(event.dataTransfer?.types || []).includes('Files')) root.classList.add('quick-agent--dragover')
})
root.addEventListener('dragover', (event) => event.preventDefault())
root.addEventListener('dragleave', (event) => {
  if (event.relatedTarget && root.contains(event.relatedTarget)) return
  root.classList.remove('quick-agent--dragover')
})
root.addEventListener('drop', (event) => {
  event.preventDefault()
  root.classList.remove('quick-agent--dragover')
  if (composerOpen()) void addFiles(Array.from(event.dataTransfer?.files || []))
})

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  if (sendButton.disabled || !composerOpen() || !bridge || (event.submitter === team && (team.disabled || team.hidden))) return
  const submittedGeneration = composerGeneration
  submitting = true
  updateControls()
  showNotice('')
  try {
    const teamOnly = event.submitter === team
    const result = await bridge.submit({
      session, team: teamOnly,
      prompt: promptInput.value.trim(),
      clipboardText: teamOnly ? '' : clipboardContext?.text || '',
      clipboardImage: teamOnly ? null : clipboardContext?.image,
      attachments: teamOnly ? [] : pendingFiles.map(({ name, mimeType, size, data, sourcePath }) => ({ name, mimeType, size, data, sourcePath })),
    })
    if (composerGeneration !== submittedGeneration) return
    if (!result?.ok) throw new Error(result?.message || 'The message could not be sent. Your draft is still here.')
    if (!teamOnly) {
      pendingFiles.length = 0
      clipboardContext = null
    }
    promptInput.value = ''
    if (live.hidden && composerGeneration === submittedGeneration && composerOpen()) await bridge.close()
  } catch (error) {
    if (composerGeneration !== submittedGeneration) return
    if (!composerOpen()) clearCapturedContext()
    showNotice(error instanceof Error ? error.message : 'The message could not be sent. Your draft is still here.', 'error')
  } finally {
    if (composerGeneration === submittedGeneration) {
      submitting = false
      renderFiles()
      renderContext()
      updateControls()
      updateStatus()
    }
  }
})

promptInput.addEventListener('input', updateControls)
promptInput.addEventListener('keydown', (event) => {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    form.requestSubmit()
  }
})
root.addEventListener('keydown', (event) => {
  if (event.key === 'Tab') {
    const container = imagePreview && !imagePreview.hidden ? imagePreview : bubble
    const controls = Array.from(container.querySelectorAll('button, textarea, [tabindex="0"]')).filter((element) => !element.disabled && !element.hidden && element.getClientRects().length && !element.closest('[hidden], [inert]'))
    const first = controls[0]
    const last = controls[controls.length - 1]
    if (first && !controls.includes(document.activeElement)) { event.preventDefault(); first.focus() }
    else if (first && event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (last && !event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }
  if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'v') {
    event.preventDefault()
    void refreshClipboard()
  }
  if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault()
    if (imagePreview && !imagePreview.hidden) { closeImagePreview(); return }
    void bridge?.close()
  }
})

promptInput.addEventListener('paste', (event) => {
  const files = Array.from(event.clipboardData?.files || [])
  if (submitting) { event.preventDefault(); return }
  const text = event.clipboardData?.getData?.('text/plain') || ''
  if (!files.length) {
    // Native paste inserts this text in the prompt; avoid sending it twice.
    dismissedText = text.slice(0, 32_000)
    if (clipboardContext?.text === dismissedText) {
      delete clipboardContext.text
      if (!clipboardContext.image) clipboardContext = null
      renderContext()
      updateControls()
    }
    return
  }
  event.preventDefault()
  const images = files.filter((file) => file.type.startsWith('image/'))
  const otherFiles = files.filter((file) => !file.type.startsWith('image/'))
  if (images.length) void pasteImage(images[images.length - 1])
  if (otherFiles.length) void addFiles(otherFiles)
})

async function pasteImage(file) {
  const generation = ++captureGeneration
  const readGeneration = fileReadGeneration
  readingFiles += 1
  updateControls()
  updateStatus()
  try {
    const issue = fileSizeIssue(file.size, file.type)
    if (issue) throw new Error(issue)
    const data = await file.arrayBuffer()
    if (generation !== captureGeneration || readGeneration !== fileReadGeneration || !composerOpen()) return
    // Pasted images are explicit attachments, independent of clipboard sharing.
    const retained = pendingFiles.filter((entry) => !entry.pasted)
    const total = retained.reduce((sum, entry) => sum + entry.size, data.byteLength)
    if (!data.byteLength || retained.length >= 8 || total > 100 * mib) throw new Error('The pasted image does not fit. Remove an attachment first.')
    pendingFiles.splice(0, pendingFiles.length, ...retained)
    clipboardContext = null
    pendingFiles.push({ name: file.name || 'pasted-image.png', mimeType: file.type, size: data.byteLength, data, pasted: true })
    showNotice('')
  } catch (error) {
    if (generation === captureGeneration && readGeneration === fileReadGeneration) showNotice(error.message || 'Could not paste this image.', 'error')
  } finally {
    if (readGeneration === fileReadGeneration) readingFiles = Math.max(0, readingFiles - 1)
    renderContext()
    renderFiles()
    updateControls()
    updateStatus()
  }
}

function openImagePreview(url, trigger) {
  if (!imagePreview || !previewImage || submitting) return
  previewReturnFocus = trigger
  previewImage.src = url
  imagePreview.hidden = false
  bubble.setAttribute('inert', '')
  closePreviewButton?.focus()
}

function closeImagePreview() {
  if (!imagePreview || imagePreview.hidden) return
  imagePreview.hidden = true
  previewImage.removeAttribute('src')
  bubble.removeAttribute('inert')
  previewReturnFocus?.focus()
  previewReturnFocus = null
}

async function refreshClipboard() {
  if (!bridge?.refresh || submitting || contextPending || readingFiles) return
  const generation = composerGeneration
  dismissedText = ''
  contextPending = true
  updateControls()
  updateStatus()
  try {
    const result = await bridge.refresh()
    if (generation !== composerGeneration || !composerOpen()) return
    if (!result?.ok) showNotice(result?.message || 'Clipboard could not be refreshed.', 'error')
  } catch {
    if (generation === composerGeneration && composerOpen()) showNotice('Clipboard could not be refreshed. Try again.', 'error')
  } finally {
    if (generation === composerGeneration) { contextPending = false; updateControls(); updateStatus() }
  }
}

refreshButton?.addEventListener('click', () => { void refreshClipboard() })
closePreviewButton?.addEventListener('click', closeImagePreview)
root.querySelectorAll('[data-prompt]').forEach((button) => button.addEventListener('click', () => {
  if (submitting) return
  promptInput.value = [promptInput.value.trim(), button.getAttribute('data-prompt')].filter(Boolean).join('\n').slice(0, 16_000)
  promptInput.focus()
  updateControls()
}))
window.addEventListener('beforeunload', () => {
  if (imageObjectUrl) URL.revokeObjectURL(imageObjectUrl)
  for (const url of previewUrls) URL.revokeObjectURL(url)
})
