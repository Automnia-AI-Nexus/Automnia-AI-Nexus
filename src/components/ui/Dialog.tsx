import { useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { useFocusRing } from '@react-aria/focus'
import { cx } from './utils'
import './dialog.css'

const focusableSelector = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
type DialogLayer = { root: HTMLElement; panel: HTMLElement; titleBar: HTMLElement | null }
const layers: DialogLayer[] = []
const originalInert = new Map<HTMLElement, boolean>()
let originalOverflow = ''

function ownedPopovers(layer: DialogLayer): HTMLElement[] {
  const owners = new Set(Array.from(layer.panel.querySelectorAll('[data-model-picker-instance]'), (node) => node.getAttribute('data-model-picker-instance')))
  const popovers = Array.from(document.querySelectorAll<HTMLElement>('[data-modal-popover][data-popover-owner]')).filter((node) => owners.has(node.getAttribute('data-popover-owner')))
  const quickLinks = document.getElementById('quick-links-menu')
  if (quickLinks && layer.panel.querySelector('[aria-controls="quick-links-menu"][aria-expanded="true"]')) popovers.push(quickLinks)
  for (const trigger of layer.panel.querySelectorAll<HTMLElement>('[data-dialog-popover-trigger][aria-expanded="true"][aria-controls]')) {
    const popup = document.getElementById(trigger.getAttribute('aria-controls') || '')
    if (popup && !popovers.includes(popup)) popovers.push(popup)
  }
  return popovers
}

function syncBackground() {
  const active = layers.at(-1)
  if (!active) {
    for (const [node, inert] of originalInert) node.inert = inert
    originalInert.clear()
    document.body.style.overflow = originalOverflow
    return
  }
  const allowed = [active.root, ...ownedPopovers(active)]
  if (active.titleBar) allowed.push(active.titleBar)
  const visit = (parent: HTMLElement) => {
    for (const child of Array.from(parent.children)) {
      if (!(child instanceof HTMLElement)) continue
      if (!originalInert.has(child)) originalInert.set(child, child.inert)
      const containsLayer = allowed.some((node) => child === node || child.contains(node))
      child.inert = !containsLayer
      if (containsLayer && !allowed.includes(child)) visit(child)
    }
  }
  visit(document.body)
}

/** Focus containment for dialogs, including model menus rendered into body. */
// eslint-disable-next-line react-refresh/only-export-components -- The shared focus hook also supports existing custom dialog surfaces.
export function useDialogFocus({ open, rootRef, panelRef, onClose, preventClose = false }: {
  open: boolean
  rootRef: RefObject<HTMLElement | null>
  panelRef: RefObject<HTMLElement | null>
  onClose: () => void
  preventClose?: boolean
}) {
  const closeRef = useRef(onClose)
  const preventCloseRef = useRef(preventClose)
  useLayoutEffect(() => { closeRef.current = onClose; preventCloseRef.current = preventClose }, [onClose, preventClose])
  useLayoutEffect(() => {
    const root = rootRef.current
    const panel = panelRef.current
    if (!open || !root || !panel) return
    const invoker = document.activeElement instanceof HTMLElement ? document.activeElement : null
    // Full-screen chat is a workspace. Nested dialogs still own focus exclusively.
    const titleBar = panel.dataset.chatFullscreen === 'true'
      ? document.querySelector<HTMLElement>('.automnia-titlebar') : null
    const layer = { root, panel, titleBar }
    if (!layers.length) originalOverflow = document.body.style.overflow
    layers.push(layer)
    document.body.style.overflow = 'hidden'
    syncBackground()
    const isTop = () => layers.at(-1) === layer
    const isInside = (target: Node) => panel.contains(target) || titleBar?.contains(target) || ownedPopovers(layer).some((node) => node.contains(target))
    const focusables = () => Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector)).filter((node) => node.tabIndex >= 0
      && node.getClientRects().length > 0
      && node.getAttribute('aria-hidden') !== 'true'
      && window.getComputedStyle(node).visibility !== 'hidden'
      && !node.matches(':disabled')
      && !node.closest('[inert], [hidden], [aria-hidden="true"]'))
    const focusFirst = () => (focusables()[0] || panel).focus({ preventScroll: true })
    const frame = window.requestAnimationFrame(() => { if (isTop() && !isInside(document.activeElement || document.body)) focusFirst() })
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTop() || event.defaultPrevented) return
      // The model menu owns Escape/Tab while open; it restores its trigger before closing.
      if (ownedPopovers(layer).length) return
      if (event.key === 'Escape') {
        if (event.target instanceof Element && event.target.closest('[data-dialog-escape-handler]')) return
        // Give an open Base UI tooltip the first Escape before closing its dialog.
        if (panel.querySelector('[data-base-ui-tooltip-trigger][data-popup-open], [data-dialog-select-trigger][data-popup-open]')) return
        event.preventDefault()
        event.stopPropagation()
        if (!preventCloseRef.current) closeRef.current()
      } else if (event.key === 'Tab') {
        const items = focusables()
        const first = items[0]
        const last = items.at(-1)
        if (!first) { event.preventDefault(); panel.focus(); return }
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
          event.preventDefault(); last?.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault(); first.focus()
        }
      }
    }
    const onFocusIn = (event: FocusEvent) => {
      if (isTop() && event.target instanceof Node && !isInside(event.target)) focusFirst()
    }
    const observer = new MutationObserver(syncBackground)
    observer.observe(document.body, { childList: true })
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('automnia:dialog-popovers-changed', syncBackground)
    return () => {
      window.cancelAnimationFrame(frame)
      observer.disconnect()
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('automnia:dialog-popovers-changed', syncBackground)
      const index = layers.indexOf(layer)
      const wasTop = isTop()
      if (index >= 0) layers.splice(index, 1)
      syncBackground()
      if (wasTop && invoker?.isConnected && !invoker.closest('[inert]')) invoker.focus({ preventScroll: true })
    }
  }, [open, rootRef, panelRef])
}

export interface DialogProps {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
  className?: string
  preventClose?: boolean
  role?: 'dialog' | 'alertdialog'
}

export function Dialog({ open, onClose, title, description, children, footer, className, preventClose = false, role = 'dialog' }: DialogProps) {
  const id = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const { isFocusVisible, focusProps } = useFocusRing()
  useDialogFocus({ open, rootRef, panelRef, onClose, preventClose })
  if (!open) return null
  return createPortal(
    <div ref={rootRef} className="dui-dialog-backdrop" data-dialog-root>
      <section ref={panelRef} className={cx('dui-dialog', className)} role={role} aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={description ? `${id}-description` : undefined} tabIndex={-1}>
        <header className="dui-dialog__header">
          <div><h2 id={`${id}-title`}>{title}</h2>{description ? <p id={`${id}-description`}>{description}</p> : null}</div>
          <button type="button" className={cx('dui-dialog__close', isFocusVisible && 'dui-dialog__close--focus-visible')} aria-label="Close dialog" disabled={preventClose} onClick={onClose} {...focusProps}><XIcon size={18} weight="bold" aria-hidden="true" /></button>
        </header>
        <div className="dui-dialog__body">{children}</div>
        {footer ? <footer className="dui-dialog__footer">{footer}</footer> : null}
      </section>
    </div>, document.body,
  )
}
