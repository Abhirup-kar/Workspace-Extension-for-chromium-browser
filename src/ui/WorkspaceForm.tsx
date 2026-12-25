import { useState } from 'react'
import { Check, PanelsTopLeft, SquarePlus } from 'lucide-react'
import { WORKSPACE_COLORS, type Workspace } from '../shared/types'
import { icons, tabCount, type Preferences, type TabSource, type WorkspaceAction } from '../shared/workspaces'
import { Glyph, hue, Mark } from './Elements'

const colors = ['indigo', 'violet', 'pink', 'red', 'orange', 'green', 'teal', 'sky'] as const

interface FormProps {
  workspace: Workspace | undefined
  windowId: number
  current: Workspace | undefined
  defaultMode: Preferences['windowMode']
  count: number
  src: TabSource | undefined
  submit: (action: WorkspaceAction) => void
  cancel: () => void
}

export function WorkspaceForm({ workspace, windowId, current, defaultMode, count, src, submit, cancel }: FormProps) {
  const [name, setName] = useState(workspace?.name ?? '')
  const [description, setDescription] = useState(workspace?.description ?? '')
  const [color, setColor] = useState(workspace?.color ?? WORKSPACE_COLORS.indigo)
  const [icon, setIcon] = useState(workspace?.icon ?? 'folder')
  const [mode, setMode] = useState(defaultMode)
  const selectedMode = current ? 'dedicated' : mode
  const choices = Object.entries(WORKSPACE_COLORS).filter(([key, value]) =>
    colors.some(c => c === key) || (workspace && workspace.color === value))

  return (
    <form className="stack" onSubmit={event => {
      event.preventDefault()
      if (!name.trim()) return
      const note = description.trim()
      const extra = note ? { description: note } : {}
      if (src) return submit({ type: 'separate', src, name, color, icon, ...extra })
      submit(workspace
        ? { type: 'edit', id: workspace.id, name, color, icon, ...extra }
        : { type: 'create', windowId, mode: selectedMode, name, color, icon, ...extra })
    }}>
      <label>
        <span className="field-label">Workspace name</span>
        <span className="name-field"><Mark item={{ color, icon }} />
          <input type="text" autoFocus placeholder="e.g. Research" value={name} maxLength={64}
            required onChange={event => setName(event.target.value)} /></span>
      </label>
      <label>
        <span className="field-label">Description <span className="optional">Optional</span></span>
        <input type="text" placeholder="Short note (e.g. exam dates, repo)" value={description}
          maxLength={140} onChange={event => setDescription(event.target.value)} />
      </label>
      <fieldset style={hue(color)}>
        <legend className="field-label">Icon</legend>
        <div className="picker">
          {icons.map(key => <label key={key} className="symbol" title={key}>
            <input type="radio" name="icon" aria-label={key}
              checked={icon === key} onChange={() => setIcon(key)} />
            <Glyph name={key} size={17} />
          </label>)}
        </div>
      </fieldset>
      <fieldset>
        <legend className="field-label">Color</legend>
        <div className="picker">
          {choices.map(([key, value]) => (
            <label key={key} className="swatch" title={key} style={hue(value)}>
              <input type="radio" name="color" aria-label={key}
                checked={color === value} onChange={() => setColor(value)} />
              {color === value && <Check size={15} strokeWidth={3} />}
            </label>
          ))}
        </div>
      </fieldset>
      {src && <p className="move-source">Move this tab into a new window
        <strong title={src.url} className="clip">{src.title}</strong></p>}
      {!src && !workspace && <fieldset>
        <legend className="field-label">Start with</legend>
        <label className="window-choice">
          <PanelsTopLeft size={18} />
          <span className="grow">This window
            <small>{current ? `Already linked to ${current.name}` :
              count ? `Save ${tabCount(count)} and follow changes.` : 'Save web tabs as you browse.'}</small>
          </span>
          <input type="radio" name="mode" disabled={!!current}
            checked={selectedMode === 'current'} onChange={() => setMode('current')} />
        </label>
        <label className="window-choice">
          <SquarePlus size={18} />
          <span className="grow">New window<small>Start with a blank window.</small></span>
          <input type="radio" name="mode" checked={selectedMode === 'dedicated'} onChange={() => setMode('dedicated')} />
        </label>
      </fieldset>}
      <div className="actions">
        <button type="button" className="secondary" onClick={cancel}>Cancel</button>
        <button type="submit" className="primary grow" disabled={!name.trim()}>
          {src ? 'Create & move tab' : workspace ? 'Save changes' : 'Create workspace'}
        </button>
      </div>
    </form>
  )
}
