import { SNAPSHOT_LIMIT, WORKSPACE_COLORS, type BookmarkUid, type GroupUid, type SavedTab, type SavedTabGroup,
  type TabLayout, type TabUid, type Workspace, type WorkspaceBookmark, type WorkspaceId, type WorkspaceSnapshot } from './types'
import { flatBookmarks, icons, webUrl, workspaceDescription, workspaceName, type WorkspaceDetails } from './workspaces'

export function blankWorkspace({ description, ...details }: WorkspaceDetails): Workspace {
  const now = Date.now()
  return {
    ...details,
    ...(description ? { description } : {}),
    id: crypto.randomUUID() as WorkspaceId,
    createdAt: now, updatedAt: now, archivedAt: null,
    tabs: [], tabGroups: [], activeTabUid: null, snapshots: [],
    bookmarkFolderId: null, bookmarks: [], isShared: false, shareCode: null, role: 'owner',
  }
}

function serializeLayout({ tabs, tabGroups, activeTabUid }: TabLayout) {
  return {
    groups: tabGroups.map(({ title, color, collapsed }) => ({ title, color, collapsed })),
    active: tabs.findIndex(t => t.uid === activeTabUid),
    tabs: tabs.map(({ url, title, pinned, groupId }) => ({
      url, title, pinned, group: tabGroups.findIndex(g => g.uid === groupId),
    })),
  }
}

// A portable file contains positions and group indices, never native IDs, cookies,
// history, window bindings, internal keys, or previously deleted data.
export function exportData(workspaces: Workspace[]) {
  return {
    format: 'workspaces-v1',
    workspaces: workspaces.map(w => {
      const links = flatBookmarks(w.bookmarks)
      return {
        name: w.name,
        ...(w.description ? { description: w.description } : {}),
        color: w.color,
        icon: w.icon,
        favorite: !!w.favorite,
        ...(w.archivedAt !== null ? { archivedAt: w.archivedAt } : {}),
        ...serializeLayout(w),
        ...(links.length ? { bookmarks: links.map(({ title, url }) => ({ title, url })) } : {}),
        ...(w.snapshots.length ? {
          snapshots: w.snapshots.map(s => ({ capturedAt: s.capturedAt, ...serializeLayout(s) })),
        } : {}),
      }
    }),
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

function validateLayout(row: Record<string, unknown>): TabLayout {
  check(row && Array.isArray(row.tabs) && Array.isArray(row.groups) &&
    typeof row.active === 'number' && Number.isInteger(row.active) &&
    row.active >= -1 && row.active < row.tabs.length && row.groups.length <= row.tabs.length)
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
  return { tabs, tabGroups: groups, activeTabUid: tabs[row.active]?.uid ?? null }
}

// Never merge by ID or open a URL on import. Validate the entire file before writing.
export function importData(data: unknown, existing: Workspace[]): Workspace[] {
  check(data && typeof data === 'object' && 'format' in data && data.format === 'workspaces-v1' &&
    'workspaces' in data && Array.isArray(data.workspaces) && data.workspaces.length &&
    data.workspaces.length <= 1000)
  const names = new Set(existing.map(w => w.name.toLowerCase()))
  return data.workspaces.map(row => {
    check(row && typeof row === 'object' &&
      Object.values(WORKSPACE_COLORS).includes(row.color) && icons.includes(row.icon) &&
      typeof row.favorite === 'boolean')
    const name = uniqueName(workspaceName(row.name), names)
    const description = workspaceDescription(row.description)
    const archivedAt = row.archivedAt === undefined || row.archivedAt === null
      ? null
      : (check(typeof row.archivedAt === 'number' && Number.isInteger(row.archivedAt) && row.archivedAt >= 0), row.archivedAt)
    const layout = validateLayout(row)
    const bookmarks: WorkspaceBookmark[] = row.bookmarks === undefined ? [] : (
      check(Array.isArray(row.bookmarks) && row.bookmarks.length <= 500),
      row.bookmarks.map((b: Record<string, unknown>) => {
        check(b && typeof b.title === 'string' && b.title.trim().length <= 120 &&
          !/[\u0000-\u001f]/.test(b.title) && webUrl(b.url))
        return { kind: 'bookmark' as const, uid: crypto.randomUUID() as BookmarkUid,
          title: b.title.trim() || b.url, url: b.url }
      })
    )
    const snapshots: WorkspaceSnapshot[] = row.snapshots === undefined ? [] : (
      check(Array.isArray(row.snapshots) && row.snapshots.length <= SNAPSHOT_LIMIT),
      row.snapshots.map((s: Record<string, unknown>) => {
        check(s && typeof s.capturedAt === 'number' && Number.isInteger(s.capturedAt) && s.capturedAt >= 0)
        return { ...validateLayout(s), capturedAt: s.capturedAt }
      })
    )
    return {
      ...blankWorkspace({ name, color: row.color, icon: row.icon, ...(description ? { description } : {}) }),
      ...layout,
      favorite: row.favorite,
      archivedAt,
      bookmarks,
      snapshots,
    }
  })
}
