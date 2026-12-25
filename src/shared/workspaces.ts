import type {
  BookmarkItem, BookmarkUid, SavedTab, TabUid, TimestampMs, WindowBinding, Workspace, WorkspaceId, WorkspaceRecord, WorkspaceSettings,
} from './types'

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  schemaVersion: 1,
  windowMode: 'current',
  sortBy: 'updated',
  theme: 'system',
  discardAfterMinutes: null,
  lazyRestore: false,
  showBookmarksBar: false,
}

export const icons = ['folder', 'briefcase', 'book', 'code', 'home', 'compass', 'palette', 'music'] as const
export type Preferences = Pick<WorkspaceSettings, 'windowMode' | 'sortBy' | 'theme' | 'discardAfterMinutes'> & {
  lazyRestore: boolean
}
export type WorkspaceDetails = Pick<Workspace, 'name' | 'color' | 'icon'> & { description?: string }
export type TabSource = { tabId: number; windowId: number; url: string; title: string }
export type WorkspaceAction =
  | ({ type: 'create'; windowId: number; mode: Preferences['windowMode'] } & WorkspaceDetails)
  | ({ type: 'edit'; id: WorkspaceId } & WorkspaceDetails)
  | { type: 'open'; id: WorkspaceId; uid?: TabUid }
  | { type: 'openTabUrl'; url: string; windowId: number }
  | { type: 'switchPrevious' }
  | { type: 'unlink' | 'delete' | 'favorite' | 'sleep' | 'undo' | 'archive' | 'unarchive' | 'dedupe' | 'snapshot'; id: WorkspaceId }
  | { type: 'restoreSnapshot' | 'deleteSnapshot'; id: WorkspaceId; capturedAt: TimestampMs }
  | { type: 'pin' | 'closeTab'; id: WorkspaceId; uid: TabUid }
  | { type: 'reorderTab'; id: WorkspaceId; uid: TabUid; targetUid: TabUid }
  | ({ type: 'move'; id: WorkspaceId } & TabSource)
  | ({ type: 'moveSaved'; id: WorkspaceId; closeSource: boolean } & TabSource)
  | ({ type: 'separate'; src: TabSource } & WorkspaceDetails)
  | { type: 'addBookmark'; id: WorkspaceId; title: string; url: string }
  | { type: 'removeBookmark'; id: WorkspaceId; uid: BookmarkUid }
  | { type: 'reorderBookmark'; id: WorkspaceId; uid: BookmarkUid; targetUid: BookmarkUid }
  | { type: 'relink'; id: WorkspaceId; windowId: number }
  | { type: 'settings'; preferences: Preferences }
  | { type: 'recover' }
  | { type: 'import'; data: unknown }

export type ActionResult = { ok: true; notice?: string } | { ok: false; message: string }

export const workspaceKey = (id: WorkspaceId) => `workspace:${id}`
export const bindingKey = (windowId: number) => `window:${windowId}`

export async function readRecords(): Promise<WorkspaceRecord[]> {
  const storage = await chrome.storage.local.get(null) as Record<string, WorkspaceRecord>
  return Object.entries(storage)
    .filter(([key, value]) => key.startsWith('workspace:') && value?.schemaVersion === 1 &&
      value?.workspace?.id && workspaceKey(value.workspace.id) === key)
    .map(([, record]) => record as WorkspaceRecord)
}

export async function readWorkspaces() {
  return (await readRecords()).map(({ workspace }) => workspace)
}

export async function readBindings(): Promise<WindowBinding[]> {
  const storage = await chrome.storage.session.get(null)
  return Object.entries(storage)
    .filter(([key]) => key.startsWith('window:'))
    .map(([, binding]) => binding as WindowBinding)
}

export async function readSettings(): Promise<WorkspaceSettings & { lazyRestore: boolean }> {
  const { settings } = await chrome.storage.sync.get('settings')
  return { ...DEFAULT_SETTINGS, lazyRestore: false, ...settings as Partial<WorkspaceSettings> }
}

export function webUrl(url: unknown): url is string {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || /[\u0000-\u001f]/.test(url)) return false
  try {
    const { protocol, username, password } = new URL(url)
    return (protocol === 'https:' || protocol === 'http:') && !username && !password
  } catch {
    return false
  }
}

export function tabCount(n: number) {
  return n === 1 ? '1 tab' : `${n} tabs`
}

export function nativeTab(binding: WindowBinding, uid: TabUid) {
  const match = Object.entries(binding.tabUidsById).find(([, value]) => value === uid)
  if (!match) throw new Error('This tab has changed. Refresh the list and try again.')
  return Number(match[0])
}

export function workspaceName(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 64 || /[\u0000-\u001f]/.test(value)) {
    throw new Error('Use a name between 1 and 64 characters.')
  }
  return value.trim()
}


export function workspaceDescription(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || value.trim().length > 140 || /[\u0000-\u001f]/.test(value)) {
    throw new Error('Use a description of 140 characters or fewer.')
  }
  const trimmed = value.trim()
  return trimmed || undefined
}

export function flatBookmarks(items: readonly BookmarkItem[]): Extract<BookmarkItem, { kind: 'bookmark' }>[] {
  return items.flatMap(item => item.kind === 'bookmark' ? [item] : flatBookmarks(item.children))
}

export function duplicateTabs(tabs: readonly SavedTab[], activeTabUid: TabUid | null): SavedTab[] {
  const keep = new Map<string, SavedTab>()
  for (const tab of tabs) {
    const prev = keep.get(tab.url)
    if (!prev) { keep.set(tab.url, tab); continue }
    const tabPriority = (tab.uid === activeTabUid ? 2 : 0) + (tab.pinned ? 1 : 0)
    const prevPriority = (prev.uid === activeTabUid ? 2 : 0) + (prev.pinned ? 1 : 0)
    if (tabPriority > prevPriority) keep.set(tab.url, tab)
  }
  const kept = new Set([...keep.values()].map(tab => tab.uid))
  return tabs.filter(tab => !kept.has(tab.uid))
}

export function formatTabsText(workspace: Pick<Workspace, 'name' | 'tabs'>, format: 'urls' | 'markdown') {
  if (format === 'urls') return workspace.tabs.map(t => t.url).join('\n')
  return workspace.tabs.map(t => {
    const label = (t.title || t.url).replace(/[[\]\\]/g, '\\$&')
    const url = t.url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20')
    return `- [${label}](${url})`
  }).join('\n')
}

export function sameLayout(saved: Workspace['tabs'], live: { url: string; pinned: boolean }[]) {
  return !!saved.length && saved.length === live.length && saved.every((tab, i) =>
    tab.url === live[i]?.url && tab.pinned === live[i]?.pinned)
}
