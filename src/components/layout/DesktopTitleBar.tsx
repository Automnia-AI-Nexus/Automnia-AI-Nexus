import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './desktop-title-bar.css'

const menus = ['File', 'Edit', 'View', 'Window', 'Help']

export function DesktopTitleBar() {
  const bar = useRef<HTMLElement>(null)
  const [open, setOpen] = useState<number | null>(null)

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return
      const buttons = bar.current?.querySelectorAll('button')
      if (!buttons || bar.current?.closest('[inert]')) return
      if (event.key === 'F10') {
        event.preventDefault()
        buttons[0].focus()
      } else if (event.altKey) {
        const index = menus.findIndex(label => label[0].toLowerCase() === event.key.toLowerCase())
        if (index < 0) return
        event.preventDefault()
        buttons[index].click()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])

  return createPortal(<nav ref={bar} className="automnia-titlebar" aria-label="Application">
    <span className="au-window-brand" title="Automnia AI Nexus">
      <img src="/brand/automnia-ai-nexus-emblem-v2.png" alt="" draggable={false} />
      Automnia
    </span>
    {menus.map((label, index) => <button key={label} type="button" aria-haspopup="menu"
      aria-expanded={open === index} aria-keyshortcuts={'Alt+' + label[0]}
      onMouseDown={event => event.preventDefault()}
      onKeyDown={event => {
        if (event.key === 'ArrowDown') event.currentTarget.click()
        else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          const next = (index + (event.key === 'ArrowRight' ? 1 : -1) + menus.length) % menus.length
          bar.current?.querySelectorAll('button')[next].focus()
        } else return
        event.preventDefault()
      }}
      onClick={async event => {
        const { left, bottom } = event.currentTarget.getBoundingClientRect()
        setOpen(index)
        try { await window.automniaDesktop?.openWindowMenu?.(index, left, bottom) }
        finally { setOpen(null) }
      }}>{label}</button>)}
  </nav>, document.body)
}
