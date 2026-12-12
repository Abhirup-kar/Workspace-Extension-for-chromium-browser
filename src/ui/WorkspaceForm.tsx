import { useState } from 'react'
import { Check, PanelsTopLeft, SquarePlus } from 'lucide-react'
import { WORKSPACE_COLORS, type Workspace } from '../shared/types'
import type { Preferences, WorkspaceAction } from '../shared/workspaces'

const colors = ['indigo', 'violet', 'pink', 'red', 'orange', 'green', 'teal', 'sky'] as const

interface FormProps {
  workspace: Workspace | undefined
  windowId: number
  current: Workspace | undefined
  defaultMode: Preferences['windowMode']
  submit: (action: WorkspaceAction) => void
  cancel: () => void
}

export function WorkspaceForm({ workspace, windowId, current, defaultMode, submit, cancel }: FormProps) {
  const [name, setName] = useState(workspace?.name ?? '')
  const [color, setColor] = useState(workspace?.color ?? WORKSPACE_COLORS.indigo)
  const [mode, setMode] = useState(defaultMode)
  const selectedMode = current ? 'dedicated' : mode

  return (
    <form className="grid gap-4" onSubmit={(event) => {
      event.preventDefault()
      if (!name.trim()) return
      submit(workspace
        ? { type: 'edit', id: workspace.id, name, color }
        : { type: 'create', windowId, mode: selectedMode, name, color })
    }}>
      <label>
        <span className="field-label">Workspace name</span>
        <input type="text" autoFocus placeholder="e.g. Design project" value={name} maxLength={64}
          required onChange={(event) => setName(event.target.value)} />
      </label>
      <fieldset>
        <legend className="field-label">Color</legend>
        <div className="flex flex-wrap gap-2.5 px-0.5 py-0.5">
          {colors.map((key) => (
            <label key={key} className="swatch" title={key} style={{ backgroundColor: WORKSPACE_COLORS[key] }}>
              <input className="sr-only" type="radio" name="color" aria-label={key}
                checked={color === WORKSPACE_COLORS[key]} onChange={() => setColor(WORKSPACE_COLORS[key])} />
              {color === WORKSPACE_COLORS[key] && <Check size={16} strokeWidth={3} />}
            </label>
          ))}
        </div>
      </fieldset>
      {!workspace && (
        <fieldset className="grid gap-2">
          <legend className="field-label">Start with</legend>
          <label className="window-choice">
            <PanelsTopLeft size={19} />
            <span className="min-w-0 flex-1">This window
              <small>{current ? `Already linked to ${current.name}` : 'Automatically save this window’s web tabs.'}</small>
            </span>
            <input type="radio" name="mode" disabled={!!current}
              checked={selectedMode === 'current'} onChange={() => setMode('current')} />
          </label>
          <label className="window-choice">
            <SquarePlus size={19} />
            <span className="flex-1">New window<small>Start fresh and save tabs as you go.</small></span>
            <input type="radio" name="mode" checked={selectedMode === 'dedicated'} onChange={() => setMode('dedicated')} />
          </label>
        </fieldset>
      )}
      <div className="actions">
        <button type="button" className="secondary" onClick={cancel}>Cancel</button>
        <button type="submit" className="primary flex-1" disabled={!name.trim()}>
          {workspace ? 'Save changes' : 'Create workspace'}
        </button>
      </div>
    </form>
  )
}
