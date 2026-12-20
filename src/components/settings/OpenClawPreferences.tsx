import { useState } from 'react'
import { apiErrorMessage, apiRequest } from '../../api/client'

type Value = string | number | boolean | null
type Field = { options?: Record<string, string>; hint?: string; path: string; group: string; label: string; min?: number; max?: number; value: Value }
type Snapshot = { hash: string; fields: Field[] }

export function OpenClawPreferences() {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [changes, setChanges] = useState<Record<string, Value>>({})
  const [category, setCategory] = useState('Subagents')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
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
      if (save) {
        const unsaved = Object.entries(changes).filter(([path, value]) =>
          value !== null && result.data.fields.find(field => field.path === path)?.value !== value)
        if (unsaved.length) {
          setSnapshot(result.data)
          setChanges(Object.fromEntries(unsaved))
          setNotice('The Gateway did not confirm every change. Review the remaining edits.')
          return
        }
      }
      setSnapshot(result.data)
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
  const matches = snapshot?.fields.filter(field => Object.hasOwn(changes, field.path) || (filter
    ? [field.group, field.label, field.path, field.hint || '', ...Object.values(field.options ?? {})].some(text => text.toLowerCase().includes(filter))
    : !category || !categories.includes(category) || category === field.group))
  const count = Object.keys(changes).length
  return <details className="dy-openclaw-preferences" onToggle={event => {
    if (event.currentTarget.open && !snapshot && !busy) void load()
  }}>
    <summary>Agent runs, tools, skills, schedules and memory</summary>
    <form onSubmit={event => { event.preventDefault(); if (!busy && count) void load(true) }}>
      {snapshot && <div className="dy-preference-filter">
        <select aria-label="Preference group" value={filter ? '' : category}
          onChange={event => { setCategory(event.target.value); setSearch('') }}>
          <option value="">All groups</option>
          {categories.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
        <input type="search" aria-label="Filter preferences" placeholder="Search all Gateway settings…" value={search}
          onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} />
      </div>}
      {count > 0 && <small>Edited settings stay visible until you save or discard them.</small>}
      {matches?.length === 0 && <p>No matching settings.</p>}
      {[...new Set(matches?.map(field => field.group))].map(group =>
        <fieldset key={group} disabled={busy}>
          <legend>{group}</legend>
          {matches?.filter(field => field.group === group).map(field => {
            const value = Object.hasOwn(changes, field.path) ? changes[field.path] : field.value
            return <label key={field.path} title={field.path} data-changed={Object.hasOwn(changes, field.path)}>{field.label}
              {field.hint && <small>{field.hint}</small>}
              {field.options
                ? <select aria-label={field.label} value={String(value)} onChange={event => change(field, event.target.value === 'null' ? null : event.target.value)}>
                  <option value="null">Default</option>
                  {Object.entries(field.options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
                </select>
                : field.min === undefined
                ? <select value={String(value)} onChange={event => change(field, event.target.value === 'null' ? null : event.target.value === 'true')}>
                  <option value="null">Default</option><option value="true">On</option><option value="false">Off</option>
                </select>
                : <input type="number" min={field.min} max={field.max} title={field.min + ' – ' + field.max} placeholder="Default" value={typeof value === 'number' ? value : ''}
                  onChange={event => change(field, event.target.value === '' ? null : event.target.valueAsNumber)} />}
            </label>
          })}
        </fieldset>)}
      <div className="dui-settings-actions">
        <button type="submit" className="is-primary" disabled={busy || !count}>Save Gateway preferences{count ? ' (' + count + ')' : ''}</button>
        {count > 0 && <button type="button" disabled={busy} onClick={() => { setChanges({}); setNotice('') }}>Discard</button>}
        <button type="button" disabled={busy || !!count} title={count ? 'Discard edits before reloading' : undefined} onClick={() => void load()}>Reload</button>
      </div>
      <div role="status">{busy ? 'Connecting to Gateway…' : notice}</div>
    </form>
  </details>
}
