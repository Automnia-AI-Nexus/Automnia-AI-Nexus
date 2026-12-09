export function formatToolInput(input: string, command?: string): string {
  try {
    const parsed: unknown = JSON.parse(input)
    if (command && parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.keys(parsed).length === 1 && Object.values(parsed)[0] === command) return ''
    return JSON.stringify(parsed, null, 2)
  } catch { return input }
}

/** Display text results directly; keep the complete envelope available for inspection. */
export function formatToolOutput(output: string): { text: string; raw?: string } {
  try {
    const parsed: unknown = JSON.parse(output)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'content' in parsed && Array.isArray(parsed.content)) {
      const blocks = parsed.content as unknown[]
      if (blocks.length && blocks.every(block => block && typeof block === 'object' && 'type' in block && block.type === 'text' && 'text' in block && typeof block.text === 'string')) {
        const text = blocks.map(block => (block as { text: string }).text).join('\n\n')
        return { text, raw: JSON.stringify(parsed, null, 2) }
      }
    }
    return { text: JSON.stringify(parsed, null, 2) }
  } catch { return { text: output } }
}
