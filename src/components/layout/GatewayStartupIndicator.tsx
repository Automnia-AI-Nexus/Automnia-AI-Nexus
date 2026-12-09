export function GatewayStartupIndicator({ active, inline = false }: { active: boolean; inline?: boolean }) {
  return (
    <span
      className={`dy-gateway-startup${inline ? ' dy-gateway-startup--inline' : ''}`}
      data-active={active ? 'true' : 'false'}
      role="status"
      aria-hidden={!active}
    >
      <span className="dy-gateway-startup__reveal">
        <img src="/brand/automnia-ai-nexus-emblem-v2.png" alt="" draggable={false} />
        <span className="sr-only">Automnia gateway is starting</span>
      </span>
    </span>
  )
}
