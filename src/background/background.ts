import {
  WORKSPACE_COLORS, type WindowBinding, type Workspace, type WorkspaceId, type WorkspaceRecord,
} from '../shared/types'
import {
  bindingKey, icons, nativeTab, readBindings, readRecords, readSettings, readWorkspaces, sameLayout, tabCount,
  webUrl, workspaceKey, workspaceName, type ActionResult, type WorkspaceAction, type WorkspaceDetails,
} from '../shared/workspaces'
import { blankWorkspace, importData, uniqueName } from '../shared/backup'
import { capture, newBinding, restore } from './tabs'
import { labelTab, labelWindow } from './badges'
import { matches } from './recovery'
import './commands'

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

async function recover() {
  const [records, bindings, windows] = await Promise.all([
    readRecords(), readBindings(), chrome.windows.getAll({ populate: true, windowTypes: ['normal'] }),
  ])
  const live: WindowBinding[] = []
  for (const b of bindings) {
    if (windows.some(w => w.id === b.windowId && !w.incognito) &&
        records.some(r => r.workspace.id === b.workspaceId)) live.push(b)
    else await chrome.storage.session.remove(bindingKey(b.windowId))
  }
  for (const { workspace, binding } of matches(records, windows, live)) {
    await bind(binding)
    await labelWindow(binding.windowId, workspace)
    schedule(binding.windowId)
  }
}

async function details(input: WorkspaceDetails, except?: WorkspaceId): Promise<WorkspaceDetails> {
  const name = workspaceName(input.name)
  if (!Object.values(WORKSPACE_COLORS).includes(input.color)) throw new Error('Choose a workspace color.')
  const icon = icons.find(x => x === input.icon) ?? 'folder'
  if ((await readWorkspaces()).some(w => w.id !== except && w.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('That workspace name is already in use.')
  }
  return { name, color: input.color, icon }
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
  } else if (action.mode === 'dedicated') {
    await connect(workspace, await restore(workspace))
  } else throw new Error('Choose a window for this workspace.')
}

async function syncWindow(windowId: number) {
  const binding = await bindingFor(windowId)
  if (!binding) return
  const row = await recordFor(binding.workspaceId)
  if (!row) return
  const { layout, binding: updated } = await capture(binding)
  const { tabs, tabGroups, activeTabUid } = row.workspace
  if (JSON.stringify({ tabs, tabGroups, activeTabUid }) !== JSON.stringify(layout)) {
    await save({ ...row.workspace, ...layout, updatedAt: Date.now() }, true)
  }
  if (JSON.stringify(binding) !== JSON.stringify(updated)) await bind(updated)
}

async function focus(windowId: number) {
  const win = await chrome.windows.get(windowId)
  if (win.state === 'minimized') await chrome.windows.update(windowId, { state: 'normal' })
  await chrome.windows.update(windowId, { focused: true })
}

async function ensureOpen(workspace: Workspace, linked?: WindowBinding) {
  if (linked) return linked
  const binding = await restore(workspace)
  await connect({ ...workspace, updatedAt: Date.now() }, binding)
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

async function sleep(windowId: number) {
  const tabs = await chrome.tabs.query({ windowId })
  let count = 0
  for (const initial of tabs) {
    if (initial.id === undefined) continue
    const t = await chrome.tabs.get(initial.id).catch(() => undefined)
    if (!t || t.windowId !== windowId || !webUrl(t.url) || t.active || t.audible || t.pinned ||
        t.discarded || !t.autoDiscardable || t.status !== 'complete') continue
    const result = await chrome.tabs.discard(initial.id).catch(() => undefined)
    if (result?.discarded) count++
  }
  await syncWindow(windowId)
  return count ? `Put ${tabCount(count)} to sleep.` : 'No eligible background tabs.'
}

async function perform(action: WorkspaceAction): Promise<string | void> {
  if (!action || typeof action.type !== 'string') throw new Error('Invalid request.')
  if (action.type === 'recover') return recover()
  if (action.type === 'create') return create(action)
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
    await syncWindow(windowId)
    return
  }
  if (action.type === 'settings') {
    const { windowMode, sortBy, theme } = action.preferences
    if (!['current', 'dedicated'].includes(windowMode) || !['name', 'updated'].includes(sortBy) ||
      !['light', 'dark', 'system'].includes(theme)) throw new Error('Invalid workspace options.')
    const settings = { ...await readSettings(), windowMode, sortBy, theme }
    return chrome.storage.sync.set({ settings })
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
      await connect({ ...workspace, ...layout, updatedAt: Date.now() }, binding)
      return 'Automatic saving resumed.'
    }
    case 'edit': {
      const changes = await details(action, workspace.id)
      const updated = { ...workspace, ...changes, updatedAt: Date.now() }
      await save(updated, !!linked)
      if (linked) await labelWindow(linked.windowId, updated)
      return
    }
    case 'favorite':
      return save({ ...workspace, favorite: !workspace.favorite }, !!linked)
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
  const binding = await bindingFor(windowId)
  if (binding || moved) await labelTab(tabId, binding ? (await recordFor(binding.workspaceId))?.workspace : undefined)
}

chrome.runtime.onStartup.addListener(() => { enqueue(recover).catch(console.error) })
chrome.runtime.onInstalled.addListener(() => { enqueue(recover).catch(console.error) })
chrome.tabs.onCreated.addListener(tab => {
  schedule(tab.windowId)
  if (tab.id !== undefined) enqueue(() => decorate(tab.windowId, tab.id!)).catch(console.error)
})
chrome.tabs.onUpdated.addListener((_, change, tab) => {
  if (['url', 'title', 'pinned', 'groupId', 'discarded'].some(field => field in change)) schedule(tab.windowId)
})
chrome.tabs.onActivated.addListener(({ windowId }) => schedule(windowId))
chrome.tabs.onMoved.addListener((_, { windowId }) => schedule(windowId))
chrome.tabs.onAttached.addListener((id, { newWindowId }) => {
  schedule(newWindowId)
  enqueue(() => decorate(newWindowId, id, true)).catch(console.error)
})
chrome.tabs.onDetached.addListener((_, { oldWindowId }) => schedule(oldWindowId))
chrome.tabs.onRemoved.addListener((_, info) => {
  if (!info.isWindowClosing) schedule(info.windowId)
})
chrome.tabGroups.onUpdated.addListener(group => schedule(group.windowId))
chrome.windows.onRemoved.addListener(windowId => {
  clearTimeout(timers.get(windowId))
  timers.delete(windowId)
  enqueue(async () => {
    const b = await bindingFor(windowId)
    if (!b) return
    await chrome.storage.session.remove(bindingKey(windowId))
    const row = await recordFor(b.workspaceId)
    if (row) await save(row.workspace, false)
  }).catch(console.error)
})
