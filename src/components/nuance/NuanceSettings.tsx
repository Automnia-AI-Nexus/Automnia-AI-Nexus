import { useNoticeExpiry } from '../../hooks/useNoticeExpiry'
import { useState } from 'react'
import { blankSetup, characterLabel, liveError, updateProfile, useLiveProfile, type LiveSetup } from './profile'
import './nuance.css'

export function NuanceFields({ value, change, saved = false, settings = false }: {
  value: LiveSetup; change: (value: LiveSetup) => void; saved?: boolean; settings?: boolean
}) {
  const desktop = window.automniaDesktop?.nuance
  const customId = value.personaId !== 'mira'
  return <div className="nuance-fields">
    <div className="nuance-heading"><strong>Automnia Nuance · {characterLabel(value.personaId)}</strong><span>Live AI</span></div>
    <p>Live calls use your Nuance balance. Regular Agent Chat uses your Automnia model.</p>
    {!desktop ? <p role="alert">Open the updated Automnia desktop app to configure live video.</p> : <>
      <div className="nuance-character">
        {settings && <>
          <label>Character · face and voice
            <select value={customId ? 'other' : 'mira'} onChange={e => change({ ...value, personaId: e.target.value === 'other' ? '' : 'mira' })}>
              <option value="mira">Mira · English</option>
              <option value="other">Enter a Nuance character ID…</option>
            </select>
          </label>
          {customId ? <>
            <label>Nuance character ID
              <input type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={64}
                value={value.personaId} placeholder="ID provided by Nuance"
                onChange={e => change({ ...value, personaId: e.target.value.trim() })} />
            </label>
            <p>Nuance checks a new ID before saving. No call starts during this check.</p>
          </> : <p>Mira is the only public API character. If Nuance gives you another ID, you can enter it here.</p>}
        </>}
        <label>Conversation style
          <select value={value.style} onChange={e => change({ ...value, style: e.target.value as LiveSetup['style'] })}>
            <option value="custom">Use my instructions</option>
            <option value="assistant">Executive assistant</option>
            <option value="creative">Creative partner</option>
            <option value="practice">Practice partner</option>
          </select>
        </label>
        <label>Facial expression
          <select value={value.expressiveness} onChange={e => change({ ...value, expressiveness: Number(e.target.value) })}>
            <option value={0}>Calm</option>
            <option value={1}>Natural · default</option>
            <option value={2}>Expressive</option>
          </select>
        </label>
      </div>
      <label>Nuance API key
        <input type="password" autoComplete="off" spellCheck={false} maxLength={515} value={value.apiKey}
          placeholder={saved ? 'Saved on this device · enter to replace' : 'nk_…'}
          onChange={e => change({ ...value, apiKey: e.target.value })} />
      </label>
      <div className="nuance-links">
        <button type="button" onClick={() => void desktop.open('keys')}>Get an API key ↗</button>
        <button type="button" title="Emma is a separate web demo." onClick={() => void desktop.open('emma')}>Try Emma on the web ↗</button>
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
  const noticePhase = useNoticeExpiry(message, () => setMessage(''))
  const [busy, setBusy] = useState(false)
  const desktop = window.automniaDesktop?.nuance
  if (desktop && live.profile === undefined && !live.error) return <small role="status">Loading Nuance settings…</small>
  const value = draft ?? { ...blankSetup(), ...live.profile }
  async function commit(remove: boolean) {
    if (!desktop || busy) return
    setBusy(true)
    setMessage('')
    try {
      if (remove) await desktop.forget(id)
      else await desktop.save(id, value)
      setDraft(undefined)
      updateProfile(id)
      setMessage(remove ? 'Local key removed.' : 'Saved. Your next call will use ' + characterLabel(value.personaId) + '.')
    } catch (error) { setMessage(liveError(error)) }
    finally { setBusy(false) }
  }
  return <section className="nuance-settings">
    <fieldset disabled={busy}>
      <NuanceFields settings saved={Boolean(live.profile)} value={value} change={v => {setMessage(''); setDraft(v)}} />
    </fieldset>
    {desktop && <small>Saving ends any active call with this agent. Changes apply on the next call.</small>}
    {desktop && <div className="nuance-links">
      <button type="button" disabled={busy || !value.personaId} onClick={() => void commit(false)}>{busy ? 'Updating…' : 'Save Nuance settings'}</button>
      {(live.profile || live.error) && <button type="button" disabled={busy} onClick={() => void commit(true)}>Remove local key</button>}
    </div>}
    <small data-notice-phase={noticePhase} role="status">{message || live.error}</small>
  </section>
}
