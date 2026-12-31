import { useEffect, useRef, useState } from 'react'
import { apiErrorMessage, apiRequest } from '../../api/client'

type Action = 'install' | 'uninstall' | 'test'
type Speed = 'standard' | 'fast'
type Status = {
  speed?: Speed
  supported: boolean
  builtin: boolean
  installed: boolean
  browserInstalled?: boolean
  terminalInstalled?: boolean
  grants?: number
  agentIds?: string[]
  version: string
  label?: string
  hint?: string
  issue?: string
  downloadMB?: number
  operation?: Action
  progress?: number
}
export function useControllerSetup(agentId?: string) {
  const url = agentId ? '/api/party/agent/' + encodeURIComponent(agentId) + '/noca' : '/api/settings/noca'
  const [status, setStatus] = useState<Status>()
  const [saving, setSaving] = useState(false)
  const [pending, setPending] = useState<Action>()
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [revision, setRevision] = useState(0)
  const locked = useRef(false)
  const busy = pending || status?.operation
  const refresh = () => setRevision(i => i + 1)
  useEffect(() => {
    const abort = new AbortController()
    let timer: number | undefined
    const check = async () => {
      const reply = await apiRequest<Status>(url, { cache: 'no-store', signal: abort.signal })
      if (abort.signal.aborted) return
      if (reply.ok) {
        setStatus(reply.data)
        setError('')
      } else if (!pending) {
        setStatus(undefined)
        setError(apiErrorMessage(reply.error))
      }
      if (pending || (reply.ok && reply.data.operation)) timer = window.setTimeout(check, 1200)
    }
    void check()
    const onFocus = () => {
      setMessage('')
      refresh()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      abort.abort()
      window.clearTimeout(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [url, pending, revision])

  const run = async (action: Action) => {
    if (busy || locked.current) return
    locked.current = true
    setPending(action)
    setMessage('')
    try {
      const result = await apiRequest<Status>(url, { method: 'POST', body: { action }, timeoutMs: 520_000 })
      if (!result.ok) return setMessage(apiErrorMessage(result.error))
      setStatus(result.data)
      if (action === 'test') setMessage('Desktop connection verified.')
      if (action === 'uninstall') setMessage('NOCA removed from this computer.')
      if (action === 'install') setMessage(result.data.installed && result.data.browserInstalled && result.data.terminalInstalled
        ? 'Installed. Manage access in agent permissions.' : 'Installation incomplete. Retry setup.')
    } finally {
      locked.current = false
      setPending(undefined)
      refresh()
    }
  }
  const changeSpeed = async (speed: Speed) => {
    if (locked.current || busy || agentId) return
    locked.current = true
    setSaving(true)
    setMessage('')
    try {
      const reply = await apiRequest<{ speed: Speed }>(url, { method: 'POST', body: { action: 'speed', speed } })
      if (!reply.ok) return setMessage(apiErrorMessage(reply.error))
      setStatus(previous => previous && { ...previous, speed: reply.data.speed })
      setMessage('Speed saved for the next action.')
    } finally {
      locked.current = false
      setSaving(false)
      refresh()
    }
  }
  return { status, busy, error, message, run, refresh, saving, changeSpeed }
}
