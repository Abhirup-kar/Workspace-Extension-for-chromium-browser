import { useState } from 'react'
import { ArrowUpRight, Download, Upload, Keyboard, Undo2 } from 'lucide-react'
import { BACKUP_LIMIT, exportData, importData } from '../shared/backup'
import type { Workspace } from '../shared/types'
import { DEFAULT_SETTINGS, type Preferences, type WorkspaceAction } from '../shared/workspaces'

interface OptionsProps {
  settings: Preferences
  action: (a: WorkspaceAction) => void
  workspaces: Workspace[]
  lastDeleted: Workspace | undefined
  full: boolean
}

function backup(items: Workspace[]) {
  const blob = new Blob([JSON.stringify(exportData(items))], { type: 'application/json' })
  const a = document.createElement('a')
  a.download = `Workspaces-${new Date().toISOString().slice(0, 10)}.json`
  a.href = URL.createObjectURL(blob)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

export function Options({ settings, action, full, workspaces, lastDeleted }: OptionsProps) {
  const [error, setError] = useState('')
  const [file, setFile] = useState<{ data: unknown; count: number }>()
  const save = (preferences: Preferences) => action({ type: 'settings', preferences })
  async function read(input: File) {
    setFile(undefined)
    setError('')
    try {
      if (input.size > BACKUP_LIMIT) throw new Error('Choose a backup smaller than 8 MB.')
      const data: unknown = JSON.parse(await input.text())
      setFile({ data, count: importData(data, workspaces).length })
    } catch (e) { setError(e instanceof SyntaxError ? 'This file is not valid JSON.' : (e as Error).message) }
  }

  return (
    <div className="stack">
      <label>
        <span className="field-label">Default for new workspaces</span>
        <select value={settings.windowMode} onChange={e =>
          save({ ...settings, windowMode: e.target.value as Preferences['windowMode'] })}>
          <option value="current">Use this window</option>
          <option value="dedicated">Start in a new window</option>
        </select>
        <small>If this window is already linked, a new window opens.</small>
      </label>
      <label>
        <span className="field-label">Workspace order</span>
        <select value={settings.sortBy} onChange={e =>
          save({ ...settings, sortBy: e.target.value as Preferences['sortBy'] })}>
          <option value="updated">Recently updated</option>
          <option value="name">Name (A–Z)</option>
        </select>
      </label>
      <label>
        <span className="field-label">Appearance</span>
        <select value={settings.theme} onChange={e =>
          save({ ...settings, theme: e.target.value as Preferences['theme'] })}>
          <option value="system">Match system</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>
      <label>
        <span className="field-label">Auto-sleep idle tabs</span>
        <select value={settings.discardAfterMinutes ?? ''} onChange={e =>
          save({ ...settings, discardAfterMinutes: e.target.value ? Number(e.target.value) : null })}>
          <option value="">Off</option>
          <option value="15">After 15 minutes</option>
          <option value="30">After 30 minutes</option>
          <option value="60">After 1 hour</option>
          <option value="120">After 2 hours</option>
          <option value="240">After 4 hours</option>
        </select>
        <small>Active, pinned and audible tabs stay awake.</small>
      </label>
      <label>
        <span className="field-label">Reopening workspaces</span>
        <select value={settings.lazyRestore ? 'lazy' : 'eager'} onChange={e =>
          save({ ...settings, lazyRestore: e.target.value === 'lazy' })}>
          <option value="eager">Load all tabs immediately</option>
          <option value="lazy">Put background tabs to sleep after opening</option>
        </select>
      </label>
      <div className="options-footer">
        <small>Changes save automatically.</small>
        <button className="text-button" onClick={() => save({
          windowMode: DEFAULT_SETTINGS.windowMode,
          sortBy: DEFAULT_SETTINGS.sortBy,
          theme: DEFAULT_SETTINGS.theme,
          discardAfterMinutes: DEFAULT_SETTINGS.discardAfterMinutes,
          lazyRestore: false,
        })}>Reset defaults</button>
      </div>
      {lastDeleted && <button className="secondary" onClick={() => action({ type: 'undo', id: lastDeleted.id })}>
        <Undo2 size={15} /><span className="clip">Restore “{lastDeleted.name}”</span></button>}
      {full ? <>
        <section className="setting-section">
          <h3>Back up workspaces</h3>
          <p>Backups include tab titles and full web addresses. Store the file privately. Importing adds copies and leaves existing workspaces alone.</p>
          <div className="actions">
            <button className="secondary" disabled={!workspaces.length} onClick={() => backup(workspaces)}>
              <Download size={15} />Export JSON</button>
            <label className="secondary import"><Upload size={15} />Import JSON
              <input type="file" accept=".json,application/json" aria-label="Import JSON" onChange={event => {
                const item = event.target.files?.[0]
                if (item) void read(item)
                event.target.value = ''
              }} />
            </label>
          </div>
          {error && <p role="alert">{error}</p>}
          {file && <div className="confirm"><p>Add {file.count} saved {file.count === 1 ? 'workspace' : 'workspaces'}? No tabs will open.</p>
            <div className="actions">
              <button className="secondary" onClick={() => setFile(undefined)}>Cancel</button>
              <button className="primary" onClick={() => {
                action({ type: 'import', data: file.data })
                setFile(undefined)
              }}>Add workspaces</button></div></div>}
        </section>
        <section className="setting-section">
          <h3><Keyboard size={17} /> Keyboard shortcuts</h3>
          <p>Set switch, create, move, side panel and previous workspace shortcuts in your browser. Inside the switcher, press / to search, ↑ ↓ and Enter to open, or Alt + 1–9 to jump to a workspace. Drag tabs in an open workspace to reorder them.</p>
          <button className="text-button" onClick={() => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' })}>
            Manage shortcuts <ArrowUpRight size={14} /></button>
        </section>
      </> : <button className="secondary" onClick={() => chrome.runtime.openOptionsPage()}>
        Backups &amp; shortcuts <ArrowUpRight size={15} /></button>}
    </div>
  )
}
