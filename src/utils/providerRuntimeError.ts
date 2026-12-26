export const PROVIDER_RUNTIME_UNAVAILABLE = 'Automnia could not load a provider component. Restart Automnia and try again. If this continues, update or reinstall the app.'

// A previous desktop server may include a serialized Node loader error in
// the response detail. Keep paths and import chains out of user messages.
export function isProviderRuntimeError(message: string): boolean {
  return message.includes(PROVIDER_RUNTIME_UNAVAILABLE) ||
    /\b(?:ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED|ERR_UNKNOWN_FILE_EXTENSION|ERR_DLOPEN_FAILED)\b/i.test(message) ||
    /Cannot find (?:module|package) |does not provide an export named|OAuth runtime at .* does not (?:export|expose)/i.test(message)
}

export function providerErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
  return isProviderRuntimeError(code + ' ' + message) ? PROVIDER_RUNTIME_UNAVAILABLE : message
}
