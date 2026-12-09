import type { KeyboardEvent } from 'react'

/** Automatic tab activation with one keyboard stop and a visible active tab. */
export function navigateTabList<T extends string>(event: KeyboardEvent<HTMLButtonElement>, values: readonly T[], value: T, activate: (value: T) => void) {
  const current = values.indexOf(value)
  const tabList = event.currentTarget.closest('[role="tablist"]')
  const tabs = Array.from(tabList?.querySelectorAll<HTMLButtonElement>('[role="tab"]') || [])
  const available = values.map((_, index) => index).filter((index) => {
    const tab = tabs[index]
    return !tab || (!tab.matches(':disabled') && tab.getAttribute('aria-disabled') !== 'true' && !tab.closest('[hidden], [inert]'))
  })
  const vertical = tabList?.getAttribute('aria-orientation') === 'vertical'
  const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
  if (!available.length || current < 0) return
  const position = available.indexOf(current)
  let next = current
  if (event.key === 'Home') next = available[0]
  else if (event.key === 'End') next = available.at(-1)!
  else if (event.key === (vertical ? 'ArrowDown' : 'ArrowRight')) next = available[(position + (!vertical && rtl ? -1 : 1) + available.length) % available.length]
  else if (event.key === (vertical ? 'ArrowUp' : 'ArrowLeft')) next = available[(position + (!vertical && rtl ? 1 : -1) + available.length) % available.length]
  else return
  event.preventDefault()
  activate(values[next])
  tabs[next]?.focus({ preventScroll: true })
  tabs[next]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
