import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import type { WorkboardTask } from '../src/api/workboard'

const dom = new JSDOM('<!doctype html><html><body></body></html>')
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, React })
const { render, fireEvent, cleanup, within } = await import('@testing-library/react')
const { default: WorkboardOverview } = await import('../src/components/mission/WorkboardOverview')

function task(id: string, title: string, owner: string): WorkboardTask {
  return { id, title, description: '', status: 'open', missionId: null, assignedAgentId: owner, leaseOwnerAgentId: null, leaseExpiresAt: null, lastHeartbeatAt: null, claimedFiles: [], dependsOn: [], comments: [], createdAt: '', updatedAt: '' }
}

test('workboard overview filters and sorts tasks by visible columns', () => {
  const view = render(React.createElement(WorkboardOverview, { tasks: [task('1', 'Zebra', 'Ada'), task('2', 'Alpha', 'Bea')], missionNames: new Map() }))
  const rows = () => within(view.getByRole('table')).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0].textContent)
  assert.deepEqual(rows(), ['Zebra', 'Alpha'])
  assert.match(view.getByRole('status').textContent || '', /Showing 2 of 2 tasks/)
  assert.ok(view.getByRole('region', { name: 'Scrollable task overview' }).hasAttribute('tabindex'))
  assert.ok(view.getAllByText('Open').length === 2)
  fireEvent.click(view.getByRole('button', { name: 'Task' }))
  assert.deepEqual(rows(), ['Alpha', 'Zebra'])
  assert.equal(view.getByRole('columnheader', { name: 'Task' }).getAttribute('aria-sort'), 'ascending')
  fireEvent.change(view.getByRole('textbox', { name: 'Filter workboard overview' }), { target: { value: 'Bea' } })
  assert.deepEqual(rows(), ['Alpha'])
  assert.match(view.getByRole('status').textContent || '', /Showing 1 of 2 tasks/)
  fireEvent.click(view.getByRole('button', { name: 'Clear filter' }))
  assert.deepEqual(rows(), ['Alpha', 'Zebra'])
  fireEvent.click(view.getByRole('button', { name: 'Reset sort' }))
  assert.deepEqual(rows(), ['Zebra', 'Alpha'])
  fireEvent.change(view.getByRole('textbox', { name: 'Filter workboard overview' }), { target: { value: 'not-found' } })
  assert.match(view.getByText('No tasks match this filter.').textContent || '', /No tasks/)
  assert.match(view.getByRole('status').textContent || '', /Showing 0 of 2 tasks/)
  cleanup()
})

test('large workboards can show all rows and return to the compact view', () => {
  const tasks = Array.from({ length: 150 }, (_, index) => task(String(index), `Task ${index}`, 'Ada'))
  const view = render(React.createElement(WorkboardOverview, { tasks, missionNames: new Map() }))
  assert.equal(view.getByRole('table').getAttribute('aria-rowcount'), '151')
  assert.ok(within(view.getByRole('table')).getAllByRole('row').length < 150)
  fireEvent.click(view.getByRole('button', { name: 'Show all rows' }))
  assert.equal(within(view.getByRole('table')).getAllByRole('row').length, 151)
  fireEvent.click(view.getByRole('button', { name: 'Use compact list' }))
  assert.ok(within(view.getByRole('table')).getAllByRole('row').length < 150)
  cleanup()
})
