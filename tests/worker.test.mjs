import assert from 'node:assert/strict'
import { test } from 'node:test'
import { installBrowser } from './browser-double.mjs'
import { setTimeout as delay } from 'node:timers/promises'

const { api, windows, groups, badges, alarms, makeWindow } = installBrowser()
await import('../dist/service-worker-loader.js')
const send = api.runtime.sendMessage
const ok = async a => {
  const result = await send(a)
  assert.equal(result.ok, true, result.message)
  return result.notice
}
const create = (name, windowId = 1) => ({type:'create', name, windowId, mode:'current', icon:'book', color:'#0D9488'})
async function records() { return Object.values(await chrome.storage.local.get(null)) }
async function bindings() { return Object.values(await chrome.storage.session.get(null)).filter(x => x.windowId) }
async function workspace(id) { return (await records()).find(r => r.workspace.id === id)?.workspace }

let first, second
test('rejects foreign senders and invalid colors', async () => {
  assert.equal(api.runtime.onMessage.first({}, {id:'mock',url:'https://injected.test'},()=>{}),undefined)
  assert.equal((await send({...create('New'),color:'bad'})).ok,false)
  assert.equal((await send(create('   '))).ok,false)
})
test('serializes two simultaneous creates and saves only web tabs', async () => {
  const results = await Promise.all([send(create('Study')),send(create('Study'))])
  assert.deepEqual(results.map(x => x.ok),[true,false])
  const [row] = await records()
  first = row.workspace.id
  assert.equal(row.workspace.tabs.length,4)
  assert.equal(row.workspace.tabGroups[0].title,'Semester 5')
  assert.equal(row.workspace.tabs[1].uid,row.workspace.activeTabUid)
  assert.equal(badges.get(11),'ST')
  assert.doesNotMatch(JSON.stringify(row), /private.txt|password|chrome:\/\//)
  assert.equal((await send(create('Other'))).ok,false)
})
test('recovers unique restored layouts and refuses ambiguous, altered or unlinked windows', async () => {
  await api.storage.session.clear()
  const original = windows.get(1)
  const copy = makeWindow(2,original.tabs.map(({url,pinned})=>({url,pinned})))
  await ok({type:'recover'})
  assert.equal((await bindings()).length,0)
  windows.delete(1)
  copy.tabs[0].pinned=false
  await ok({type:'recover'})
  assert.equal((await bindings()).length,0)
  copy.tabs[0].pinned=true
  await ok({type:'recover'})
  assert.equal((await bindings())[0].windowId,2)
  windows.delete(2)
  windows.set(1,original)
  await ok({type:'recover'})
  assert.equal((await bindings())[0].windowId,1)
  await ok({type:'unlink',id:first})
  await ok({type:'recover'})
  assert.equal((await bindings()).length,0)
  assert.equal(badges.get(11),'')
})
test('concurrent open requests restore once with pins, tab focus and group metadata', async () => {
  const original = await workspace(first)
  await Promise.all([ok({type:'open',id:first}),ok({type:'open',id:first,uid:original.tabs[2].uid})])
  assert.equal(windows.size,2)
  const win = windows.get((await bindings())[0].windowId)
  assert.equal(win.tabs[0].pinned,true)
  assert.equal(win.tabs[2].active,true)
  assert.equal(groups.get(win.tabs[1].groupId).title,'Semester 5')
  assert.equal(groups.get(win.tabs[1].groupId).color,'green')
  await api.windows.remove(win.id)
  await ok({type:'recover'})
  assert.equal((await workspace(first)).tabs.length,4)
  assert.equal((await bindings()).length,0)
})
test('sleep skips pinned, active, audible, internal, and credential-bearing pages', async () => {
  await ok(create('Personal'))
  second = (await records())[1].workspace.id
  assert.equal(await ok({type:'sleep', id:second}),'Put 1 tab to sleep.')
  assert.deepEqual(windows.get(1).tabs.filter(x=>x.discarded).map(t=>t.url),['https://lab.test/flow'])
  const uid = (await workspace(second)).tabs[0].uid
  await ok({type:'pin',id:second,uid})
  assert.equal((await workspace(second)).tabs[0].pinned,false)
})
test('move rejects stale selections and transfers the live tab without closing other tabs', async () => {
  const tab = windows.get(1).tabs[1]
  const action = {type:'move', windowId:1, id:first, tabId:tab.id, url:tab.url}
  assert.equal((await send({...action,url:'https://wrong.test'})).ok,false)
  await ok(action)
  assert.equal((await workspace(second)).tabs.length,3)
  assert.equal((await workspace(first)).tabs.length,5)
  assert.equal(windows.get(1).tabs.length,6)
  assert.equal(tab.active,true)
  assert.notEqual(tab.windowId,1)
  assert.equal((await send(action)).ok,false)
})
test('autosave, edit, favorite, delete and undo preserve live pages', async () => {
  await api.tabs.create({windowId:1,url:'https://test.test/new'})
  await delay(180)
  assert.equal((await workspace(second)).tabs.length,4)
  await ok({type:'edit',id:second,name:'Office',color:'#2563EB',icon:'home'})
  await ok({type:'favorite',id:second})
  assert.equal(badges.get(11),'OF')
  await ok({type:'delete',id:second})
  assert.equal(await workspace(second),undefined)
  assert.equal(windows.get(1).tabs.length,7)
  await ok({type:'undo',id:second})
  assert.equal((await workspace(second)).favorite,true)
  assert.equal((await send({type:'undo',id:second})).ok,false)
})
test('backup rejects unsafe URLs, bad groups and partial imports, and assigns fresh IDs', async () => {
  const row = { name:'Office', color:'#2563EB', favorite:false, icon:'book',active:0, groups:[],
    tabs:[{url:'https://work.test',title:'Example',pinned:false,group:-1}] }
  const add = r => ({type:'import',data:{format:'workspaces-v1',workspaces:[row,r]}})
  for (const url of ['javascript:alert(1)','data:text/html,','https://x:y@a.test/','file:///x','chrome://settings/']) {
    assert.equal((await send(add({...row,tabs:[{...row.tabs[0],url}]}))).ok,false)
  }
  assert.equal((await send(add({...row,groups:[{}]}))).ok,false)
  assert.equal((await records()).length,2)
  await ok(add({...row,id:first,wasOpen:true}))
  const list = await records()
  assert.deepEqual(list.slice(2).map(r=>r.workspace.name),['Office (2)','Office (3)'])
  assert.equal(new Set(list.map(r=>r.workspace.id)).size,4)
  assert.equal(list[3].wasOpen,false)
})
test('shortcut toggles side panel and preferences keep page data local', async () => {
  for (const visible of [true,false]) {
    api.commands.onCommand.emit('toggle-side-panel',windows.get(1).tabs[0])
    await delay(1)
    assert.equal(api.sidePanel.visible,visible)
  }
  await ok({type:'settings',preferences:{theme:'dark',sortBy:'name',windowMode:'current',discardAfterMinutes:null,lazyRestore:false,url:'https://secret.test'}})
  assert.doesNotMatch(JSON.stringify(await api.storage.sync.get(null)),/secret|https/)
})

test('one-tab workspace can move into a new workspace without closing a source window', async () => {
  const win = makeWindow(300,[{url:'https://last.test/page',pinned:true}])
  await ok(create('Original',win.id))
  const [tab] = win.tabs
  const originalId = (await records()).at(-1).workspace.id
  await ok({type:'separate',name:'Solo',icon:'compass',color:'#4F46E5',
    src:{tabId:tab.id,windowId:win.id,url:tab.url,title:tab.title}})
  assert.equal((await workspace(originalId)).tabs.length,0)
  assert.equal(win.tabs.length,1)
  assert.equal(win.tabs[0].url,'chrome://newtab/')
  const last = (await records()).at(-1).workspace
  assert.equal(last.tabs.length,1)
  assert.equal(last.tabs[0].pinned,true)
  assert.equal(last.tabs[0].url,'https://last.test/page')
  assert.equal(windows.get(tab.windowId).tabs.length,1)
  await ok({type:'unlink', id:last.id})
  const another = makeWindow(301,[{url:'https://wrong.test'}])
  assert.equal((await send({type:'relink', id:last.id,windowId:another.id})).ok,false)
  await ok({type:'relink', id:last.id,windowId:tab.windowId})
  assert.equal((await bindings()).find(b=>b.workspaceId===last.id).windowId,tab.windowId)
})

test('snapshots, archive, descriptions, bookmarks, dedupe, moveSaved, closeTab, reorder, alarms, and backups', async () => {
  await ok({type:'edit', id:first, name:'Study', color:'#0D9488', icon:'book', description:'Fall courses'})
  assert.equal((await workspace(first)).description, 'Fall courses')

  // Save snapshot, add a bookmark, then archive without closing tabs
  assert.equal(await ok({type:'snapshot', id:first}), 'Snapshot saved.')
  assert.equal((await workspace(first)).snapshots.length, 1)
  assert.equal(await ok({type:'addBookmark', id:first, title:'Syllabus', url:'https://learn.test/syllabus'}), 'Link saved.')
  assert.equal((await send({type:'addBookmark', id:first, title:'Dup', url:'https://learn.test/syllabus'})).ok, false)
  assert.equal(await ok({type:'addBookmark', id:first, title:'Docs', url:'https://docs.test/'}), 'Link saved.')
  const [b1, b2] = (await workspace(first)).bookmarks
  await ok({type:'reorderBookmark', id:first, uid:b2.uid, targetUid:b1.uid})
  assert.deepEqual((await workspace(first)).bookmarks.map(b => b.title), ['Docs', 'Syllabus'])
  await ok({type:'removeBookmark', id:first, uid:b1.uid})
  assert.equal((await workspace(first)).bookmarks.length, 1)

  // Archive closes binding cleanly and refuses auto-recovery
  assert.equal(await ok({type:'archive', id:first}), 'Workspace archived.')
  assert.ok((await workspace(first)).archivedAt !== null)
  await ok({type:'recover'})
  assert.equal((await bindings()).some(b => b.workspaceId === first), false)

  // Save a live tab into a closed workspace without opening it
  const sourceWin = makeWindow(400, [
    {url:'https://keep.test/1', title:'Keep 1'},
    {url:'https://keep.test/2', title:'Keep 2'},
    {url:'https://keep.test/1', title:'Keep 1 dup'},
  ])
  await ok(create('Lab', sourceWin.id))
  const labId = (await records()).find(r => r.workspace.name === 'Lab').workspace.id
  await ok({type:'unarchive', id:first})
  const tabToSave = sourceWin.tabs[1]
  const beforeWins = windows.size
  assert.equal(await ok({type:'moveSaved', id:first, closeSource:true, tabId:tabToSave.id, windowId:sourceWin.id, url:tabToSave.url, title:tabToSave.title}), 'Moved to Study.')
  assert.equal(windows.size, beforeWins)
  assert.equal((await workspace(first)).tabs.some(t => t.url === 'https://keep.test/2'), true)
  assert.equal(sourceWin.tabs.length, 2)

  // Dedupe live window
  assert.equal(await ok({type:'dedupe', id:labId}), 'Removed 1 duplicate tab.')
  assert.equal(sourceWin.tabs.length, 1)

  // Restore snapshot on closed workspace (brings back original layout before moveSaved)
  const snapAt = (await workspace(first)).snapshots[0].capturedAt
  assert.equal(await ok({type:'restoreSnapshot', id:first, capturedAt:snapAt}), 'Snapshot restored.')
  assert.equal((await workspace(first)).tabs.some(t => t.url === 'https://keep.test/2'), false)
  assert.ok((await workspace(first)).snapshots.length >= 2)
  assert.equal(await ok({type:'deleteSnapshot', id:first, capturedAt:snapAt}), 'Snapshot deleted.')

  // Reorder and close tab in a live window
  const tA = await api.tabs.create({windowId:sourceWin.id, url:'https://order.test/a', title:'A'})
  const tB = await api.tabs.create({windowId:sourceWin.id, url:'https://order.test/b', title:'B'})
  await delay(180)
  const labTabs = (await workspace(labId)).tabs
  const uA = labTabs.find(t => t.url === 'https://order.test/a').uid
  const uB = labTabs.find(t => t.url === 'https://order.test/b').uid
  await ok({type:'reorderTab', id:labId, uid:uB, targetUid:uA})
  const reordered = (await workspace(labId)).tabs
  assert.ok(reordered.findIndex(t => t.uid === uB) < reordered.findIndex(t => t.uid === uA))
  await ok({type:'closeTab', id:labId, uid:uA})
  assert.equal(sourceWin.tabs.some(t => t.id === tA.id), false)
  assert.equal(sourceWin.tabs.some(t => t.id === tB.id), true)

  // Timed auto-sleep alarm configuration
  await ok({type:'settings', preferences:{theme:'system', sortBy:'updated', windowMode:'current', discardAfterMinutes:15, lazyRestore:true}})
  assert.ok(alarms.has('auto-sleep'))
  await ok({type:'settings', preferences:{theme:'system', sortBy:'updated', windowMode:'current', discardAfterMinutes:null, lazyRestore:false}})
  assert.equal(alarms.has('auto-sleep'), false)

  // Switch previous workspace
  await ok({type:'open', id:labId})
  await ok({type:'open', id:first})
  await ok({type:'switchPrevious'})
  const firstBinding = (await bindings()).find(b => b.workspaceId === first)
  assert.ok(firstBinding)

  // Import preserves description, bookmarks, snapshots and archivedAt
  const w = await workspace(first)
  const exported = {
    format: 'workspaces-v1',
    workspaces: [{
      name: w.name,
      description: w.description,
      color: w.color,
      icon: w.icon,
      favorite: !!w.favorite,
      archivedAt: 1700000000000,
      groups: w.tabGroups.map(({ title, color, collapsed }) => ({ title, color, collapsed })),
      active: w.tabs.findIndex(t => t.uid === w.activeTabUid),
      tabs: w.tabs.map(({ url, title, pinned, groupId }) => ({
        url, title, pinned, group: w.tabGroups.findIndex(g => g.uid === groupId),
      })),
      bookmarks: w.bookmarks.map(({ title, url }) => ({ title, url })),
      snapshots: w.snapshots.map(s => ({
        capturedAt: s.capturedAt,
        groups: s.tabGroups.map(({ title, color, collapsed }) => ({ title, color, collapsed })),
        active: s.tabs.findIndex(t => t.uid === s.activeTabUid),
        tabs: s.tabs.map(({ url, title, pinned, groupId }) => ({
          url, title, pinned, group: s.tabGroups.findIndex(g => g.uid === groupId),
        })),
      })),
    }],
  }
  assert.equal(await ok({type:'import', data:exported}), 'Imported 1 workspace.')
  const imported = (await records()).find(r => r.workspace.name === 'Study (2)').workspace
  assert.equal(imported.description, 'Fall courses')
  assert.equal(imported.archivedAt, 1700000000000)
  assert.equal(imported.bookmarks[0].url, 'https://docs.test/')
  assert.equal(imported.snapshots.length, exported.workspaces[0].snapshots.length)
})
