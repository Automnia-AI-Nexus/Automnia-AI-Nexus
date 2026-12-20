// Custom installations accept one package or local path, never a CLI invocation.
export function customPluginSource(spec: string): 'npm' | 'clawhub' | 'local' | null {
  if (!spec || spec.length > 320 || /[\p{Cc}\p{Cf}]|\bplugins\s+install\b/iu.test(spec)) return null
  if (/^(?:\/(?!\/)|[A-Za-z]:[\\/])/.test(spec) && !/[|;&<>$"'?*]/.test(spec)) return 'local'
  const match = /^(npm|clawhub):(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:@[a-z0-9][a-z0-9.+-]*)?$/i.exec(spec)
  return match ? match[1].toLowerCase() as 'npm' | 'clawhub' : null
}
