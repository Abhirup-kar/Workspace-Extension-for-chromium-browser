import type {
  GroupUid, SavedTab, SavedTabGroup, TabLayout, TabUid, WindowBinding, Workspace,
} from '../shared/types'
import { webUrl } from '../shared/workspaces'

export function newBinding(windowId: number, workspace: Workspace): WindowBinding {
  return {
    windowId, workspaceId: workspace.id, tabUidsById: {}, groupUidsById: {},
    isRestoring: false, isSyncing: false, lease: null,
  }
}

export async function capture(binding: WindowBinding): Promise<{ layout: TabLayout; binding: WindowBinding }> {
  const { windowId } = binding
  const [nativeTabs, groups] = await Promise.all([
    chrome.tabs.query({ windowId }), chrome.tabGroups.query({ windowId }),
  ])
  // Never replace a saved layout with the empty result of querying a closed window.
  if (!nativeTabs.length) throw new Error('This window is no longer available.')

  if (nativeTabs.some(t => t.incognito)) throw new Error('Private windows cannot be linked.')
  const tabs: SavedTab[] = []
  const tabGroups: SavedTabGroup[] = []
  const groupById = new Map(groups.map(g => [g.id, g]))
  const tabUidsById: Record<number, TabUid> = {}
  const groupUidsById: Record<number, GroupUid> = {}
  let activeTabUid: TabUid | null = null
  for (const tab of nativeTabs) {
    const url = tab.pendingUrl || tab.url
    if (tab.id === undefined || !url || !webUrl(url)) continue
    const uid = binding.tabUidsById[tab.id] ?? crypto.randomUUID() as TabUid
    tabUidsById[tab.id] = uid
    if (tab.active) activeTabUid = uid

    const group = groupById.get(tab.groupId)
    if (group && !groupUidsById[group.id]) {
      const groupUid = binding.groupUidsById[group.id] ?? crypto.randomUUID() as GroupUid
      groupUidsById[group.id] = groupUid
      tabGroups.push({
        uid: groupUid, title: group.title ?? '', color: group.color, collapsed: group.collapsed,
      })
    }
    tabs.push({
      uid, url, title: tab.title || url, favIconUrl: null, index: tabs.length,
      groupId: groupUidsById[tab.groupId] ?? null, pinned: tab.pinned, discarded: tab.discarded,
    })
  }
  return {
    layout: { tabs, tabGroups, activeTabUid },
    binding: { ...binding, tabUidsById, groupUidsById },
  }
}

export async function restore(workspace: Workspace): Promise<WindowBinding> {
  const { tabs, tabGroups, activeTabUid } = workspace
  if (tabs.some((tab) => !webUrl(tab.url))) throw new Error('This workspace contains an unsupported URL.')
  const created = await chrome.windows.create(tabs.length ? { url: tabs.map((t) => t.url), focused: true } : { focused: true })
  const windowId = created?.id
  if (windowId === undefined) throw new Error('Chrome could not open a new window.')

  const nativeTabs = created?.tabs ?? await chrome.tabs.query({ windowId })
  if (tabs.length && nativeTabs.length !== tabs.length) {
    throw new Error('The window changed while opening. Saved tabs are unchanged.')
  }
  const tabUidsById: Record<number, TabUid> = {}
  const groupUidsById: Record<number, GroupUid> = {}
  let activeId: number | undefined
  for (const tab of tabs) {
    const id = nativeTabs[tab.index]?.id
    if (id === undefined) throw new Error('Some tabs could not be opened. Your saved workspace is unchanged.')
    tabUidsById[id] = tab.uid
    if (tab.pinned) await chrome.tabs.update(id, { pinned: true })
    if (tab.uid === activeTabUid) activeId = id
  }
  if (activeId !== undefined) await chrome.tabs.update(activeId, { active: true })

  for (const group of tabGroups) {
    const [first, ...rest] = tabs.filter((tab) => tab.groupId === group.uid).map((tab) => nativeTabs[tab.index]!.id!)
    if (first === undefined) continue
    const id = await chrome.tabs.group({ tabIds: [first, ...rest], createProperties: { windowId } })
    groupUidsById[id] = group.uid
    const { title, color, collapsed } = group
    await chrome.tabGroups.update(id, { title, color, collapsed: collapsed && !tabs.some(t => t.groupId === group.uid && t.uid === activeTabUid) })
  }
  return { ...newBinding(windowId, workspace), tabUidsById, groupUidsById }
}
