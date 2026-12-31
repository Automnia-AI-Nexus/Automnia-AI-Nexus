import { useRef, useState } from 'react'
import { useAuth } from '../../context/useAuth'
import './sign-in.css'

const plans = 'https://automnia.app/collections/automnia-plans-and-refills'

export function LoginModal() {
  const { login, setupAccount, loginWithGoogle, cancelGoogleLogin, skipDesktopSessionBootstrap, checking } = useAuth()
  const [setup, setSetup] = useState(false)
  const [email, setEmail] = useState('')
  const [licenseKey, setLicenseKey] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [visible, setVisible] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'password' | 'google' | null>(null)
  const attempt = useRef(0)
  const inFlight = useRef(false)
  const [capsLock, setCapsLock] = useState(false)

  function switchMode() {
    if (inFlight.current) return
    setCapsLock(false)
    setSetup(!setup)
    setError('')
    setVisible(false)
    setLicenseKey('')
    setPassword('')
    setConfirm('')
  }

  async function authenticate(method: 'password' | 'google') {
    if (inFlight.current) return
    setError('')
    if (method === 'password' && password.length > 128) return setError('Passwords can contain up to 128 characters.')
    if (method === 'password' && setup) {
      if (password.length < 12) return setError('Use at least 12 characters for your password.')
      if (licenseKey.trim().length > 256) return setError('Paste only the license key from your order email.')
      if (!licenseKey.trim()) return setError('Enter the license key from your Automnia email.')
      if (password !== confirm) return setError('The passwords do not match.')
    }
    const current = ++attempt.current
    inFlight.current = true
    setVisible(false)
    setBusy(method)
    try {
      if (method === 'google') await loginWithGoogle()
      else if (setup) await setupAccount(email.trim(), licenseKey.trim(), password)
      else await login(email.trim(), password)
    } catch (err) {
      if (attempt.current === current) setError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.')
    } finally {
      if (attempt.current === current) { inFlight.current = false; setBusy(null) }
    }
  }

  function cancel() {
    attempt.current++
    inFlight.current = false
    cancelGoogleLogin()
    setBusy(null)
    setError('')
  }

  return (
    <main className="account-entry">
      <section aria-labelledby="account-heading">
        <img src="/brand/automnia-ai-nexus-logo-transparent-cropped.png" alt="Automnia" draggable={false} />
        <h1 id="account-heading">{checking ? 'Opening your workspace' : setup ? 'Link your purchase' : 'Sign in to Automnia'}</h1>
        {checking ? (
          <>
            <p role="status">Checking your desktop session…</p>
            <button type="button" onClick={skipDesktopSessionBootstrap}>Continue to account sign-in</button>
          </>
        ) : (
          <>
            <p role="status">{busy === 'google' ? 'Finish signing in with your purchase email in the browser.'
              : setup ? 'Use the key from your order email or sign in with the matching Google account.' : 'Use the email you used at checkout.'}</p>
            <button type="button" disabled={!!busy} onClick={() => void authenticate('google')}>
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M23.52 12.27c0-.85-.08-1.67-.22-2.45H12v4.63h6.46a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.27-2.09 3.58-5.17 3.58-8.8Z"/>
                <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.93l-3.87-3A7.3 7.3 0 0 1 12 19.22c-3.13 0-5.78-2.11-6.73-4.96H1.28v3.1A12 12 0 0 0 12 24Z"/>
                <path fill="#FBBC05" d="M5.27 14.26a7.17 7.17 0 0 1 0-4.52V6.64H1.28a12 12 0 0 0 0 10.72Z"/>
                <path fill="#EA4335" d="M12 4.78c1.76 0 3.34.6 4.58 1.8l3.43-3.43A11.48 11.48 0 0 0 12 0 12 12 0 0 0 1.28 6.64l3.99 3.1C6.22 6.89 8.87 4.78 12 4.78Z"/>
              </svg>
              {busy === 'google' ? 'Waiting for Google…' : 'Continue with Google'}
            </button>
            {busy === 'google' && <button className="text-action" type="button" onClick={cancel}>Cancel and use password</button>}
            <div className="account-divider">or</div>
            <form onChange={() => setError('')} onSubmit={event => { event.preventDefault(); void authenticate('password') }}>
              <fieldset disabled={!!busy}>
                <label htmlFor="account-email">Account email</label>
                <input id="account-email" type="email" name="email" maxLength={320} autoComplete="username" autoCapitalize="none" spellCheck={false}
                  value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" required />
                {setup && <>
                  <label htmlFor="subscription-key">Automnia license key</label>
                  <input id="subscription-key" name="license" type="password" autoComplete="off" value={licenseKey}
                    onChange={e => setLicenseKey(e.target.value)} placeholder="Paste your key" required />
                </>}
                <label htmlFor="account-password">{setup ? 'Create password' : 'Password'}</label>
                <div className="password-field">
                  <input id="account-password" name="password" onKeyUp={event => setCapsLock(event.getModifierState('CapsLock'))} onBlur={() => setCapsLock(false)} type={visible ? 'text' : 'password'} autoComplete={setup ? 'new-password' : 'current-password'}
                    value={password} onChange={e => setPassword(e.target.value)} minLength={setup ? 12 : undefined}
                    placeholder={setup ? '12 to 128 characters' : 'Enter password'} required />
                  <button type="button" className="text-action" onClick={() => setVisible(!visible)}
                    aria-label={visible ? 'Hide password' : 'Show password'}>{visible ? 'Hide' : 'Show'}</button>
                </div>
                {capsLock && <small role="status">Caps Lock is on.</small>}
                {setup && <>
                  <label htmlFor="confirm-password">Confirm password</label>
                  <input id="confirm-password" name="confirmation" type={visible ? 'text' : 'password'} autoComplete="new-password" value={confirm}
                    onChange={e => setConfirm(e.target.value)} minLength={12} placeholder="Repeat your password" required />
                </>}
                {error && <div role="alert">{error}</div>}
                <button type="submit">{busy === 'password' ? 'Please wait…' : setup ? 'Activate account' : 'Sign in'}</button>
              </fieldset>
            </form>
            <button type="button" className="text-action" disabled={!!busy} onClick={switchMode}>
              {setup ? 'Already linked? Sign in' : 'Link your Automnia purchase'}
            </button>
            <footer>Need a license? <a href={plans} target="_blank" rel="noopener noreferrer">Browse plans</a></footer>
          </>
        )}
      </section>
    </main>
  )
}
