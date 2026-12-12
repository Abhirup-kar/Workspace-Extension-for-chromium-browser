import type { WindowBinding, Workspace, WorkspaceId, WorkspaceRecord, WorkspaceSettings } from './types'

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  schemaVersion: 1,
  windowMode: 'current',
  sortBy: 'updated',
  theme: 'system',
  discardAfterMinutes: null,
  showBookmarksBar: false,
}

export type Preferences = Pick<WorkspaceSettings, 'windowMode' | 'sortBy' | 'theme'>
export type WorkspaceDetails = Pick<Workspace, 'name' | 'color'>
export type WorkspaceAction =
  | ({ type: 'create'; windowId: number; mode: Preferences['windowMode'] } & WorkspaceDetails)
  | ({ type: 'edit'; id: WorkspaceId } & WorkspaceDetails)
  | { type: 'open' | 'unlink' | 'delete'; id: WorkspaceId }
  | { type: 'settings'; preferences: Preferences }

export type ActionResult = { ok: true } | { ok: false; message: string }

export const workspaceKey = (id: WorkspaceId) => `workspace:${id}`
export const bindingKey = (windowId: number) => `window:${windowId}`

export async function readWorkspaces(): Promise<Workspace[]> {
  const storage = await chrome.storage.local.get(null)
  return Object.entries(storage)
    .filter(([key]) => key.startsWith('workspace:'))
    .map(([, record]) => (record as WorkspaceRecord).workspace)
}

export async function readBindings(): Promise<WindowBinding[]> {
  const storage = await chrome.storage.session.get(null)
  return Object.entries(storage)
    .filter(([key]) => key.startsWith('window:'))
    .map(([, binding]) => binding as WindowBinding)
}

export async function readSettings(): Promise<WorkspaceSettings> {
  const { settings } = await chrome.storage.sync.get('settings')
  return { ...DEFAULT_SETTINGS, ...settings as Partial<WorkspaceSettings> }
}
