type ConsentProps = {
  spec: string
  busy?: boolean
  onAccept: () => void
  onDecline: () => void
}

export function CapabilityConsent({ spec, busy, onAccept, onDecline }: ConsentProps) {
  return (
    <section className="plugin-consent" aria-label="Capability approval">
      <strong role="status">Plugin capabilities need your approval</strong>
      <code>{spec}</code>
      <p>Accepting grants this plugin its requested capabilities. Its code can run locally and may access your data. Only proceed if you trust the publisher.</p>
      <div className="plugin-actions">
        <button type="button" disabled={busy} onClick={onDecline}>Decline</button>
        <button type="button" disabled={busy} data-primary onClick={onAccept}>Accept capabilities &amp; install</button>
      </div>
    </section>
  )
}
