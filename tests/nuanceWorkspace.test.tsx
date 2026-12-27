import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'

const dom = new JSDOM('<html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
  CustomEvent: dom.window.CustomEvent, Node: dom.window.Node, Element: dom.window.Element, localStorage: dom.window.localStorage, React })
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

async function openWorkspace(t: test.TestContext) {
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
  return { view, draft, cards, agents }
}

test('the workspace preserves call media and a draft across tab changes and closes on retirement', async t => {
  const { view, draft, cards, agents } = await openWorkspace(t)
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

test('the floating call moves and resizes across tabs without dragging controls or losing the session', async t => {
  const { view, cards } = await openWorkspace(t)
  const other = <NuanceWorkspace><div>Another tab</div></NuanceWorkspace>
  view.rerender(other)
  const dock = view.container.querySelector<HTMLElement>('.nuance-dock')!
  const move = view.getByLabelText('Move call')
  const grip = dock.querySelector<HTMLElement>('.nuance-resize[data-edge=right]')!
  const video = dock.querySelector('video')
  dock.getBoundingClientRect = () => new dom.window.DOMRect(700, 60, 260, 368)
  const value = (key: string) => dock.style.getPropertyValue('--call-' + key)
  const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 720, clientY: 90 }
  move.setPointerCapture = grip.setPointerCapture = id => assert.equal(id, pointer.pointerId)
  fireEvent.pointerDown(view.getByLabelText('Minimize call'), pointer)
  fireEvent.pointerMove(dock, { ...pointer, clientX: 300 })
  assert.equal(value('x'), '')
  fireEvent.pointerDown(move, pointer)
  fireEvent.pointerMove(move, { ...pointer, clientX: 320, clientY: 180 })
  fireEvent.pointerUp(move, pointer)
  fireEvent.click(move, { detail: 1 })
  assert.deepEqual([value('x'), value('y')], ['300px', '150px'])

  fireEvent.pointerDown(grip, pointer)
  fireEvent.pointerMove(grip, { ...pointer, clientX: 750, clientY: 120 })
  fireEvent.pointerCancel(grip, pointer)
  fireEvent.pointerMove(grip, { ...pointer, clientX: 800 })
  view.rerender(cards)
  view.rerender(other)
  assert.equal(dock.querySelector('video'), video)
  assert.deepEqual([value('width'), value('height')], ['290px', '398px'])
  fireEvent.keyDown(move, { key: 'ArrowLeft' })
  assert.equal(value('x'), '690px')
  fireEvent.click(view.getByLabelText('Close'))
  assert.deepEqual(['x', 'y', 'width', 'height'].map(value), ['', '', '', ''])
})

test('the idle call gear opens Nuance settings for this agent without starting a call', async t => {
  const { view } = await openWorkspace(t)
  let detail
  const onNavigate = (event: Event) => { detail = (event as CustomEvent).detail }
  window.addEventListener('automnia:navigate', onNavigate)
  t.after(() => window.removeEventListener('automnia:navigate', onNavigate))
  fireEvent.click(view.getByLabelText('Nuance settings'))
  assert.deepEqual(detail, { target: 'settings-nuance', agentId: 'first' })
  assert.equal(view.container.querySelector('video'), null)
})

test('roster revisits share missing profile reads and a save refreshes all cards immediately', async t => {
  t.after(cleanup)
  const { useLiveProfile, updateProfile } = await import('../src/components/nuance/profile')
  let calls = 0
  let saved = false
  Object.assign(window, { automniaDesktop: { nuance: { profile: async () => {
    calls++
    return saved ? { personaId: 'mira' } : null
  } } } })
  function Card() {
    const result = useLiveProfile('roster-test', '')
    return <span>{result.profile?.personaId ?? 'empty'}</span>
  }
  const cards = <><Card /><Card /></>
  const view = render(cards)
  await act(async () => {})
  view.rerender(<div />)
  view.rerender(cards)
  await act(async () => {})
  assert.equal(calls, 1)
  saved = true
  await act(async () => updateProfile('roster-test'))
  assert.equal(calls, 2)
  assert.equal(view.getAllByText('mira').length, 2)
})
