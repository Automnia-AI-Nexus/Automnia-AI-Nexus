import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

const string = { type: 'string' }
const integer = { type: 'integer' }
const operations = ['click', 'move_pointer', 'drag', 'scroll', 'scroll_delta', 'mouse_down', 'mouse_up',
  'type_text', 'key_press', 'hotkey', 'hold_key', 'press', 'focus', 'set_text', 'set_value', 'increment',
  'decrement', 'select', 'expand', 'collapse', 'invoke']

// Keep the entire surface within the hosted model relay's enum and field limits.
export const parameters = {
  type: 'object', additionalProperties: false, required: ['action'],
  properties: {
    action: { ...string, description: 'screenshot then act for pixels/keys. snapshot for UI refs.', enum: ['windows', 'screenshot', 'snapshot', 'act', 'search', 'inspect', 'expand', 'read_text', 'roots', 'screen', 'status', 'stop'] },
    state_id: { ...string, description: 'Copy once from screenshot (keys/pixels) or snapshot (ref).' },
    op: { ...string, description: 'For act: ' + operations.join(', ') },
    root_id: { ...string, description: 'Omit for desktop. Window needs visual_observe for screenshot.' },
    ref: { ...string, description: 'Element from this semantic snapshot.' },
    x: integer, y: integer, text: { ...string, description: 'type_text for focused input. set_text with editable ref.' }, key: { ...string, description: 'Key name or chord, e.g. ctrl+c.' },
    query: { ...string, description: 'windows or snapshot: filter by name. search: retained state.' }, button: { ...string, enum: ['left', 'right', 'middle'] }, count: integer,
    direction: { ...string, enum: ['up', 'down', 'left', 'right'] }, amount: integer, display_id: string,
    options: { ...string, description: 'JSON string. Drag {"x2":300,"y2":150} or draw lines with op drag {"paths":[[[10,20],[50,60],[90,20]]]} up to 100 segments on a focused window screenshot. Also hold_key {"duration_ms":500}, snapshot {"view":"tree"}, paging {"cursor":"..."}, paired mouse down/up in batch {"actions":[...]}, windows {"wait_ms":3000,"focused":true}, snapshot {"interactive_only":true}.' },
  },
}

function point(x, y) {
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || x < 0 || y < 0) throw new Error('Supply x and y from the current screenshot.')
  return { point: { space: 'capture_px', x, y } }
}

function transaction(p, extra, callId) {
  const { op, ref, key, text, x, y, button, count, direction, amount } = p
  const { x2, y2, actions: batch, paths, ...fields } = extra
  if (batch !== undefined && !Array.isArray(batch)) throw new Error('Supply a non-empty actions array.')
  let actions = batch
  if (paths !== undefined) {
    if (op !== 'drag' || batch || !Array.isArray(paths) || !paths.length || paths.length > 100) {
      throw new Error('Use op drag with paths containing at most 100 line segments.')
    }
    actions = []
    for (const stroke of paths) {
      if (!Array.isArray(stroke) || stroke.length < 2 || stroke.length - 1 + actions.length > 100) {
        throw new Error('Each path needs at least two points. Use at most 100 line segments per observation.')
      }
      const points = stroke.map(pair => {
        if (!Array.isArray(pair) || pair.length !== 2 || pair.some(v => !Number.isSafeInteger(v) || v < 0)) throw new Error('Supply each point as [x,y] in screenshot pixels.')
        return point(pair[0], pair[1])
      })
      for (let i = 1; i < points.length; i++) {
        actions.push({ action: 'drag', from: points[i - 1], to: points[i], button,
          duration_ms: fields.duration_ms ?? 150, steps: fields.steps ?? 12 })
      }
    }
  }
  if (!actions) {
    if (ref && ['key_press', 'hold_key', 'hotkey'].includes(op)) throw new Error('No input sent. Keyboard operations use the focused screenshot, without a ref.')
    const action = { ...fields, action: op }
    const semantic = ref ? { ref } : undefined
    switch (op) {
      case 'click': Object.assign(action, { target: semantic || point(x, y), button, count }); break
      case 'drag': Object.assign(action, { from: point(x, y), to: point(x2, y2), button }); break
      case 'mouse_down': Object.assign(action, { target: point(x, y), button }); break
      case 'mouse_up': action.button = button; break
      case 'scroll': Object.assign(action, { target: semantic || point(x, y), direction, amount: amount ?? 3 }); break
      case 'scroll_delta': case 'move_pointer': action.target = point(x, y); break
      case 'type_text':
        if (semantic) throw new Error('Use set_text with an editable snapshot ref, or type_text without ref using a focused screenshot.')
        Object.assign(action, { target: { focused: true }, text }); break
      case 'key_press': case 'hold_key': Object.assign(action, { target: { focused: true }, key }); break
      case 'hotkey': {
        const keys = key?.split('+').map(k => k.trim()) || fields.keys
        if (!Array.isArray(keys) || keys.length < 2 || keys.some(k => typeof k !== 'string' || !k.trim())) {
          throw new Error('No input sent. Use hotkey with a chord such as ctrl+l, or key_press for a single key.')
        }
        Object.assign(action, { target: { focused: true }, keys })
        break
      }
      default:
        if (!semantic) throw new Error('Supply a semantic ref and an advertised operation.')
        action.target = semantic
        if (op === 'set_text') action.text = text
        if (op === 'set_value') action.value = fields.value ?? text
        if (op === 'increment' || op === 'decrement') action.amount = amount
    }
    actions = [action]
  }
  if (!Array.isArray(actions) || !actions.length || actions.length > (paths ? 100 : 20) || actions.some(a => !operations.includes(a?.action))) {
    throw new Error('Choose 1–20 supported NOCA desktop actions.')
  }
  const held = new Set()
  for (const a of actions) {
    const b = a.button || 'left'
    if (a.action === 'mouse_down') {
      if (held.has(b)) throw new Error('Duplicate mouse_down. Pair each down and up in a single batch.')
      held.add(b)
    }
    if (a.action === 'mouse_up' && !held.delete(b)) throw new Error('Pair mouse_down and mouse_up in a single batch.')
    if (a.action === 'hotkey' && (!Array.isArray(a.keys) || a.keys.length < 2 || a.keys.some(k => typeof k !== 'string' || !k.trim()))) throw new Error('Supply a chord such as ctrl+c, or use key_press for one key.')
    if (['hold_key', 'key_press'].includes(a.action) && !a.key?.trim()) throw new Error('Supply a key name.')
    if (['type_text', 'set_text'].includes(a.action) && typeof a.text !== 'string') throw new Error('Supply text for ' + a.action + '.')
  }
  if (held.size) throw new Error('Pair mouse_down and mouse_up in a single batch.')
  const request = { state_id: p.state_id, idempotency_key: createHash('sha256').update(callId).digest('hex'), actions }
  return paths ? ['/actions', request, 'drawing'] : ['/actions', request]
}

const incomplete = r => !r.dispatched || r.execution?.status !== 'dispatched'
  || !['not_needed', 'completed'].includes(r.cleanup?.status)

export function observation(state) {
  const { header, geometry } = state
  return {
    lane: header.lane, root: header.root_id, generation: header.root_generation,
    expires: Date.parse(header.expires_at), geometry: JSON.stringify(geometry), width: geometry?.image_width_px, height: geometry?.image_height_px,
  }
}

// Each native transaction has a 20-action ceiling. Never replay input or
// redirect a stroke to a different window after a move, close or focus change.
export async function drawPaths(call, body, target, check, signal) {
  if (target?.lane !== 'visual' || !target.root || !target.width || !target.height) {
    throw new Error('No input sent. Take a fresh screenshot of the focused drawing window using its visual root_id.')
  }
  for (const { from, to } of body.actions) {
    if ([from, to].some(p => p.point.x >= target.width || p.point.y >= target.height)) {
      throw new Error('No input sent. Keep all points inside the window screenshot in capture pixels.')
    }
  }
  const results = []
  let state_id = body.state_id
  let response
  for (let start = 0; start < body.actions.length; start += 20) {
    await check()
    const roots = (await call('/accessibility/roots?include_transient=true&limit=100', undefined, signal)).data.roots
    if (!roots.some(r => r.root_id === target.root && r.root_generation === target.generation
      && r.kind === 'window' && r.active && r.focused && r.capabilities.includes('visual_action'))) {
      throw new Error('Drawing stopped after ' + results.length + ' segments. The original window is no longer focused. Reobserve before continuing.')
    }
    if (start) {
      const route = planRequest({ action: 'screenshot', root_id: target.root })[0]
      const state = (await call(route, undefined, signal)).data.state
      const next = observation(state)
      if (next.root !== target.root || next.generation !== target.generation || next.geometry !== target.geometry) {
        throw new Error('Drawing stopped after ' + results.length + ' segments because the window changed. Take a new screenshot.')
      }
      state_id = state.header.state_id
    }
    await check()
    const actions = body.actions.slice(start, start + 20)
    const idempotency_key = createHash('sha256').update(body.idempotency_key + ':' + start).digest('hex')
    response = await call('/actions', { state_id, idempotency_key, actions }, signal)
    const batch = response.data.results || []
    results.push(...batch)
    if (batch.length !== actions.length || batch.some(incomplete)) break
  }
  return { ...response, data: { ...response.data, results } }
}

export function validateObservation(state, body) {
  if (!state) return
  for (const item of body.actions) {
    const keyboard = ['type_text', 'key_press', 'hotkey', 'hold_key'].includes(item.action)
    const semantic = !keyboard && item.target?.ref
    if (state === 'semantic' && !semantic) {
      throw new Error('No input sent. A snapshot only targets element refs. Call screenshot WITHOUT root_id for the desktop, verify focus, then use its new visual state_id for ' + item.action + '.')
    }
    if (state === 'visual' && semantic) {
      throw new Error('No input sent. Use snapshot on a semantic_observe root, then use that snapshot’s state_id and ref.')
    }
  }
}

export function planRequest(p, callId) {
  const { action, root_id, display_id, state_id, ref, query } = p
  let extra
  try { extra = p.options ? JSON.parse(p.options) : {} }
  catch { throw new Error('Use a JSON object string for options.') }
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) throw new Error('options must encode a JSON object.')
  const params = obj => new URLSearchParams(Object.entries(obj).filter(([, value]) => value != null)).toString()
  switch (action) {
    case 'status': return ['/health/ready']
    case 'screen': return ['/screenshot/screen']
    case 'windows': case 'roots':
      // The vendor's /windows endpoint forces kind=window and drops native
      // dialogs even with include_transient. Filter the broader roots list below.
      {
        const { wait_ms = 0, focused = false, ...filters } = extra
        if (!Number.isInteger(wait_ms) || wait_ms < 0 || wait_ms > 10000 || typeof focused !== 'boolean') throw new Error('Use wait_ms from 0 to 10000 and a boolean focused filter.')
        return ['/accessibility/roots?' + params({ limit: 40, include_transient: true, ...filters, query }), undefined, { wait_ms, focused }]
      }
    case 'screenshot':
      if (root_id && display_id) throw new Error('Choose only one root_id or display_id.')
      return ['/screenshot/?' + params({ media_type: 'image/jpeg', ...extra, root_id, display_id })]
    case 'snapshot':
      delete extra.interactive_only
      return ['/accessibility/snapshot', {
        max_nodes: 200, ...extra, retain: true,
        scope: root_id ? { type: 'root', root_id } : extra.scope || { type: 'active_window' },
      }]
  }
  if (!state_id) throw new Error('Observe the target first. Supply its current state_id.')
  switch (action) {
    case 'search':
      if (!query?.trim()) throw new Error('Supply a search query from the retained snapshot.')
      return ['/accessibility/search', { ...extra, state_id, query }]
    case 'expand': return ['/accessibility/expand', { ...extra, state_id, ref }]
    case 'inspect': return ['/accessibility/inspect', { fields: ['name', 'role', 'value', 'text', 'actions', 'states'], ...extra, state_id, ref }]
    case 'read_text': return ['/accessibility/read-text', { ...extra, state_id, ref }]
    case 'act': return transaction(p, extra, callId)
    default: throw new Error('Unknown NOCA action.')
  }
}

function message(payload) {
  const limit = 24_000
  const text = JSON.stringify(payload)
  if (text.length <= limit) return { type: 'text', text }
  // Preserve state IDs and complete references. Never cut JSON in the middle
  // of a node, or silently present part of an element value as its full value.
  const result = { data: {}, truncated: true, guidance: 'Narrow the query, page the results or use search and read_text.' }
  let remaining = limit - JSON.stringify(result).length - 8
  const fields = Object.entries(payload.data)
  for (const [key, value] of fields) {
    if (value === undefined || Array.isArray(value)) continue
    const cost = JSON.stringify({ [key]: value }).length
    if (cost > remaining) continue
    result.data[key] = value
    remaining -= cost
  }
  for (const [key, value] of fields) {
    if (!Array.isArray(value)) continue
    remaining -= JSON.stringify({ [key]: [] }).length
    if (remaining <= 0) break
    result.data[key] = []
    for (const item of value) {
      const cost = JSON.stringify(item).length + 1
      if (cost > remaining) continue
      result.data[key].push(item)
      remaining -= cost
    }
  }
  return { type: 'text', text: JSON.stringify(result) }
}

const windowKinds = new Set(['window', 'dialog', 'sheet', 'popover', 'menu'])

function focusedFirst(roots) {
  return roots.slice().sort((a, b) => Number(!!b.focused) - Number(!!a.focused))
}

export async function discover(call, route, kind, filter, signal, fast = false) {
  const end = Date.now() + filter.wait_ms
  for (;;) {
    signal.throwIfAborted()
    const reply = await call(route, undefined, signal, Math.max(1500, end - Date.now()) + 2000)
    const roots = reply.data.roots.filter(r => (kind !== 'windows' || windowKinds.has(r.kind)) && (!filter.focused || r.focused))
    if (roots.length || Date.now() >= end) return { ...reply, data: { ...reply.data, roots,
      ...(filter.wait_ms && !roots.length ? { timed_out: true } : {}) } }
    await delay(Math.min(fast ? 80 : 200, Math.max(0, end - Date.now())), undefined, { signal })
  }
}

async function observeFocus(call, signal, wait = 180) {
  // Window activation is asynchronous. An observation is safe to repeat, a
  // keyboard action is not. A failed probe must not mark the input as failed.
  try {
    await delay(wait, undefined, { signal })
    const { data } = await call('/accessibility/roots?include_transient=true&limit=40', undefined, signal, 2500)
    return data.roots.filter(root => root.focused && windowKinds.has(root.kind)).slice(0, 4)
  } catch {
    signal?.throwIfAborted()
    return []
  }
}

export async function toolResult(call, operation, response, signal, request, fast = false) {
  const { data, warnings } = response
  const state = data.state
  let result = data
  const content = []
  let failed = operation === 'status' && data.ready === false
  if ((operation === 'windows' || operation === 'roots') && data.roots) {
    const roots = operation === 'windows' ? data.roots.filter(root => windowKinds.has(root.kind)) : data.roots
    result = { ...data, roots: focusedFirst(roots) }
  } else if (operation === 'screenshot') {
    const { image, geometry, cursor, header } = state
    const bytes = image.disposition === 'inline' ? Buffer.from(image.base64, 'base64')
      : await call('/artifacts/' + encodeURIComponent(image.artifact_id), undefined, signal)
    if (!['image/jpeg', 'image/png'].includes(image.media_type) || bytes.length !== image.decoded_bytes
        || createHash('sha256').update(bytes).digest('hex') !== image.sha256) throw new Error('NOCA image integrity check failed.')
    content.push({ type: 'image', data: bytes.toString('base64'), mimeType: image.media_type })
    result = { ...header, geometry, cursor, next: 'act with this state_id and op click (x,y), hotkey (key), or type_text (text) if focused. Then screenshot to verify.', coordinates: 'Use capture pixels at image_width_px × image_height_px. Use this state_id for keyboard and pixel input.' }
  } else if (operation === 'snapshot') {
    const words = (request?.query || '').trim().normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean)
    const nodes = state.outline.filter(node => {
      if (request?.interactiveOnly && !node.actions?.length) return false
      if (!words.length) return true
      const label = [node.role, node.name?.value, node.text?.value].join(' ').normalize('NFKC').toLowerCase()
      return words.every(word => label.includes(word))
    })
    result = { ...state.header, input: 'Only use this state_id with semantic refs. For keyboard shortcuts or pixels call screenshot without root_id first.', counts: state.counts, truncation: state.truncation,
      next: !nodes.length ? 'No matches in the outline. Use search with this state_id and a shorter query or verify the active window.'
        : 'Pick a matching ref and an action listed on that node. Use inspect to resolve ambiguity. Verify with a fresh observation.',
      nodes: nodes.map(node => ({
        ref: node.ref, parent: node.parent_ref, role: node.role, name: node.name?.value, actions: node.actions,
        states: node.states, value: node.value?.value, text: node.text?.value,
      })) }
  } else if (operation === 'act') {
    const firstIncomplete = data.results?.findIndex(incomplete) ?? -1
    failed = !data.results?.length || firstIncomplete >= 0
      || (!!request && request.actions.length !== data.results.length)
    result = {
      outcome: failed ? 'Incomplete. Inspect the target before any retry.' : 'Dispatched. Observe again to verify the result.',
      next: 'Get a new screenshot or snapshot before acting again. Never replay uncertain input.',
      stopped_after: data.stopped_after, stop_reason: data.stop_reason,
      first_incomplete: failed ? (firstIncomplete >= 0 ? firstIncomplete : data.results?.length || 0) + 1 : undefined,
      requested_count: request?.actions?.length,
      dispatched_count: data.results?.filter(r => !incomplete(r)).length || 0,
      results: (data.results || []).map(r => ({ action: r.action, dispatched: r.dispatched, execution: r.execution?.status, cleanup: r.cleanup?.status, error: r.error })),
    }
    if (!failed && request?.actions?.some(a => ['hotkey', 'key_press'].includes(a.action))) {
      result.focused_after_input = await observeFocus(call, signal, fast ? 80 : 180)
      if (!result.focused_after_input.length) result.focused_after_input = await observeFocus(call, signal)
      result.next = 'Check focused_after_input for a new window or dialog. Verify it via a fresh screenshot of its visual root or snapshot of its semantic root before acting. If focus is unclear, check roots again.'
    }
  }
  content.unshift(message({ data: result, warnings }))
  return { content, details: { action: operation, failed }, ...(failed ? { isError: true } : {}) }
}
