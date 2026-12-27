import { useState } from 'react'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import { PackageIcon } from '@phosphor-icons/react/dist/csr/Package'
import { installOpenClawPlugin, pluginRequestError, type PluginApiPayload } from '../../api/plugins'
import { customPluginSource } from '../../utils/customPlugin'
import { Button } from '../ui'

export function CustomPluginPanel({ installed, busy, onBusy }: {
  installed: (payload: PluginApiPayload) => void
  busy: boolean
  onBusy: (busy: boolean) => void
}) {
  const [source, setSource] = useState('local')
  const [value, setValue] = useState('')
  const [trusted, setTrusted] = useState(false)
  const [error, setError] = useState('')
  const local = source === 'local'
  const input = value.trim()
  const spec = local ? input : source + ':' + (input.toLowerCase().startsWith(source + ':') ? input.slice(source.length + 1) : input)
  const valid = source === customPluginSource(spec)
  const change = (value: string) => { setValue(value); setTrusted(false); setError('') }
  const [browsing, setBrowsing] = useState(false)
  const browse = async () => {
    setBrowsing(true)
    try {
      const result = await window.automniaDesktop?.pickDirectory?.()
      if (result?.path) change(result.path)
      else if (result && !result.cancelled) setError('Choose a local plugin folder or paste the full path.')
    } catch { setError('Could not open the folder picker. Paste the full path.') }
    finally { setBrowsing(false) }
  }
  const install = async () => {
    if (!valid || !trusted || busy) return
    setError('')
    onBusy(true)
    try {
      installed(await installOpenClawPlugin({ custom: true, trusted, spec, pin: source === 'npm', enable: false, restart: false }))
    } catch (error) { setError(pluginRequestError(error)) }
    finally { onBusy(false) }
  }
  return <div className="au-connections au-installer">
    <div className="au-connect-intro"><PackageIcon size={23} weight="duotone"/>
      <div><h3>Install your own plugin</h3><p>Add a compatible plugin to Automnia from your computer, npm or ClawHub.</p></div>
    </div>
    <div className="au-connect-card au-connect-form">
      <div className="au-connect-segments" role="group" aria-label="Plugin source">
        {['local', 'npm', 'clawhub'].map(id => <button type="button" key={id} disabled={busy || browsing} aria-pressed={source === id}
          onClick={() => { if (source !== id) { setSource(id); change('') } }}>{id === 'local' ? 'Local' : id === 'npm' ? 'npm' : 'ClawHub'}</button>)}
      </div>
      <div className="au-plugin-location">
        <label>{local ? 'Plugin folder or archive' : 'Package name and optional version'}
          <input disabled={busy || browsing} value={value} autoComplete="off" spellCheck={false} maxLength={320}
            placeholder={local ? 'Absolute path to the plugin on this computer' : '@your-org/plugin@1.0.0'}
            onChange={event => change(event.target.value)}/>
        </label>
        {local && window.automniaDesktop?.pickDirectory && <div><Button size="compact" variant="quiet" onClick={browse} disabled={busy || browsing}
          leadingIcon={<FolderOpenIcon size={16}/>}>Choose folder</Button></div>}
      </div>
      {value && !valid && <p role="alert">{local ? 'Enter an absolute folder or archive path.' : 'Enter a single package name. Choose the matching registry above.'}</p>}
      <p className="au-plugin-review">Plugins can run code with your account permissions during installation. {local ? 'Review the files first.' : 'Version handling is automatic for the selected source.'} New plugins are installed without requesting activation. Previously enabled plugins stay enabled.</p>
      {valid && <code>{spec}</code>}
      <label className="au-connect-check"><input type="checkbox" checked={trusted} disabled={!valid || busy || browsing}
        onChange={event => setTrusted(event.target.checked)}/>I reviewed this source and trust its code.{source !== 'clawhub' && ' Allow replacement of an existing copy.'}</label>
      {error && <p role="alert">{error}</p>}
      <div className="au-connect-actions"><Button size="compact" variant="primary" loading={busy}
        disabled={!trusted || !valid || busy || browsing} onClick={install}>{busy ? 'Installing…' : 'Install plugin'}</Button></div>
    </div>
  </div>
}
