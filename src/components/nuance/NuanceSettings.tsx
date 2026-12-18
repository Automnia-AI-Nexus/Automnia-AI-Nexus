import { useState } from 'react'
import { blankSetup, liveError, updateProfile, useLiveProfile, type LiveSetup } from './profile'
import './nuance.css'

export function NuanceFields({ value, change, saved = false }: {
  value: LiveSetup; change: (value: LiveSetup) => void; saved?: boolean
}) {
  const desktop = window.automniaDesktop?.nuance
  return <div className="nuance-fields">
    <div className="nuance-heading"><strong>Nuance Labs · Mira</strong><span>Live AI</span></div>
    <p>Mira supplies the face and voice, even if you change the name. English only. Live calls use your Nuance balance. Regular Agent Chat uses your Automnia model.</p>
    {!desktop ? <p role="alert">Open the updated Automnia desktop app to configure live video.</p> : <>
      <label>Nuance API key
        <input type="password" autoComplete="off" spellCheck={false} maxLength={515} value={value.apiKey}
          placeholder={saved ? 'Saved on this device · enter to replace' : 'nk_…'}
          onChange={e => change({ ...value, apiKey: e.target.value })} />
      </label>
      <div className="nuance-links">
        <button type="button" onClick={() => void desktop.open('keys')}>Get an API key ↗</button>
        <button type="button" title="Emma is a separate web demo. Only Mira is available through the API." onClick={() => void desktop.open('emma')}>Try Emma on the web ↗</button>
      </div>
      <label>Live conversation instructions
        <textarea rows={3} maxLength={1500} value={value.prompt} onChange={e => change({ ...value, prompt: e.target.value })} />
      </label>
      <div className="nuance-choices">{(['microphone', 'camera'] as const).map(device =>
        <label key={device}><input type="checkbox" checked={value[device]} onChange={e => change({ ...value, [device]: e.target.checked })} />
          Allow {device}</label>)}</div>
      <p>Both devices start off. Turn them on during a call to share sound or video with Nuance. Nuance receives the agent name, instructions, a device identifier, time zone and live conversation. Keep private information out of calls.</p>
    </>}
  </div>
}

export function NuanceSettings({ id, className }: { id: string; className: string }) {
  const live = useLiveProfile(id, className)
  const [draft, setDraft] = useState<LiveSetup>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const desktop = window.automniaDesktop?.nuance
  if (!live.enabled) return null
  const value = draft ?? { ...blankSetup(), ...live.profile }
  async function commit(remove: boolean) {
    if (!desktop || busy) return
    setBusy(true)
    try {
      if (remove) await desktop.forget(id)
      else await desktop.save(id, value)
      setDraft(undefined)
      updateProfile(id)
      setMessage(remove ? 'Local key removed.' : 'Saved on this device. Double-click the agent to start a call.')
    } catch (error) { setMessage(liveError(error)) }
    finally { setBusy(false) }
  }
  return <section className="nuance-settings" data-editor-card="nuance">
    <NuanceFields saved={Boolean(live.profile)} value={value} change={v => {setMessage(''); setDraft(v)}} />
    {desktop && <div className="nuance-links">
      <button type="button" disabled={busy} onClick={() => void commit(false)}>Save Nuance settings</button>
      {(live.profile || live.error) && <button type="button" disabled={busy} onClick={() => void commit(true)}>Remove local key</button>}
    </div>}
    <small role="status">{message || live.error}</small>
  </section>
}
