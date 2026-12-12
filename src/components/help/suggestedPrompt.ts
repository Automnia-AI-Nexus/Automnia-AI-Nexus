/** A console link can transfer one unambiguous prompt. Each fenced block
 * also has its own action, so multiple examples never get combined. */
export function suggestedPrompt(text: string): string | undefined {
  const blocks = [...text.matchAll(/```([^\r\n]*)\r?\n([\s\S]*?)```/g)]
    .filter(match => /^(?:text|plaintext|prompt|markdown|md)?$/i.test(match[1].trim()))
  if (blocks.length) return blocks.length === 1 ? blocks[0][2].trim() || undefined : undefined
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const label = /^[>#*\s\d.)-]*(?:ready[- ]to[- ]paste )?(?:command console(?: prompt)?|agent prompt|prompt|paste (?:this )?into (?:the )?command console)\**(?:\s*[:–—-]\**\s*|\s*$)/i
  const index = lines.findIndex(line => label.test(line))
  if (index < 0) return
  const value = [lines[index].replace(label, ''), ...lines.slice(index + 1)].join('\n').trimStart().split(/\n\s*\n|\n(?=#+ |\d+[.)] |\*\*[^*]+\*\*)/)[0].trim()
  if (!value || value.startsWith('```')) return
  return value.replace(/^>\s?/gm, '').replace(/^["“`]([\s\S]+)["”`]$/, '$1').trim() || undefined
}
