import {
  SNAPSHOT_LIMIT, WORKSPACE_COLORS, type BookmarkItem, type BookmarkUid, type GroupUid, type SavedTab,
  type TabLayout, type TabUid, type WindowBinding, type Workspace, type WorkspaceId, type WorkspaceRecord,
  type WorkspaceSnapshot,
} from '../shared/types'
import {
  bindingKey, duplicateTabs, flatBookmarks, icons, nativeTab, readBindings, readRecords, readSettings,
  readWorkspaces, sameLayout, tabCount, webUrl, workspaceDescription, workspaceKey, workspaceName,
  type ActionResult, type WorkspaceAction, type WorkspaceDetails,
} from '../shared/workspaces'
import { blankWorkspace, importData, uniqueName } from '../shared/backup'
import { capture, newBinding, restore } from './tabs'
import { labelTab, labelWindow } from './badges'
import { matches } from './recovery'
import './commands'

const AUTO_SLEEP_ALARM = 'auto-sleep'
const ALLOWED_DISCARD_MINUTES = new Set([15, 30, 60, 120, 240])
const lazyPending = new Map<number, number>()

// A single writer serializes browser events and user requests. Restore first,
// publish the binding only when complete, then reconcile any queued events.
let pending = Promise.resolve()
function enqueue<T>(task: () => Promise<T>) {
  const result = pending.then(task)
  pending = result.then(() => {}, () => {})
  return result
}

async function recordFor(id: WorkspaceId) {
  const key = workspaceKey(id)
  const row = (await chrome.storage.local.get(key))[key] as WorkspaceRecord | undefined
  if (row?.schemaVersion === 1 && row.workspace.id === id) return row
  return undefined
}

async function bindingFor(windowId: number) {
  const key = bindingKey(windowId)
  return (await chrome.storage.session.get(key))[key] as WindowBinding | undefined
}

function record(workspace: Workspace, wasOpen: boolean): WorkspaceRecord {
  return { schemaVersion: 1, workspace, wasOpen }
}
function save(workspace: Workspace, wasOpen: boolean) {
  return chrome.storage.local.set({ [workspaceKey(workspace.id)]: record(workspace, wasOpen) })
}
function bind(binding: WindowBinding) {
  return chrome.storage.session.set({ [bindingKey(binding.windowId)]: binding })
}

async function connect(workspace: Workspace, binding: WindowBinding) {
  await save(workspace, true)
  await bind(binding)
  await labelWindow(binding.windowId, workspace)
}

function layoutSignature(layout: TabLayout) {
  const groupIndex = new Map(layout.tabGroups.map((g, i) => [g.uid, i]))
  return JSON.stringify({
    groups: layout.tabGroups.map(({ title, color, collapsed }) => [title, color, collapsed]),
    tabs: layout.tabs.map(t => [t.url, t.title, t.pinned, t.groupId ? groupIndex.get(t.groupId) ?? -1 : -1]),
  })
}

function pushSnapshot(workspace: Workspace, layout: TabLayout): readonly WorkspaceSnapshot[] {
  if (!layout.tabs.length) return workspace.snapshots
  const latest = workspace.snapshots[0]
  if (latest && layoutSignature(latest) === layoutSignature(layout)) return workspace.snapshots
  const capturedAt = Math.max(Date.now(), (latest?.capturedAt ?? 0) + 1)
  return [{ ...layout, capturedAt }, ...workspace.snapshots].slice(0, SNAPSHOT_LIMIT)
}

function cloneLayout(layout: TabLayout): TabLayout {
  const groupMap = new Map<GroupUid, GroupUid>()
  const tabGroups = layout.tabGroups.map(g => {
    const uid = crypto.randomUUID() as GroupUid
    groupMap.set(g.uid, uid)
    return { ...g, uid }
  })
  let activeTabUid: TabUid | null = null
  const tabs = layout.tabs.map((t, index) => {
    const uid = crypto.randomUUID() as TabUid
    if (t.uid === layout.activeTabUid) activeTabUid = uid
    return { ...t, uid, index, groupId: t.groupId ? groupMap.get(t.groupId) ?? null : null, discarded: false }
  })
  return { tabs, tabGroups, activeTabUid }
}

function removeBookmarkUid(items: readonly BookmarkItem[], uid: BookmarkUid): BookmarkItem[] {
  return items.flatMap((item): BookmarkItem[] => item.kind === 'bookmark'
    ? (item.uid === uid ? [] : [item])
    : [{ ...item, children: removeBookmarkUid(item.children, uid) }])
}

function bookmarkTitle(title: unknown, url: string) {
  if (typeof title === 'string') {
    const trimmed = title.trim()
    if (trimmed.length > 120 || /[\u0000-\u001f]/.test(title)) {
      throw new Error('Use a link title of 120 characters or fewer.')
    }
    if (trimmed) return trimmed
  }
  try { return new URL(url).hostname.replace(/^www\./i, '') || url } catch { return url }
}

async function readActivity(): Promise<Record<string, number>> {
  const { tabActivity } = await chrome.storage.session.get('tabActivity')
  return (tabActivity as Record<string, number> | undefined) ?? {}
}

async function touchTab(tabId: number) {
  const activity = await readActivity()
  activity[String(tabId)] = Date.now()
  await chrome.storage.session.set({ tabActivity: activity })
}

async function recordFocus(workspaceId: WorkspaceId) {
  const { focusHistory } = await chrome.storage.session.get('focusHistory') as {
    focusHistory?: { current?: WorkspaceId; previous?: WorkspaceId }
  }
  if (focusHistory?.current === workspaceId) return
  const next: { current: WorkspaceId; previous?: WorkspaceId } = focusHistory?.current
    ? { current: workspaceId, previous: focusHistory.current }
    : { current: workspaceId }
  await chrome.storage.session.set({ focusHistory: next })
}

async function syncAutoSleepAlarm(minutes?: number | null) {
  if (!chrome.alarms) return
  const target = minutes === undefined ? (await readSettings()).discardAfterMinutes : minutes
  if (target && ALLOWED_DISCARD_MINUTES.has(target)) {
    await chrome.alarms.create(AUTO_SLEEP_ALARM, { periodInMinutes: 1 })
  } else {
    await chrome.alarms.clear(AUTO_SLEEP_ALARM)
  }
}

async function recover() {
  const [records, bindings, windows] = await Promise.all([
    readRecords(), readBindings(), chrome.windows.getAll({ populate: true, windowTypes: ['normal'] }),
  ])
  const live: WindowBinding[] = []
  for (const b of bindings) {
    const row = records.find(r => r.workspace.id === b.workspaceId && r.workspace.archivedAt === null)
    if (windows.some(w => w.id === b.windowId && !w.incognito) && row) {
      live.push(b)
      await labelWindow(b.windowId, row.workspace)
    } else await chrome.storage.session.remove(bindingKey(b.windowId))
  }
  for (const { workspace, binding } of matches(records, windows, live)) {
    await bind(binding)
    await labelWindow(binding.windowId, workspace)
    schedule(binding.windowId)
  }
  await syncAutoSleepAlarm()
}

async function details(input: WorkspaceDetails, except?: WorkspaceId): Promise<WorkspaceDetails> {
  const name = workspaceName(input.name)
  const description = workspaceDescription(input.description)
  if (!Object.values(WORKSPACE_COLORS).includes(input.color)) throw new Error('Choose a workspace color.')
  const icon = icons.find(x => x === input.icon) ?? 'folder'
  if ((await readWorkspaces()).some(w => w.id !== except && w.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('That workspace name is already in use.')
  }
  return description ? { name, color: input.color, icon, description } : { name, color: input.color, icon }
}

async function create(action: Extract<WorkspaceAction, { type: 'create' }>) {
  const workspace = blankWorkspace(await details(action))
  if (action.mode === 'current') {
    if (!Number.isInteger(action.windowId) || await bindingFor(action.windowId)) {
      throw new Error('This window is already linked. Choose a new window or unlink it first.')
    }
    const win = await chrome.windows.get(action.windowId)
    if (win.incognito || win.type !== 'normal') throw new Error('Choose a regular browser window.')
    const { binding, layout } = await capture(newBinding(action.windowId, workspace))
    await connect({ ...workspace, ...layout }, binding)
    await recordFocus(workspace.id)
  } else if (action.mode === 'dedicated') {
    await connect(workspace, await restore(workspace))
    await recordFocus(workspace.id)
  } else throw new Error('Choose a window for this workspace.')
}

async function syncWindow(windowId: number) {
  const binding = await bindingFor(windowId)
  if (!binding) return
  const row = await recordFor(binding.workspaceId)
  if (!row) return
  const { layout, binding: updated } = await capture(binding)
  const { tabs, tabGroups, activeTabUid } = row.workspace
  const previousLayout = { tabs, tabGroups, activeTabUid }
  if (JSON.stringify(previousLayout) !== JSON.stringify(layout)) {
    const snapshots = layout.tabs.length < tabs.length
      ? pushSnapshot(row.workspace, previousLayout)
      : row.workspace.snapshots
    await save({ ...row.workspace, ...layout, snapshots, updatedAt: Date.now() }, true)
  }
  if (JSON.stringify(binding) !== JSON.stringify(updated)) await bind(updated)
}

async function replaceTabId(removedTabId: number, addedTabId: number) {
  const activity = await readActivity()
  if (String(removedTabId) in activity) {
    activity[String(addedTabId)] = activity[String(removedTabId)]!
    delete activity[String(removedTabId)]
    await chrome.storage.session.set({ tabActivity: activity })
  }
  if (lazyPending.has(removedTabId)) {
    lazyPending.set(addedTabId, lazyPending.get(removedTabId)!)
    lazyPending.delete(removedTabId)
  }
  const bindings = await readBindings()
  const match = bindings.find(b => removedTabId in b.tabUidsById)
  if (!match) return
  const uid = match.tabUidsById[removedTabId]!
  const tabUidsById = { ...match.tabUidsById }
  delete tabUidsById[removedTabId]
  tabUidsById[addedTabId] = uid
  await bind({ ...match, tabUidsById })
  const row = await recordFor(match.workspaceId)
  if (row) await labelTab(addedTabId, row.workspace)
}

async function focus(windowId: number) {
  const win = await chrome.windows.get(windowId)
  if (win.state === 'minimized') await chrome.windows.update(windowId, { state: 'normal' })
  await chrome.windows.update(windowId, { focused: true })
  const binding = await bindingFor(windowId)
  if (binding) await recordFocus(binding.workspaceId)
}

async function discardLazyTab(tabId: number, windowId: number) {
  const t = await chrome.tabs.get(tabId).catch(() => undefined)
  if (!t || t.windowId !== windowId || !webUrl(t.url) || t.active || t.audible || t.pinned ||
      t.discarded || !t.autoDiscardable) return
  const result = await chrome.tabs.discard(tabId).catch(() => undefined)
  if (result?.discarded && result.id !== undefined && result.id !== tabId) {
    await replaceTabId(tabId, result.id)
  }
  await syncWindow(windowId)
}

function queueLazyDiscard(binding: WindowBinding, workspace: Workspace) {
  const targets = Object.entries(binding.tabUidsById).flatMap(([rawId, uid]) => {
    const saved = workspace.tabs.find(t => t.uid === uid)
    return saved && !saved.pinned && uid !== workspace.activeTabUid ? [Number(rawId)] : []
  })
  if (!targets.length) return
  for (const id of targets) lazyPending.set(id, binding.windowId)
  setTimeout(() => {
    for (const id of targets) lazyPending.delete(id)
  }, 15_000)
  enqueue(async () => {
    for (const id of targets) {
      const t = await chrome.tabs.get(id).catch(() => undefined)
      if (t && webUrl(t.url)) {
        lazyPending.delete(id)
        await discardLazyTab(id, binding.windowId)
      }
    }
  }).catch(console.error)
}

async function ensureOpen(workspace: Workspace, linked?: WindowBinding) {
  if (linked) return linked
  const binding = await restore(workspace)
  const opened = { ...workspace, archivedAt: null, updatedAt: Date.now() }
  await connect(opened, binding)
  if ((await readSettings()).lazyRestore && workspace.tabs.length > 1) {
    queueLazyDiscard(binding, opened)
  }
  return binding
}

async function checkTab(tabId: number, windowId: number, url?: string) {
  const tab = await chrome.tabs.get(tabId)
  const current = tab.pendingUrl || tab.url
  if (tab.incognito || tab.windowId !== windowId || !webUrl(current) || (url && current !== url)) {
    throw new Error('This tab changed. Select a web tab and try again.')
  }
  return tab
}

async function move(action: Extract<WorkspaceAction, { type: 'move' }>, workspace: Workspace, linked?: WindowBinding) {
  const { tabId, windowId, url } = action
  if (linked?.windowId === windowId) throw new Error('The tab is already in this workspace.')
  if (!Number.isInteger(tabId) || !Number.isInteger(windowId) || !webUrl(url)) throw new Error('Select a web tab.')
  await checkTab(tabId, windowId, url)
  const dest = await ensureOpen(workspace, linked)
  const tab = await checkTab(tabId, windowId, url)
  const src = await chrome.tabs.query({ windowId })
  // Keep even a one-tab source window alive, so its empty layout is saved.
  if (src.length === 1) await chrome.tabs.create({ windowId, active: false })
  await chrome.tabs.move(tabId, { windowId: dest.windowId, index: tab.pinned ? 0 : -1 })
  await chrome.tabs.update(tabId, { pinned: tab.pinned, active: true })
  await syncWindow(dest.windowId)
  await syncWindow(windowId)
  await focus(dest.windowId)
}

async function moveSaved(action: Extract<WorkspaceAction, { type: 'moveSaved' }>, workspace: Workspace, linked?: WindowBinding) {
  if (linked) throw new Error('This workspace is open. Move the tab directly instead.')
  const { tabId, windowId, url, title, closeSource } = action
  if (!Number.isInteger(tabId) || !Number.isInteger(windowId) || !webUrl(url)) throw new Error('Select a web tab.')
  const tab = await checkTab(tabId, windowId, url)
  const savedTab: SavedTab = {
    uid: crypto.randomUUID() as TabUid,
    url,
    title: (typeof title === 'string' && title.trim()) || tab.title || url,
    favIconUrl: null,
    pinned: tab.pinned,
    index: 0,
    groupId: null,
    discarded: false,
  }
  const existing = [...workspace.tabs]
  const insertAt = tab.pinned ? existing.findIndex(t => !t.pinned) : -1
  if (insertAt === -1) existing.push(savedTab)
  else existing.splice(insertAt, 0, savedTab)
  const tabs = existing.map((t, index) => ({ ...t, index }))
  const activeTabUid = workspace.activeTabUid ?? savedTab.uid
  await save({ ...workspace, tabs, activeTabUid, archivedAt: null, updatedAt: Date.now() }, false)
  if (closeSource) {
    const src = await chrome.tabs.query({ windowId })
    if (src.length === 1) await chrome.tabs.create({ windowId, active: false })
    await chrome.tabs.remove(tabId)
    await syncWindow(windowId)
    return `Moved to ${workspace.name}.`
  }
  return `Saved to ${workspace.name}.`
}

async function sleep(windowId: number, minIdleMs = 0) {
  const tabs = await chrome.tabs.query({ windowId })
  const activity = minIdleMs > 0 ? await readActivity() : undefined
  const now = Date.now()
  let count = 0
  for (const initial of tabs) {
    if (initial.id === undefined) continue
    const t = await chrome.tabs.get(initial.id).catch(() => undefined)
    if (!t || t.windowId !== windowId || !webUrl(t.url) || t.active || t.audible || t.pinned ||
        t.discarded || !t.autoDiscardable || t.status !== 'complete') continue
    if (activity && minIdleMs > 0) {
      const last = activity[String(initial.id)]
      if (last === undefined) {
        activity[String(initial.id)] = now
        continue
      }
      if (now - last < minIdleMs) continue
    }
    const result = await chrome.tabs.discard(initial.id).catch(() => undefined)
    if (result?.discarded) {
      if (result.id !== undefined && result.id !== initial.id) await replaceTabId(initial.id, result.id)
      count++
    }
  }
  if (activity && minIdleMs > 0) await chrome.storage.session.set({ tabActivity: activity })
  if (count || minIdleMs === 0) await syncWindow(windowId)
  return count ? `Put ${tabCount(count)} to sleep.` : 'No eligible background tabs.'
}

async function switchPrevious() {
  const { focusHistory } = await chrome.storage.session.get('focusHistory') as {
    focusHistory?: { current?: WorkspaceId; previous?: WorkspaceId }
  }
  const id = focusHistory?.previous
  if (!id) throw new Error('No previous workspace yet.')
  const row = await recordFor(id)
  if (!row || row.workspace.archivedAt !== null) throw new Error('Previous workspace is no longer available.')
  const linked = (await readBindings()).find(b => b.workspaceId === id)
  const b = await ensureOpen(row.workspace, linked)
  await focus(b.windowId)
}

async function perform(action: WorkspaceAction): Promise<string | void> {
  if (!action || typeof action.type !== 'string') throw new Error('Invalid request.')
  if (action.type === 'recover') return recover()
  if (action.type === 'create') return create(action)
  if (action.type === 'switchPrevious') return switchPrevious()
  if (action.type === 'openTabUrl') {
    if (!webUrl(action.url)) throw new Error('Select a valid web address.')
    const win = Number.isInteger(action.windowId)
      ? await chrome.windows.get(action.windowId).catch(() => undefined)
      : undefined
    if (win && !win.incognito && win.type === 'normal' && win.id !== undefined) {
      await chrome.tabs.create({ windowId: win.id, url: action.url, active: true })
      await syncWindow(win.id)
      return focus(win.id)
    }
    const created = await chrome.windows.create({ url: action.url, focused: true })
    if (created?.id !== undefined) await focus(created.id)
    return
  }
  if (action.type === 'separate') {
    const workspace = blankWorkspace(await details(action))
    const { tabId, windowId, url } = action.src
    if (!Number.isInteger(tabId) || !Number.isInteger(windowId) || !webUrl(url)) throw new Error('Select a web tab.')
    const tab = await checkTab(tabId, windowId, url)
    if ((await chrome.tabs.query({ windowId })).length === 1) {
      await chrome.tabs.create({ windowId, active: false })
    }
    const win = await chrome.windows.create({ tabId, focused: true })
    if (win?.id === undefined) throw new Error('Could not create a workspace window.')
    if (tab.pinned) await chrome.tabs.update(tabId, { pinned: true })
    const { layout, binding } = await capture(newBinding(win.id, workspace))
    await connect({ ...workspace, ...layout }, binding)
    await recordFocus(workspace.id)
    await syncWindow(windowId)
    return
  }
  if (action.type === 'settings') {
    const { windowMode, sortBy, theme, discardAfterMinutes, lazyRestore } = action.preferences
    if (!['current', 'dedicated'].includes(windowMode) || !['name', 'updated'].includes(sortBy) ||
      !['light', 'dark', 'system'].includes(theme) ||
      (discardAfterMinutes !== null && !ALLOWED_DISCARD_MINUTES.has(discardAfterMinutes)) ||
      typeof lazyRestore !== 'boolean') throw new Error('Invalid workspace options.')
    const settings = { ...await readSettings(), windowMode, sortBy, theme, discardAfterMinutes, lazyRestore }
    await chrome.storage.sync.set({ settings })
    return syncAutoSleepAlarm(discardAfterMinutes)
  }
  if (action.type === 'import') {
    const items = importData(action.data, await readWorkspaces())
    await chrome.storage.local.set(Object.fromEntries(items.map(w => [workspaceKey(w.id), record(w, false)])))
    return `Imported ${items.length} workspace${items.length > 1 ? 's' : ''}.`
  }
  if (action.type === 'undo') {
    const { lastDeleted } = await chrome.storage.session.get('lastDeleted') as { lastDeleted?: Workspace }
    if (!lastDeleted || lastDeleted.id !== action.id || await recordFor(action.id)) {
      throw new Error('This deletion can no longer be undone.')
    }
    const names = new Set((await readWorkspaces()).map(w => w.name.toLowerCase()))
    await save({ ...lastDeleted, name: uniqueName(lastDeleted.name, names) }, false)
    await chrome.storage.session.remove('lastDeleted')
    return 'Workspace restored.'
  }

  const row = await recordFor(action.id)
  if (!row) throw new Error('This workspace no longer exists.')
  const { workspace } = row
  const linked = (await readBindings()).find(b => b.workspaceId === action.id)
  switch (action.type) {
    case 'relink': {
      if (linked || !Number.isInteger(action.windowId) || await bindingFor(action.windowId)) {
        throw new Error('This workspace or window is already linked.')
      }
      const win = await chrome.windows.get(action.windowId)
      if (win.incognito || win.type !== 'normal') throw new Error('Choose a regular browser window.')
      const { layout, binding } = await capture(newBinding(action.windowId, workspace))
      if (!sameLayout(workspace.tabs, [...layout.tabs])) throw new Error('The window no longer matches the saved tabs.')
      await connect({ ...workspace, ...layout, archivedAt: null, updatedAt: Date.now() }, binding)
      await recordFocus(workspace.id)
      return 'Automatic saving resumed.'
    }
    case 'edit': {
      const changes = await details(action, workspace.id)
      const { description: _old, ...base } = workspace
      const updated: Workspace = { ...base, ...changes, updatedAt: Date.now() }
      await save(updated, !!linked)
      if (linked) await labelWindow(linked.windowId, updated)
      return
    }
    case 'favorite':
      return save({ ...workspace, favorite: !workspace.favorite }, !!linked)
    case 'archive': {
      if (linked) await syncWindow(linked.windowId)
      const latest = (await recordFor(action.id))!.workspace
      const snapshots = pushSnapshot(latest, latest)
      await save({ ...latest, snapshots, archivedAt: Date.now(), updatedAt: Date.now() }, false)
      if (linked) {
        await chrome.storage.session.remove(bindingKey(linked.windowId))
        await labelWindow(linked.windowId)
      }
      return 'Workspace archived.'
    }
    case 'unarchive':
      await save({ ...workspace, archivedAt: null, updatedAt: Date.now() }, !!linked)
      return 'Workspace restored from archive.'
    case 'snapshot': {
      if (linked) await syncWindow(linked.windowId)
      const latest = (await recordFor(action.id))!.workspace
      if (!latest.tabs.length) throw new Error('Open a web tab before saving a snapshot.')
      const snapshots = pushSnapshot(latest, latest)
      if (snapshots === latest.snapshots) return 'Layout matches latest snapshot.'
      await save({ ...latest, snapshots }, !!linked)
      return 'Snapshot saved.'
    }
    case 'restoreSnapshot': {
      const snap = workspace.snapshots.find(s => s.capturedAt === action.capturedAt)
      if (!snap) throw new Error('Snapshot no longer available.')
      if (linked) await syncWindow(linked.windowId)
      const latest = (await recordFor(action.id))!.workspace
      const snapshots = pushSnapshot(latest, latest)
      const restored = cloneLayout(snap)
      const next: Workspace = { ...latest, ...restored, snapshots, archivedAt: null, updatedAt: Date.now() }
      if (linked) {
        await chrome.storage.session.remove(bindingKey(linked.windowId))
        await labelWindow(linked.windowId)
        const b = await restore(next)
        await connect(next, b)
        await recordFocus(next.id)
        return 'Snapshot opened in a new window.'
      }
      await save(next, false)
      return 'Snapshot restored.'
    }
    case 'deleteSnapshot': {
      const snapshots = workspace.snapshots.filter(s => s.capturedAt !== action.capturedAt)
      if (snapshots.length === workspace.snapshots.length) throw new Error('Snapshot no longer available.')
      await save({ ...workspace, snapshots }, !!linked)
      return 'Snapshot deleted.'
    }
    case 'dedupe': {
      if (linked) await syncWindow(linked.windowId)
      const latest = (await recordFor(action.id))!.workspace
      const dupes = duplicateTabs(latest.tabs, latest.activeTabUid)
      if (!dupes.length) return 'No duplicate tabs.'
      const snapshots = pushSnapshot(latest, latest)
      if (linked) {
        const currentBinding = (await bindingFor(linked.windowId))!
        const ids = dupes.map(t => nativeTab(currentBinding, t.uid))
        await save({ ...latest, snapshots }, true)
        await chrome.tabs.remove(ids)
        await syncWindow(linked.windowId)
      } else {
        const removed = new Set(dupes.map(t => t.uid))
        const tabs = latest.tabs.filter(t => !removed.has(t.uid)).map((t, index) => ({ ...t, index }))
        const usedGroups = new Set(tabs.map(t => t.groupId).filter(Boolean))
        const tabGroups = latest.tabGroups.filter(g => usedGroups.has(g.uid))
        const activeTabUid = latest.activeTabUid && !removed.has(latest.activeTabUid)
          ? latest.activeTabUid
          : tabs[0]?.uid ?? null
        await save({ ...latest, tabs, tabGroups, activeTabUid, snapshots, updatedAt: Date.now() }, false)
      }
      return `Removed ${dupes.length} duplicate tab${dupes.length === 1 ? '' : 's'}.`
    }
    case 'closeTab': {
      if (!linked) throw new Error('Open the workspace first.')
      const id = nativeTab(linked, action.uid)
      await checkTab(id, linked.windowId)
      await chrome.tabs.remove(id)
      return syncWindow(linked.windowId).catch(() => {})
    }
    case 'reorderTab': {
      if (!linked) throw new Error('Open the workspace first.')
      if (action.uid === action.targetUid) return
      const srcId = nativeTab(linked, action.uid)
      const targetId = nativeTab(linked, action.targetUid)
      const [srcTab, targetTab] = await Promise.all([chrome.tabs.get(srcId), chrome.tabs.get(targetId)])
      if (srcTab.windowId !== linked.windowId || targetTab.windowId !== linked.windowId) {
        throw new Error('This tab changed. Refresh the list and try again.')
      }
      if (srcTab.pinned !== targetTab.pinned) {
        throw new Error('Pinned and unpinned tabs cannot be reordered across each other.')
      }
      await chrome.tabs.move(srcId, { index: targetTab.index })
      return syncWindow(linked.windowId)
    }
    case 'addBookmark': {
      if (!webUrl(action.url)) throw new Error('Enter a valid http:// or https:// address.')
      const links = flatBookmarks(workspace.bookmarks)
      if (links.some(b => b.url === action.url)) throw new Error('This link is already saved in this workspace.')
      const title = bookmarkTitle(action.title, action.url)
      const bookmark: BookmarkItem = { kind: 'bookmark', uid: crypto.randomUUID() as BookmarkUid, title, url: action.url }
      await save({ ...workspace, bookmarks: [...workspace.bookmarks, bookmark], updatedAt: Date.now() }, !!linked)
      return 'Link saved.'
    }
    case 'removeBookmark': {
      const bookmarks = removeBookmarkUid(workspace.bookmarks, action.uid)
      if (JSON.stringify(bookmarks) === JSON.stringify(workspace.bookmarks)) {
        throw new Error('Link no longer exists.')
      }
      return save({ ...workspace, bookmarks, updatedAt: Date.now() }, !!linked)
    }
    case 'reorderBookmark': {
      if (action.uid === action.targetUid) return
      const links = flatBookmarks(workspace.bookmarks)
      const from = links.findIndex(b => b.uid === action.uid)
      const to = links.findIndex(b => b.uid === action.targetUid)
      if (from === -1 || to === -1) throw new Error('Link no longer exists.')
      const [moved] = links.splice(from, 1)
      links.splice(to, 0, moved!)
      return save({ ...workspace, bookmarks: links, updatedAt: Date.now() }, !!linked)
    }
    case 'open': {
      if (action.uid && !workspace.tabs.some(t => t.uid === action.uid)) throw new Error('Tab no longer available.')
      const b = await ensureOpen(workspace, linked)
      if (action.uid) {
        const tabId = nativeTab(b, action.uid)
        await checkTab(tabId, b.windowId)
        await chrome.tabs.update(tabId, { active: true })
      }
      return focus(b.windowId)
    }
    case 'move':
      return move(action, workspace, linked)
    case 'moveSaved':
      return moveSaved(action, workspace, linked)
    case 'pin': {
      if (!linked) throw new Error('Open the workspace first.')
      const id = nativeTab(linked, action.uid)
      const tab = await checkTab(id, linked.windowId)
      await chrome.tabs.update(id, { pinned: !tab.pinned })
      return syncWindow(linked.windowId)
    }
    case 'sleep':
      if (!linked) throw new Error('This workspace is closed.')
      return sleep(linked.windowId)
    case 'unlink':
    case 'delete': {
      if (linked) await syncWindow(linked.windowId)
      const latest = (await recordFor(action.id))!.workspace
      if (action.type === 'delete') {
        await chrome.storage.session.set({ lastDeleted: latest })
        await chrome.storage.local.remove(workspaceKey(action.id))
      } else await save(latest, false)
      if (linked) {
        await chrome.storage.session.remove(bindingKey(linked.windowId))
        await labelWindow(linked.windowId)
      }
      return
    }
    default:
      throw new Error('Unknown workspace action.')
  }
}

chrome.runtime.onMessage.addListener((action: WorkspaceAction, sender, respond: (result: ActionResult) => void) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return
  enqueue(() => perform(action)).then(
    notice => respond(notice ? { ok: true, notice } : { ok: true }),
    (error: Error) => respond({ ok: false, message: error.message }),
  )
  return true
})

const timers = new Map<number, ReturnType<typeof setTimeout>>()
function schedule(windowId: number) {
  clearTimeout(timers.get(windowId))
  timers.set(windowId, setTimeout(() => {
    timers.delete(windowId)
    enqueue(() => syncWindow(windowId)).catch(console.error)
  }, 100))
}

async function decorate(windowId: number, tabId: number, moved = false) {
  const tab = await chrome.tabs.get(tabId).catch(() => undefined)
  if (!tab || tab.windowId !== windowId) return
  const binding = await bindingFor(windowId)
  if (binding || moved) await labelTab(tabId, binding ? (await recordFor(binding.workspaceId))?.workspace : undefined)
}

chrome.runtime.onStartup.addListener(() => { enqueue(recover).catch(console.error) })
chrome.runtime.onInstalled.addListener(() => { enqueue(recover).catch(console.error) })
chrome.commands.onCommand.addListener(command => {
  if (command === 'switch-previous') enqueue(switchPrevious).catch(() => {})
})
chrome.alarms?.onAlarm.addListener(alarm => {
  if (alarm.name !== AUTO_SLEEP_ALARM) return
  enqueue(async () => {
    const { discardAfterMinutes } = await readSettings()
    if (!discardAfterMinutes || !ALLOWED_DISCARD_MINUTES.has(discardAfterMinutes)) return
    const bindings = await readBindings()
    const minIdleMs = discardAfterMinutes * 60_000
    for (const b of bindings) await sleep(b.windowId, minIdleMs)
  }).catch(console.error)
})
chrome.windows.onFocusChanged?.addListener(windowId => {
  if (windowId === chrome.windows.WINDOW_ID_NONE || windowId < 0) return
  enqueue(async () => {
    const b = await bindingFor(windowId)
    if (b) await recordFocus(b.workspaceId)
  }).catch(console.error)
})
chrome.tabs.onCreated.addListener(tab => {
  schedule(tab.windowId)
  if (tab.id !== undefined) {
    const id = tab.id
    enqueue(async () => {
      await touchTab(id)
      await decorate(tab.windowId, id)
    }).catch(console.error)
  }
})
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (['url', 'title', 'pinned', 'groupId', 'discarded'].some(field => field in change)) schedule(tab.windowId)
  if ('url' in change || change.status === 'complete') {
    enqueue(() => touchTab(tabId)).catch(console.error)
  }
  // Chromium clears per-tab action badges and titles on navigation and reload.
  if ('url' in change || change.status === 'loading' || change.status === 'complete') {
    enqueue(() => decorate(tab.windowId, tabId)).catch(console.error)
  }
  if (lazyPending.get(tabId) === tab.windowId && webUrl(tab.url)) {
    lazyPending.delete(tabId)
    enqueue(() => discardLazyTab(tabId, tab.windowId)).catch(console.error)
  }
})
chrome.tabs.onReplaced?.addListener((addedTabId, removedTabId) => {
  enqueue(() => replaceTabId(removedTabId, addedTabId)).catch(console.error)
})
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  lazyPending.delete(tabId)
  schedule(windowId)
  enqueue(() => touchTab(tabId)).catch(console.error)
})
chrome.tabs.onMoved.addListener((_, { windowId }) => schedule(windowId))
chrome.tabs.onAttached.addListener((id, { newWindowId }) => {
  schedule(newWindowId)
  enqueue(() => decorate(newWindowId, id, true)).catch(console.error)
})
chrome.tabs.onDetached.addListener((_, { oldWindowId }) => schedule(oldWindowId))
chrome.tabs.onRemoved.addListener((tabId, info) => {
  lazyPending.delete(tabId)
  enqueue(async () => {
    const activity = await readActivity()
    if (String(tabId) in activity) {
      delete activity[String(tabId)]
      await chrome.storage.session.set({ tabActivity: activity })
    }
  }).catch(console.error)
  if (!info.isWindowClosing) schedule(info.windowId)
})
chrome.tabGroups.onUpdated.addListener(group => schedule(group.windowId))
chrome.windows.onRemoved.addListener(windowId => {
  clearTimeout(timers.get(windowId))
  timers.delete(windowId)
  for (const [tabId, winId] of lazyPending) {
    if (winId === windowId) lazyPending.delete(tabId)
  }
  enqueue(async () => {
    const b = await bindingFor(windowId)
    if (!b) return
    await chrome.storage.session.remove(bindingKey(windowId))
    const row = await recordFor(b.workspaceId)
    if (row) await save(row.workspace, false)
  }).catch(console.error)
})
