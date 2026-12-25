import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { installBrowser } from './browser-double.mjs'

async function launch(t, view, width, height) {
  const browser = await chromium.launch({
    ...(process.env.HEADLESS_SHELL ? {executablePath:process.env.HEADLESS_SHELL, args:['--single-process','--no-zygote','--disable-gpu']} : {channel:'chromium'}),
    headless:true,
  })
  t.after(()=> browser.close())
  const page = await browser.newPage({viewport:{width,height},reducedMotion:'reduce'})
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.message);console.error(e)})
  t.after(()=>assert.deepEqual(errors,[]))
  page.setDefaultTimeout(3500)
  await page.addInitScript(installBrowser)
  await page.route('**/*', async route => {
    const {origin,pathname} = new URL(route.request().url())
    if (origin !== 'https://extension.test') return route.abort()
    if (pathname === '/_favicon/') return route.fulfill({path:'dist/icons/16.png'})
    const file = resolve('dist', '.' + pathname)
    assert.ok(file.startsWith(resolve('dist')+'/'))
    if (file.endsWith('.html')) {
      const html = await readFile(file,'utf8')
      return route.fulfill({contentType:'text/html',body:html.replace('<head>',
        '<head><script type="module" src="/service-worker-loader.js"></script>')})
    }
    return route.fulfill({ path:file })
  })
  await page.goto('https://extension.test/src/'+view+'/index.html')
  await page.locator('.content').waitFor()
  return page
}

const button = (page,name) => page.getByRole('button',{name,exact:true})
const record = (name,windowId=1) => ({type:'create', name, windowId, mode:'current', icon:'book', color:'#4F46E5'})
const message = (page,action) => page.evaluate(a=>chrome.runtime.sendMessage(a),action)
async function shot(p,name) {
  if (!process.env.SHOTS) return
  await p.evaluate(()=>document.fonts.ready)
  await p.locator('main').screenshot({path:process.env.SHOTS+'/'+name+'.png', animations:'disabled'})
}
async function seed(p) {
  for (const [name,color,icon] of [['Development','#0D9488','code'],['Personal','#EA580C','home']]) {
    assert.equal((await message(p,{...record(name),mode:'dedicated',color,icon})).ok,true)
  }
  await p.evaluate(async ()=>{
    const {windowId} = (await chrome.storage.session.get(null))[Object.keys(await chrome.storage.session.get(null)).at(-1)]
    await chrome.tabs.create({windowId,url:'https://www.example.org/blog',title:'Reading list'})
    await chrome.tabs.create({windowId,url:'https://www.example.org/recipes',title:'Dinner recipes'})
  })
  await p.getByText('2 tabs',{exact:false}).waitFor()
}

test('popup creation, keyboard search, color, favorites, undo, moving, and memory controls', async t => {
  const p=await launch(t,'popup',390,600)
  await shot(p,'empty')
  await button(p,'Create workspace').click()
  await p.getByLabel('Workspace name').fill('Engineering')
  await p.getByLabel('book',{exact:true}).check()
  await shot(p,'create')
  await button(p,'Create workspace').click()
  await button(p,'Focus Engineering').waitFor()
  await seed(p)
  await shot(p,'popup')
  assert.ok(await p.locator('main').evaluate(el=>el.scrollWidth<=390 && el.scrollHeight<=576))
  const input=p.getByLabel('Search workspaces and tabs')
  await input.fill('semester')
  assert.equal(await p.locator('.tab-row').count(),2)
  await input.press('ArrowDown')
  assert.equal(await p.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Go to Fluid mechanics')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  await p.getByRole('button',{name:'Go to Flow simulation'}).waitFor()
  await p.waitForFunction(async () => (await chrome.tabs.query({ windowId: 1 })).some(t => t.url === 'https://courses.test/fluids' && t.discarded === false))
  await p.waitForFunction(async () => (await chrome.tabs.query({ windowId: 1 })).some(t => t.url === 'https://lab.test/flow' && t.active))
  await p.keyboard.press('Escape')
  await button(p,'Free memory').click()
  await button(p,'Sleep tabs').click()
  await p.getByText('Put 1 tab to sleep.').waitFor()
  await button(p,'Manage Development').click()
  await button(p,'Add to favorites').click()
  await button(p,'Remove from favorites').waitFor()
  await button(p,'Delete workspace').click()
  await button(p,'Delete workspace').click()
  await button(p,'Undo').click()
  await button(p,'Open Development').waitFor()
  await button(p,'Move Flow simulation').click()
  await shot(p,'move')
  await p.locator('.destinations button').filter({hasText:'Personal'}).click()
  await p.waitForFunction(async () => !(await chrome.tabs.query({ windowId: 1 })).some(t => t.url === 'https://lab.test/flow'))
  await button(p,'Options').click()
  await p.getByLabel('Appearance').selectOption('dark')
  await p.locator('html.dark').waitFor()
  await button(p,'Back to workspaces').click()
  await shot(p,'dark')
})

test('side panel at narrow width and long names',async t=>{
  const p=await launch(t,'sidepanel',300,715)
  assert.equal((await message(p,record('This workspace has a very long name for layout testing'))).ok,true)
  await seed(p)
  await shot(p,'panel')
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=300))
  await button(p,'Create workspace').click()
  await shot(p,'panel-form')
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=300))
  await p.keyboard.press('Escape')
  await p.keyboard.press('/')
  await p.keyboard.type('notes')
  await p.locator('.tab-row').first().waitFor()
  await shot(p,'search')
  assert.equal(await p.locator('.tab-row').count(),1)
})

test('options export, round-trip import and malformed file rejection',async t=>{
  const p=await launch(t,'options',620,860)
  assert.equal((await message(p,record('Research'))).ok,true)
  await shot(p,'options')
  const file=p.waitForEvent('download')
  await button(p,'Export JSON').click()
  const path=await (await file).path()
  const json=await readFile(path,'utf8')
  assert.doesNotMatch(json,/password|windowId|chrome:\/\//)
  const input=p.getByLabel('Import JSON')
  await input.setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(json)})
  await button(p,'Add workspaces').click()
  await p.getByText('Imported 1 workspace.').waitFor()
  const rows=await p.evaluate(async()=>Object.values(await chrome.storage.local.get(null)))
  assert.equal(rows[1].workspace.name,'Research (2)')
  assert.equal(rows[1].workspace.tabs.length,4)
  await input.setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('foo')})
  await p.getByText('This file is not valid JSON.').waitFor()
})

test('move shortcut, new workspace flow, explicit relinking and long lists',async t=>{
  const p=await launch(t,'popup',390,600)
  await message(p,record('Reading'))
  await button(p,'Move current tab').click()
  await button(p,'New workspace').click()
  await p.getByLabel('Workspace name').fill('Exam prep')
  await button(p,'Create & move tab').click()
  await button(p,'Focus Exam prep').waitFor()
  await button(p,'Manage Reading').click()
  await button(p,'Unlink window').click()
  await button(p,'Manage Reading').click()
  await button(p,'Link this window').click()
  await button(p,'Focus Reading').waitFor()
  await button(p,'Dismiss').click()
  for(let i=0;i<12;i++) await message(p,{...record('Test space '+i),mode:'dedicated'})
  await button(p,'Focus Test space 11').waitFor()
  await shot(p,'many')
  assert.ok(await p.locator('main').evaluate(el=>el.scrollWidth<=390 && el.scrollHeight<=576))
  assert.ok(await p.locator('.list-body').evaluate(el=>el.scrollHeight>el.clientHeight))
  await p.getByLabel('Search workspaces and tabs').fill('Test space 3')
  assert.equal(await p.locator('.workspace-row').count(),1)
})

test('description, saved links, snapshots, archive, copy and move without opening', async t => {
  const p = await launch(t, 'popup', 390, 600)
  await message(p, { ...record('Coursework'), description: 'Semester notes' })
  await message(p, { ...record('Later'), mode: 'dedicated' })
  await p.getByText('Semester notes').waitFor()
  await button(p, 'Manage Coursework').click()
  await button(p, 'Snapshot').click()
  await p.getByText('Snapshot saved.').waitFor()
  await p.getByLabel('Link title').fill('Syllabus')
  await p.getByLabel('Link URL').fill('https://docs.test/syllabus')
  await button(p, 'Add').click()
  await p.getByText('Link saved.').waitFor()
  await shot(p, 'manage')
  await button(p, 'Archive').click()
  await p.getByText('Archived (1)').waitFor()
  await p.getByRole('button', { name: 'Archived (1)' }).click()
  await button(p, 'Open Coursework').waitFor()
  await p.evaluate(async () => {
    const later = (await chrome.storage.session.get(null))
    const binding = Object.values(later).find(x => x?.windowId && x.windowId !== 1)
    if (binding) await chrome.windows.remove(binding.windowId)
  })
  await button(p, 'Move current tab').click()
  await button(p, 'Save to Later without opening').click()
  await p.getByText('Moved to Later.').waitFor()
})
