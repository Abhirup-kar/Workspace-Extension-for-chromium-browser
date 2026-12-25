import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Archive, ArchiveRestore, ArrowLeft, ArrowRight, Bookmark, BookmarkPlus, Check, Copy,
  ExternalLink, FolderInput, History, Link2, Link2Off, Moon, PanelRightOpen, Plus,
  RotateCcw, Search, Settings2, Star, Trash2, X,
} from 'lucide-react'
import type { BookmarkUid, Workspace, WorkspaceId } from '../shared/types'
import {
  duplicateTabs, flatBookmarks, formatTabsText, readBindings, readSettings, readWorkspaces, sameLayout,
  tabCount, webUrl, type ActionResult, type TabSource, type WorkspaceAction,
} from '../shared/workspaces'
import { IconButton, Mark } from './Elements'
import { Options } from './Options'
import { WorkspaceForm } from './WorkspaceForm'
import { EmptyList, Favicon, WorkspaceList } from './WorkspaceList'
import './styles.css'

type Surface = 'popup' | 'panel' | 'options'
type Screen = { page: 'list' | 'create' | 'options' } |
  { page: 'edit' | 'delete' | 'sleep'; id: WorkspaceId } | { page: 'move'; src?: TabSource } | { page: 'separate'; src: TabSource }
const titles = { list: '', create: 'Create workspace', edit: 'Edit workspace', delete: 'Delete workspace?',
  sleep: 'Free memory', move: 'Move tab to', options: 'Options', separate: 'New workspace' }

async function send(action: WorkspaceAction) {
  const result: ActionResult = await chrome.runtime.sendMessage(action)
  if (!result?.ok) throw new Error(result?.message || 'Unable to reach Workspaces. Reopen the extension.')
  return result.notice
}

async function readState(moveId?: number) {
  const [settings, workspaces, active, { id: windowId, tabs }, deleted] = await Promise.all([
    readSettings(), readWorkspaces(), readBindings(), chrome.windows.getCurrent({ populate: true }),
    chrome.storage.session.get('lastDeleted'),
  ])
  if (windowId === undefined) throw new Error('Chrome could not identify this window.')
  const bindings = new Map(active.map(b => [b.workspaceId, b]))
  const current = workspaces.find(w => bindings.get(w.id)?.windowId === windowId)
  const eligible: (TabSource & { pinned: boolean })[] = (tabs ?? []).flatMap(t => {
    const url = t.pendingUrl || t.url
    return t.id !== undefined && !t.incognito && webUrl(url)
      ? [{ tabId: t.id, url, title: t.title || url, windowId, pinned: t.pinned }] : []
  })
  const source = eligible.find(t => t.tabId === (moveId ?? tabs?.find(t => t.active)?.id))
  workspaces.sort((a, b) => Number(a.archivedAt !== null) - Number(b.archivedAt !== null) ||
    Number(b === current) - Number(a === current) ||
    Number(!!b.favorite) - Number(!!a.favorite) || (settings.sortBy === 'name'
      ? a.name.localeCompare(b.name, undefined, { numeric: true }) : b.updatedAt - a.updatedAt))
  const relinkable = new Set(workspaces.filter(w => !current && !bindings.has(w.id) && w.archivedAt === null && sameLayout(w.tabs, eligible)).map(w => w.id))
  return { workspaces, settings, bindings, current, windowId, source, count: eligible.length, relinkable,
    lastDeleted: deleted.lastDeleted as Workspace | undefined }
}

function formatTime(ms: number) {
  try {
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(ms)
  } catch {
    return new Date(ms).toLocaleString()
  }
}

export function WorkspaceShell({ surface }: { surface: Surface }) {
  const [state, setState] = useState<Awaited<ReturnType<typeof readState>>>()
  const [screen, setScreen] = useState<Screen>(() => {
    if (surface === 'options') return { page: 'options' }
    if (location.hash === '#create') return { page: 'create' }
    if (location.hash.startsWith('#move-')) return { page: 'move' }
    return { page: 'list' }
  })
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<{ text: string; undo?: WorkspaceId }>()
  const [busy, setBusy] = useState(false)
  const [closeAfterSave, setCloseAfterSave] = useState(true)
  const [linkTitle, setLinkTitle] = useState('')
  const [linkUrl, setLinkUrl] = useState('')
  const [dragLinkUid, setDragLinkUid] = useState<BookmarkUid>()
  const revision = useRef(0)
  const surfaceWindow = useRef<number>()
  const launchedId = useRef(location.hash.startsWith('#move-') ? Number(location.hash.slice(6)) : undefined)
  const selected = 'id' in screen ? state?.workspaces.find(item => item.id === screen.id) : undefined
  const page = 'id' in screen && !selected ? 'list' : screen.page
  const moving = screen.page === 'move' ? screen.src ?? state?.source : undefined
  const destinations = state?.workspaces.filter(w =>
    w.archivedAt === null && state.bindings.get(w.id)?.windowId !== moving?.windowId) ?? []
  const refresh = useCallback(async () => {
    const request = ++revision.current
    try {
      const next = await readState(launchedId.current)
      if (request === revision.current) {
        surfaceWindow.current = next.windowId
        setState(next)
      }
    } catch (err) {
      if (request === revision.current) setError((err as Error).message)
    }
  }, [])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    function changed() { clearTimeout(timer); timer = setTimeout(refresh, 60) }
    // Other windows update via storage. Avoid rereading the entire library on
    // unrelated page loads while a side panel is left open.
    function local({ windowId }: { windowId: number }) {
      if (surfaceWindow.current === windowId && surface !== 'options') changed()
    }
    function removed(_: number, info: chrome.tabs.OnRemovedInfo) { local(info) }
    chrome.storage.onChanged.addListener(changed)
    chrome.tabs.onActivated.addListener(local)
    chrome.tabs.onRemoved.addListener(removed)
    chrome.tabs.onCreated.addListener(local)
    function updated(_: number, change: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) {
      if ('url' in change || 'title' in change || 'pinned' in change) local(tab)
    }
    chrome.tabs.onUpdated.addListener(updated)
    send({ type: 'recover' }).catch(e => setError(e.message)).finally(refresh)
    return () => {
      clearTimeout(timer)
      chrome.storage.onChanged.removeListener(changed)
      chrome.tabs.onActivated.removeListener(local)
      chrome.tabs.onRemoved.removeListener(removed)
      chrome.tabs.onCreated.removeListener(local)
      chrome.tabs.onUpdated.removeListener(updated)
    }
  }, [refresh, surface])

  useEffect(() => {
    const theme = state?.settings.theme ?? 'system'
    const system = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => document.documentElement.classList.toggle(
      'dark', theme === 'dark' || (theme === 'system' && system.matches),
    )
    apply()
    system.addEventListener('change', apply)
    return () => system.removeEventListener('change', apply)
  }, [state?.settings.theme])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(undefined), notice.undo ? 8000 : 3000)
    return () => clearTimeout(timer)
  }, [notice])

  function navigate(to: Screen) {
    setError('')
    setNotice(undefined)
    setLinkTitle('')
    setLinkUrl('')
    setScreen(to)
    if (to.page === 'list') { setQuery(''); launchedId.current = undefined }
  }
  const home = () => navigate({ page: 'list' })

  const run = useCallback(async (action: WorkspaceAction) => {
    if (busy) return false
    setBusy(true)
    setError('')
    try {
      const message = await send(action)
      await refresh()
      const stay = ['settings', 'import', 'favorite', 'pin', 'undo', 'closeTab', 'reorderTab',
        'dedupe', 'snapshot', 'restoreSnapshot', 'deleteSnapshot', 'addBookmark', 'removeBookmark', 'reorderBookmark']
      if (!stay.includes(action.type)) home()
      if (action.type === 'delete') setNotice({ text: 'Workspace deleted', undo: action.id })
      else if (message) setNotice({ text: message })
      if (surface === 'popup' && (action.type === 'open' || action.type === 'openTabUrl' ||
        action.type === 'move' || action.type === 'separate' || action.type === 'switchPrevious') &&
        !await chrome.tabs.getCurrent()) {
        window.close()
      }
      return true
    } catch (err) {
      setError((err as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }, [busy, refresh, surface])

  useEffect(() => {
    function keyboard(e: KeyboardEvent) {
      if (e.isComposing) return
      if (page === 'list' && e.altKey && !e.ctrlKey && !e.metaKey && /^[1-9]$/.test(e.key) && state) {
        const activeList = state.workspaces.filter(w => w.archivedAt === null)
        const target = activeList[Number(e.key) - 1]
        if (target) { e.preventDefault(); void run({ type: 'open', id: target.id }) }
        return
      }
      if (e.altKey || e.metaKey || e.ctrlKey) return
      const input = document.querySelector<HTMLInputElement>('.search input')
      if (e.key === 'Escape' && ((input && query) || (page !== 'list' && surface !== 'options'))) {
        e.preventDefault()
        if (input && query) { setQuery(''); input.focus() } else home()
      }
      if (!input || page !== 'list') return
      if (e.key === '/' && e.target !== input) { e.preventDefault(); input.focus(); input.select() }
      const results = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-result]'))
      if (e.key === 'Enter' && e.target === input && query.trim()) results[0]?.click()
      if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
      e.preventDefault()
      const index = results.indexOf(document.activeElement as HTMLButtonElement)
      if (index === 0 && e.key === 'ArrowUp') { input.focus(); return }
      const next = e.key === 'ArrowDown' ? index + 1 : index < 0 ? results.length - 1 : index - 1
      const target = results[next] ?? input
      target.focus()
    }
    document.addEventListener('keydown', keyboard)
    return () => document.removeEventListener('keydown', keyboard)
  }, [page, query, run, state, surface])

  async function copyTabs(workspace: Workspace, format: 'urls' | 'markdown') {
    if (!workspace.tabs.length) { setError('This workspace has no saved tabs to copy.'); return }
    try {
      await navigator.clipboard.writeText(formatTabsText(workspace, format))
      setError('')
      setNotice({ text: `Copied ${tabCount(workspace.tabs.length)} as ${format === 'urls' ? 'URLs' : 'Markdown'}.` })
    } catch {
      setError('Could not access the clipboard.')
    }
  }

  const selectedLinks = selected ? flatBookmarks(selected.bookmarks) : []
  const selectedDupes = selected ? duplicateTabs(selected.tabs, selected.activeTabUid).length : 0

  return (
    <main className={surface} aria-busy={busy}>
      <header>
        <img src="/icons/48.png" width="26" height="26" alt="" />
        <h1>Workspaces</h1>
        {page === 'list' && state && <>
          <button className="icon-button with-text" onClick={() => navigate({ page: 'options' })}>
            <Settings2 size={16} /> Options
          </button>
          {surface === 'popup' && !!chrome.sidePanel?.open && (
            <IconButton label="Open side panel" onClick={() => {
              chrome.sidePanel.open({ windowId: state.windowId }).catch((err: Error) => setError(err.message))
            }}><PanelRightOpen size={17} /></IconButton>
          )}
        </>}
      </header>
      {error && <p role="alert">{error}</p>}
      {!state && !error && <p className="loading" role="status">Loading workspaces…</p>}
      {notice && <div className="toast" role="status"><Check size={15} /><span className="grow">{notice.text}</span>
        {notice.undo && <button onClick={() => run({ type: 'undo', id: notice.undo! })}>Undo</button>}
        <IconButton label="Dismiss" onClick={() => setNotice(undefined)}><X size={14} /></IconButton></div>}
      {state && <fieldset disabled={busy} className="content" key={page}>
        {page !== 'list' && <div className="page-title">
          {surface !== 'options' && <IconButton label="Back to workspaces" onClick={home}><ArrowLeft size={18} /></IconButton>}
          <h2>{titles[page]}</h2>
          {page === 'edit' && selected && <IconButton active={!!selected.favorite}
            label={selected.favorite ? 'Remove from favorites' : 'Add to favorites'}
            onClick={() => run({ type: 'favorite', id: selected.id })}>
            <Star size={17} fill={selected.favorite ? 'currentColor' : 'none'} /></IconButton>}
        </div>}
        {page === 'list' && <>
          {!!state.workspaces.length && <div className="search"><Search size={16} />
            <input aria-label="Search workspaces and tabs" placeholder="Search workspaces and tabs"
              autoFocus={surface === 'popup'} value={query} onChange={e => setQuery(e.target.value)} />
            {query ? <IconButton label="Clear search" onClick={() => setQuery('')}><X size={14} /></IconButton> : <kbd>/</kbd>}
          </div>}
          <div className="list-body">
            {state.workspaces.length === 0 ? <EmptyList count={state.count} /> :
              <WorkspaceList items={state.workspaces} current={state.current} bindings={state.bindings}
                windowId={state.windowId} search={query} panel={surface === 'panel'} action={run}
                edit={item => navigate({ page: 'edit', id: item.id })}
                move={src => navigate({ page: 'move', src })}
                sleep={item => navigate({ page: 'sleep', id: item.id })} />}
          </div>
          <footer>
            <button className="primary grow" onClick={() => navigate({ page: 'create' })}>
              <Plus size={17} /> Create workspace
            </button>
            {!!state.source && state.workspaces.some(w => w.archivedAt === null) &&
              <IconButton label="Move current tab" onClick={() => state.source && navigate({ page: 'move', src: state.source })}>
                <FolderInput size={18} /></IconButton>}
          </footer>
        </>}
        {(page === 'create' || page === 'edit' || page === 'separate') && <div className="inner">
          <WorkspaceForm key={selected?.id ?? 'new'} workspace={selected} count={state.count}
            windowId={state.windowId} current={state.current} defaultMode={state.settings.windowMode}
            src={screen.page === 'separate' ? screen.src : undefined} submit={run} cancel={home} />
          {selected && <>
            <div className="tool-strip">
              <button type="button" className="tool-chip" disabled={!selected.tabs.length}
                onClick={() => void copyTabs(selected, 'urls')}><Copy size={13} />Copy URLs</button>
              <button type="button" className="tool-chip" disabled={!selected.tabs.length}
                onClick={() => void copyTabs(selected, 'markdown')}><Copy size={13} />Markdown</button>
              <button type="button" className="tool-chip" disabled={!selected.tabs.length}
                onClick={() => run({ type: 'snapshot', id: selected.id })}><History size={13} />Snapshot</button>
              {selectedDupes > 0 && <button type="button" className="tool-chip"
                onClick={() => run({ type: 'dedupe', id: selected.id })}>
                <Trash2 size={13} />Dedupe ({selectedDupes})</button>}
            </div>
            <section className="detail-section">
              <div className="detail-head">
                <h3><Bookmark size={14} /> Saved links</h3>
                {state.source && !selectedLinks.some(b => b.url === state.source!.url) &&
                  <button type="button" className="text-button"
                    onClick={() => run({ type: 'addBookmark', id: selected.id, title: state.source!.title, url: state.source!.url })}>
                    <BookmarkPlus size={13} /> Add current tab</button>}
              </div>
              <form className="link-form" onSubmit={e => {
                e.preventDefault()
                if (!linkUrl.trim()) return
                void run({ type: 'addBookmark', id: selected.id, title: linkTitle, url: linkUrl.trim() })
                  .then(ok => { if (ok) { setLinkTitle(''); setLinkUrl('') } })
              }}>
                <input type="text" aria-label="Link title" placeholder="Title (optional)"
                  maxLength={120} value={linkTitle} onChange={e => setLinkTitle(e.target.value)} />
                <input type="url" aria-label="Link URL" placeholder="https://…"
                  required value={linkUrl} onChange={e => setLinkUrl(e.target.value)} />
                <button type="submit" className="secondary" disabled={!linkUrl.trim()}>Add</button>
              </form>
              {selectedLinks.length > 0 && <ul className="mini-list">
                {selectedLinks.map(link => <li key={link.uid} className="mini-row" draggable
                  onDragStart={() => setDragLinkUid(link.uid)}
                  onDragOver={e => { if (dragLinkUid && dragLinkUid !== link.uid) e.preventDefault() }}
                  onDrop={e => {
                    e.preventDefault()
                    if (dragLinkUid && dragLinkUid !== link.uid) {
                      void run({ type: 'reorderBookmark', id: selected.id, uid: dragLinkUid, targetUid: link.uid })
                    }
                    setDragLinkUid(undefined)
                  }}
                  onDragEnd={() => setDragLinkUid(undefined)}>
                  <button type="button" className="tab-main" title={link.url}
                    onClick={() => run({ type: 'openTabUrl', url: link.url, windowId: state.windowId })}>
                    <Favicon url={link.url} />
                    <span className="grow"><span className="clip">{link.title}</span></span>
                    <ExternalLink size={12} className="muted" />
                  </button>
                  <IconButton label={`Remove link ${link.title}`}
                    onClick={() => run({ type: 'removeBookmark', id: selected.id, uid: link.uid })}>
                    <X size={14} /></IconButton>
                </li>)}
              </ul>}
            </section>
            {selected.snapshots.length > 0 && <section className="detail-section">
              <div className="detail-head"><h3><History size={14} /> Snapshots ({selected.snapshots.length})</h3></div>
              <ul className="mini-list">
                {selected.snapshots.map(snap => <li key={snap.capturedAt} className="mini-row snapshot-row">
                  <div className="grow">
                    <strong>{tabCount(snap.tabs.length)}</strong>
                    <small>{formatTime(snap.capturedAt)}</small>
                  </div>
                  <IconButton label={`Restore snapshot from ${formatTime(snap.capturedAt)}`}
                    onClick={() => run({ type: 'restoreSnapshot', id: selected.id, capturedAt: snap.capturedAt })}>
                    <RotateCcw size={14} /></IconButton>
                  <IconButton label={`Delete snapshot from ${formatTime(snap.capturedAt)}`}
                    onClick={() => run({ type: 'deleteSnapshot', id: selected.id, capturedAt: snap.capturedAt })}>
                    <Trash2 size={14} /></IconButton>
                </li>)}
              </ul>
            </section>}
            <div className="management">
              {state.relinkable.has(selected.id) &&
                <button className="text-button" title="Resume automatic saving for this matching window"
                  onClick={() => run({ type: 'relink', id: selected.id, windowId: state.windowId })}>
                  <Link2 size={15} /> Link this window
                </button>}
              {state.bindings.has(selected.id) &&
                <button className="text-button" title="Stop saving changes and leave the window open"
                  onClick={() => run({ type: 'unlink', id: selected.id })}>
                  <Link2Off size={15} /> Unlink window
                </button>}
              {selected.archivedAt === null
                ? <button className="text-button" title="Hide this workspace without deleting its tabs"
                    onClick={() => run({ type: 'archive', id: selected.id })}>
                    <Archive size={15} /> Archive
                  </button>
                : <button className="text-button" onClick={() => run({ type: 'unarchive', id: selected.id })}>
                    <ArchiveRestore size={15} /> Unarchive
                  </button>}
              <button className="text-button danger" onClick={() => navigate({ page: 'delete', id: selected.id })}>
                <Trash2 size={15} /> Delete workspace
              </button>
            </div>
          </>}
        </div>}
        {page === 'delete' && selected && <div className="inner stack">
          <p>Delete <strong>{selected.name}</strong> and its saved tabs? Open tabs will stay open.
            You can undo the last deletion during this browser session.</p>
          <div className="actions">
            <button className="secondary" onClick={() => navigate({ page: 'edit', id: selected.id })}>Cancel</button>
            <button className="primary destructive grow" onClick={() => run({ type: 'delete', id: selected.id })}>
              Delete workspace
            </button>
          </div>
        </div>}
        {page === 'sleep' && selected && <div className="inner stack">
          <p>Put idle tabs in <strong>{selected.name}</strong> to sleep? Active, pinned and audible tabs stay awake.</p>
          <p>Sleeping tabs reload when selected. Save any unfinished work first.</p>
          <div className="actions"><button className="secondary" onClick={home}>Cancel</button>
            <button className="primary grow" onClick={() => run({ type: 'sleep', id: selected.id })}><Moon size={15} />Sleep tabs</button></div>
        </div>}
        {page === 'move' && <div className="inner">
          {!moving ? <p>Select a normal web tab to move it.</p> : <>
            <strong className="clip" title={moving.url}>{moving.title}</strong>
            <button className="secondary new-destination" onClick={() => navigate({ page: 'separate', src: moving })}>
              <Plus size={16} />New workspace</button>
            {destinations.length > 0 && <>
              <small>Moving opens the destination window. The tab leaves its current group.</small>
              {destinations.some(item => !state.bindings.has(item.id)) && <label className="check-row">
                <input type="checkbox" checked={closeAfterSave} onChange={e => setCloseAfterSave(e.target.checked)} />
                <span>Close tab when saving to a closed workspace</span>
              </label>}
              <ul className="destinations">
                {destinations.map(item => {
                  const isOpen = state.bindings.has(item.id)
                  return <li key={item.id} className="dest-item">
                    <button className="row-main" onClick={() => run({ type: 'move', id: item.id, ...moving })}>
                      <Mark item={item} /><span className="grow"><span className="clip">{item.name}</span>
                        <small>{tabCount(item.tabs.length)} · {isOpen ? 'Open' : 'Saved'}</small></span>
                      <ArrowRight size={16} /></button>
                    {!isOpen && <IconButton label={`Save to ${item.name} without opening`}
                      onClick={() => run({ type: 'moveSaved', id: item.id, closeSource: closeAfterSave, ...moving })}>
                      <BookmarkPlus size={16} /></IconButton>}
                  </li>
                })}
              </ul>
            </>}
          </>}
        </div>}
        {page === 'options' && <div className="inner">
          <Options settings={state.settings} action={run} full={surface === 'options'}
            lastDeleted={state.lastDeleted} workspaces={state.workspaces} />
        </div>}
      </fieldset>}
    </main>
  )
}
