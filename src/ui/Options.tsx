import type { Preferences } from '../shared/workspaces'
import { DEFAULT_SETTINGS } from '../shared/workspaces'

interface OptionsProps {
  settings: Preferences
  save: (settings: Preferences) => void
}

export function Options({ settings, save }: OptionsProps) {
  return (
    <div className="grid gap-4">
      <label>
        <span className="field-label">Default for new workspaces</span>
        <select value={settings.windowMode} onChange={(e) =>
          save({ ...settings, windowMode: e.target.value as Preferences['windowMode'] })}>
          <option value="current">Use this window</option>
          <option value="dedicated">Start in a new window</option>
        </select>
        <small>If this window is already linked, a new one will open.</small>
      </label>
      <label>
        <span className="field-label">Workspace order</span>
        <select value={settings.sortBy} onChange={(e) =>
          save({ ...settings, sortBy: e.target.value as Preferences['sortBy'] })}>
          <option value="updated">Recently updated</option>
          <option value="name">Name (A–Z)</option>
        </select>
      </label>
      <label>
        <span className="field-label">Appearance</span>
        <select value={settings.theme} onChange={(e) =>
          save({ ...settings, theme: e.target.value as Preferences['theme'] })}>
          <option value="system">Match system</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>
      <div className="options-footer">
        <small>Changes are saved automatically.</small>
        <button type="button" className="text-button" onClick={() => save(DEFAULT_SETTINGS)}>Reset defaults</button>
      </div>
    </div>
  )
}
