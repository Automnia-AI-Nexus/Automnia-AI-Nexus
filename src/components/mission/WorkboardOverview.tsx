import { useMemo, useRef, useState } from 'react'
import { flexRender, getCoreRowModel, getFilteredRowModel, getSortedRowModel, useReactTable, type ColumnDef, type SortingState } from '@tanstack/react-table'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { WorkboardTask } from '../../api/workboard'

type Props = { tasks: WorkboardTask[]; missionNames: Map<string, string> }
type Row = { id: string; title: string; status: string; owner: string; mission: string }
const statusLabels: Record<WorkboardTask['status'], string> = { open: 'Open', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled' }

const columns: ColumnDef<Row>[] = [
  { accessorKey: 'title', header: 'Task' },
  { accessorKey: 'status', header: 'Status' },
  { accessorKey: 'owner', header: 'Owner' },
  { accessorKey: 'mission', header: 'Mission' },
]

export default function WorkboardOverview({ tasks, missionNames }: Props) {
  const [query, setQuery] = useState('')
  const [sorting, setSorting] = useState<SortingState>([])
  const [showAll, setShowAll] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const resetScroll = () => { if (scrollRef.current) scrollRef.current.scrollTop = 0 }
  const data = useMemo(() => tasks.map((task) => ({
    id: task.id,
    title: task.title,
    status: statusLabels[task.status],
    owner: task.leaseOwnerAgentId || task.assignedAgentId || 'Unassigned',
    mission: task.missionId ? missionNames.get(task.missionId) || task.missionId : 'Unlinked',
  })), [tasks, missionNames])
  const table = useReactTable({ data, columns, state: { sorting, globalFilter: query }, onSortingChange: (next) => { setSorting(next); resetScroll() }, onGlobalFilterChange: setQuery, getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(), getFilteredRowModel: getFilteredRowModel() })

  const rows = table.getRowModel().rows
  const virtualized = rows.length > 100 && !showAll
  const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => scrollRef.current, estimateSize: () => 40, getItemKey: (index) => rows[index]?.original.id ?? index, overscan: 5, enabled: virtualized, initialRect: { width: 500, height: 384 } })
  const virtualRows = virtualizer.getVirtualItems()
  const visibleRows = virtualized ? virtualRows.map((item) => ({ row: rows[item.index], index: item.index })) : rows.map((row, index) => ({ row, index }))
  const paddingTop = virtualRows[0]?.start || 0
  const paddingBottom = virtualRows.length ? Math.max(0, virtualizer.getTotalSize() - virtualRows[virtualRows.length - 1].end) : 0
  return <div className="mt-3 grid gap-3">
    <div className="flex flex-wrap items-center gap-2">
      <input aria-label="Filter workboard overview" value={query} onChange={(event) => { setQuery(event.target.value); resetScroll() }} placeholder="Filter tasks, owners, or missions" className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-sm text-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200" />
      {query && <button type="button" onClick={() => { setQuery(''); resetScroll() }} className="rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-200 hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200">Clear filter</button>}
      {sorting.length > 0 && <button type="button" onClick={() => { setSorting([]); resetScroll() }} className="rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-200 hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200">Reset sort</button>}
      {tasks.length > 100 && <button type="button" onClick={() => { setShowAll(!showAll); resetScroll() }} className="rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-200 hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200">{showAll ? 'Use compact list' : 'Show all rows'}</button>}
    </div>
    <p role="status" aria-live="polite" className="text-xs text-slate-400">Showing {rows.length} of {tasks.length} task{tasks.length === 1 ? '' : 's'}</p>
    <div ref={scrollRef} role="region" aria-label="Scrollable task overview" tabIndex={0} className={`${virtualized ? 'max-h-96 overflow-auto' : 'overflow-x-auto'} rounded-lg border border-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200`}>
      <table aria-rowcount={rows.length + 1} className="w-full min-w-[32rem] text-left text-sm">
        <caption className="sr-only">Workboard tasks overview. Select a column heading to sort.</caption>
        <thead className="bg-white/[0.04] text-slate-300">{table.getHeaderGroups().map((group) => <tr key={group.id}>{group.headers.map((header) => <th key={header.id} scope="col" aria-sort={header.column.getIsSorted() === 'asc' ? 'ascending' : header.column.getIsSorted() === 'desc' ? 'descending' : 'none'} className="px-3 py-2"><button type="button" title="Change sort order" onClick={header.column.getToggleSortingHandler()} className="rounded font-semibold hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200">{flexRender(header.column.columnDef.header, header.getContext())}<span aria-hidden="true">{header.column.getIsSorted() === 'asc' ? ' ↑' : header.column.getIsSorted() === 'desc' ? ' ↓' : ' ↕'}</span></button></th>)}</tr>)}</thead>
        <tbody>{virtualized && paddingTop > 0 && <tr aria-hidden="true"><td colSpan={columns.length} style={{ height: paddingTop, padding: 0 }} /></tr>}{visibleRows.map(({ row, index }) => <tr key={row.original.id} aria-rowindex={index + 2} data-index={index} ref={virtualized ? virtualizer.measureElement : undefined} className="border-t border-white/[0.07] text-slate-200">{row.getVisibleCells().map((cell) => <td key={cell.id} className="max-w-72 break-words px-3 py-2">{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>)}</tr>)}{virtualized && paddingBottom > 0 && <tr aria-hidden="true"><td colSpan={columns.length} style={{ height: paddingBottom, padding: 0 }} /></tr>}</tbody>
      </table>
      {!rows.length && <p className="p-3 text-sm text-slate-400">No tasks match this filter.</p>}
    </div>
  </div>
}
