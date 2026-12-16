import { useState } from 'react'
import { ArrowUpRight, ChevronDown, Ellipsis, FolderInput, Moon, Pin, SearchX,
  Star, Layers, Check, Globe } from 'lucide-react'
import type { SavedTab, WindowBinding, Workspace, WorkspaceId } from '../shared/types'
import { tabCount, type TabSource, type WorkspaceAction } from '../shared/workspaces'
import { IconButton, Mark, hue } from './Elements'

type Props = {
  items: Workspace[]; current?: Workspace | undefined; bindings: Map<WorkspaceId, WindowBinding>
  search: string; panel: boolean; action: (a: WorkspaceAction) => void
  edit: (item: Workspace) => void; move: (src: TabSource) => void; sleep: (item: Workspace) => void
}

function domain(url: string) {
  try { return new URL(url).hostname.replace(/^www\./i, '') } catch { return '' }
}

function Favicon({ url }: { url: string }) {
  const [missing, setMissing] = useState(false)
  if (missing) return <Globe size={15} className="muted" />
  return <img src={chrome.runtime.getURL('/_favicon/') + '?pageUrl=' + encodeURIComponent(url) + '&size=32'}
    className="favicon" alt="" loading="lazy" width="16" height="16" onError={() => setMissing(true)} />
}

function TabItem({ t, item, binding, liveId, action, move }: {
  t: SavedTab; item: Workspace; binding: WindowBinding | undefined; liveId: number | undefined
} & Pick<Props, 'move' | 'action'>) {
  const group = item.tabGroups.find(g => g.uid === t.groupId)
  const active = !!binding && item.activeTabUid === t.uid
  return <div className={'tab-row' + (active ? ' viewing' : '')}>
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
      {!binding && <ArrowUpRight size={14} />}
    </button>
    {binding && liveId !== undefined && <div className="tab-actions">
      <IconButton active={t.pinned} label={`${t.pinned ? 'Unpin' : 'Pin'} ${t.title}`}
        onClick={() => action({ type: 'pin', id: item.id, uid: t.uid })}>
        <Pin size={14} fill={t.pinned ? 'currentColor' : 'none'} />
      </IconButton>
      <IconButton label={`Move ${t.title}`} onClick={() => move({
        tabId: liveId, windowId: binding.windowId, url: t.url, title: t.title,
      })}><FolderInput size={15} /></IconButton>
    </div>}
  </div>
}

function Row({ item, binding, isCurrent, query, matches, panel, action, edit, move, sleep }: {
  item: Workspace; binding: WindowBinding | undefined; isCurrent: boolean; query: string; matches: SavedTab[]
} & Pick<Props, 'panel' | 'action' | 'edit' | 'move' | 'sleep'>) {
  const [expanded, setExpanded] = useState<boolean>()
  const [all, setAll] = useState(false)
  const [collapsedQuery, setCollapsedQuery] = useState('')
  const show = query ? collapsedQuery !== query && matches.length > 0 : expanded ?? isCurrent
  const tabs = query ? matches : item.tabs
  const limit = panel ? 8 : 3
  const active = tabs.find(t => t.uid === item.activeTabUid)
  const visible = tabs.slice(0, all || query ? tabs.length : limit)
  if (binding && active && !visible.includes(active)) visible[limit - 1] = active
  const nativeIds = new Map(Object.entries(binding?.tabUidsById ?? {}).map(([id, uid]) => [uid, Number(id)]))
  const status = isCurrent ? 'This window' : binding ? 'Open' : 'Saved'
  const name = item.name
  return <li className={'workspace-row' + (isCurrent ? ' current' : '') + (show ? ' expanded' : '')} style={hue(item.color)}>
    <div className="row-head">
      <button data-result={(!query || !matches.length || name.toLowerCase().includes(query)) ? '' : undefined}
        className="row-main" onClick={() => action({ type: 'open', id: item.id })}
        aria-label={`${binding ? 'Focus' : 'Open'} ${name}`} title={binding ? 'Switch to ' + name : 'Open ' + name + ' in a new window'}>
        <Mark item={item} />
        <span className="grow">
          <span className="workspace-title"><span className="truncate" title={name}>{name}</span>
            {item.favorite && <Star size={12} fill="currentColor" className="star" />}</span>
          <small>{tabCount(item.tabs.length)}<span className={'status' + (binding ? ' live' : '')}>{status}</span></small>
        </span>
      </button>
      <IconButton label={`Manage ${name}`} onClick={() => edit(item)}><Ellipsis size={18} /></IconButton>
      {tabs.length > 0 && <button className="icon-button disclosure" aria-expanded={show}
        title={show ? 'Hide tabs' : 'Show tabs'} aria-label={`${show ? 'Hide' : 'Show'} tabs in ${name}`}
        onClick={() => query ? setCollapsedQuery(show ? query : '') : setExpanded(!show)}>
        <ChevronDown size={16} /></button>}
    </div>
    {isCurrent && !item.tabs.length && !query && <p className="hint">Web tabs you open here will save automatically.</p>}
    {show && tabs.length > 0 && <div className="tab-list">
      {visible.map(t => <TabItem key={t.uid} liveId={nativeIds.get(t.uid)} {...{ t, item, binding, action, move }} />)}
      {((!query && tabs.length > limit) || !!binding) && <div className="tab-footer">
        {!query && tabs.length > limit && <button className="text-button" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${tabs.length}`}</button>}
        {binding && <button className="quiet" title="Put eligible background tabs to sleep"
          onClick={() => sleep(item)}><Moon size={13} />Free memory</button>}
      </div>}
    </div>}
  </li>
}

export function WorkspaceList({ items, current, bindings, search, ...props }: Props) {
  const q = search.trim().toLowerCase()
  const results = items.flatMap(item => {
    const matches = !q ? [] : item.tabs.filter(t =>
      [t.title, t.url, item.tabGroups.find(g => g.uid === t.groupId)?.title].some(text => text?.toLowerCase().includes(q)))
    if (q && !matches.length && !item.name.toLowerCase().includes(q)) return []
    return [{ item, matches }]
  })
  if (!results.length) return <div className="empty compact"><SearchX size={23} />
    <h2>No matches</h2><p>Try a shorter name, tab title or website.</p></div>
  return <ul className="workspaces">
    {results.map(({ item, matches }) => <Row key={item.id} {...props} item={item}
      binding={bindings.get(item.id)} isCurrent={current?.id === item.id} query={q} matches={matches} />)}
  </ul>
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
