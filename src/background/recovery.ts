import type { WindowBinding, Workspace, WorkspaceRecord } from '../shared/types'
import { webUrl } from '../shared/workspaces'
import { newBinding } from './tabs'

// IDs are recycled on browser restart. Match both ways to avoid choosing
// arbitrarily between two similar windows or two copies of a workspace.
function fingerprint(tabs: { url: string; pinned: boolean }[]) {
  return tabs.length ? JSON.stringify(tabs.map(t => [t.url, t.pinned])) : null
}

export function matches(records: WorkspaceRecord[], windows: chrome.windows.Window[], bindings: WindowBinding[]) {
  const result: { workspace: Workspace; binding: WindowBinding }[] = []
  const candidates = records.filter(r => r.wasOpen && r.workspace.archivedAt === null &&
    !bindings.some(b => b.workspaceId === r.workspace.id))
    .map(({ workspace }) => ({ workspace, key: fingerprint([...workspace.tabs]) }))
  const available = windows.filter(w => w.id !== undefined && !w.incognito && w.type === 'normal' &&
    !bindings.some(b => b.windowId === w.id)).map(w => {
    const tabs = (w.tabs ?? []).flatMap(t => {
      const url = t.pendingUrl || t.url
      return webUrl(url) && t.id !== undefined ? [{ id: t.id, url, pinned: t.pinned }] : []
    })
    return { windowId: w.id!, tabs, key: fingerprint(tabs) }
  })
  for (const { workspace, key } of candidates) {
    if (!key || candidates.filter(x => x.key === key).length !== 1) continue
    const hits = available.filter(w => w.key === key)
    if (hits.length !== 1) continue
    const { windowId, tabs } = hits[0]!
    const tabUidsById = Object.fromEntries(tabs.map((t, i) => [t.id, workspace.tabs[i]!.uid]))
    result.push({ workspace, binding: { ...newBinding(windowId, workspace), tabUidsById } })
  }
  return result
}
