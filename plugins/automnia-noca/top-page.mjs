import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// NOCA can report a cross-origin iframe as current_target_id even after a
// successful switch_tab. Bind recovery only to this controller's own CDP port.
export function frameDrift(page) {
  return Boolean(typeof page?.current_target_id === 'string' && page.current_target_id && Array.isArray(page.tabs) && page.tabs.length &&
    !page.tabs.some(tab => tab?.target_id && page.current_target_id.endsWith(tab.target_id)))
}

export function selectRecoveredTab(candidates, tabId, url) {
  // A tab may close during reconnect. A remaining unrelated tab must never
  // inherit the previous tab's input, even when only one candidate is left.
  const matches = candidates.filter(t => tabId ? t.id.endsWith(tabId) : t.page.url() === url)
  if (matches.length === 1) return matches[0]
  if (!tabId && candidates.length === 1) return candidates[0]
}

export async function recoverPage(current, state) {
  const endpoint = current.controller.browserEndpoint
  if (!endpoint) throw new Error('Browser focus moved into a frame. Inspect the visible window.')
  const require = createRequire(import.meta.url)
  const { chromium } = require(require.resolve('playwright-core', {
    paths: [fileURLToPath(new URL('../../vendor/openclaw/', import.meta.url)), ...require.resolve.paths('playwright-core')],
  }))
  const connection = await chromium.connectOverCDP(endpoint, { timeout: 5000, noDefaults: true })
  try {
    const pages = connection.contexts().flatMap(ctx => ctx.pages())
    const candidates = []
    for (const page of pages) {
      if (page.isClosed()) continue
      try {
        const session = await page.context().newCDPSession(page)
        const { targetInfo } = await session.send('Target.getTargetInfo').finally(() => session.detach())
        if (targetInfo.type === 'page' && state.tabs.some(tab => tab?.target_id && targetInfo.targetId.endsWith(tab.target_id))) {
          candidates.push({ page, id: targetInfo.targetId })
        }
      } catch (error) {
        if (!page.isClosed()) throw error
      }
    }
    const target = selectRecoveredTab(candidates, current.tabId, state.url)
    if (!target) {
      await connection.close()
      return undefined
    }
    return { ...target, connection, handles: [] }
  } catch (error) {
    await connection.close()
    throw error
  }
}

// Runs in the page. Bind the visible action to its meaning, not just its DOM node.
// A single-page app can reuse a button or reorder choices without navigating.
function describeControls(nodes) {
  return nodes.map(el => {
    if (!el?.isConnected || !el.getClientRects().length || el.closest?.('[inert]')) return null
    const label = el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.getAttribute('placeholder') || el.innerText || el.title || el.name || ''
    return {
      tag: el.localName, label: label.replace(/\s+/g, ' '), href: el.href,
      type: el.type, name: el.name, disabled: el.disabled || el.getAttribute('aria-disabled') === 'true',
      checked: el.checked, pressed: el.getAttribute('aria-pressed'), selected: el.selectedIndex,
      destination: el.getAttribute('formaction') == null ? el.form?.action : el.formAction,
      choices: el.localName === 'select' ? Array.from(el.options, o => [o.label, o.value, o.disabled || Boolean(o.closest?.('optgroup[disabled]'))]) : undefined,
    }
  })
}

export async function observePage(target, screenshot) {
  const { page } = target
  await Promise.all(target.handles.map(handle => handle.dispose().catch(() => {})))
  const url = page.url()
  const handles = await page.$$('a[href],button,input,select,textarea,[role="button"],[role="link"],[contenteditable="true"],[role="combobox"]')
  target.handles = handles
  target.controls = await page.evaluate(describeControls, handles)
  const labels = target.controls.map((control, i) => control
    ? '[' + i + ']<' + control.tag + '> ' + [control.label.slice(0, 180),
      control.disabled && '(disabled)', control.type && control.tag === 'input' && '(' + control.type + ')',
      ['radio', 'checkbox'].includes(control.type) && (control.checked ? '(checked)' : '(unchecked)'),
      control.selected !== undefined && '(selected index ' + control.selected + ')',
    ].filter(Boolean).join(' ') : '').filter(Boolean).join('\n')
  const [title, image] = await Promise.all([
    page.title(),
    screenshot ? page.screenshot({ type: 'jpeg', timeout: 5000 }) : null,
  ])
  if (url !== page.url()) throw new Error('Page changed. Get state again.')
  target.url = url
  const session = await page.context().newCDPSession(page)
  const { targetInfos } = await session.send('Target.getTargets').finally(() => session.detach())
  const tabs = targetInfos.filter(t => t.type === 'page').map(t => ({
    target_id: t.targetId.slice(-4), title: t.title, url: t.url,
  }))
  return { result: { url, title, interactive_elements: labels, tabs }, screenshot: image?.toString('base64') }
}

export async function pageAction(target, action, body, beforeInput) {
  const { page, handles, url } = target
  if (page.url() !== url) throw new Error('Page changed. Get state again.')
  const handle = handles[body.index]
  if (body.index !== undefined) {
    const expected = target.controls?.[body.index]
    if (!handle || !expected) throw new Error('Control changed. No input sent. Get state again.')
    if (action !== 'options') await beforeInput?.()
    const [actual] = await page.evaluate(describeControls, [handle])
    if (page.url() !== url || JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error('Control changed. No input sent. Get state again.')
    }
    if (action !== 'options' && actual.disabled) throw new Error('Control is disabled. Get state again.')
    if (action === 'select' && (!actual.choices?.[body.option_index] || actual.choices[body.option_index][2])) {
      throw new Error('Option unavailable. Get options again.')
    }
  }
  const options = { timeout: 5000 }
  switch (action) {
    case 'type': return handle.fill(body.text, options)
    case 'click': {
      // A fragment link updates history without loading another document.
      // Limit the shortcut to same-document anchors and still observe after input.
      const href = target.controls?.[body.index]?.href
      const fragment = href && href.includes('#') && href.split('#')[0] === url.split('#')[0]
      return handle.click(fragment ? { ...options, noWaitAfter: true } : options)
    }
    case 'options': {
      const choices = target.controls[body.index].choices
      if (!choices) throw new Error('This control is not a select. Inspect its visible options instead.')
      return choices.map(([label, , disabled], option_index) => ({ option_index, label, disabled }))
    }
    case 'select': return handle.selectOption({ index: body.option_index }, options)
    case 'scroll': return page.mouse.wheel(0, body.y)
    case 'read': return page.locator('body').innerText(options)
    case 'find': return page.getByText(body.text).first().scrollIntoViewIfNeeded(options)
    case 'refresh': await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 }); return
    case 'back': await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15000 }); return
    case 'open': await page.goto(body.url, { waitUntil: 'domcontentloaded', timeout: 15000 }); return
    default: throw new Error('Unsupported page action.')
  }
}
