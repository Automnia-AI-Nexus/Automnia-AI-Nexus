import { Tooltip } from '@base-ui/react/tooltip'
import { useLicense } from '../../context/useLicense'
import { formatAutomniaCredits } from '../../utils/creditDisplay'
import { formatUsageRemaining } from '../../utils/usageRemaining'
import './credit-usage.css'

export function CreditUsage() {
  const { license } = useLicense()
  const balance = license?.active ? license.creditBalance : null
  const baseline = license?.creditUsageBaseline
  const known = balance != null && Number.isFinite(balance) && balance >= 0
  const total = known && baseline && Number.isFinite(baseline) && baseline >= balance ? baseline : null
  const fraction = total && known ? balance / total : 0
  const summary = known ? formatAutomniaCredits(balance) + ' left' : 'Balance unavailable'
  const detail = total && known ? formatUsageRemaining(balance, total) + ' remaining · ' + formatAutomniaCredits(total - balance) + ' used of ' + formatAutomniaCredits(total) + ' granted'
    : balance === 0 ? '0% remaining' : 'Open account for details'
  return <Tooltip.Root>
    <Tooltip.Trigger className="au-credit-ring" delay={100} aria-label={`Automnia usage · ${summary} · ${detail}`}
      onClick={() => window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: 'settings-account' }))}>
      <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden="true">
        <circle cx="13" cy="13" r="10.5" stroke="currentColor" strokeOpacity=".26" strokeWidth="2"/>
        <circle cx="13" cy="13" r="10.5" stroke="currentColor" strokeWidth="2" pathLength="100"
          strokeDasharray={`${fraction * 100} 100`} transform="rotate(-90 13 13)"/>
        <path d="M13 8.4 17.6 13 13 17.6 8.4 13Z" fill="currentColor" opacity={known ? 1 : .45}/>
      </svg>
      <span className="au-credit-label">{summary}</span>
    </Tooltip.Trigger>
    <Tooltip.Portal>
      <Tooltip.Positioner side="right" sideOffset={9} collisionPadding={10} style={{ zIndex: 10002 }}>
        <Tooltip.Popup className="au-credit-tip">
          <strong>Automnia · {summary}</strong>
          <span>{detail}</span>
        </Tooltip.Popup>
      </Tooltip.Positioner>
    </Tooltip.Portal>
  </Tooltip.Root>
}
