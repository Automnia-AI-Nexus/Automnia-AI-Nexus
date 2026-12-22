const fs = require('node:fs')
const path = require('node:path')

const MARKER = '// Automnia: publish native provider summary_text through Gateway thinking events'
const START = '\t\tthis.reasoningOpen = true;\n\t\tawait this.params.onReasoningStream?.({'
const END = '\t\tawait this.params.onReasoningEnd?.();'
const START_REPLACEMENT = [
  '\t\tthis.reasoningOpen = true;',
  `\t\t${MARKER}`,
  '\t\tfor (const [itemId, entry] of this.items) {',
  '\t\t\tif (entry.item.type !== "reasoning") continue;',
  '\t\t\tconst summary = joinTextParts(entry.summaries);',
  '\t\t\tif (!summary.trim() || entry.automniaReasoningSummaryText === summary) continue;',
  '\t\t\tentry.automniaReasoningSummaryText = summary;',
  '\t\t\tentry.automniaReasoningSummaryComplete = false;',
  '\t\t\tawait this.emit({ stream: "thinking", data: { itemId, text: summary, phase: "update" } });',
  '\t\t}',
  '\t\tawait this.params.onReasoningStream?.({',
].join('\n')
const END_REPLACEMENT = [
  '\t\tfor (const [itemId, entry] of this.items) {',
  '\t\t\tif (!entry.automniaReasoningSummaryText || entry.automniaReasoningSummaryComplete) continue;',
  '\t\t\tentry.automniaReasoningSummaryComplete = true;',
  '\t\t\tawait this.emit({ stream: "thinking", data: { itemId, text: entry.automniaReasoningSummaryText, phase: "end" } });',
  '\t\t}',
  END,
].join('\n')

function patchAgentsApiReasoningEvents(source) {
  if (source.includes('this.reasoningOpen=true;await this.params.onReasoningStream?.({')) {
    source = source.replace('this.reasoningOpen=true;await this.params.onReasoningStream?.({', START)
      .replace('await this.params.onReasoningEnd?.();', END)
  }
  const normalized = source.replaceAll('\r\n', '\n')
  if (normalized.includes(MARKER)) {
    if (!normalized.includes(START_REPLACEMENT) || !normalized.includes(END_REPLACEMENT)) throw new Error('Native reasoning summary patch changed')
    return source
  }
  if (normalized.split(START).length !== 2 || normalized.split(END).length !== 2) throw new Error('Native Agents API reasoning projection changed; refusing summary event patch')
  const next = normalized.replace(START, START_REPLACEMENT).replace(END, END_REPLACEMENT)
  return source.includes('\r\n') ? next.replaceAll('\n', '\r\n') : next
}

function ensureAgentsApiReasoningEvents(vendorRoot) {
  const distRoot = path.join(vendorRoot, 'dist')
  const files = fs.readdirSync(distRoot).filter(name => /^agentsapi-messages-[\w-]+\.mjs$/.test(name))
  if (files.length !== 1) throw new Error(`Expected one native Agents API message projection, found ${files.length}`)
  const file = path.join(distRoot, files[0])
  const source = fs.readFileSync(file, 'utf8')
  const patched = patchAgentsApiReasoningEvents(source)
  if (patched === source) return false
  fs.writeFileSync(file, patched)
  return true
}

module.exports = { patchAgentsApiReasoningEvents, ensureAgentsApiReasoningEvents }
