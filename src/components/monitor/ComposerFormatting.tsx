import { ControlGlyph } from '../ui/ControlGlyph'
import { useState, type RefObject } from 'react'
import { Popover } from '@base-ui/react/popover'
import { AuthoredMessage } from './artifactContext'
import { ResponseMarkdown } from './ResponseMarkdown'
import type { Format } from './chatFormatting'

const controls = [
  ['bold', 'Bold', 'TextB'], ['italic', 'Italic', 'TextItalic'],
  ['strike', 'Strikethrough', 'TextStrikethrough'], ['heading', 'Heading', 'TextH'],
  ['bullet', 'Bullets', 'ListBullets'], ['number', 'Numbers', 'ListNumbers'],
  ['task', 'Checklist', 'CheckSquare'], ['quote', 'Quote', 'Quotes'],
  ['code', 'Inline code', 'Code'], ['block', 'Code block', 'CodeBlock'],
  ['link', 'Link', 'LinkSimple'],
] as const

export function FormattedPrompt({ text }: { text: string }) {
  // Preserve the exact whitespace of plain text and emoji-only messages.
  if (!/(?:^|\n)(?:#{1,6} |[-+*>] |\d+[.)] |~~~|---|\|)|[*`]|~~|\]\(/.test(text)) return text
  return <AuthoredMessage.Provider value={true}><ResponseMarkdown text={text}/></AuthoredMessage.Provider>
}

export function ComposerFormatting({ field, onFormat }: {
  field: RefObject<HTMLTextAreaElement | null>
  onFormat: (action: Format) => void
}) {
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<string>()
  return <Popover.Root open={open} onOpenChange={next => { setOpen(next); if (next) setPreview(undefined) }}>
    <Popover.Trigger type="button" className="au-chat-format-trigger" data-dialog-popover-trigger
      aria-label="Format message" title="Format message">
      <ControlGlyph name="TextAa" size={19} />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner side="top" align="start" sideOffset={8} collisionPadding={10} style={{ zIndex: 10006 }}>
        <Popover.Popup className="au-chat-format au-glass-menu" finalFocus={() => document.activeElement !== field.current}>
          <Popover.Title className="sr-only">Message formatting</Popover.Title>
          {preview !== undefined ? <>
            <div className="dy-chat-user-text"><FormattedPrompt text={preview || 'No message yet'}/></div>
            <button type="button" onClick={() => { setOpen(false); field.current?.focus() }}>Back to editing</button>
          </> : <div className="au-chat-format-grid">
            {controls.map(([action, label, icon]) => <button key={action} type="button"
              onClick={() => { setOpen(false); onFormat(action) }}><ControlGlyph name={icon}/>{label}</button>)}
            <button type="button" onClick={() => setPreview(field.current?.value ?? '')}><ControlGlyph name="Eye"/>Preview</button>
          </div>}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
}
