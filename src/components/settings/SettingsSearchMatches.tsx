import { useEffect, useState, type RefObject } from 'react'
import { useFilter } from '@react-aria/i18n'

type SearchMatch = { label: string; field: HTMLElement }

/** Keep search in sync with settings that arrive asynchronously. */
export function SettingsSearchMatches({ query, root }: { query: string; root: RefObject<HTMLElement | null> }) {
  const [result, setResult] = useState<{ query: string; matches: SearchMatch[] }>({ query: '', matches: [] })
  const { contains } = useFilter({ sensitivity: 'base' })
  useEffect(() => {
    const panel = root.current
    if (!panel) return
    const tokens = query.trim().split(/\s+/).filter(Boolean)
    if (!tokens.length) return
    let frame = 0
    const fields = () => Array.from(panel.querySelectorAll<HTMLElement>('[data-setting-label]'))
    const sections = () => Array.from(panel.querySelectorAll<HTMLElement>('[data-search-section-name]'))
    const index = () => {
      const allFields = fields()
      const matching = new Set(allFields.filter(field => tokens.every(word => contains(`${field.dataset.settingLabel || ''} ${field.dataset.settingHint || ''}`, word))))
      allFields.forEach(field => { field.dataset.searchMatch = tokens.length && matching.has(field) ? 'true' : 'false' })
      const matches: SearchMatch[] = []
      for (const section of sections()) {
        const label = section.dataset.searchSectionLabel || section.querySelector('h3')?.textContent || 'Settings'
        const sectionFields = [...matching].filter(field => section.contains(field))
        const categoryMatches = tokens.every(word => contains(`${label} ${section.dataset.searchSectionName || ''} ${section.dataset.searchSectionKeywords || ''}`, word))
        section.dataset.searchSection = !tokens.length || sectionFields.length || categoryMatches ? 'true' : 'false'
        if (!tokens.length) continue
        // Category-only matches are valid results, including Activity and Account.
        if (sectionFields.length) matches.push(...sectionFields.map(field => ({ label: `${field.dataset.settingLabel || ''} · ${label}`, field })))
        else if (categoryMatches) matches.push({ label, field: section })
      }
      setResult(current => current.query === query && current.matches.length === matches.length && current.matches.every((match, i) => match.label === matches[i].label && match.field === matches[i].field) ? current : { query, matches })
    }
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(index) }
    schedule()
    const observer = new MutationObserver(records => {
      if (records.some(record => !(record.target instanceof Element && record.target.closest('[data-settings-search-results]')))) schedule()
    })
    if (tokens.length) observer.observe(panel, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-setting-label', 'data-setting-hint', 'data-search-section-keywords'] })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      fields().forEach(field => delete field.dataset.searchMatch)
      sections().forEach(section => delete section.dataset.searchSection)
    }
  }, [query, root, contains])
  if (!query.trim()) return null
  const pending = result.query !== query
  const matches = pending ? [] : result.matches
  return <div className="dui-settings-search-matches" data-settings-search-results aria-label="Matching settings">
    {pending ? <p role="status">Searching settings…</p> : !matches.length && <p>No settings match this phrase. Try “chat panel”, “contrast”, or “microphone”.</p>}
    {matches.map(({ label, field }, index) => <button type="button" key={`${label}-${index}`} onClick={() => {
      for (let parent = field.parentElement; parent; parent = parent.parentElement) {
        if (parent.tagName === 'DETAILS') parent.setAttribute('open', '')
      }
      const control = field.querySelector<HTMLElement>('input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)')
      if (!control && !field.hasAttribute('tabindex')) field.tabIndex = -1
      const target = control ?? field
      target.focus({ preventScroll: true })
      field.scrollIntoView({ block: 'center', behavior: 'auto' })
    }}>{label}</button>)}
    <span className="sr-only" role="status">{pending ? '' : `${matches.length} matching settings`}</span>
  </div>
}
