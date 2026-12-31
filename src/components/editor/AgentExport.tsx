import { useState } from 'react'
import { apiRequest, apiErrorMessage } from '../../api/client'
import type { OpenClawAgent } from '../../types/nexus'
import { parseAgentFile, type AgentPackage } from '../../shared/agentPackage'
import { applyDiagnosticRedactions } from '../../utils/diagnosticRedaction'
import { portraitData } from '../../utils/packagePortrait'

type Source = { documents: Record<string, string>; skills: AgentPackage['skills'] }
type Review = { draft: AgentPackage; available: AgentPackage['skills']; warning: string }
const clean = (value = '') => applyDiagnosticRedactions(value)

export function AgentExport({ agent, portrait, flush }: {
  agent: OpenClawAgent; portrait: string; flush: () => Promise<boolean>
}) {
  const [review, setReview] = useState<Review>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function prepare() {
    setBusy(true)
    setError('')
    try {
      if (!await flush()) throw new Error('Save your changes or resolve the file conflict before exporting.')
      const result = await apiRequest<Source>('/api/party/resources/' + encodeURIComponent(agent.id) + '?package=1', { timeoutMs: 20000 })
      if (!result.ok) throw new Error(apiErrorMessage(result.error))
      const { documents, skills } = result.data
      const warnings: string[] = []
      const available = skills.filter(skill => agent.unlockedSkills.includes('store-' + skill.id))
        .map(skill => ({ ...skill, description: clean(skill.description), instructions: clean(skill.instructions) }))
      if (available.length < agent.unlockedSkills.filter(id => id.startsWith('store-')).length) {
        warnings.push('Some installed skills could not be included. Only standard store skills in the original workspace are portable.')
      }
      const image = await portraitData(agent.name, portrait).catch(() => {
        warnings.push('The picture could not be copied. Upload a local picture to replace the initials.')
        return portraitData(agent.name)
      })
      setReview({ warning: warnings.join(' '), available, draft: {
        format: 'automnia.agent/v1', name: clean(agent.name), role: clean(agent.role),
        portrait: image, skills: [],
        personality: clean(documents['SOUL.md']).replace(/^# Personality\s+/, ''),
        instructions: clean(documents['AGENTS.md']).replace(/^# Assignment\s+/, ''),
      } })
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not prepare the agent.') }
    finally { setBusy(false) }
  }
  function download(draft: AgentPackage) {
    try {
      const json = JSON.stringify(parseAgentFile(JSON.stringify(draft)))
      const link = document.createElement('a')
      link.download = agent.id + '.agent'
      link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(link.href), 5000)
      setReview(undefined)
      setError('')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Export failed.') }
  }
  const draft = review?.draft
  const update = (patch: Partial<AgentPackage>) => {
    if (review) setReview({ ...review, draft: { ...review.draft, ...patch } })
    setError('')
  }
  return <section className="agent-export" aria-label="Export agent">
    {!draft || !review ? <button type="button" disabled={busy} onClick={() => void prepare()}>{busy ? 'Preparing preview…' : 'Export .agent'}</button> : <>
      <header><img width="48" height="48" src={draft.portrait} alt="Exported profile" /><strong>Review before sharing</strong></header>
      <p>Remove private details from this copy. Memory, tool settings, conversations and accounts stay here. Edits below apply only to this download.</p>
      {review.warning && <p role="status">{review.warning}</p>}
      {(['name', 'role', 'personality', 'instructions'] as const).map(field => <label key={field}>
        {field[0].toUpperCase() + field.slice(1)}
        {field === 'name' || field === 'role'
          ? <input value={draft[field]} onChange={e => update({ [field]: e.target.value })} />
          : <textarea rows={5} value={draft[field]} onChange={e => update({ [field]: e.target.value })} />}
      </label>)}
      {review.available.map(skill => <details key={skill.id}>
        <summary>{skill.id} · {skill.manual ? 'Manual' : 'Automatic'}</summary>
        <p>{skill.description}</p><pre>{skill.instructions}</pre>
        <label><input type="checkbox" checked={draft.skills.includes(skill)} onChange={e => update({
          skills: e.target.checked ? [...draft.skills, skill] : draft.skills.filter(s => s !== skill),
        })} /> Include this skill</label>
      </details>)}
      <footer><button type="button" onClick={() => download(draft)}>Download .agent</button>
        <button type="button" onClick={() => { setReview(undefined); setError('') }}>Cancel</button>
        <span>{draft.skills.length} skills · {Math.ceil(new TextEncoder().encode(JSON.stringify(draft)).length / 1024)} of 256 KiB</span>
      </footer>
    </>}
    {error && <p role="alert">{error}</p>}
  </section>
}
