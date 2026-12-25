// In-memory Chrome APIs for reproducible offline tests. Never bundled in dist.
export function installBrowser() {
  function event() {
    const handlers = new Set()
    return {
      addListener: f => handlers.add(f), removeListener: f => handlers.delete(f),
      emit: (...args) => { for (const f of handlers) f(...args) },
      first: (...args) => [...handlers][0]?.(...args),
    }
  }
  const changed = event()
  function storage(area) {
    const data = {}
    return {
      get: async key => structuredClone(key === null ? data : { [key]: data[key] }),
      set: async values => { Object.assign(data, structuredClone(values)); changed.emit({}, area) },
      remove: async key => { delete data[key]; changed.emit({}, area) },
      clear: async () => { for (const k of Object.keys(data)) delete data[k] },
    }
  }
  const noop = async () => {}
  let serial = 10
  const windows = new Map(), groups = new Map(), badges = new Map()
  const find = id => {
    const tab = [...windows.values()].flatMap(w => w.tabs).find(t => t.id === id)
    if (!tab) throw Error('No such tab')
    return tab
  }
  function makeWindow(id, tabs) {
    const win = { id, type: 'normal', incognito: false, state: 'normal', tabs: [] }
    windows.set(id,win)
    for (const t of tabs) add(id, t)
    return win
  }
  function add(windowId, data) {
    const tabs = windows.get(windowId).tabs
    const tab = { id: ++serial, windowId, url: 'chrome://newtab/', groupId: -1, pinned: false,
      active: !tabs.length, title: data.url, index: tabs.length, status: 'complete',
      autoDiscardable: true, audible: false, discarded: false, ...data }
    tabs.push(tab)
    if (tab.active) for (const t of tabs) t.active = tab === t
    return tab
  }
  makeWindow(1, [
    { url: 'https://learn.test/transfer', title: 'Heat transfer notes', pinned: true },
    { url: 'https://courses.test/fluids', title: 'Fluid mechanics', groupId: 9, active: true },
    { url: 'https://lab.test/flow', title: 'Flow simulation', groupId: 9 },
    { url: 'https://media.test/music', title: 'Focus playlist', audible: true },
    { url: 'chrome://extensions' }, {url:'file:///private.txt'}, {url:'https://me:password@example.test/'},
  ])
  groups.set(9, { id: 9, windowId: 1, title: 'Semester 5', color: 'green', collapsed: false })
  const alarms = new Map()
  const api = {
    storage: { local: storage('local'), session: storage('session'), sync: storage('sync'), onChanged: changed },
    alarms: {
      onAlarm: event(),
      create: async (name, info) => { alarms.set(name, { name, ...info }) },
      clear: async name => alarms.delete(name),
      get: async name => alarms.get(name),
    },
    runtime: {
      id: 'mock', getURL: path => 'https://extension.test/' + path.replace(/^\//,''),
      getManifest: () => ({ action: { default_popup: 'src/popup/index.html' } }),
      onMessage: event(), onInstalled: event(), onStartup: event(),
      sendMessage: message => new Promise((resolve, reject) => {
        const accepted = api.runtime.onMessage.first(message, { id: 'mock', url: api.runtime.getURL('test') }, resolve)
        if (!accepted) reject(Error('Message rejected'))
      }),
      getContexts: async () => api.sidePanel.visible ? [{}] : [], ContextType: { SIDE_PANEL: 'SIDE_PANEL' },
      openOptionsPage: noop,
    },
    windows: {
      WINDOW_ID_NONE: -1,
      onRemoved: event(), onFocusChanged: event(),
      getAll: async () => structuredClone([...windows.values()]),
      getCurrent: async () => structuredClone(windows.get(1)), get: async id => structuredClone(windows.get(id)),
      create: async ({ url, tabId }) => {
        if (tabId === undefined) return structuredClone(makeWindow(++serial, url ? url.map(url => ({ url })) : [{}]))
        const w = makeWindow(++serial, [])
        await api.tabs.move(tabId, {windowId:w.id,index:-1})
        await api.tabs.update(tabId, {active:true})
        return structuredClone(w)
      },
      update: async (id, props) => Object.assign(windows.get(id), props),
      remove: async id => { windows.delete(id); api.windows.onRemoved.emit(id) },
    },
    tabs: {
      onCreated: event(), onUpdated: event(), onActivated: event(), onMoved: event(),
      onRemoved: event(), onAttached: event(), onDetached: event(), onReplaced: event(),
      query: async ({windowId}) => structuredClone(windows.get(windowId)?.tabs ?? []),
      get: async id => structuredClone(find(id)), getCurrent: async () => ({id:0}),
      create: async ({windowId, ...data}) => {
        const t = add(windowId, data); api.tabs.onCreated.emit(t); return t
      },
      update: async (id, props) => {
        const t = find(id)
        const tabs = windows.get(t.windowId).tabs
        if (props.active) for (const other of tabs) other.active = false
        if (props.pinned) t.groupId = -1
        Object.assign(t, props)
        tabs.sort((a, b) => Number(b.pinned) - Number(a.pinned))
        api.tabs.onUpdated.emit(id, props, t)
        return t
      },
      move: async (id, {windowId, index}) => {
        const t = find(id)
        const old = windows.get(t.windowId)
        const dest = windowId === undefined ? old : windows.get(windowId)
        old.tabs = old.tabs.filter(x => x !== t)
        Object.assign(t, { windowId: dest.id, ...(dest !== old ? { groupId: -1 } : {}) })
        dest.tabs.splice(index === -1 ? dest.tabs.length : index, 0, t)
        if (dest !== old) {
          api.tabs.onDetached.emit(id, {oldWindowId: old.id})
          api.tabs.onAttached.emit(id, {newWindowId: dest.id})
        } else {
          api.tabs.onMoved.emit(id, {windowId: dest.id})
        }
        return t
      },
      remove: async ids => {
        for (const id of Array.isArray(ids) ? ids : [ids]) {
          const t = find(id)
          const win = windows.get(t.windowId)
          win.tabs = win.tabs.filter(x => x !== t)
          const isWindowClosing = !win.tabs.length
          api.tabs.onRemoved.emit(id, { windowId: win.id, isWindowClosing })
          if (isWindowClosing) {
            windows.delete(win.id)
            api.windows.onRemoved.emit(win.id)
          }
        }
      },
      group: async ({tabIds,createProperties}) => {
        const id = ++serial
        groups.set(id,{id, ...createProperties})
        for (const n of tabIds) find(n).groupId = id
        return id
      },
      discard: async id => {
        const t = find(id)
        const win = windows.get(t.windowId)
        const next = { ...t, id: ++serial, discarded: true }
        win.tabs = win.tabs.map(x => x === t ? next : x)
        api.tabs.onReplaced.emit(next.id, id)
        return structuredClone(next)
      },
    },
    tabGroups: {
      query: async ({windowId}) => [...groups.values()].filter(g => g.windowId === windowId),
      update: async (id, changes) => Object.assign(groups.get(id), changes), onUpdated: event(),
    },
    action: { setTitle: noop, setBadgeBackgroundColor: noop, setBadgeText: async ({tabId, text}) => badges.set(tabId,text),
      setPopup: noop, openPopup: noop },
    sidePanel: { visible: false, open: async () => { api.sidePanel.visible = true }, close: async () => { api.sidePanel.visible = false } },
    commands: {onCommand: event()}, contextMenus: {onClicked: event(), removeAll: noop, create: noop},
  }
  if (!globalThis.chrome) globalThis.chrome = {}
  Object.assign(globalThis.chrome, api)
  return { api, windows, groups, badges, alarms, makeWindow }
}
