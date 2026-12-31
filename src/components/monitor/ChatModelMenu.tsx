import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check'
import { useLicense } from '../../context/useLicense'
import { thinkingForOpenClawRuntimeModel } from '../../utils/modelThinking'
import { CONSOLE_THINKING_LABELS, CONSOLE_THINKING_LEVELS, type ConsoleThinkingLevel } from '../../store/commandConsoleRuntimePolicy'
import { AUTOMNIA_DEFAULT_MODEL_ID, isAutomniaCreditsModelSelectionRoute, isAutomniaFrontierEligibleTier } from '../../utils/licenseEntitlement'
import { modelProviderForGrouping, modelProviderLabel } from '../../utils/modelGrouping'
import { fetchModelSelectorModels, mergeSelectedModelOptions, type AvailableModel } from '../party/modelSelectorCatalog'

export function ChatModelMenu({ id, anchor, model, effectiveModel, modelLabel, thinking, onThinkingChange, onModelChange, onClose }: {
  id: string
  anchor: HTMLElement
  model: string
  effectiveModel: string
  modelLabel: string
  thinking: ConsoleThinkingLevel
  onThinkingChange: (level: ConsoleThinkingLevel) => void
  onModelChange: (model: string) => Promise<void>
  onClose: () => void
}) {
  const { license } = useLicense()
  const [catalog, setCatalog] = useState<AvailableModel[] | null>(null)
  const [showModels, setShowModels] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const [thinkingChanged, setThinkingChanged] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const sliderRef = useRef<HTMLInputElement>(null)
  const backButtonRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const creditsOnly = isAutomniaCreditsModelSelectionRoute(license)
  const frontierAllowed = isAutomniaFrontierEligibleTier(license?.tier)
  const selected = creditsOnly ? effectiveModel || AUTOMNIA_DEFAULT_MODEL_ID : model || effectiveModel
  const options = useMemo(() => showModels ? mergeSelectedModelOptions(catalog ?? [], [selected], creditsOnly, frontierAllowed) : [],
    [catalog, selected, creditsOnly, frontierAllowed, showModels])
  const provider = creditsOnly ? 'automnia-cloud' : selected ? modelProviderForGrouping(options.find((entry) => entry.id === selected) ?? { id: selected }) : ''
  const filter = query.trim().toLowerCase()
  const models = options.filter((entry) => modelProviderForGrouping(entry) === provider &&
    (!filter || [entry.id, entry.alias, entry.name].some(value => value?.toLowerCase().includes(filter))))
  const levels = CONSOLE_THINKING_LEVELS.filter(level => level === 'auto' || thinkingForOpenClawRuntimeModel(selected, level) === level)
  const displayedThinking = thinking === 'auto' ? thinking : thinkingForOpenClawRuntimeModel(selected, thinking)
  const sliderIndex = levels.indexOf(displayedThinking)
  const max = levels.length - 1

  useLayoutEffect(() => {
    const panel = menuRef.current
    if (!panel) return
    const place = () => {
      const rect = anchor.getBoundingClientRect()
      const width = Math.min(276, window.innerWidth - 16)
      const above = rect.top - 8
      const below = window.innerHeight - rect.bottom - 8
      const opensUp = above >= Math.min(below, 260)
      panel.style.width = `${width}px`
      panel.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`
      panel.style.top = opensUp ? 'auto' : `${rect.bottom + 8}px`
      panel.style.bottom = opensUp ? `${window.innerHeight - rect.top + 8}px` : 'auto'
      panel.style.maxHeight = `${Math.min(350, (opensUp ? above : below) - 8)}px`
    }
    place()
    window.addEventListener('resize', place)
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node && panel.contains(event.target))) place()
    }
    const observer = new ResizeObserver(place)
    observer.observe(anchor)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('resize', place)
      observer.disconnect()
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [anchor])

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (!saving && event.target instanceof Node && !menuRef.current?.contains(event.target) && !anchor.contains(event.target)) onClose()
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [anchor, onClose, saving])

  useEffect(() => {
    const target = showModels ? searchRef.current ?? backButtonRef.current : sliderRef.current
    target?.focus({ preventScroll: true })
  }, [showModels])

  useEffect(() => {
    if (!showModels || !provider || catalog) return
    let active = true
    void fetchModelSelectorModels().then((result) => {
      if (active) setCatalog(result)
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : 'Could not load models.')
    })
    return () => { active = false }
  }, [catalog, provider, showModels, attempt])

  const changeModelView = (show: boolean) => {
    setError('')
    setQuery('')
    setShowModels(show)
  }

  const saveModel = async (next: string) => {
    setSaving(true)
    setError('')
    try {
      if (next !== selected) await onModelChange(next)
      onClose()
      anchor.focus({ preventScroll: true })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the model.')
      requestAnimationFrame(() => backButtonRef.current?.focus({ preventScroll: true }))
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <div id={id} ref={menuRef} className="dy-chat-model-menu" data-view={showModels ? 'models' : 'thinking'} role="dialog" aria-label={showModels ? 'Select model' : 'Thinking level'} tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          if (saving) return
          if (showModels && query) setQuery('')
          else if (showModels) changeModelView(false)
          else { onClose(); anchor.focus({ preventScroll: true }) }
        }
        if (event.key === 'Tab') {
          const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')
          const first = controls[0]
          const last = controls[controls.length - 1]
          if (event.shiftKey ? event.target === first : event.target === last) {
            event.preventDefault()
            const target = event.shiftKey ? last : first
            target?.focus({ preventScroll: true })
          }
        }
      }}>
      {showModels ? <>
        <div className="dy-chat-model-menu__header">
          <button ref={backButtonRef} type="button" className="dy-chat-model-menu__back" aria-label="Back to thinking level" disabled={saving} onClick={() => changeModelView(false)}>
            <CaretLeftIcon aria-hidden="true" />
          </button>
          <div><strong>Select model</strong>{provider && <span>{modelProviderLabel(provider)}</span>}</div>
        </div>
        {provider && <input type="search" className="dy-chat-model-menu__search" aria-label="Filter models" placeholder="Filter models…"
          ref={searchRef} value={query} disabled={saving} onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter') {
              event.preventDefault()
              const items = menuRef.current?.querySelectorAll<HTMLButtonElement>('.dy-chat-model-menu__list button:not(:disabled)')
              if (items?.length) items[event.key === 'ArrowUp' ? items.length - 1 : 0].focus()
            }
          }} />}
        <div className="dy-chat-model-menu__list" onKeyDown={event => {
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
          const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
          const current = items.indexOf(event.target as HTMLButtonElement)
          if (current < 0) return
          event.preventDefault()
          event.stopPropagation()
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : current + (event.key === 'ArrowDown' ? 1 : -1)
          if (next < 0) searchRef.current?.focus()
          else items[next]?.focus()
        }} aria-busy={saving || Boolean(provider && !catalog && !error)}>
          {models.map((entry) => <button type="button" key={entry.id} disabled={saving} aria-pressed={entry.id === selected} onClick={() => void saveModel(entry.id)} title={entry.id}>
            <span>{entry.alias || entry.name || entry.id}</span>{entry.id === selected && <CheckIcon aria-hidden="true" weight="bold" />}
          </button>)}
          {!provider && <p className="dy-chat-model-menu__note">Choose a model provider in Agent Settings to see its models here.</p>}
          {provider && !catalog && !error && <p role="status" className="dy-chat-model-menu__note">Loading models…</p>}
          {catalog && !models.length && <p className="dy-chat-model-menu__note">{filter ? 'No matching models.' : 'No models available.'}</p>}
        </div>
        {error && <p role="alert" className="dy-chat-model-menu__error">{error} {!catalog && <button type="button" onClick={() => { setError(''); setAttempt(n => n + 1) }}>Retry</button>}</p>}
      </> : <>
        <div className="dy-chat-model-menu__thinking">
          <label htmlFor={`${id}-thinking`}>Thinking level</label>
          <output htmlFor={`${id}-thinking`}>{CONSOLE_THINKING_LABELS[displayedThinking]}</output>
          <input id={`${id}-thinking`} ref={sliderRef} type="range" min={0} max={max} step={1} value={sliderIndex} aria-valuetext={CONSOLE_THINKING_LABELS[displayedThinking]}
            style={{ '--thinking-progress': `${sliderIndex / max * 100}%` } as CSSProperties}
            onChange={(event) => {
              setThinkingChanged(true)
              onThinkingChange(levels[event.currentTarget.valueAsNumber])
            }} />
          <div className="dy-chat-model-menu__ticks" data-interacted={thinkingChanged} aria-hidden="true">
            {levels.map((level, index) => <span key={level}
              data-state={index === sliderIndex ? 'current' : index < sliderIndex ? 'passed' : 'pending'}
              style={{ '--thinking-dot-scale': 1.08 + index / max * 1.12 } as CSSProperties}><i /></span>)}
          </div>
        </div>
        <button title={modelLabel} className="dy-chat-model-menu__switch" type="button" aria-label={`Select model, current model ${modelLabel}`} onClick={() => changeModelView(true)}>
          <span><small>Model</small><strong>{modelLabel}</strong></span><CaretRightIcon aria-hidden="true" />
        </button>
      </>}
    </div>, document.body,
  )
}
