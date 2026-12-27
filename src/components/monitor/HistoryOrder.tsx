import { useId, useMemo, useState, type ReactNode } from 'react'
import { DotsSixVerticalIcon } from '@phosphor-icons/react/dist/csr/DotsSixVertical'
import { Popover } from '@base-ui/react/popover'
import { moveHistoryItem, orderedHistory } from '../../store/historyOrder'

function readOrder(key: string) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]')
    if (Array.isArray(saved) && saved.every(id => typeof id === 'string')) return saved as string[]
  } catch { /* use the default order */ }
  return []
}

export function HistoryOrder<T extends { id: string }>({ account, scope, items, label, children, locked, newFirst = false, pageSize = 32 }: {
  account: string
  scope: string
  items: T[]
  label: (item: T) => string
  children: (item: T) => ReactNode
  locked?: boolean
  newFirst?: boolean
  pageSize?: number
}) {
  const key = JSON.stringify(['automnia:history-order', account, scope])
  const [saved, save] = useState(() => ({ key, ids: readOrder(key) }))
  const [menu, show] = useState('')
  const [limit, setLimit] = useState(pageSize)
  const [announcement, announce] = useState('')
  const type = 'application/x-automnia-' + useId().toLowerCase()
  const rows = useMemo(() => locked ? items : orderedHistory(items, saved.key === key ? saved.ids : readOrder(key), newFirst), [items, saved, key, locked, newFirst])
  const movable = !locked && rows.length > 1
  const change = (ids: string[], message: string) => {
    show('')
    save({ key, ids })
    announce(message)
    if (!account) return
    try {
      if (ids.length) localStorage.setItem(key, JSON.stringify(ids))
      else localStorage.removeItem(key)
    } catch { announce('Order changed for this session only. Storage unavailable.') }
  }
  const move = (id: string, destination: number) => {
    const item = rows.find(row => row.id === id)
    if (!item || !rows[destination] || id === rows[destination].id) return
    change(moveHistoryItem(rows.map(row => row.id), id, rows[destination].id),
      label(item) + ' moved to position ' + (destination + 1) + ' of ' + rows.length)
  }
  return <>
    {rows.slice(0, limit).map((row, i) => <div key={row.id} className="au-sort-row" draggable={movable}
      onDragStart={event => {
        if (!movable) return
        event.stopPropagation()
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData(type, row.id)
        event.currentTarget.dataset.dragging = 'true'
      }}
      onDragEnd={event => { delete event.currentTarget.dataset.dragging }}
      onDragOver={event => {
        if (!movable || !event.dataTransfer.types.includes(type)) return
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'move'
        event.currentTarget.dataset.drop = 'true'
      }}
      onDragLeave={event => { delete event.currentTarget.dataset.drop }}
      onDrop={event => {
        if (!movable || !event.dataTransfer.types.includes(type)) return
        event.stopPropagation()
        event.preventDefault()
        delete event.currentTarget.dataset.drop
        move(event.dataTransfer.getData(type), i)
      }}>
      {children(row)}
      {movable && <Popover.Root open={menu === row.id} onOpenChange={open => show(open ? row.id : '')}>
        <Popover.Trigger type="button" data-dialog-popover-trigger className="au-sort-grip" aria-label={'Reorder ' + label(row)}
          title="Drag, click to move, or use Alt + ↑ / ↓" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          onKeyDown={event => {
            if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
            event.preventDefault()
            event.stopPropagation()
            move(row.id, i + (event.key === 'ArrowUp' ? -1 : 1))
          }}>
          <DotsSixVerticalIcon size={14} weight="bold"/>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="start" collisionPadding={8} style={{ zIndex: 10004 }}>
            <Popover.Popup className="au-history-menu au-glass-menu">
              <Popover.Title className="sr-only">Reorder {label(row)}</Popover.Title>
              <button type="button" disabled={!i} onClick={() => move(row.id, i - 1)}>Move up</button>
              <button type="button" disabled={i === rows.length - 1} onClick={() => move(row.id, i + 1)}>Move down</button>
              <button type="button" disabled={!i} onClick={() => move(row.id, 0)}>Move to top</button>
              {!!saved.ids.length && <button type="button" onClick={() => change([], 'Default order restored')}>Reset order</button>}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>}
    </div>)}
    {rows.length > limit && <button className="au-history-more" type="button" onClick={() => setLimit(n => n + pageSize)}>
      Show {Math.min(pageSize, rows.length - limit)} more
    </button>}
    {limit > pageSize && <button type="button" className="au-history-more" onClick={() => setLimit(pageSize)}>Show less</button>}
    {announcement && <span className="sr-only" role="status">{announcement}</span>}
  </>
}
