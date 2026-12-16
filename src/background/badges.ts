import type { Workspace } from '../shared/types'

export async function labelTab(tabId: number, workspace?: Workspace) {
  const text = workspace ? Array.from(workspace.name.toUpperCase()).slice(0, 2).join('') : ''
  const title = workspace ? `Workspaces · ${workspace.name}` : 'Workspaces'
  try {
    await Promise.all([
      chrome.action.setTitle({ tabId, title }),
      chrome.action.setBadgeText({ tabId, text }),
      workspace && chrome.action.setBadgeBackgroundColor({ tabId, color: workspace.color }),
    ])
  } catch {
    // A tab can disappear while the browser is applying its toolbar decoration.
  }
}

export async function labelWindow(windowId: number, workspace?: Workspace) {
  const tabs = await chrome.tabs.query({ windowId })
  await Promise.all(tabs.flatMap(t => t.id === undefined ? [] : [labelTab(t.id, workspace)]))
}
