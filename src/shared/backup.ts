import { WORKSPACE_COLORS, type GroupUid, type SavedTab, type SavedTabGroup, type TabUid,
  type Workspace, type WorkspaceId } from './types'
import { icons, webUrl, workspaceName, type WorkspaceDetails } from './workspaces'

export function blankWorkspace(details: WorkspaceDetails): Workspace {
  const now = Date.now()
  return {
    ...details, id: crypto.randomUUID() as WorkspaceId,
    createdAt: now, updatedAt: now, archivedAt: null,
    tabs: [], tabGroups: [], activeTabUid: null, snapshots: [],
    bookmarkFolderId: null, bookmarks: [], isShared: false, shareCode: null, role: 'owner',
  }
}

// A portable file contains positions and group indices, never native IDs, cookies,
// history, window bindings, internal keys, or previously deleted data.
export function exportData(workspaces: Workspace[]) {
  return {
    format: 'workspaces-v1',
    workspaces: workspaces.map(({ name, color, icon, favorite, tabs, tabGroups, activeTabUid }) => ({
      name, color, icon, favorite: !!favorite,
      groups: tabGroups.map(({ title, color, collapsed }) => ({ title, color, collapsed })),
      active: tabs.findIndex(t => t.uid === activeTabUid),
      tabs: tabs.map(({ url, title, pinned, groupId }) => ({
        url, title, pinned, group: tabGroups.findIndex(g => g.uid === groupId),
      })),
    })),
  }
}

export const BACKUP_LIMIT = 8 * 1024 * 1024
const colors = new Set(['grey','blue','red','yellow','green','pink','purple','cyan','orange'])
function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid backup. Choose a JSON file exported by Workspaces.')
}

export function uniqueName(original: string, existing: Set<string>) {
  let name = original
  for (let i = 2; existing.has(name.toLowerCase()); i++) {
    const suffix = ` (${i})`
    name = original.slice(0, 64 - suffix.length).trimEnd() + suffix
  }
  existing.add(name.toLowerCase())
  return name
}

// Never merge by ID or open a URL on import. Validate the entire file before writing.
export function importData(data: unknown, existing: Workspace[]): Workspace[] {
  check(data && typeof data === 'object' && 'format' in data && data.format === 'workspaces-v1' &&
    'workspaces' in data && Array.isArray(data.workspaces) && data.workspaces.length &&
    data.workspaces.length <= 1000)
  const names = new Set(existing.map(w => w.name.toLowerCase()))
  return data.workspaces.map(row => {
    check(row && Array.isArray(row.tabs) && Array.isArray(row.groups) &&
      Object.values(WORKSPACE_COLORS).includes(row.color) && icons.includes(row.icon) &&
      typeof row.favorite === 'boolean' && Number.isInteger(row.active) &&
      row.active >= -1 && row.active < row.tabs.length && row.groups.length <= row.tabs.length)
    const name = uniqueName(workspaceName(row.name), names)
    const groups: SavedTabGroup[] = row.groups.map((g: Record<string, unknown>) => {
      check(g && typeof g.title === 'string' && typeof g.color === 'string' &&
        colors.has(g.color) && typeof g.collapsed === 'boolean')
      return { uid: crypto.randomUUID() as GroupUid, title: g.title,
        color: g.color as SavedTabGroup['color'], collapsed: g.collapsed }
    })
    const used = new Set<number>()
    let previous = -1
    let unpinned = false
    const tabs: SavedTab[] = row.tabs.map((t: Record<string, unknown>, index: number) => {
      check(t && typeof t.title === 'string' && webUrl(t.url) && typeof t.pinned === 'boolean' &&
        typeof t.group === 'number' && Number.isInteger(t.group) && t.group >= -1 && t.group < groups.length)
      if (t.pinned) check(!unpinned && t.group === -1)
      else unpinned = true
      if (t.group !== -1) {
        check(previous === t.group || !used.has(t.group))
        used.add(t.group)
      }
      previous = t.group
      return { uid: crypto.randomUUID() as TabUid, url: t.url, title: t.title,
        pinned: t.pinned, index, groupId: groups[t.group]?.uid ?? null, favIconUrl: null, discarded: false }
    })
    check(used.size === groups.length)
    return { ...blankWorkspace({ name, color: row.color, icon: row.icon }), tabs,
      favorite: row.favorite, tabGroups: groups, activeTabUid: tabs[row.active]?.uid ?? null }
  })
}
