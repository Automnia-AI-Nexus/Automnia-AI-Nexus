import { Activity, useId, useState, type ReactElement, type ReactNode } from 'react'
import './preference-pages.css'

type PageProps = {
  label: string
  group?: string
  /** Uses its own controls instead of the shared save/reset actions. */
  independent?: boolean
  children: ReactNode
}

export function PreferencePage({ children }: PageProps) {
  return <div className="pref-page">{children}</div>
}

type PagesProps = {
  label: string
  searching: boolean
  children: ReactElement<PageProps>[]
  actions?: ReactNode
  disabled?: boolean
}

export function PreferencePages({ label, searching, children, actions, disabled }: PagesProps) {
  const [index, setIndex] = useState(0)
  const id = useId()
  const groups = [...new Set(children.map(page => page.props.group))]
  const navigate = (next: number, control: HTMLElement) => {
    setIndex(next)
    control.closest('.dui-settings-content')?.scrollTo({ top: 0 })
  }

  return (
    <div className="pref-pages">
      {!searching && (groups.length > 1 ? (
        <label className="pref-pages-picker">
          <span>{label} settings</span>
          <select value={index} aria-controls={id} onChange={event => navigate(Number(event.target.value), event.target)}>
            {groups.map(group => (
              <optgroup key={group} label={group}>
                {children.map(({ props }, i) => props.group === group &&
                  <option key={props.label} value={i}>{props.label}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
      ) : (
        <nav className="pref-pages-nav" aria-label={label + ' preferences'} data-count={children.length}>
          {children.map(({ props }, i) => (
            <button key={props.label} type="button" aria-controls={id} aria-pressed={index === i}
              onClick={event => navigate(i, event.currentTarget)}>
              {props.label}
            </button>
          ))}
        </nav>
      ))}
      <div id={id} className="pref-pages-content">
        {/* Preserve drafts, suspend inactive effects such as mic tests, and
            expose every field to the cross-category search index. */}
        {children.map((page, i) => (
          <Activity key={page.props.label} mode={searching || index === i ? 'visible' : 'hidden'}>
            {disabled === undefined || page.props.independent ? page :
              <fieldset disabled={disabled} style={{ display: 'contents' }}>{page}</fieldset>}
          </Activity>
        ))}
      </div>
      {actions && (searching || !children[index].props.independent) &&
        <div className="pref-pages-footer">{actions}</div>}
    </div>
  )
}
