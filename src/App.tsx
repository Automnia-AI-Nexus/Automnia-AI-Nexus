import { lazy, memo, Suspense, useEffect, useState } from 'react'
import { barKey, readBar } from './components/settings/commandBar'
import { CURSOR_AGENT_SETTINGS_EVENT, readCursorAgentSettings } from './components/settings/cursorAgentSettings'
import { LicenseActivationModal } from './components/auth/LicenseActivationModal'
import { LoginModal } from './components/auth/LoginModal'
import { AuthProvider } from './context/AuthContext'
import { LicenseProvider } from './context/LicenseContext'
import { useAuth } from './context/useAuth'
import { useLicense } from './context/useLicense'
import { AppUpdateExperience } from './components/system/AppUpdateExperience'

const loadShell = () => import('./components/layout/NexusShell')
const NexusShell = lazy(() => loadShell().then(module => ({ default: module.NexusShell })))
const CursorAgentRuntime = lazy(() => import('./components/settings/CursorAgentRuntime').then(module => ({ default: module.CursorAgentRuntime })))

function desktopControlsEnabled() {
  const desktop = window.automniaDesktop
  return !!((desktop?.commandBar && readBar().enabled) || (desktop?.cursorAgent && readCursorAgentSettings().enabled))
}

function DesktopControls() {
  const [enabled, setEnabled] = useState(desktopControlsEnabled)
  useEffect(() => {
    const sync = () => setEnabled(desktopControlsEnabled())
    window.addEventListener(barKey, sync)
    window.addEventListener(CURSOR_AGENT_SETTINGS_EVENT, sync)
    sync()
    return () => {
      window.removeEventListener(barKey, sync)
      window.removeEventListener(CURSOR_AGENT_SETTINGS_EVENT, sync)
    }
  }, [])
  return enabled ? <Suspense fallback={null}><CursorAgentRuntime /></Suspense> : null
}

function OpeningWorkspace() {
  return <div role="status" className="grid min-h-screen place-items-center text-sm text-slate-300">Opening workspace…</div>
}

const StableNexusShell = memo(NexusShell)

function AuthenticatedShell() {
  const { isAuthenticated } = useAuth()
  const { checking, isLicensed, licenseActivationRequested, dismissLicenseActivation } = useLicense()
  // Fetch the workspace and persistent chat together during session validation.
  useEffect(() => {
    if (!isAuthenticated) return
    void loadShell().catch(() => undefined)
    void import('./components/monitor/AgentResponseConsole').catch(() => undefined)
  }, [isAuthenticated])
  if (!isAuthenticated) return <LoginModal />
  if (checking) return <OpeningWorkspace />
  if (!isLicensed) return <LicenseActivationModal />
  return <>
    <Suspense fallback={<OpeningWorkspace />}><StableNexusShell /></Suspense>
    <DesktopControls />
    {licenseActivationRequested && <LicenseActivationModal onClose={dismissLicenseActivation} />}
  </>
}

function AccountWorkspace() {
  const { isAuthenticated } = useAuth()
  // Discard the previous account's license and outstanding actions on logout.
  return <LicenseProvider key={isAuthenticated ? 'account' : 'guest'}>
    <AuthenticatedShell />
  </LicenseProvider>
}

function App() {
  return (
    <AuthProvider>
      <AccountWorkspace />
      <AppUpdateExperience />
    </AuthProvider>
  )
}

export default App
