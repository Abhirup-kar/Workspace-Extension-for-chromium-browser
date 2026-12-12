import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowUpRight, Ellipsis, Folder, Link2Off, PanelRightOpen, Plus, Settings, Trash2,
} from 'lucide-react'
import type { Workspace, WorkspaceId } from '../shared/types'
import {
  readBindings, readSettings, readWorkspaces, type ActionResult, type WorkspaceAction,
} from '../shared/workspaces'
import { Options } from './Options'
import { WorkspaceForm } from './WorkspaceForm'
import './styles.css'

type Surface = 'popup' | 'panel' | 'options'
type Screen = { page: 'list' | 'create' | 'options' } | { page: 'edit' | 'delete'; id: WorkspaceId }

async function readState(surface: Surface) {
  const [settings, workspaces, bindings, { id: windowId }] = await Promise.all([
    readSettings(), surface === 'options' ? [] : readWorkspaces(),
    surface === 'options' ? [] : readBindings(), chrome.windows.getCurrent(),
  ])
  if (windowId === undefined) throw new Error('Chrome could not identify this window.')
  const windows = new Map(bindings.map((binding) => [binding.workspaceId, binding.windowId]))
  const current = workspaces.find((item) => windows.get(item.id) === windowId)
  workspaces.sort((a, b) => settings.sortBy === 'name'
    ? a.name.localeCompare(b.name, undefined, { numeric: true }) : b.updatedAt - a.updatedAt)
  return { workspaces, settings, windows, current, windowId }
}

function EmptyList() {
  return (
    <div className="empty">
      <div className="illustration" aria-hidden="true">
        <div className="mini-window"><i /><i /><i /><span /><span /></div>
      </div>
      <h2>Create your first workspace</h2>
      <p>Keep related tabs together and reopen them in one click.</p>
    </div>
  )
}

function WorkspaceRow({ item, status, open, edit }: {
  item: Workspace
  status: 'current' | 'linked' | 'closed'
  open: () => void
  edit: () => void
}) {
  const count = item.tabs.length
  return (
    <li className="workspace-row">
      <button className="row-main" onClick={open}
        aria-label={`${status === 'closed' ? 'Open' : 'Focus'} ${item.name}`}>
        <span className="folder" style={{ color: item.color }}><Folder size={19} fill="currentColor" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold" title={item.name}>{item.name}</span>
          <small>{count} {count === 1 ? 'tab' : 'tabs'}
            {status !== 'closed' && <span className="linked">{status === 'current' ? 'This window' : 'Open'}</span>}
          </small>
        </span>
        {status !== 'current' && <ArrowUpRight className="open-icon" size={16} />}
      </button>
      <button className="icon-button" aria-label={`Manage ${item.name}`} title="Workspace options" onClick={edit}>
        <Ellipsis size={19} />
      </button>
    </li>
  )
}

export function WorkspaceShell({ surface }: { surface: Surface }) {
  const [state, setState] = useState<Awaited<ReturnType<typeof readState>>>()
  const [screen, setScreen] = useState<Screen>(() => {
    if (surface === 'options') return { page: 'options' }
    if (surface === 'popup' && location.hash === '#create') return { page: 'create' }
    return { page: 'list' }
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const revision = useRef(0)

  const refresh = useCallback(async () => {
    const request = ++revision.current
    try {
      const next = await readState(surface)
      if (request === revision.current) setState(next)
    } catch (err) {
      if (request === revision.current) setError((err as Error).message)
    }
  }, [surface])

  useEffect(() => {
    function onChanged(_: unknown, area: string) {
      if (surface !== 'options' || area === 'sync') void refresh()
    }
    chrome.storage.onChanged.addListener(onChanged)
    void refresh()
    return () => chrome.storage.onChanged.removeListener(onChanged)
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

  function navigate(to: Screen) {
    setError('')
    setScreen(to)
  }
  const home = () => navigate({ page: 'list' })
  async function run(action: WorkspaceAction) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result: ActionResult = await chrome.runtime.sendMessage(action)
      if (!result.ok) throw new Error(result.message)
      await refresh()
      if (action.type !== 'settings') home()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const selected = 'id' in screen ? state?.workspaces.find((item) => item.id === screen.id) : undefined
  const page = 'id' in screen && !selected ? 'list' : screen.page
  const titles = { list: '', create: 'Create workspace', edit: 'Edit workspace', delete: 'Delete workspace?', options: 'Options' }

  return (
    <main className={surface}>
      <header>
        <img src="/icons/48.png" width="25" height="25" alt="" />
        <h1>Workspaces</h1>
        {page === 'list' && state && <>
          <button className="icon-button with-text" onClick={() => navigate({ page: 'options' })}>
            <Settings size={16} /> Options
          </button>
          {surface === 'popup' && (
            <button className="icon-button" title="Open side panel" aria-label="Open side panel" onClick={() => {
              chrome.sidePanel.open({ windowId: state.windowId }).catch((err: Error) => setError(err.message))
            }}>
              <PanelRightOpen size={17} />
            </button>
          )}
        </>}
      </header>

      <fieldset className="content" disabled={busy}>
        {page !== 'list' && (
          <div className="page-title">
            {surface !== 'options' && <button className="icon-button" aria-label="Back to workspaces" onClick={home}>
              <ArrowLeft size={18} />
            </button>}
            <h2>{titles[page]}</h2>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {!state && !error && <p role="status">Loading workspaces…</p>}
        {page === 'list' && state && <>
          {state.workspaces.length === 0 ? <EmptyList /> : (
            <ul className="workspaces">
              {state.workspaces.map((item) => (
                <WorkspaceRow key={item.id} item={item}
                  status={item === state.current ? 'current' : state.windows.has(item.id) ? 'linked' : 'closed'}
                  open={() => run({ type: 'open', id: item.id })}
                  edit={() => navigate({ page: 'edit', id: item.id })} />
              ))}
            </ul>
          )}
          <button className="primary w-full" onClick={() => navigate({ page: 'create' })}>
            <Plus size={17} /> Create workspace
          </button>
          {state.current && <small className="mt-3 text-center">Web tabs in this window save automatically.</small>}
        </>}
        {state && (page === 'create' || page === 'edit') && <>
          <WorkspaceForm key={selected?.id ?? 'new'} workspace={selected}
            windowId={state.windowId} current={state.current} defaultMode={state.settings.windowMode}
            submit={run} cancel={home} />
          {selected && (
            <div className="management">
              {state.windows.has(selected.id) &&
                <button className="text-button" title="Stop saving changes and leave the window open"
                  onClick={() => run({ type: 'unlink', id: selected.id })}>
                  <Link2Off size={15} /> Unlink window
                </button>}
              <button className="text-button danger" onClick={() => navigate({ page: 'delete', id: selected.id })}>
                <Trash2 size={15} /> Delete workspace
              </button>
            </div>
          )}
        </>}
        {page === 'delete' && selected && <>
          <p>Delete <strong>{selected.name}</strong> and its saved tabs? This can’t be undone. Open tabs will stay open.</p>
          <div className="actions mt-5">
            <button className="secondary" onClick={() => navigate({ page: 'edit', id: selected.id })}>Cancel</button>
            <button className="primary destructive flex-1" onClick={() => run({ type: 'delete', id: selected.id })}>
              Delete workspace
            </button>
          </div>
        </>}
        {state && page === 'options' &&
          <Options settings={state.settings} save={(preferences) => run({ type: 'settings', preferences })} />}
      </fieldset>
    </main>
  )
}
