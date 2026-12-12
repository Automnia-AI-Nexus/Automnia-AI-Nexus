import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, React })
const { renderHook, waitFor, act, cleanup } = await import('@testing-library/react')
const { useRuntimeCronJobs } = await import('../src/hooks/useRuntimeStatus')
const { useGatewayChannelHistory } = await import('../src/hooks/useGatewayChannelHistory')

test('post-save cron refresh cancels an older list and cannot be overwritten by its late response', async () => {
  const originalFetch = globalThis.fetch
  const requests: Array<{ signal: AbortSignal | null | undefined; resolve: (response: Response) => void }> = []
  globalThis.fetch = async (_input, options) => new Promise(resolve => requests.push({ signal: options?.signal, resolve }))
  try {
    const view = renderHook(() => useRuntimeCronJobs(0))
    await waitFor(() => assert.equal(requests.length, 1))
    act(() => { void view.result.current.refresh() })
    await waitFor(() => assert.equal(requests.length, 2))
    assert.equal(requests[0].signal?.aborted, true)
    await act(async () => { requests[1].resolve(Response.json({ shifts: [{ id: 'job', name: 'Saved name' }] })) })
    await waitFor(() => assert.equal(view.result.current.jobs[0]?.name, 'Saved name'))
    await act(async () => { requests[0].resolve(Response.json({ shifts: [{ id: 'job', name: 'Old name' }] })) })
    assert.equal(view.result.current.jobs[0]?.name, 'Saved name')
    act(() => { void view.result.current.refresh() })
    await waitFor(() => assert.equal(requests.length, 3))
    view.unmount()
    assert.equal(requests[2].signal?.aborted, true)
    requests[2].resolve(Response.json({ shifts: [] }))
  } finally { cleanup(); globalThis.fetch = originalFetch }
})

test('changing a channel filter cancels the prior page and preserves cursor and page-size parameters', async () => {
  const originalFetch = globalThis.fetch
  const requests: Array<{ url: string; signal: AbortSignal | null | undefined; resolve: (response: Response) => void }> = []
  globalThis.fetch = async (input, options) => new Promise(resolve => requests.push({ url: String(input), signal: options?.signal, resolve }))
  try {
    const view = renderHook(({ channel, before }) => useGatewayChannelHistory({ channel, direction: '', query: '' }, before, false, 25), { initialProps: { channel: '', before: undefined as string | undefined } })
    await waitFor(() => assert.equal(requests.length, 1))
    view.rerender({ channel: 'telegram', before: 's:123' })
    await waitFor(() => assert.equal(requests.length, 2))
    assert.equal(requests[0].signal?.aborted, true)
    const url = new URL(requests[1].url, 'http://localhost')
    assert.equal(url.searchParams.get('channel'), 'telegram')
    assert.equal(url.searchParams.get('before'), 's:123')
    assert.equal(url.searchParams.get('limit'), '25')
    await act(async () => { requests[1].resolve(Response.json({ entries: [{ id: 2, channel: 'telegram' }], nextCursor: 's:100' })) })
    await waitFor(() => assert.equal(view.result.current.page?.entries[0]?.id, 2))
    await act(async () => { requests[0].resolve(Response.json({ entries: [{ id: 1, channel: 'discord' }] })) })
    assert.equal(view.result.current.page?.entries[0]?.id, 2)
  } finally { cleanup(); globalThis.fetch = originalFetch }
})

test('unchanged cron polling reuses the projection while ownership and zone updates invalidate it', async () => {
  const original = globalThis.fetch
  const job = { id: 'one', timezone: 'UTC', systemOwned: false }
  globalThis.fetch = async () => Response.json({ shifts: [job] })
  try {
    const view = renderHook(() => useRuntimeCronJobs(0))
    await waitFor(() => assert.equal(view.result.current.jobs.length, 1))
    const initial = view.result.current.jobs
    await act(async () => { await view.result.current.refresh() })
    assert.equal(view.result.current.jobs, initial)
    job.timezone = 'America/New_York'
    await act(async () => { await view.result.current.refresh() })
    assert.equal(view.result.current.jobs[0].timezone, job.timezone)
    job.systemOwned = true
    await act(async () => { await view.result.current.refresh() })
    assert.equal(view.result.current.jobs[0].systemOwned, true)
  } finally { cleanup(); globalThis.fetch = original }
})
