import { useState } from 'react'
import {
  Archive, ArrowUpRight, Bookmark, Check, ChevronDown, Copy, Ellipsis, ExternalLink,
  FolderInput, Globe, Layers, Moon, Pin, SearchX, Star, X,
} from 'lucide-react'
import type { SavedTab, TabUid, WindowBinding, Workspace, WorkspaceId } from '../shared/types'
import { duplicateTabs, flatBookmarks, tabCount, type TabSource, type WorkspaceAction } from '../shared/workspaces'
import { IconButton, Mark, hue } from './Elements'

type Props = {
  items: Workspace[]; current?: Workspace | undefined; bindings: Map<WorkspaceId, WindowBinding>
  windowId: number; search: string; panel: boolean; action: (a: WorkspaceAction) => void
  edit: (item: Workspace) => void; move: (src: TabSource) => void; sleep: (item: Workspace) => void
}

function domain(url: string) {
  try { return new URL(url).hostname.replace(/^www\./i, '') } catch { return '' }
}

export function Favicon({ url }: { url: string }) {
  const [missing, setMissing] = useState(false)
  if (missing) return <Globe size={15} className="muted" />
  return <img src={chrome.runtime.getURL('/_favicon/') + '?pageUrl=' + encodeURIComponent(url) + '&size=32'}
    className="favicon" alt="" loading="lazy" width="16" height="16" onError={() => setMissing(true)} />
}

function TabItem({ t, item, binding, liveId, windowId, dragging, over, onDragStart, onDragOver, onDrop, onDragEnd, action, move }: {
  t: SavedTab; item: Workspace; binding: WindowBinding | undefined; liveId: number | undefined
  dragging: boolean; over: boolean
  onDragStart: () => void; onDragOver: (e: React.DragEvent) => void; onDrop: () => void; onDragEnd: () => void
} & Pick<Props, 'windowId' | 'move' | 'action'>) {
  const group = item.tabGroups.find(g => g.uid === t.groupId)
  const active = !!binding && item.activeTabUid === t.uid
  const canDrag = !!binding && liveId !== undefined
  return <div className={'tab-row' + (active ? ' viewing' : '') + (dragging ? ' dragging' : '') + (over ? ' drag-over' : '')}
    draggable={canDrag}
    onDragStart={canDrag ? onDragStart : undefined}
    onDragOver={canDrag ? onDragOver : undefined}
    onDrop={canDrag ? e => { e.preventDefault(); onDrop() } : undefined}
    onDragEnd={canDrag ? onDragEnd : undefined}>
    <button data-result className="tab-main" title={t.title + '\n' + t.url}
      aria-label={`Go to ${t.title}`} onClick={() => action({ type: 'open', id: item.id, uid: t.uid })}>
      <Favicon url={t.url} key={t.url} />
      <span className="grow">
        <span className="clip">{t.title || domain(t.url)}</span>
        <span className="tab-info">
          {group && <span title={group.title || 'Tab group'} className="group-tag">
            <i style={{ background: `var(--group-${group.color})` }} />{group.title || 'Group'}</span>}
          <span className="clip">{domain(t.url)}</span>
        </span>
      </span>
      {t.discarded && binding && <Moon size={13} aria-label="Sleeping" />}
      {t.pinned && !binding && <Pin size={13} aria-label="Pinned" />}
    </button>
    {binding && liveId !== undefined ? <div className="tab-actions">
      <IconButton active={t.pinned} label={`${t.pinned ? 'Unpin' : 'Pin'} ${t.title}`}
        onClick={() => action({ type: 'pin', id: item.id, uid: t.uid })}>
        <Pin size={14} fill={t.pinned ? 'currentColor' : 'none'} />
      </IconButton>
      <IconButton label={`Move ${t.title}`} onClick={() => move({
        tabId: liveId, windowId: binding.windowId, url: t.url, title: t.title,
      })}><FolderInput size={15} /></IconButton>
      <IconButton label={`Close ${t.title}`} onClick={() => action({ type: 'closeTab', id: item.id, uid: t.uid })}>
        <X size={14} />
      </IconButton>
    </div> : <div className="tab-actions">
      <IconButton label={`Open ${t.title} in this window`}
        onClick={() => action({ type: 'openTabUrl', url: t.url, windowId })}>
        <ExternalLink size={14} />
      </IconButton>
    </div>}
  </div>
}

function Row({ item, binding, isCurrent, query, matches, linkMatches, panel, windowId, action, edit, move, sleep }: {
  item: Workspace; binding: WindowBinding | undefined; isCurrent: boolean; query: string
  matches: SavedTab[]; linkMatches: ReturnType<typeof flatBookmarks>
} & Pick<Props, 'panel' | 'windowId' | 'action' | 'edit' | 'move' | 'sleep'>) {
  const [expanded, setExpanded] = useState<boolean>()
  const [all, setAll] = useState(false)
  const [collapsedQuery, setCollapsedQuery] = useState('')
  const [dragUid, setDragUid] = useState<TabUid>()
  const [overUid, setOverUid] = useState<TabUid>()
  const allLinks = flatBookmarks(item.bookmarks)
  const links = query ? linkMatches : allLinks
  const show = query ? collapsedQuery !== query && (matches.length > 0 || links.length > 0) : expanded ?? isCurrent
  const tabs = query ? matches : item.tabs
  const limit = panel ? 8 : 3
  const active = tabs.find(t => t.uid === item.activeTabUid)
  const visible = tabs.slice(0, all || query ? tabs.length : limit)
  if (binding && active && !visible.includes(active)) visible[limit - 1] = active
  const nativeIds = new Map(Object.entries(binding?.tabUidsById ?? {}).map(([id, uid]) => [uid, Number(id)]))
  const dupes = duplicateTabs(item.tabs, item.activeTabUid).length
  const status = item.archivedAt !== null ? 'Archived' : isCurrent ? 'This window' : binding ? 'Open' : 'Saved'
  const name = item.name
  const hasDetails = tabs.length > 0 || links.length > 0
  return <li className={'workspace-row' + (isCurrent ? ' current' : '') + (show ? ' expanded' : '') + (item.archivedAt !== null ? ' archived' : '')} style={hue(item.color)}>
    <div className="row-head">
      <button data-result={(!query || (!matches.length && !links.length) || name.toLowerCase().includes(query) || item.description?.toLowerCase().includes(query)) ? '' : undefined}
        className="row-main" onClick={() => action({ type: 'open', id: item.id })}
        aria-label={`${binding ? 'Focus' : 'Open'} ${name}`} title={binding ? 'Switch to ' + name : 'Open ' + name + ' in a new window'}>
        <Mark item={item} />
        <span className="grow">
          <span className="workspace-title"><span className="truncate" title={name}>{name}</span>
            {item.favorite && <Star size={12} fill="currentColor" className="star" />}</span>
          <small>{tabCount(item.tabs.length)}<span className={'status' + (binding ? ' live' : '')}>{status}</span></small>
          {item.description && <small className="description clip" title={item.description}>{item.description}</small>}
        </span>
      </button>
      <IconButton label={`Manage ${name}`} onClick={() => edit(item)}><Ellipsis size={18} /></IconButton>
      {hasDetails && <button className="icon-button disclosure" aria-expanded={show}
        title={show ? 'Hide tabs' : 'Show tabs'} aria-label={`${show ? 'Hide' : 'Show'} tabs in ${name}`}
        onClick={() => query ? setCollapsedQuery(show ? query : '') : setExpanded(!show)}>
        <ChevronDown size={16} /></button>}
    </div>
    {isCurrent && !item.tabs.length && !query && <p className="hint">Web tabs you open here will save automatically.</p>}
    {show && hasDetails && <div className="tab-list">
      {visible.map(t => <TabItem key={t.uid} liveId={nativeIds.get(t.uid)} windowId={windowId}
        dragging={dragUid === t.uid} over={overUid === t.uid && dragUid !== t.uid}
        onDragStart={() => setDragUid(t.uid)}
        onDragOver={e => {
          if (!dragUid || dragUid === t.uid) return
          const srcTab = item.tabs.find(x => x.uid === dragUid)
          if (!srcTab || srcTab.pinned !== t.pinned) return
          e.preventDefault()
          setOverUid(t.uid)
        }}
        onDrop={() => {
          if (dragUid && dragUid !== t.uid) action({ type: 'reorderTab', id: item.id, uid: dragUid, targetUid: t.uid })
          setDragUid(undefined); setOverUid(undefined)
        }}
        onDragEnd={() => { setDragUid(undefined); setOverUid(undefined) }}
        {...{ t, item, binding, action, move }} />)}
      {links.length > 0 && <div className="link-group">
        <div className="link-heading"><Bookmark size={11} /> Saved links</div>
        {links.map(link => <button key={link.uid} data-result className="tab-main link-row" title={link.title + '\n' + link.url}
          aria-label={`Open link ${link.title}`} onClick={() => action({ type: 'openTabUrl', url: link.url, windowId })}>
          <Favicon url={link.url} key={link.url} />
          <span className="grow"><span className="clip">{link.title}</span></span>
          <ArrowUpRight size={13} className="muted" />
        </button>)}
      </div>}
      {((!query && tabs.length > limit) || !!binding || dupes > 0) && <div className="tab-footer">
        {!query && tabs.length > limit && <button className="text-button" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${tabs.length}`}</button>}
        {dupes > 0 && <button className="quiet" title="Remove duplicate tabs"
          onClick={() => action({ type: 'dedupe', id: item.id })}><Copy size={12} />Duplicates ({dupes})</button>}
        {binding && <button className="quiet" title="Put eligible background tabs to sleep"
          onClick={() => sleep(item)}><Moon size={13} />Free memory</button>}
      </div>}
    </div>}
  </li>
}

export function WorkspaceList({ items, current, bindings, windowId, search, ...props }: Props) {
  const [showArchived, setShowArchived] = useState(false)
  const q = search.trim().toLowerCase()
  const filterItem = (item: Workspace) => {
    const matches = !q ? [] : item.tabs.filter(t =>
      [t.title, t.url, item.tabGroups.find(g => g.uid === t.groupId)?.title].some(text => text?.toLowerCase().includes(q)))
    const linkMatches = !q ? [] : flatBookmarks(item.bookmarks).filter(b =>
      b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q))
    if (q && !matches.length && !linkMatches.length &&
      !item.name.toLowerCase().includes(q) && !item.description?.toLowerCase().includes(q)) return null
    return { item, matches, linkMatches }
  }
  const active = items.filter(w => w.archivedAt === null)
  const archived = items.filter(w => w.archivedAt !== null)
  const activeResults = active.flatMap(w => { const r = filterItem(w); return r ? [r] : [] })
  const archivedResults = archived.flatMap(w => { const r = filterItem(w); return r ? [r] : [] })
  if (q && !activeResults.length && !archivedResults.length) {
    return <div className="empty compact"><SearchX size={23} />
      <h2>No matches</h2><p>Try a shorter name, tab title or website.</p></div>
  }
  const renderRow = ({ item, matches, linkMatches }: { item: Workspace; matches: SavedTab[]; linkMatches: ReturnType<typeof flatBookmarks> }) => (
    <Row key={item.id} {...props} windowId={windowId} item={item}
      binding={bindings.get(item.id)} isCurrent={current?.id === item.id}
      query={q} matches={matches} linkMatches={linkMatches} />
  )
  return <>
    {activeResults.length > 0 && <ul className="workspaces">{activeResults.map(renderRow)}</ul>}
    {archivedResults.length > 0 && <div className="archived-section">
      {!q && <button className="archived-toggle" aria-expanded={showArchived} onClick={() => setShowArchived(!showArchived)}>
        <Archive size={14} /><span>Archived ({archivedResults.length})</span><ChevronDown size={14} />
      </button>}
      {(q || showArchived) && <ul className="workspaces">{archivedResults.map(renderRow)}</ul>}
    </div>}
  </>
}

export function EmptyList({ count }: { count: number }) {
  return <div className="empty">
    <div className="illustration" aria-hidden="true">
      <div className="pane back-pane" /><div className="pane mid-pane" />
      <div className="pane front-pane"><i /><i /><i /><span /><span /><span /></div>
      <span className="seal"><Check size={16} strokeWidth={3} /></span>
    </div>
    <h2>Create your first workspace</h2>
    <p>Keep related tabs together. Pick up where you left off with one click.</p>
    {count > 0 && <div className="summary"><Layers size={14} />{tabCount(count)} in this window</div>}
  </div>
}
