import { memo, useState } from 'react'
import { BrainIcon } from '@phosphor-icons/react/dist/csr/Brain'
import { ResponseMarkdown } from './ResponseMarkdown'

/** Provider-visible summaries are a distinct, opt-in disclosure, separate from the final reply. */
export const AgentReasoningSummary = memo(function AgentReasoningSummary({ text, active, truncated }: { text: string; active: boolean; truncated: boolean }) {
  const [open, setOpen] = useState(false)
  const [visited, setVisited] = useState(false)
  return <details className="dy-reasoning-summary" open={open} data-active={active} onToggle={event => {
    setOpen(event.currentTarget.open)
    if (event.currentTarget.open) setVisited(true)
  }}>
    <summary className="dy-reasoning-summary__heading">
      <BrainIcon aria-hidden="true" />
      <span>Reasoning summary</span>
      {active && <span className="dy-reasoning-summary__live">Updating</span>}
      <span className="dy-work-timeline__chevron" aria-hidden="true" />
    </summary>
    {(open || visited) && <div className="dy-reasoning-summary__body" role="region" aria-label="Provider reasoning summary">
      <ResponseMarkdown text={text} />
      {truncated && <p className="dy-reasoning-summary__note">This summary was shortened.</p>}
    </div>}
  </details>
})
