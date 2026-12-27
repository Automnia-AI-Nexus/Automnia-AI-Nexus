import { useNoticeExpiry } from '../../hooks/useNoticeExpiry'
import { useState } from 'react'
import { channelDisplayName } from '../monitor/channelHistoryPresentation'
import { apiErrorMessage, apiRequest } from '../../api/client'

type Value = string | number | boolean | null
type Field = { channel?: string; custom?: boolean; options?: Record<string, string>; hint?: string; path: string; group: string; label: string; min?: number; max?: number; value: Value }
type Snapshot = { hash: string; fields: Field[] }

const channelGroups = ['Channel commands', 'Replies and queues', 'Conversation history']
const canonicalIds = (ids: string) => [...new Set(ids.split(/[,\s]+/u).filter(Boolean))].join(', ')

export function OpenClawPreferences({ channels = false }: { channels?: boolean }) {
  const [channel, setChannel] = useState('telegram')
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [changes, setChanges] = useState<Record<string, Value>>({})
  const [category, setCategory] = useState(channels ? channelGroups[0] : 'Subagents')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const noticePhase = useNoticeExpiry(notice, () => setNotice(''))
  const load = async (save = false) => {
    if (busy) return
    setBusy(true)
    setNotice('')
    try {
      const result = await apiRequest<Snapshot>('/api/openclaw/agent-preferences', {
        cache: 'no-store', timeoutMs: save ? 85_000 : 35_000,
        ...(save ? { method: 'POST', body: { hash: snapshot?.hash, changes } } : {}),
      })
      if (!result.ok) {
        setNotice(apiErrorMessage(result.error))
        return
      }
      const fresh = { ...result.data, fields: result.data.fields.filter(field => channelGroups.includes(field.group) === channels) }
      if (save) {
        const unsaved = Object.entries(changes).filter(([path, value]) => {
          const field = fresh.fields.find(item => item.path === path)
          if (!field) return true
          if (field.channel && typeof value === 'string') return field.value !== canonicalIds(value)
          return value !== null && field.value !== value
        })
        if (unsaved.length) {
          setSnapshot(fresh)
          setChanges(Object.fromEntries(unsaved))
          setNotice('The Gateway did not confirm every change. Review the remaining edits.')
          return
        }
      }
      setSnapshot(fresh)
      setChanges({})
      if (save) setNotice('Gateway preferences updated.')
    } catch {
      setNotice('Unable to reach the Gateway. Reload to check the current values.')
    } finally { setBusy(false) }
  }
  const change = (field: Field, value: Value) => {
    setNotice('')
    setChanges(previous => {
      const next = { ...previous }
      if (field.value === value) delete next[field.path]
      else next[field.path] = value
      return next
    })
  }
  const filter = search.trim().toLowerCase()
  const categories = [...new Set(snapshot?.fields.map(field => field.group))]
  const senders = snapshot?.fields.filter(field => field.channel) ?? []
  const matches = snapshot?.fields.filter(field => {
    if (Object.hasOwn(changes, field.path)) return true
    if (filter) {
      if (field.channel && field.channel !== channel && !field.channel.includes(filter)) return false
      return [field.group, field.label, field.path, field.hint || '', ...Object.values(field.options ?? {})]
        .some(text => text.toLowerCase().includes(filter))
    }
    if (field.channel && field.channel !== channel) return false
    return !category || !categories.includes(category) || category === field.group
  })
  const count = Object.keys(changes).length
  const status = (path: string) => Object.hasOwn(changes, path) ? changes[path] : snapshot?.fields.find(field => field.path === path)?.value
  const sender = senders.find(field => field.channel === channel)
  const ids = sender && String(status(sender.path) || '')
  const selectedIds = ids ? canonicalIds(ids).split(', ').filter(Boolean) : []
  const showSender = !!sender && matches?.includes(sender)
  const accessSummary = status('tools.elevated.enabled') === false ? 'Elevated execution is off'
    : status('commands.text') === false ? 'Typed slash commands are off'
    : ids?.includes('*') ? 'Warning · unrestricted access'
    : !selectedIds.length ? 'No trusted IDs' : selectedIds.length + ' trusted ID' + (selectedIds.length === 1 ? '' : 's')
  return <details className="dy-openclaw-preferences" onToggle={event => {
    if (event.currentTarget.open && !snapshot && !busy) void load()
  }}>
    <summary>{channels ? 'Slash commands, elevated access and reply settings' : 'Agent runs, tools, skills, schedules and memory'}</summary>
    <form aria-busy={busy} onSubmit={event => { event.preventDefault(); if (!busy && count) void load(true) }}>
      {snapshot && <div className="dy-preference-filter">
        <select aria-label="Preference group" value={filter ? '' : category}
          onChange={event => { setCategory(event.target.value); setSearch('') }}>
          <option value="">All groups</option>
          {categories.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
        <input type="search" aria-label="Filter preferences" placeholder={channels ? "Find a channel setting…" : "Search agent settings…"} value={search}
          onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} />
      </div>}
      {showSender && <div className="dy-command-access">
        <label>Elevated access for
          <select value={channel} disabled={busy} onChange={event => setChannel(event.target.value)}>
            {senders.map(field => <option key={field.path} value={field.channel}>{channelDisplayName(field.channel!)}</option>)}
          </select>
        </label>
        <div>
          <strong>{accessSummary}</strong>
          <p>Use <code>/elevate ask</code> for this session and <code>/elevate off</code> to end it. Only grant host access to people you trust. Pairing alone does not grant access. Clear the IDs to revoke access.</p>
        </div>
      </div>}
      {count > 0 && <small>Edited settings stay visible until you save or discard them.</small>}
      {matches?.length === 0 && <p>No matching settings. <button type="button" onClick={() => setSearch('')}>Clear search</button></p>}
      {[...new Set(matches?.map(field => field.group))].map(group =>
        <fieldset key={group} disabled={busy}>
          <legend>{group}</legend>
          {matches?.filter(field => field.group === group).map(field => {
            const value = Object.hasOwn(changes, field.path) ? changes[field.path] : field.value
            const native = field.path === 'commands.native' || field.path === 'commands.nativeSkills'
            return <label key={field.path} data-sender={field.channel} title={field.path} data-changed={Object.hasOwn(changes, field.path)}>{field.channel ? channelDisplayName(field.channel) + ' · ' : ''}{field.label}
              {field.hint && <small>{field.hint}</small>}
              {field.channel
                ? <input type="text" value={String(value || '')} maxLength={2000} autoComplete="off" spellCheck={false}
                    pattern={Object.hasOwn(changes, field.path) && ['telegram', 'discord'].includes(field.channel) ? '[1-9][0-9]{0,19}(?:[,\\s]+[1-9][0-9]{0,19})*' : undefined}
                    title="Enter individual sender IDs separated by commas. Clear the field to revoke access."
                    placeholder={field.channel === 'telegram' ? '123456789' : 'Sender ID'}
                    onChange={event => change(field, event.target.value)} />
                : field.options
                ? <select aria-label={field.label} value={String(value)} onChange={event => change(field, event.target.value === 'null' ? null : event.target.value)}>
                  <option value="null">{field.custom ? 'Custom configuration' : 'Default'}</option>
                  {Object.entries(field.options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
                </select>
                : field.min === undefined
                ? <select value={String(value)} onChange={event => change(field, event.target.value === 'null' ? null : event.target.value === 'true')}>
                  <option value="null">{native ? "Automatic" : "Default"}</option><option value="true">On</option><option value="false">Off</option>
                </select>
                : <input type="number" min={field.min} max={field.max} title={field.min + ' – ' + field.max} placeholder="Default" value={typeof value === 'number' ? value : ''}
                  onChange={event => change(field, event.target.value === '' ? null : event.target.valueAsNumber)} />}
            </label>
          })}
        </fieldset>)}
      {channels && count > 0 && <p className="dy-command-hint">Command switches apply across channels. Owner checks, channel overrides and agent permissions still apply.</p>}
      <div className="dui-settings-actions">
        <button type="submit" className="is-primary" disabled={busy || !count}>{busy && count ? 'Saving…' : 'Save Gateway preferences'}{count ? ' (' + count + ')' : ''}</button>
        {count > 0 && <button type="button" disabled={busy} onClick={() => { setChanges({}); setNotice('') }}>Discard</button>}
        <button type="button" disabled={busy || !!count} title={count ? 'Discard edits before reloading' : undefined} onClick={() => void load()}>Reload</button>
      </div>
      <div role="status" data-notice-phase={noticePhase} aria-live="polite">{busy ? 'Connecting to Gateway…' : notice}</div>
    </form>
  </details>
}
