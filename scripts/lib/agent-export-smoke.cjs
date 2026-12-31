const fs = require('node:fs')
const path = require('node:path')

async function roundTrip() {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  async function find(selector) {
    for (let n = 0; n < 70; n++) {
      const el = document.querySelector(selector)
      if (el) return el
      await wait(75)
    }
    throw Error('Could not find ' + selector + ' ' + (document.querySelector('[role=alert]')?.textContent || ''))
  }
  const click = async selector => { (await find(selector)).click(); await wait(200) }
  await click('#nexus-nav-agents')
  await click('.agent-card-action-secondary')
  await click('[data-editor-tab][aria-label="Agent files"]')
  await click('.agent-export > button')
  const pic = await find('.agent-export img')
  await pic.decode()
  const preview = document.querySelector('.agent-export')
  if (preview.scrollWidth > preview.clientWidth + 2) throw Error('Agent preview overflows')
  // Read only the synthetic blob and feed it directly into the import picker.
  let download
  const original = HTMLAnchorElement.prototype.click
  try {
    HTMLAnchorElement.prototype.click = function () { download = fetch(this.href).then(r => r.blob()) }
    await click('.agent-export footer button')
  } finally { HTMLAnchorElement.prototype.click = original }
  if (!download) throw Error('Download missing ' + preview.innerText)
  const blob = await download
  const pkg = JSON.parse(await blob.text())
  if (pkg.portrait !== pic.src || pkg.instructions !== 'Review the launch plan.' || pkg.memory) throw Error('Invalid export')
  await click('[aria-label="Close agent settings"]')
  await click('button[data-tone="recruit"]')
  const picker = await find('input[accept=".agent"]')
  const transfer = new DataTransfer()
  transfer.items.add(new File([blob], 'test.agent'))
  picker.files = transfer.files
  picker.dispatchEvent(new Event('change', { bubbles: true }))
  const image = await find('.dui-recruit-portrait-preview img')
  await image.decode()
  return { picture: image.naturalWidth, name: pkg.name, bytes: blob.size }
}

exports.inspectAgentExport = async (window, { outputDir, viewport }) => {
  try {
    const result = await window.webContents.executeJavaScript('(' + roundTrip.toString() + ')()')
    return { label: viewport.label, ok: result.picture === 256, ...result }
  } finally {
    window.webContents.invalidate()
    await new Promise(resolve => setTimeout(resolve, 450))
    fs.writeFileSync(path.join(outputDir, 'import-' + viewport.label + '.png'), (await window.webContents.capturePage()).toPNG())
    window.destroy()
  }
}
