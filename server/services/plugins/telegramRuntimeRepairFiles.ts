import { promises as fs } from 'node:fs'
import path from 'node:path'

// Only repair the runtime that will actually be launched. Packaged resources
// are an immutable template; scanning them as well can fail under Program Files.
export async function telegramRuntimeRepairFiles(activeRoot: string): Promise<string[]> {
  if (!activeRoot) return []
  const distRoot = path.join(activeRoot, 'dist')
  const entries = await fs.readdir(distRoot, { withFileTypes: true }).catch(() => [])
  return entries
    .filter((entry) => {
      const lowerName = entry.name.toLowerCase()
      return entry.isFile() && /\.(?:mjs|cjs|js)$/.test(lowerName) && (
        lowerName.includes('telegram') ||
        lowerName.startsWith('bot-message-') ||
        lowerName.startsWith('transport-status-')
      )
    })
    .map((entry) => path.join(distRoot, entry.name))
}

export function hasTelegramRuntimeRepairShape(source: string): boolean {
  const hasMessageRoutingShape = source.includes('const buildTelegramMessageContext = async')
    && source.includes('function resolveTelegramInboundBody')
  const hasNativeCommandShape = source.includes('const registerTelegramNativeCommands =')
    && (
      source.includes('const nativeCommandsToHandle =')
      || source.includes('buildPluginTelegramMenuCommands')
      || source.includes('.selectedCommands')
    )
  return hasMessageRoutingShape || hasNativeCommandShape
}
