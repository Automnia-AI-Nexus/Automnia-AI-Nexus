import type { Declaration, Plugin, Rule } from 'postcss'

function scaleUiPixelTokens(value: string, scale: number): string {
  let output = ''
  let index = 0
  let quote: string | null = null

  while (index < value.length) {
    const char = value[index]
    if (quote) {
      output += char
      if (char === '\\' && index + 1 < value.length) output += value[++index]
      else if (char === quote) quote = null
      index += 1
      continue
    }

    if (char === '"' || char === "'") {
      quote = char
      output += char
      index += 1
      continue
    }

    if (value.slice(index, index + 4).toLowerCase() === 'url(') {
      let depth = 0
      let urlQuote: string | null = null
      do {
        const urlChar = value[index]
        output += urlChar
        if (urlQuote) {
          if (urlChar === '\\' && index + 1 < value.length) output += value[++index]
          else if (urlChar === urlQuote) urlQuote = null
        } else if (urlChar === '"' || urlChar === "'") urlQuote = urlChar
        else if (urlChar === '(') depth += 1
        else if (urlChar === ')') depth -= 1
        index += 1
      } while (index < value.length && depth > 0)
      continue
    }

    const match = value.slice(index).match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(px)\b/i)
    const previous = index > 0 ? value[index - 1] : ''
    if (match && !/[\w.-]/.test(previous)) {
      const amount = Number(match[1])
      const scaled = amount === 0 ? 0 : Number((amount * scale).toFixed(4))
      output += `${scaled}${match[2]}`
      index += match[0].length
      continue
    }

    output += char
    index += 1
  }

  return output
}

/** Compact layout dimensions while keeping typography at its full readable size. */
export function scaleUiCssDimensions(scale = 0.8): Plugin {
  return {
    postcssPlugin: 'automnia-scale-ui-css-dimensions',
    Once(root) {
      const marker = 'automnia-ui-size-scaled-once'
      let alreadyScaled = false
      root.walkComments((comment) => {
        if (comment.text.trim() === marker) alreadyScaled = true
      })
      if (alreadyScaled) return

      root.walkDecls((declaration) => {
        const typographyToken = /^--(?:font-size(?:-|$)|dy-type-|dui-readable-)/i.test(declaration.prop)
        if (
          declaration.prop === 'content'
          || declaration.prop === 'src'
          || declaration.prop === 'font-size'
          || declaration.prop === 'font'
          || declaration.prop === 'line-height'
          || typographyToken
        ) return
        declaration.value = scaleUiPixelTokens(declaration.value, scale)
      })
      root.walkAtRules((rule) => {
        if (rule.name === 'media' || rule.name === 'container') {
          rule.params = scaleUiPixelTokens(rule.params, scale)
        }
      })
      root.prepend({ type: 'comment', text: marker })
    },
  }
}

const length = '(?:0|(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:px|rem|em|%|vh|vw|vmin|vmax|ch|ex))'
const lengths = new RegExp(`^${length}(?:\\s+${length}){0,3}$`, 'i')
const sizing = new RegExp(`^(?:auto|${length})$`, 'i')
const colors = /^(?:#[\da-f]{3}(?:[\da-f]{3})?|transparent|currentcolor|black|white|red|green|blue)$/i
const knownPseudos = new Set(['root', 'is', 'where', 'not', 'has', 'hover', 'focus', 'focus-visible', 'focus-within', 'active', 'disabled', 'enabled', 'checked', 'empty', 'first-child', 'last-child', 'only-child', 'first-of-type', 'last-of-type', 'only-of-type', 'nth-child', 'nth-last-child', 'nth-of-type', 'nth-last-of-type', 'link', 'visited', 'target', 'required', 'optional', 'valid', 'invalid', 'read-only', 'read-write', 'placeholder-shown', 'before', 'after', 'first-letter', 'first-line', 'placeholder', 'selection', 'marker', 'file-selector-button', '-webkit-scrollbar', '-webkit-scrollbar-thumb', '-webkit-scrollbar-track', '-webkit-scrollbar-corner'])
const keywords: Record<string, readonly string[]> = {
  display: ['none', 'block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'table', 'contents'],
  position: ['static', 'relative', 'absolute', 'fixed', 'sticky'],
  visibility: ['visible', 'hidden', 'collapse'],
  overflow: ['visible', 'hidden', 'auto', 'scroll'],
  'overflow-x': ['visible', 'hidden', 'auto', 'scroll'],
  'overflow-y': ['visible', 'hidden', 'auto', 'scroll'],
  'box-sizing': ['border-box', 'content-box'],
  'flex-direction': ['row', 'row-reverse', 'column', 'column-reverse'],
  'flex-wrap': ['nowrap', 'wrap', 'wrap-reverse'],
  'white-space': ['normal', 'nowrap', 'pre', 'pre-wrap', 'pre-line'],
  'text-align': ['left', 'right', 'center', 'justify', 'start', 'end'],
  'text-transform': ['none', 'uppercase', 'lowercase', 'capitalize'],
  'pointer-events': ['auto', 'none'],
  'box-shadow': ['none'],
  'text-shadow': ['none'],
  transform: ['none'],
  'background-image': ['none'],
}

/** Deliberately conservative: unknown/new syntax may be a compatibility fallback. */
function guaranteedCoreValue(declaration: Declaration) {
  const { prop } = declaration
  const value = declaration.value.trim().toLowerCase()
  if (keywords[prop]?.includes(value)) return true
  if (/^(?:padding(?:-(?:top|right|bottom|left))?|border-radius|gap|row-gap|column-gap)$/.test(prop)) return lengths.test(value)
  if (/^(?:(?:min-|max-)?(?:width|height)|flex-basis)$/.test(prop)) return sizing.test(value)
  if (/^(?:color|background-color|border(?:-(?:top|right|bottom|left))?-color)$/.test(prop)) return colors.test(value)
  if (prop === 'opacity') return /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(value)
  if (prop === 'z-index' || prop === 'order') return /^-?\d+$/.test(value)
  if (prop === 'font-weight') return /^(?:normal|bold|[1-9]00)$/.test(value)
  return false
}

export function dedupeCssDeclarations(): Plugin {
  return {
    postcssPlugin: 'automnia-dedupe-css-declarations',
    Once(root) {
      const rules: Rule[] = []
      root.walkRules((rule) => { rules.push(rule) })
      const later = new Map<string, Declaration[]>()
      const anonymousContexts = new WeakMap<object, number>()
      let nextContextId = 0
      for (const rule of rules.toReversed()) {
        // One unsupported selector invalidates an ordinary comma-separated rule.
        // Do not use such a rule as evidence that an earlier declaration loses.
        if (rule.selector.includes('&') || rule.selector.includes('|') || [...rule.selector.matchAll(/:{1,2}([\w-]+)/g)].some((match) => !knownPseudos.has(match[1]))) continue
        const contexts: string[] = []
        let supportedContext = true
        for (let parent = rule.parent; parent && parent.type !== 'root'; parent = parent.parent) {
          if (parent.type !== 'atrule' || /keyframes$/i.test(parent.name)) { supportedContext = false; break }
          if (!parent.params) {
            if (!anonymousContexts.has(parent)) anonymousContexts.set(parent, ++nextContextId)
            contexts.unshift(`@${parent.name}#${anonymousContexts.get(parent)}`)
          } else contexts.unshift(`@${parent.name} ${parent.params}`)
        }
        if (!supportedContext) continue
        const selectors = rule.selectors.map((selector) => selector.trim())
        const keys = (prop: string) => selectors.map((selector) => JSON.stringify([contexts, selector, prop]))
        const declarations = rule.nodes.filter((node): node is Declaration => node.type === 'decl')
        for (const declaration of declarations) {
          if (declaration.prop.startsWith('--')) continue
          const unreachable = keys(declaration.prop).every((key) => later.get(key)?.some((candidate) =>
            (!declaration.important || candidate.important)
            && (candidate.value === declaration.value || guaranteedCoreValue(candidate)),
          ))
          if (unreachable) declaration.remove()
        }
        // Only register after the whole rule: same-rule fallback order is retained.
        for (const declaration of rule.nodes.filter((node): node is Declaration => node.type === 'decl')) {
          for (const key of keys(declaration.prop)) {
            const candidates = later.get(key) || []
            if (!candidates.some((candidate) => candidate.value === declaration.value && Boolean(candidate.important) === Boolean(declaration.important))) candidates.push(declaration)
            later.set(key, candidates)
          }
        }
        if (rule.nodes.every((node) => node.type === 'comment')) rule.remove()
      }
    },
  }
}

/** Share a single theme ancestor across adjacent rules. A single compound
 * selector keeps the specificity of every branch intact under CSS nesting. */
export function groupThemeRules(): Plugin {
  return {
    postcssPlugin: 'automnia-group-theme-rules',
    Once(root) {
      const flat: Rule[] = []
      root.walkRules(rule => {
        if (rule.selector.startsWith('html.dui-pro-overhaul ') || rule.selector.startsWith('html.dui-pro-overhaul.dui-cohesive-ui ')) {
          flat.push(rule)
        }
      })
      let group: Rule | undefined
      for (const rule of flat) {
        if (rule.selector.includes('&') || rule.nodes.some(node => node.type !== 'decl' && node.type !== 'comment')) continue
        const prefix = rule.selector.slice(0, rule.selector.indexOf(' '))
        const branches = rule.selectors
        if (!branches.every(branch => branch.startsWith(prefix + ' '))) continue
        if (!group || group.selector !== prefix || rule.prev() !== group) {
          group = rule.clone({ selector: prefix, nodes: [] })
          rule.before(group)
        }
        rule.selectors = branches.map(branch => '&' + branch.slice(prefix.length))
        group.append(rule)
      }
    },
  }
}

// Explicitly retired component selectors. Leave generic and dynamically
// constructed names alone. Lightning CSS removes dead branches at build time
// while preserving shared rules for selectors that still have a consumer.
const retired = (prefix: string, suffixes: string) =>
  suffixes.trim().split(/\s+/).map(suffix => prefix + suffix)

export const retiredThemeClasses = [
  ...retired('agent-card-', `
    accent-line badge badge-slot bars class foil grid inner-frame kpis level-pill media-shade
    rarity-badge rarity-wash serial stat-matrix status-pill tags winrate
  `),
  'agent-registry-pager-count', 'party-slot-number', 'dui-recruit-form',
  ...retired('dy-agent-', 'console-pane split-resizer'),
  ...retired('dy-human-rail-', 'head head--lockup lockup'),
  ...retired('dy-runtime-', 'call-card cluster datum session-card'),
  'dy-session-meta-chip',
  ...retired('dui-activity-log__', `
    actions avatar avatar-fallback avatar-image body card empty filters hero hero-brand hero-copy
    hero-mark hero-status identity list meta notice origin rail row row-head search summary toolbar
  `),
  ...retired('dui-recruit-', `
    auto-indicator avatar-actions avatar-browse avatar-field avatar-row choice-menu copy header-eyebrow
    intro-caret lane-summary policy-intro preview runtime-grid setting-group settings-content
    settings-overview settings-ready static-value style-settings style-settings-head
    template-category-card template-category-grid template-category-mark
  `),
  ...retired('dy-channel-activity-', 'card heading heading-mark stat'),
  ...retired('dy-command-console__', `
    agent-avatar agent-list agent-row agent-target clear live mark meta title conversation-copy conversation-icon
    conversation-status conversation-target eyebrow sidebar sidebar-agent-settings sidebar-footer
    sidebar-heading sidebar-section-label sidebar-title-wrap subtitle
  `),
  ...retired('dy-command-', `
    header icon-button idle-hint__copy idle-hint__icon live-activity live-activity__current
    live-activity__label live-activity__list live-activity__marker live-activity__pulse
    live-activity__status message-clock message-runtime-chip message-status thinking-dots thinking-label
  `),
  ...retired('dy-console-', 'toggle toggle__icon toggle__label'),
  ...retired('dy-cron-', `
    action-button active-count cadence-badge cancel-button instruction-chip edit-dialog empty-state job-card job-list job-subtitle
    job-title-row jobs-card list-footer pagination panel-header panel-heading-mark panel-summary
    status-badge
  `),
  ...retired('dy-gateway-', `
    action-button activity-copy activity-line direction-label direction-marker event-card event-detail
    event-list event-message event-source event-time layout log-card log-toggle plugin-row status-pill summary-card
  `),
  ...retired('dy-monitor-', 'agent-row empty gauge gauge-fill gauge-track header log-box logs-hero logs-hero__stats status-pill stream-box toolbar'),
  ...retired('dy-plugin-', `
    card-grid catalog-card filter-button loading-indicator results-count summary-chip
  `),
  ...retired('dy-plugins-', 'eyebrow header-description overview overview-cell registry-label'),
]
