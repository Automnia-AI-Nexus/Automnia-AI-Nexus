import type { useControllerSetup } from './useControllerSetup'

const work = { install: 'Downloading and verifying…', uninstall: 'Uninstalling…', test: 'Checking desktop access…' }

export function ControllerSetup({ setup, manage = false }: { setup: ReturnType<typeof useControllerSetup>; manage?: boolean }) {
  const { status, busy, saving, error, message, run, refresh } = setup
  const parts = [status?.browserInstalled && 'Browser', status?.installed && 'Computer', status?.terminalInstalled && 'Terminal'].filter(Boolean)
  const complete = parts.length === 3
  return <div className="controller-setup">
    <div className="controller-toolbar">
      <div>
        <strong>NVIDIA NOCA{parts.length > 0 && status?.version ? ' ' + status.version : ''}</strong>
        <small role="status">{busy ? busy === 'install' && status?.progress === 100 ? 'Verifying controllers…' : work[busy]
          : error || (!status ? 'Checking installation…' : !status.supported ? 'Unavailable on this computer'
            : parts.length ? 'Installed · ' + parts.join(', ') : 'Optional controllers' + (status.downloadMB ? ' · ' + status.downloadMB + ' MB' : ''))}</small>
      </div>
      <div className="dui-settings-actions">
        {error && <button type="button" disabled={!!busy || saving} onClick={refresh}>Retry</button>}
        {status?.supported && <>
          {!complete && <button type="button" disabled={!!busy || saving} onClick={() => void run('install')}>{parts.length ? 'Repair installation' : 'Install NOCA'}</button>}
          {status.installed && <button type="button" disabled={!!busy || saving || !!status.issue} onClick={() => void run('test')}>Test desktop</button>}
          {manage && parts.length > 0 && <button type="button" disabled={!!busy || saving || !!status.grants} onClick={() => void run('uninstall')}>Uninstall</button>}
        </>}
      </div>
    </div>
    {busy === 'install' && <progress aria-label="NOCA download" max={100} value={status?.progress} />}
    {!busy && !error && message && <small role="status">{message}</small>}
    {status?.issue && <small role="alert">{status.issue}</small>}
    {status?.supported && <details>
      <summary>Network and system access</summary>
      <small>NVIDIA Browser and Terminal listen on all network interfaces using authenticated HTTPS on ports 8001 and 8002. Automnia connects locally. Terminal runs with your account permissions.{status.label === 'Windows' && ' You can decline Windows network access for both controllers.'}</small>
      {status.label !== 'Windows' && status.hint && <small>{status.hint}</small>}
    </details>}
  </div>
}
