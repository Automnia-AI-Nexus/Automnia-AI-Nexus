import { AuthoredMessage } from './artifactContext'
import { ResponseMarkdown } from './ResponseMarkdown'

export function FormattedPrompt({ text }: { text: string }) {
  // Preserve the exact whitespace of plain text and emoji-only messages.
  if (!/(?:^|\n)(?:#{1,6} |[-+*>] |\d+[.)] |~~~|---|\|)|[*`]|~~|\]\(/.test(text)) return text
  return <AuthoredMessage.Provider value={true}><ResponseMarkdown text={text}/></AuthoredMessage.Provider>
}
