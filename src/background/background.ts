import {
  WORKSPACE_COLORS, type WindowBinding, type Workspace, type WorkspaceId, type WorkspaceRecord,
} from '../shared/types'
import {
  bindingKey, readBindings, readSettings, readWorkspaces, workspaceKey,
  type ActionResult, type WorkspaceAction, type WorkspaceDetails,
} from '../shared/workspaces'
import { capture, newBinding, restore } from './tabs'
import './commands'

// Only the worker writes workspace state. Queue UI actions and tab events together
// so a capture cannot race a rename, deletion or partially restored window.
let pending = Promise.resolve()
function enqueue(task: () => Promise<void>) {
  const result = pending.then(task)
  pending = result.catch(() => {})
  return result
}

async function getRecord(id: WorkspaceId) {
  const key = workspaceKey(id)
  const result = await chrome.storage.local.get(key)
  return result[key] as WorkspaceRecord | undefined
}

async function getBinding(windowId: number) {
  const key = bindingKey(windowId)
  const result = await chrome.storage.session.get(key)
  return result[key] as WindowBinding | undefined
}

function save(workspace: Workspace, wasOpen: boolean) {
  const record: WorkspaceRecord = { schemaVersion: 1, workspace, wasOpen }
  return chrome.storage.local.set({ [workspaceKey(workspace.id)]: record })
}

function bind(binding: WindowBinding) {
  return chrome.storage.session.set({ [bindingKey(binding.windowId)]: binding })
}

async function unlink(windowId: number) {
  const binding = await getBinding(windowId)
  if (!binding) return
  await chrome.storage.session.remove(bindingKey(windowId))
  const record = await getRecord(binding.workspaceId)
  if (record) await save(record.workspace, false)
}

async function validateDetails(details: WorkspaceDetails, except?: WorkspaceId) {
  const name = details.name.trim()
  if (!name || name.length > 64) throw new Error('Use a name between 1 and 64 characters.')
  if (!Object.values(WORKSPACE_COLORS).includes(details.color)) throw new Error('Choose a workspace color.')
  const workspaces = await readWorkspaces()
  if (workspaces.some((item) => item.id !== except && item.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('That workspace name is already in use.')
  }
  return { name, color: details.color }
}

async function create(action: Extract<WorkspaceAction, { type: 'create' }>) {
  const details = await validateDetails(action)
  const now = Date.now()
  const workspace: Workspace = {
    ...details, id: crypto.randomUUID() as WorkspaceId, icon: 'folder',
    createdAt: now, updatedAt: now, archivedAt: null,
    tabs: [], tabGroups: [], activeTabUid: null, snapshots: [],
    bookmarkFolderId: null, bookmarks: [], isShared: false, shareCode: null, role: 'owner',
  }
  let binding: WindowBinding
  if (action.mode === 'current') {
    if (!Number.isInteger(action.windowId) || await getBinding(action.windowId)) {
      throw new Error('This window is already linked. Choose a new window or unlink it first.')
    }
    const captured = await capture(newBinding(action.windowId, workspace))
    binding = captured.binding
    await save({ ...workspace, ...captured.layout }, true)
  } else if (action.mode === 'dedicated') {
    binding = await restore(workspace)
    await save(workspace, true)
  } else {
    throw new Error('Choose a window for this workspace.')
  }
  await bind(binding)
}

async function perform(action: WorkspaceAction) {
  if (action.type === 'create') return create(action)
  if (action.type === 'settings') {
    const { windowMode, sortBy, theme } = action.preferences
    if (!['current', 'dedicated'].includes(windowMode) || !['name', 'updated'].includes(sortBy) ||
      !['light', 'dark', 'system'].includes(theme)) throw new Error('Invalid workspace options.')
    const settings = { ...await readSettings(), windowMode, sortBy, theme }
    return chrome.storage.sync.set({ settings })
  }

  const record = await getRecord(action.id)
  if (!record) throw new Error('This workspace no longer exists.')
  const { workspace } = record
  const linked = (await readBindings()).find((binding) => binding.workspaceId === workspace.id)
  switch (action.type) {
    case 'edit': {
      const changes = await validateDetails(action, workspace.id)
      return save({ ...workspace, ...changes, updatedAt: Date.now() }, !!linked)
    }
    case 'open': {
      if (linked) {
        await chrome.windows.update(linked.windowId, { focused: true })
        return
      }
      const binding = await restore(workspace)
      await bind(binding)
      return save({ ...workspace, updatedAt: Date.now() }, true)
    }
    case 'unlink':
      if (linked) {
        await syncWindow(linked.windowId)
        await unlink(linked.windowId)
      }
      return
    case 'delete':
      if (linked) await chrome.storage.session.remove(bindingKey(linked.windowId))
      return chrome.storage.local.remove(workspaceKey(workspace.id))
    default:
      throw new Error('Unknown workspace action.')
  }
}

chrome.runtime.onMessage.addListener((action: WorkspaceAction, sender, respond: (result: ActionResult) => void) => {
  if (sender.id !== chrome.runtime.id) return
  enqueue(() => perform(action)).then(
    () => respond({ ok: true }),
    (error: Error) => respond({ ok: false, message: error.message }),
  )
  return true
})

async function syncWindow(windowId: number) {
  const binding = await getBinding(windowId)
  if (!binding) return
  const record = await getRecord(binding.workspaceId)
  if (!record) return
  const captured = await capture(binding)
  await save({ ...record.workspace, ...captured.layout, updatedAt: Date.now() }, true)
  await bind(captured.binding)
}

// Coalesce bursts of events from navigation, grouping and restoration. A window
// close emits a removal for every tab; keep the last complete layout in that case.
const timers = new Map<number, ReturnType<typeof setTimeout>>()
function schedule(windowId: number) {
  clearTimeout(timers.get(windowId))
  timers.set(windowId, setTimeout(() => {
    timers.delete(windowId)
    enqueue(() => syncWindow(windowId)).catch(console.error)
  }, 100))
}

chrome.tabs.onCreated.addListener((tab) => schedule(tab.windowId))
chrome.tabs.onUpdated.addListener((_, change, tab) => {
  if ('url' in change || 'title' in change || 'pinned' in change || 'groupId' in change) schedule(tab.windowId)
})
chrome.tabs.onActivated.addListener(({ windowId }) => schedule(windowId))
chrome.tabs.onMoved.addListener((_, { windowId }) => schedule(windowId))
chrome.tabs.onAttached.addListener((_, { newWindowId }) => schedule(newWindowId))
chrome.tabs.onDetached.addListener((_, { oldWindowId }) => schedule(oldWindowId))
chrome.tabs.onRemoved.addListener((_, info) => {
  if (!info.isWindowClosing) schedule(info.windowId)
})
chrome.tabGroups.onUpdated.addListener((group) => schedule(group.windowId))
chrome.windows.onRemoved.addListener((windowId) => {
  clearTimeout(timers.get(windowId))
  timers.delete(windowId)
  enqueue(() => unlink(windowId)).catch(console.error)
})
