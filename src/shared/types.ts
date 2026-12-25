/** IDs are opaque strings in storage. Chrome's numeric IDs only live in session state. */
declare const idKind: unique symbol
type Id<Kind extends string> = string & { readonly [idKind]: Kind }

export type WorkspaceId = Id<'workspace'>
export type TabUid = Id<'tab'>
export type GroupUid = Id<'group'>
export type BookmarkUid = Id<'bookmark'>
export type TimestampMs = number

export const WORKSPACE_COLORS = {
  slate: '#475569',
  red: '#DC2626',
  orange: '#EA580C',
  amber: '#D97706',
  lime: '#65A30D',
  green: '#16A34A',
  teal: '#0D9488',
  cyan: '#0891B2',
  sky: '#0284C7',
  blue: '#2563EB',
  indigo: '#4F46E5',
  violet: '#7C3AED',
  purple: '#9333EA',
  fuchsia: '#C026D3',
  pink: '#DB2777',
  rose: '#E11D48',
} as const

export type WorkspaceColor = (typeof WORKSPACE_COLORS)[keyof typeof WORKSPACE_COLORS]
export const SNAPSHOT_LIMIT = 10

export interface SavedTab {
  readonly uid: TabUid
  readonly url: string
  readonly title: string
  readonly favIconUrl: string | null
  readonly pinned: boolean
  readonly index: number
  /** References SavedTabGroup.uid, or null for an ungrouped tab. */
  readonly groupId: GroupUid | null
  readonly discarded: boolean
}

export interface SavedTabGroup {
  readonly uid: GroupUid
  readonly title: string
  readonly color: chrome.tabGroups.TabGroup['color']
  readonly collapsed: boolean
}

export interface TabLayout {
  readonly tabs: readonly SavedTab[]
  readonly tabGroups: readonly SavedTabGroup[]
  /** Per-window focus is local to the participant. */
  readonly activeTabUid: TabUid | null
}

/** Non-recursive undo entry. No bookmarks, share metadata or older snapshots. */
export interface WorkspaceSnapshot extends TabLayout {
  readonly capturedAt: TimestampMs
}

interface BookmarkNode {
  readonly uid: BookmarkUid
  readonly title: string
}

export interface WorkspaceBookmark extends BookmarkNode {
  readonly kind: 'bookmark'
  readonly url: string
}

export interface BookmarkFolder extends BookmarkNode {
  readonly kind: 'folder'
  readonly children: readonly BookmarkItem[]
}

export type BookmarkItem = WorkspaceBookmark | BookmarkFolder
export type InviteRole = 'editor' | 'viewer'

export interface Workspace extends TabLayout {
  readonly id: WorkspaceId
  readonly name: string
  readonly color: WorkspaceColor
  readonly icon: string
  readonly favorite?: boolean
  readonly description?: string
  readonly createdAt: TimestampMs
  readonly updatedAt: TimestampMs
  readonly archivedAt: TimestampMs | null
  readonly isShared: boolean
  /** Non-secret share identifier. Never store an invite credential here. */
  readonly shareCode: string | null
  readonly role: 'owner' | InviteRole
  /** Local Chrome node ID. The ordered tree remains usable without a native mirror. */
  readonly bookmarkFolderId: string | null
  readonly bookmarks: readonly BookmarkItem[]
  readonly snapshots: readonly WorkspaceSnapshot[]
}

/** chrome.storage.local, one versioned record per workspace. */
export interface WorkspaceRecord {
  readonly schemaVersion: 1
  readonly workspace: Workspace
  /** A hint for matching restored windows, never proof of a live binding. */
  readonly wasOpen: boolean
}

/** chrome.storage.sync. No URLs, titles, snapshots, invites or native IDs. */
export interface WorkspaceSettings {
  readonly schemaVersion: 1
  /** Default choice in the create form. Restoring always uses a dedicated window. */
  readonly windowMode: 'dedicated' | 'current'
  readonly sortBy: 'updated' | 'name'
  readonly theme: 'system' | 'light' | 'dark'
  readonly discardAfterMinutes: number | null
  readonly lazyRestore?: boolean
  readonly showBookmarksBar: boolean
}

/** chrome.storage.session. A stale worker must not release a successor's lease. */
export interface WindowLease {
  readonly token: string
  readonly expiresAt: TimestampMs
}

export interface WindowBinding {
  readonly windowId: number
  readonly workspaceId: WorkspaceId
  readonly isRestoring: boolean
  readonly isSyncing: boolean
  readonly lease: WindowLease | null
  readonly tabUidsById: Readonly<Record<number, TabUid>>
  readonly groupUidsById: Readonly<Record<number, GroupUid>>
}

/** Explicit allowlist for shared content. The sender must project fields at runtime. */
export type SharedTab = Pick<SavedTab, 'uid' | 'url' | 'title' | 'pinned' | 'index' | 'groupId'>

export interface SharedContent {
  readonly tabs: readonly SharedTab[]
  readonly tabGroups: readonly SavedTabGroup[]
  readonly bookmarks: readonly BookmarkItem[]
}
