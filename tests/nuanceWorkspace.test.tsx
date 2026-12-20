import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'

const dom = new JSDOM('<html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node, Element: dom.window.Element, localStorage: dom.window.localStorage, React })
const { render, fireEvent, cleanup, act } = await import('@testing-library/react')
const { NuanceWorkspace } = await import('../src/components/nuance/NuanceWorkspace')
const { NuanceSession } = await import('../src/components/nuance/session')
const { useNexusStore } = await import('../src/store/nexusStore')

function Cards() {
  const { active, anchor, open } = React.useContext(NuanceSession)
  return <>
    <button onClick={() => open('first')}>First</button>
    <button onClick={() => open('second')}>Second</button>
    {active && <div className="nuance-anchor" ref={anchor} />}
  </>
}

test('the workspace preserves call media and a draft across tab changes and closes on retirement', async t => {
  t.after(cleanup)
  const original = globalThis.fetch
  globalThis.fetch = async () => Response.json({ fullAccess: false })
  t.after(() => { globalThis.fetch = original })
  Object.assign(window, { automniaDesktop: { nuance: { profile: async () => ({ personaId: 'mira' }) } } })
  const agents = ['first', 'second'].map(id => ({...useNexusStore.getState().agents[0], name: id, id, className: 'Nuance Labs'}))
  useNexusStore.setState({ agents })
  const cards = <NuanceWorkspace><Cards /></NuanceWorkspace>
  const view = render(cards)
  fireEvent.click(view.getByText('First'))
  const draft = await view.findByLabelText('Message first')
  fireEvent.change(draft, { target: {value: 'Continue the review'} })
  const media = view.container.querySelector('.nuance-anchor video')
  assert.ok(media)
  view.rerender(<NuanceWorkspace><div>Another tab</div></NuanceWorkspace>)
  assert.equal(view.container.querySelector('.nuance-dock video'), media)
  assert.equal(view.getByDisplayValue('Continue the review'), draft)
  view.rerender(cards)
  fireEvent.click(view.getByText('Second'))
  assert.equal(view.container.querySelector('.nuance-anchor video'), media)
  assert.equal(view.getByLabelText('Message first'), draft)
  act(() => useNexusStore.setState({ agents: agents.slice(1) }))
  assert.equal(view.container.querySelector('video'), null)
  assert.equal(view.container.querySelector('.nuance-dock')?.childElementCount, 0)
})
