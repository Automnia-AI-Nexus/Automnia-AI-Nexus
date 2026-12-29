// The NVIDIA command endpoint has no approval flow. Never substitute it for restricted exec.
export function terminalAllowed(local, shared) {
  const exec = local?.exec
  if (exec?.host !== 'gateway' || (exec.mode ? exec.mode !== 'full' : exec.security !== 'full' || exec.ask !== 'off')) return false
  for (const policy of [local, shared]) {
    if (!policy) continue
    const matches = name => ['*', 'exec', 'group:runtime'].includes(name.trim().toLowerCase())
    if (policy.deny?.some(matches) || (policy.allow?.length && !policy.allow.some(matches))
      || (policy.profile && !['full', 'coding'].includes(policy.profile))
      || Object.keys(policy.byProvider || {}).length || Object.keys(policy.toolsBySender || {}).length) return false
    if (policy.exec?.host && policy.exec.host !== 'gateway') return false
    if (policy.exec?.mode && policy.exec.mode !== 'full') return false
    if (policy.exec?.security && policy.exec.security !== 'full') return false
    if (policy.exec?.ask && policy.exec.ask !== 'off') return false
  }
  return true
}
