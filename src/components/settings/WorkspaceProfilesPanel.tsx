import { useNoticeExpiry } from '../../hooks/useNoticeExpiry'
import { useId, useState } from 'react'
import { Button, Dialog, Field, Input } from '../ui'
import { applyWorkspaceProfile, captureWorkspace, readWorkspaceProfiles, saveWorkspaceProfiles, type WorkspaceProfile } from './workspaceProfiles'
import type { PreferencesBackup } from './preferencesBackup'
import './workspace-profiles.css'

export function WorkspaceProfiles({ onApply }: { onApply: () => void }) {
  const titleId = useId()
  const [profiles, setProfiles] = useState(readWorkspaceProfiles)
  const [name, setName] = useState('')
  const [notice, setNotice] = useState('')
  const noticePhase = useNoticeExpiry(notice, () => setNotice(''))
  const [undo, setUndo] = useState<PreferencesBackup | null>(null)
  const [editing, setEditing] = useState<WorkspaceProfile | null>(null)
  const [editName, setEditName] = useState('')
  const [updateLayout, setUpdateLayout] = useState(false)
  const [editError, setEditError] = useState('')
  const [removed, setRemoved] = useState<WorkspaceProfile | null>(null)
  const persist = (next: WorkspaceProfile[], message: string) => {
    const result = saveWorkspaceProfiles(next)
    setProfiles(next)
    setNotice(result.ok ? message : result.message)
  }
  return <section className="workspace-profiles" data-setting-label="Workspace profiles" data-setting-hint="Save or apply a layout" aria-labelledby={titleId}>
    <h4 id={titleId} className="workspace-profiles__title">Workspace profiles</h4>
    <p className="workspace-profiles__description">Save your appearance, agent list, and chat layout for different kinds of work.</p>
    <form className="workspace-profiles__form" onSubmit={(event) => {
      event.preventDefault()
      try {
        const next = [...readWorkspaceProfiles(), { id: crypto.randomUUID(), name: name.trim(), preferences: captureWorkspace() }]
        if (!name.trim()) return
        persist(next, `Saved “${name.trim()}”.`)
        setName('')
      } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not save this profile.') }
    }}>
      <Field label="Profile name"><Input maxLength={60} placeholder="For example, focused writing" value={name} onChange={(event) => setName(event.target.value)} /></Field>
      <Button type="submit" disabled={!name.trim()}>Save current layout</Button>
    </form>
    <div className="workspace-profiles__list-heading"><strong>Saved profiles</strong><span>{profiles.length} / 20</span></div>
    <ul className="workspace-profiles__list">{profiles.map((profile) => <li key={profile.id} className="workspace-profiles__row">
      <strong className="workspace-profiles__name">{profile.name}</strong>
      <Button size="compact" aria-label={`Apply profile ${profile.name}`} onClick={() => { try { const previous = captureWorkspace(); const result = applyWorkspaceProfile(profile.preferences); setUndo(previous); onApply(); setNotice(result.ok ? `Applied “${profile.name}”.` : result.message) } catch (error) { setNotice(String(error)) } }}>Apply</Button>
      <Button size="compact" variant="quiet" aria-label={`Edit profile ${profile.name}`} onClick={() => { setEditing(profile); setEditName(profile.name); setUpdateLayout(false); setEditError('') }}>Edit</Button>
      <Button size="compact" variant="quiet" aria-label={`Remove profile ${profile.name}`} onClick={() => { persist(readWorkspaceProfiles().filter((entry) => entry.id !== profile.id), `Removed “${profile.name}”.`); setRemoved(profile) }}>Remove</Button>
    </li>)}</ul>
    {!profiles.length && <p className="workspace-profiles__empty">Your saved layouts will appear here.</p>}
    {undo && <Button size="compact" className="mt-3" onClick={() => { const result = applyWorkspaceProfile(undo); setUndo(null); onApply(); setNotice(result.ok ? 'Restored the previous layout.' : result.message) }}>Undo layout change</Button>}
    {removed && <Button size="compact" className="mt-3" onClick={() => { try { persist([...readWorkspaceProfiles(), removed], 'Profile restored.'); setRemoved(null) } catch (error) { setNotice(String(error)) } }}>Undo profile removal</Button>}
    <Dialog open={Boolean(editing)} title="Edit workspace profile" onClose={() => setEditing(null)}>
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault()
        if (!editing || !editName.trim()) return
        try {
          const current = readWorkspaceProfiles()
          if (!current.some((profile) => profile.id === editing.id)) throw new Error('This profile was removed elsewhere. Close this editor and save a new profile.')
          persist(current.map((profile) => profile.id === editing.id ? { ...profile, name: editName.trim(), preferences: updateLayout ? captureWorkspace() : profile.preferences } : profile), 'Workspace profile updated.')
          setEditing(null)
        } catch (error) { setEditError(error instanceof Error ? error.message : 'Could not update this profile.') }
      }}>
        <Field label="Profile name"><Input autoFocus value={editName} maxLength={60} onChange={(event) => setEditName(event.target.value)} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={updateLayout} onChange={(event) => setUpdateLayout(event.target.checked)} />Replace saved layout with the current workspace</label>
        {editError && <p role="alert" className="text-sm text-rose-200">{editError}</p>}
        <Button type="submit" disabled={!editName.trim()}>Save profile changes</Button>
      </form>
    </Dialog>
    {notice && <p data-notice-phase={noticePhase} className="mt-2 text-sm text-slate-300" role="status">{notice}</p>}
  </section>
}
