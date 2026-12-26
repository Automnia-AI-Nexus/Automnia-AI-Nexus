import { memo, useDeferredValue, useMemo, useState } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { useNexusStore } from '../../store/nexusStore'
import {
  bucketRuns, performanceReport, prettyRate, prettyTime, runStatusLabels, sourceLabels,
  type AgentPerformance, type RunSample, type RunScope, type RunSort, type RunStatus, type RunSource, type RunSummary,
} from '../../store/runMetrics'
import { agentPortraitSrc } from '../../utils/portrait'
import { usePerformanceData } from './usePerformanceData'
import { Button } from '../ui'
import './agent-performance.css'

const windows = [
  { days: 1, label: 'Last 24 hours' },
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
]

function clock(value: number) {
  if (!value) return 'Unknown time'
  return new Date(value).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}

function tally(value: number, singular: string, plural = singular + 's') {
  return value.toLocaleString() + ' ' + (value === 1 ? singular : plural)
}

function Metrics({ summary }: { summary: RunSummary }) {
  const cards = [
    {
      name: 'Completed',
      value: summary.complete.toLocaleString(),
      caption: summary.running || summary.queued
        ? summary.running + ' running · ' + summary.queued + ' queued'
        : summary.cancelled + ' stopped',
    },
    {
      name: 'Success rate',
      value: prettyRate(summary.success),
      caption: summary.decisions ? summary.failed + ' failed of ' + summary.decisions : 'No settled runs',
    },
    {
      name: 'First output',
      value: prettyTime(summary.response.median),
      caption: summary.response.count ? 'Median · ' + tally(summary.response.count, 'sample') : 'No timing data',
    },
    {
      name: 'Run time',
      value: prettyTime(summary.runtime.median),
      caption: summary.runtime.count ? 'Median · P95 ' + prettyTime(summary.runtime.p95) : 'No timing data',
    },
  ]
  return <dl className="au-performance-metrics">
    {cards.map(card => <div key={card.name}>
      <dt>{card.name}</dt>
      <dd>{card.value}</dd>
      <dd className="au-performance-caption">{card.caption}</dd>
    </div>)}
  </dl>
}

const RunChart = memo(function RunChart({ rows, from, now }: { rows: RunSample[]; from: number; now: number }) {
  const bars = useMemo(() => bucketRuns(rows, from, now, 24), [rows, from, now])
  const [inspection, inspect] = useState<number | null>(null)
  const maximum = Math.max(1, ...bars.map(bar => bar.complete + bar.failed + bar.stopped))
  const current = inspection === null ? undefined : bars[inspection]
  const describe = (bar: typeof bars[number]) => [
    clock(bar.from) + ' – ' + clock(bar.to),
    bar.complete + ' completed',
    bar.failed + ' failed',
    bar.stopped + ' stopped',
  ].join(' · ')
  return <figure className="au-performance-chart">
    <figcaption>
      <strong>Run history</strong>
      <span className="au-performance-legend">
        <span data-outcome="complete">Completed</span>
        <span data-outcome="failed">Failed</span>
        <span data-outcome="cancelled">Stopped</span>
      </span>
    </figcaption>
    <div className="au-performance-bars" aria-label="Run history by time interval" role="group"
      onPointerLeave={() => inspect(null)} onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) inspect(null)
      }}>
      {bars.map((bar, i) => <button type="button" key={i} aria-label={describe(bar)}
        tabIndex={i === (inspection ?? bars.length - 1) ? 0 : -1}
        data-inspected={i === inspection}
        onFocus={() => inspect(i)}
        onClick={() => inspect(i)}
        onPointerEnter={() => inspect(i)}
        onKeyDown={event => {
          const index = event.key === 'ArrowLeft' ? i - 1
            : event.key === 'ArrowRight' ? i + 1
              : event.key === 'Home' ? 0 : event.key === 'End' ? bars.length - 1 : null
          if (index === null) return
          event.preventDefault()
          const sibling = event.currentTarget.parentElement?.children[Math.max(0, Math.min(bars.length - 1, index))]
          if (sibling instanceof HTMLElement) sibling.focus()
        }}>
        <span data-outcome="failed" style={{ height: 100 * bar.failed / maximum + '%' }}/>
        <span data-outcome="cancelled" style={{ height: 100 * bar.stopped / maximum + '%' }}/>
        <span data-outcome="complete" style={{ height: 100 * bar.complete / maximum + '%' }}/>
      </button>)}
    </div>
    <div className="au-performance-axis">
      {current ? <span>{describe(current)}</span> : <><span>{clock(from)}</span><span>{clock(now)}</span></>}
    </div>
  </figure>
})

function RunDetails({ agent }: { agent: AgentPerformance }) {
  const [limit, more] = useState(8)
  const { summary, rows } = agent
  return <div className="au-agent-breakdown">
    <dl>
      <div><dt>Timeouts</dt><dd>{summary.timeout}</dd></div>
      <div><dt>Blocked</dt><dd>{summary.blocked}</dd></div>
      <div><dt>Stopped</dt><dd>{summary.cancelled}</dd></div>
      <div><dt>Fallbacks</dt><dd>{summary.fallbacks}</dd></div>
      <div><dt>Median queue</dt><dd>{prettyTime(summary.queue.median)}</dd></div>
      <div><dt>Longest success</dt><dd>{prettyTime(summary.runtime.longest)}</dd></div>
    </dl>
    <ol aria-label={'Recent runs for ' + agent.name}>
      {rows.slice(0, limit).map(row => <li key={row.id}>
        <span>
          <time dateTime={new Date(row.timestamp).toISOString()}>{clock(row.timestamp)}</time>
          <small>{sourceLabels[row.source]}</small>
        </span>
        <span>
          <strong>{row.model || 'Model not recorded'}</strong>
          <small>{[row.route, row.fallback && 'Fallback used'].filter(Boolean).join(' · ')}</small>
        </span>
        <span data-outcome={row.status}>
          {runStatusLabels[row.status]}
          {row.failure && <small>{row.failure.replace(/[_-]/g, ' ')}</small>}
        </span>
        <span>{prettyTime(row.runtime)}</span>
      </li>)}
    </ol>
    {!rows.length && <p>No measured runs in this period.</p>}
    {rows.length > limit && <Button size="compact" variant="quiet" onClick={() => more(n => n + 20)}>
      Show {Math.min(20, rows.length - limit)} older runs
    </Button>}
  </div>
}

function AgentRow({ agent, rank }: { agent: AgentPerformance; rank: number }) {
  const [expanded, expand] = useState(false)
  const latestModel = agent.rows.find(row => row.model)?.model
  const portrait = agentPortraitSrc(agent.id, agent.portrait)
  const { summary } = agent
  const state = agent.busy ? 'Working' : summary.queued ? 'Queued' : summary.lastRun ? clock(summary.lastRun) : 'No runs'
  return <details className="au-agent-performance" open={expanded}
    onToggle={event => expand(event.currentTarget.open)}>
    <summary aria-label={agent.name + ', ' + state + ', ' + tally(summary.complete, 'completed run') + ', ' + summary.failed + ' failed, success ' + prettyRate(summary.success) + ', median first output ' + prettyTime(summary.response.median) + ', median run time ' + prettyTime(summary.runtime.median)}>
      <span className="au-performance-name">
        <span className="au-performance-rank" aria-hidden="true">{rank}</span>
        <span className="au-performance-face" aria-hidden="true">
          {agent.name.slice(0, 1)}
          {portrait && <img key={portrait} loading="lazy" alt="" src={portrait} onError={event => { event.currentTarget.hidden = true }}/>}
        </span>
        <span>
          <strong>{agent.name}</strong>
          <small data-live={agent.busy} title={[state, latestModel].filter(Boolean).join(' · ')}>{agent.busy || !latestModel ? state : latestModel}</small>
        </span>
      </span>
      <span><small>Completed</small>{summary.complete}</span>
      <span data-attention={summary.failed > 0}><small>Failed</small>{summary.failed}</span>
      <span><small>Success</small>{prettyRate(summary.success)}</span>
      <span><small>First output</small>{prettyTime(summary.response.median)}</span>
      <span><small>Run time</small>{prettyTime(summary.runtime.median)}</span>
      <CaretRightIcon size={15} aria-hidden="true"/>
    </summary>
    {expanded && <RunDetails agent={agent}/>}
  </details>
}

export function AgentPerformancePanel() {
  const agents = useNexusStore(s => s.agents)
  const busy = useNexusStore(s => s.busyAgentIds)
  const party = useNexusStore(s => s.activePartyIds)
  const [days, setDays] = useState(1)
  const [scope, setScope] = useState<RunScope>('all')
  const [sort, setSort] = useState<RunSort>('recent')
  const [source, setSource] = useState<RunSource | 'all'>('all')
  const [model, setModel] = useState('')
  const [route, setRoute] = useState('')
  const [outcome, setOutcome] = useState<RunStatus | 'fallback' | ''>('')
  const [query, search] = useState('')
  const term = useDeferredValue(query)
  const { rows, since, end, loading, error, retry, cutoff } = usePerformanceData(days)
  const models = useMemo(() => [...new Set(rows.flatMap(row => row.model ? [row.model] : []))].sort(), [rows])
  const routes = useMemo(() => [...new Set(rows.flatMap(row => row.route ? [row.route] : []))].sort(), [rows])
  const report = useMemo(() => performanceReport({
    agents, busy, party, rows, since, scope, sort, source, model, route, outcome, query: term,
  }), [agents, busy, party, rows, since, scope, sort, source, model, route, outcome, term])
  const filtered = scope !== 'all' || source !== 'all' || !!term || !!model || !!route || !!outcome
  const reset = () => {
    setScope('all')
    setSource('all')
    setModel('')
    setRoute('')
    setOutcome('')
    search('')
  }
  const status = [
    report.summary.timeout && tally(report.summary.timeout, 'timeout'),
    report.summary.blocked && report.summary.blocked + ' blocked',
    report.summary.fallbacks && tally(report.summary.fallbacks, 'fallback'),
  ].filter(Boolean).join(' · ')

  return <section className="au-performance" aria-label="Agent performance">
    <header className="au-performance-header">
      <div>
        <h2>Agent performance</h2>
        <span>{tally(report.agents.length, 'agent')} · {tally(report.rows.length, 'run')}</span>
      </div>
      <Button size="compact" variant="secondary" onClick={() => window.dispatchEvent(new CustomEvent('automnia:navigate', { detail: 'agents' }))}>Open Agents</Button>
      <label>Period
        <select aria-label="Performance period" value={days} onChange={e => setDays(Number(e.target.value))}>
          {windows.map(period => <option key={period.days} value={period.days}>{period.label}</option>)}
        </select>
      </label>
    </header>
    <div className="au-performance-filters">
      <label className="au-performance-search">
        <MagnifyingGlassIcon size={16} aria-hidden="true"/>
        <input type="search" aria-label="Search by agent or model" placeholder="Search agents or models" value={query} onChange={e => search(e.target.value)}/>
      </label>
      <select aria-label="Agent scope" value={scope} onChange={e => setScope(e.target.value as RunScope)}>
        <option value="all">All agents</option>
        <option value="party">Active party</option>
        <option value="active">Working or queued</option>
        <option value="attention">With failures</option>
      </select>
      <select aria-label="Run source" value={source} onChange={e => setSource(e.target.value as RunSource | 'all')}>
        <option value="all">All sources</option>
        {Object.entries(sourceLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <select aria-label="Model used" value={model} onChange={e => setModel(e.target.value)}>
        <option value="">All models</option>
        {models.map(name => <option key={name} value={name}>{name}</option>)}
      </select>
      <select aria-label="Run outcome" value={outcome} onChange={e => setOutcome(e.target.value as typeof outcome)}>
        <option value="">All outcomes</option>
        {Object.entries(runStatusLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        <option value="fallback">Used fallback</option>
      </select>
      <select aria-label="Billing route" value={route} onChange={e => setRoute(e.target.value)}>
        <option value="">All routes</option>
        {routes.map(name => <option key={name} value={name}>{name}</option>)}
      </select>
      <select aria-label="Sort agent performance" value={sort} onChange={e => setSort(e.target.value as RunSort)}>
        <option value="recent">Recent activity</option>
        <option value="completed">Most completed</option>
        <option value="success">Best success rate</option>
        <option value="fastest">Fastest first output</option>
        <option value="slowest">Longest median</option>
        <option value="attention">Most failures</option>
        <option value="name">Agent name</option>
      </select>
      {filtered && <Button variant="quiet" size="compact" onClick={reset}>Reset filters</Button>}
    </div>
    {loading && <p role="status">Loading saved measurements…</p>}
    {error && <div role="alert">Showing live measurements only. <Button variant="quiet" size="compact" onClick={retry}>Retry</Button></div>}
    <Metrics summary={report.summary}/>
    {!!status && <p className="au-performance-alert">{status}</p>}
    {(report.summary.decisions + report.summary.cancelled > 0) && <RunChart rows={report.rows} from={since} now={end}/>}
    {!loading && !report.rows.length && <div className="au-performance-empty">
      <p>{filtered ? 'No activity matches the current filters.' : 'Run a task to see measured timings and outcomes here.'}</p>
    </div>}
    {!!report.agents.length && <div className="au-performance-list">
      <div className="au-performance-columns" aria-hidden="true">
        <span>Agent</span><span>Completed</span><span>Failed</span><span>Success</span><span>First output</span><span>Run time</span>
      </div>
      {report.agents.map((agent, index) => <AgentRow key={agent.id} agent={agent} rank={index + 1}/>)}
    </div>}
    <details className="au-performance-help">
      <summary>How measurements work</summary>
      <p>Each agent response counts as one run. Team assignments and reviews can produce multiple runs for a single message. Data comes from this device’s chat history and current activity.</p>
      <p>Success is the share of completed runs among successes and failures. Queued, active and stopped work is excluded. Timeouts and blocked runs count as failures.</p>
      <p>First output and run time are medians for successful runs with recorded timings. Queue time is separate. P95 is the time at or below which 95% of measured runs finished. A dash indicates missing measurements.</p>
      {cutoff > 0 && <p>Clean Slate hides measurements through {clock(cutoff)}.</p>}
    </details>
  </section>
}
