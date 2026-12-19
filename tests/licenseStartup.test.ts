import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { JSDOM } from 'jsdom'
import { AuthContext, type AuthContextValue } from '../src/context/authContextValue'
import { LicenseProvider } from '../src/context/LicenseContext'
import { useLicense } from '../src/context/useLicense'
import { LICENSE_STATUS_UPDATED_EVENT } from '../src/utils/licenseEntitlement'

const dom = new JSDOM('<html><body></body></html>', { url: 'http://127.0.0.1:4050/', pretendToBeVisual: true })
Object.assign(globalThis, { React, window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage })
const { render, cleanup, act, waitFor } = await import('@testing-library/react')
const reads: Array<(response: Response) => void> = []
window.fetch = async () => new Promise<Response>(resolve => reads.push(resolve))
const auth = { isAuthenticated: true, token: 'test-session' } as AuthContextValue
const status = (creditBalance: number) => Response.json({ ok: true, data: { active: true, mode: 'hosted_credits', tier: 'starter', creditBalance } })

function Probe() {
  const state = useLicense()
  return React.createElement('span', {}, state.checking ? 'Checking' : state.isLicensed ? String(state.license?.creditBalance) : 'Inactive')
}

test('startup coalesces focus events, retains a newer balance, and releases the license gate', async () => {
  const view = render(React.createElement(AuthContext.Provider, { value: auth },
    React.createElement(LicenseProvider, { children: React.createElement(Probe) })))
  try {
    assert.ok(view.getByText('Checking'))
    const focus = () => window.dispatchEvent(new dom.window.Event('focus'))
    act(() => {
      focus()
      window.dispatchEvent(new dom.window.CustomEvent(LICENSE_STATUS_UPDATED_EVENT, {
        detail: { creditBalance: 123, creditBalanceUpdatedAt: new Date().toISOString() },
      }))
      focus()
    })
    assert.equal(reads.length, 1)
    reads.shift()!(status(456))
    await waitFor(() => assert.ok(view.getByText('123')))
    act(() => { focus(); focus() })
    assert.equal(reads.length, 1)
    await act(async () => { reads.shift()!(Response.json({ ok: true, data: {} })) })
    assert.ok(view.getByText('123'))
    act(() => { focus() })
    reads.shift()!(status(789))
    await waitFor(() => assert.ok(view.getByText('789')))
  } finally { cleanup(); dom.window.close() }
})
