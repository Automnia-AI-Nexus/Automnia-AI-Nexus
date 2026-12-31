import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element, Node: dom.window.Node, MutationObserver: dom.window.MutationObserver,
  CustomEvent: dom.window.CustomEvent, React,
})

const { render, fireEvent, cleanup, waitFor, act } = await import('@testing-library/react')
const { ProjectFolderControl } = await import('../src/components/workspace/ProjectFolderControl')
const { QueuedFollowupControls } = await import('../src/components/monitor/QueuedFollowupControls')
const { useNexusStore } = await import('../src/store/nexusStore')

test('project folder guards the selected scope and saves the returned workspace for its agents', async (context) => {
  const { agents } = useNexusStore.getState()
  const agent = agents[0]
  assert.ok(agent)
  window.localStorage.setItem('automnia:project-folder', 'C:/Current workspace')
  let finishPick: (result: { cancelled: boolean }) => void = () => {}
  const picker = new Promise<{ cancelled: boolean }>((resolve) => { finishPick = resolve })
  Object.defineProperty(window, 'automniaDesktop', { configurable: true, value: { pickDirectory: () => picker } })
  context.after(() => { cleanup(); useNexusStore.setState({ agents }); window.localStorage.removeItem('automnia:project-folder'); delete window.automniaDesktop })

  const view = render(React.createElement(ProjectFolderControl, { targetAgentIds: [agent.id] }))
  assert.equal(view.getByRole<HTMLButtonElement>('button', { name: 'Apply workspace to 1 agent' }).disabled, false)
  view.rerender(React.createElement(ProjectFolderControl, { targetAgentIds: [] }))
  assert.equal(view.getByRole<HTMLButtonElement>('button', { name: 'Apply workspace' }).disabled, true)
  assert.equal(view.getByRole<HTMLSelectElement>('combobox', { name: 'Apply to' }).value, 'targets')
  assert.match(view.getByRole('status').textContent || '', /No agents in current lanes/)

  fireEvent.change(view.getByRole('combobox', { name: 'Apply to' }), { target: { value: 'all' } })
  const apply = view.getByRole<HTMLButtonElement>('button', { name: /^Apply workspace to/ })
  assert.equal(apply.disabled, false)
  fireEvent.click(view.getByRole('button', { name: 'Change folder' }))
  assert.equal(apply.disabled, true)
  await act(async () => finishPick({ cancelled: true }))
  assert.equal(apply.disabled, false)

  const writes: unknown[] = []
  context.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    writes.push({ path, body: JSON.parse(String(init.body)) })
    return Response.json({ ok: true, data: { ok: true, workspace: 'C:\\Current workspace' } })
  })
  view.rerender(React.createElement(ProjectFolderControl, { targetAgentIds: [agent.id] }))
  fireEvent.change(view.getByRole('combobox', { name: 'Apply to' }), { target: { value: 'targets' } })
  fireEvent.click(view.getByRole('button', { name: 'Apply workspace to 1 agent' }))
  await waitFor(() => assert.equal(view.getByRole('status').textContent, 'Workspace updated for 1 agent.'))
  assert.deepEqual(writes, [{ path: '/api/party/workspace', body: { agentId: agent.id, workspace: 'C:/Current workspace' } }])
  assert.equal(useNexusStore.getState().agents.find((entry) => entry.id === agent.id)?.workspace, 'C:\\Current workspace')
})

test('project permissions use the selected recipients and report a busy agent without stopping its work', async (context) => {
  const { agents } = useNexusStore.getState()
  assert.ok(agents[0])
  const testAgents = ['Scout', 'Builder', 'Reviewer'].map((name) => ({ ...agents[0], id: name.toLowerCase(), name }))
  useNexusStore.setState({ agents: testAgents })
  const writes: unknown[] = []
  context.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    if (!init?.body) return Response.json({ ok: true, data: { config: { tools: { exec: { security: 'full', ask: 'off' } } } } })
    const agentId = path.match(/^\/api\/party\/agent\/([^/]+)\/tool-access$/)?.[1]
    const body = JSON.parse(String(init.body))
    writes.push({ agentId, ...body })
    if (agentId === 'builder') return Response.json({ ok: false, error: { code: 'agent_turn_still_running', message: 'Agent is busy' } }, { status: 409 })
    return Response.json({ ok: true, data: { mode: body.mode } })
  })
  context.after(() => { cleanup(); useNexusStore.setState({ agents }) })

  const view = render(React.createElement(ProjectFolderControl, { targetAgentIds: ['reviewer'], targetScopeLabel: 'Chat targets', partyAgentIds: ['scout', 'builder'] }))
  fireEvent.click(view.getByRole('button', { name: 'Permissions' }))
  await waitFor(() => assert.ok(view.getByText('Current access: Full access')))
  const mode = view.getByRole('combobox', { name: 'Tool access' })
  const scope = view.getByRole('combobox', { name: 'Apply to' })
  fireEvent.change(scope, { target: { value: 'party' } })
  assert.equal(view.getByRole<HTMLButtonElement>('button', { name: 'Apply permissions to 2 agents' }).disabled, true)
  fireEvent.change(mode, { target: { value: 'ask' } })
  fireEvent.click(view.getByRole('button', { name: 'Apply permissions to 2 agents' }))
  await waitFor(() => assert.match(view.getByRole('status').textContent || '', /updated for 1 of 2 agents/))
  assert.match(view.getByText(/Builder — Busy/).textContent || '', /finishes its current work/)

  fireEvent.change(scope, { target: { value: 'custom' } })
  assert.equal(view.getByRole<HTMLButtonElement>('button', { name: 'Apply permissions' }).disabled, true)
  fireEvent.click(view.getByRole('checkbox', { name: 'Scout' }))
  fireEvent.click(view.getByRole('checkbox', { name: 'Reviewer' }))
  fireEvent.change(mode, { target: { value: 'full' } })
  fireEvent.click(view.getByRole('button', { name: 'Apply permissions to 2 agents' }))
  await waitFor(() => assert.equal(view.getByRole('status').textContent, 'Permissions updated for 2 agents.'))
  assert.deepEqual(writes, [
    { agentId: 'scout', mode: 'ask', stopActiveTurns: false },
    { agentId: 'builder', mode: 'ask', stopActiveTurns: false },
    { agentId: 'scout', mode: 'full', stopActiveTurns: false },
    { agentId: 'reviewer', mode: 'full', stopActiveTurns: false },
  ])
})

test('queued editor supports keyboard saving and keeps a copyable draft after dispatch', async (context) => {
  const { queuedCommandConsolePrompt, editQueuedCommandConsoleFollowup } = useNexusStore.getState()
  const saved: string[] = []
  const copied: string[] = []
  useNexusStore.setState({
    queuedCommandConsolePrompt: () => 'Original draft',
    editQueuedCommandConsoleFollowup: (_id, draft) => { saved.push(draft); return true },
  })
  Object.defineProperty(window, 'automniaDesktop', { configurable: true, value: { copyText: async (draft: string) => { copied.push(draft) } } })
  context.after(() => { cleanup(); useNexusStore.setState({ queuedCommandConsolePrompt, editQueuedCommandConsoleFollowup }); delete window.automniaDesktop })

  const props = { id: 'queued-turn', position: 1, depth: 1, onEditOpenChange: () => {} }
  const view = render(React.createElement(QueuedFollowupControls, props))
  fireEvent.click(view.getByRole('button', { name: 'Edit follow-up' }))
  let message = view.getByRole('textbox', { name: 'Message' })
  fireEvent.change(message, { target: { value: 'Updated draft' } })
  fireEvent.keyDown(message, { key: 'Enter', ctrlKey: true, isComposing: true })
  assert.deepEqual(saved, [])
  fireEvent.keyDown(message, { key: 'Enter', ctrlKey: true })
  assert.deepEqual(saved, ['Updated draft'])

  fireEvent.click(view.getByRole('button', { name: 'Edit follow-up' }))
  message = view.getByRole('textbox', { name: 'Message' })
  fireEvent.change(message, { target: { value: 'Keep after dispatch' } })
  view.rerender(React.createElement(QueuedFollowupControls, { ...props, position: 0, depth: 0 }))
  assert.equal(view.queryByRole('button', { name: 'Save follow-up' }), null)
  fireEvent.click(view.getByRole('button', { name: 'Copy draft' }))
  await waitFor(() => assert.deepEqual(copied, ['Keep after dispatch']))
})

test('preference pages preserve drafts and expose all fields during search', async context => {
  context.after(cleanup)
  const { PreferencePage, PreferencePages } = await import('../src/components/settings/PreferencePages')
  const pages = (searching: boolean, disabled = false) => React.createElement(PreferencePages, {
    label: 'Channels', searching, disabled,
    actions: React.createElement('button', null, 'Apply'),
    children: [
      React.createElement(PreferencePage, {
        key: 'status', label: 'Status', group: 'Connections', independent: true,
        children: React.createElement('button', null, 'Check connection'),
      }),
      React.createElement(PreferencePage, {
        key: 'groups', label: 'Groups', group: 'Permissions',
        children: React.createElement('input', { 'aria-label': 'Group IDs' }),
      }),
    ],
  })
  const view = render(pages(false))
  const select = view.getByRole('combobox', { name: 'Channels settings' })
  assert.equal(view.queryByRole('textbox'), null)
  assert.equal(view.queryByRole('button', { name: 'Apply' }), null)
  fireEvent.change(select, { target: { value: '1' } })
  assert.equal(view.queryByRole('button', { name: 'Check connection' }), null)
  assert.ok(view.getByRole('button', { name: 'Apply' }))
  fireEvent.change(view.getByRole('textbox'), { target: { value: '123' } })
  fireEvent.change(select, { target: { value: '0' } })
  view.rerender(pages(true, true))
  assert.ok(view.getByRole('button', { name: 'Check connection' }).matches(':enabled'))
  assert.ok(view.getByRole('textbox').matches(':disabled'))
  assert.equal(view.queryByRole('combobox'), null)
  view.rerender(pages(false))
  fireEvent.change(view.getByRole('combobox'), { target: { value: '1' } })
  assert.equal((view.getByRole('textbox') as HTMLInputElement).value, '123')
})

test('first-run activation blocks duplicates, clears stale errors and conceals passwords during submission', async t => {
  t.after(cleanup)
  const { LoginModal } = await import('../src/components/auth/LoginModal')
  const { AuthContext } = await import('../src/context/authContextValue')
  const calls: string[][] = []
  let finish!: () => void
  const setupAccount = (...args: string[]) => new Promise<void>(resolve => { calls.push(args); finish = resolve })
  const view = render(React.createElement(AuthContext.Provider, { value: { setupAccount } as never }, React.createElement(LoginModal)))
  fireEvent.click(view.getByRole('button', { name: 'Link your Automnia purchase' }))
  const change = (label: string, value: string) => fireEvent.change(view.getByLabelText(label), { target: { value } })
  change('Account email', 'example@example.org')
  change('Automnia license key', ' fixture ')
  change('Create password', 'test password')
  change('Confirm password', 'test mismatch')
  const form = view.container.querySelector('form')!
  fireEvent.submit(form)
  assert.match(view.getByRole('alert').textContent || '', /do not match/)
  change('Confirm password', 'test password')
  assert.equal(view.queryByRole('alert'), null)
  fireEvent.click(view.getByRole('button', { name: 'Show password' }))
  fireEvent.submit(form)
  fireEvent.submit(form)
  assert.deepEqual(calls, [['example@example.org', 'fixture', 'test password']])
  assert.equal(view.getByLabelText('Create password').getAttribute('type'), 'password')
  await act(async () => finish())
})
