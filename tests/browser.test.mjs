import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import manifest from '../dist/manifest.json' with { type: 'json' }

async function launch(t) {
  const dir = resolve('dist')
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  })
  t.after(() => context.close())
  context.setDefaultTimeout(10_000)
  await context.setOffline(true)
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
  assert.equal(new URL(worker.url()).pathname, '/' + manifest.background.service_worker)
  const driver = await context.newPage()
  await driver.goto(await worker.evaluate(() => chrome.action.getPopup({})))
  return { context, worker, driver }
}

const button = (page, name) => page.getByRole('button', { name, exact: true })

test('Chromium registers the worker and commands and renders both native surfaces offline', async (t) => {
  const { worker, driver } = await launch(t)
  const commands = await worker.evaluate(() => chrome.commands.getAll())
  for (const name of Object.keys(manifest.commands)) {
    assert.ok(commands.find((command) => command.name === name)?.shortcut, name)
  }

  // Drive Chrome from a temporary extension tab. A native popup is not a Playwright tab.
  async function verifyView(contextType, path) {
    await driver.waitForFunction(async ({ contextType, path }) => {
      const url = chrome.runtime.getURL(path)
      const contexts = await chrome.runtime.getContexts({ contextTypes: [contextType] })
      if (!contexts.some((entry) => entry.documentUrl === url)) return false
      return chrome.extension.getViews().some((view) =>
        view !== window && view.location.href === url &&
        view.document.querySelector('h1')?.textContent === 'Workspaces' &&
        view.document.body.innerText.includes('Create workspace') &&
        view.document.body.innerText.includes('Options') &&
        view.document.querySelector('img')?.naturalWidth > 0 &&
        view.document.styleSheets.length > 0,
      )
    }, { contextType, path })
  }

  await driver.evaluate(() => chrome.action.openPopup())
  await verifyView('POPUP', manifest.action.default_popup)
  await driver.evaluate(async () => {
    const { id } = await chrome.windows.getCurrent()
    await chrome.sidePanel.open({ windowId: id })
  })
  await verifyView('SIDE_PANEL', manifest.side_panel.default_path)
})

test('create, auto-save, edit, unlink, reopen and delete a workspace without closing user tabs', async (t) => {
  const { context, driver } = await launch(t)
  await context.route('https://work.test/**', (route) => route.fulfill({ body: '<title>Offline tab</title>' }))
  const urls = ['https://work.test/one', 'https://work.test/two', 'https://work.test/three']
  const original = await driver.evaluate(async (urls) => {
    const { id: windowId } = await chrome.windows.getCurrent()
    await chrome.tabs.create({ windowId, url: urls[0], pinned: true, active: false })
    const tab = await chrome.tabs.create({ windowId, url: urls[1], active: false })
    const groupId = await chrome.tabs.group({ tabIds: [tab.id] })
    await chrome.tabGroups.update(groupId, { title: 'Research', color: 'green' })
    return windowId
  }, urls)

  await button(driver, 'Create workspace').click()
  const submit = button(driver, 'Create workspace')
  await driver.getByLabel('Workspace name').fill('   ')
  assert.equal(await submit.isDisabled(), true)
  await driver.getByLabel('Workspace name').fill('  Project  ')
  await driver.getByLabel('teal', { exact: true }).check({ force: true })
  await submit.click()
  await button(driver, 'Focus Project').waitFor()
  await driver.getByText('2 tabs', { exact: false }).waitFor()
  await driver.reload()
  await button(driver, 'Focus Project').waitFor()
  await driver.evaluate((url) => chrome.tabs.create({ url, active: false }), urls[2])
  await driver.getByText('3 tabs', { exact: false }).waitFor()
  await button(driver, 'Manage Project').click()
  assert.equal(await driver.getByLabel('teal', { exact: true }).isChecked(), true)
  await driver.getByLabel('Workspace name').fill('Renamed')
  await button(driver, 'Save changes').click()
  await button(driver, 'Manage Renamed').click()
  await button(driver, 'Unlink window').click()
  await button(driver, 'Open Renamed').click()
  await button(driver, 'Focus Renamed').waitFor()

  async function windowTabs(windowId) {
    return driver.evaluate(async (windowId) => (await chrome.tabs.query({ windowId }))
      .filter((tab) => (tab.pendingUrl || tab.url).startsWith('https://'))
      .map((tab) => ({ url: tab.pendingUrl || tab.url, pinned: tab.pinned, groupId: tab.groupId })), windowId)
  }
  const restored = await driver.evaluate(async () => Object.values(await chrome.storage.session.get(null))[0].windowId)
  assert.notEqual(restored, original)
  const tabs = await windowTabs(restored)
  assert.deepEqual(tabs.map((tab) => tab.url), urls)
  assert.equal(tabs[0].pinned, true)
  const group = await driver.evaluate((id) => chrome.tabGroups.get(id), tabs[1].groupId)
  assert.equal(group.title, 'Research')
  assert.equal(group.color, 'green')

  await driver.evaluate((windowId) => chrome.windows.remove(windowId), restored)
  await button(driver, 'Open Renamed').waitFor()
  await driver.getByText('3 tabs', { exact: false }).waitFor()
  await button(driver, 'Manage Renamed').click()
  await button(driver, 'Delete workspace').click()
  await button(driver, 'Delete workspace').click()
  await driver.getByText('Create your first workspace').waitFor()
  assert.deepEqual((await windowTabs(original)).map((tab) => tab.url), urls)
  assert.deepEqual(await driver.evaluate(() => chrome.storage.local.get(null)), {})
})

test('options persist across Chrome settings, the panel and popup, and affect new workspaces', async (t) => {
  const { context, driver } = await launch(t)
  const open = context.waitForEvent('page')
  await driver.evaluate(() => chrome.runtime.openOptionsPage())
  const options = await open
  await options.waitForURL('**/' + manifest.options_ui.page)
  await options.getByLabel('Default for new workspaces').selectOption('dedicated')
  await options.getByLabel('Workspace order').selectOption('name')
  await options.getByLabel('Appearance').selectOption('dark')
  await options.locator('html.dark').waitFor()
  await options.reload()
  await options.locator('html.dark').waitFor()
  await button(driver, 'Options').click()
  assert.equal(await driver.getByLabel('Appearance').inputValue(), 'dark')
  assert.equal(await driver.getByLabel('Workspace order').inputValue(), 'name')
  await button(driver, 'Back to workspaces').click()
  await button(driver, 'Create workspace').click()
  assert.equal(await driver.getByLabel(/New window/).isChecked(), true)
  await driver.getByLabel('Workspace name').fill('Alpha')
  await button(driver, 'Create workspace').click()
  await button(driver, 'Focus Alpha').waitFor()
  const panel = await context.newPage()
  await panel.goto(await driver.evaluate(() => chrome.runtime.getURL(chrome.runtime.getManifest().side_panel.default_path)))
  await button(panel, 'Focus Alpha').waitFor()
  await button(panel, 'Create workspace').click()
  await panel.getByLabel('Workspace name').fill('alpha')
  await button(panel, 'Create workspace').click()
  assert.match(await panel.getByRole('alert').innerText(), /already in use/)
  await panel.getByLabel('Workspace name').fill('Beta')
  await button(panel, 'Create workspace').click()
  await button(driver, 'Focus Beta').waitFor()
  assert.deepEqual(await driver.locator('li .truncate').allTextContents(), ['Alpha', 'Beta'])
  await button(options, 'Reset defaults').click()
  await driver.locator('html:not(.dark)').waitFor()
  assert.deepEqual(await driver.locator('li .truncate').allTextContents(), ['Beta', 'Alpha'])
  const synced = await driver.evaluate(() => chrome.storage.sync.get(null))
  assert.deepEqual(Object.keys(synced), ['settings'])
  assert.equal(synced.settings.windowMode, 'current')
})
