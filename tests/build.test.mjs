import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import manifest from '../dist/manifest.json' with { type: 'json' }
import pkg from '../package.json' with { type: 'json' }

const dist = new URL('../dist/', import.meta.url)

async function asset(path) {
  const url = new URL(path.replace(/^\//, ''), dist)
  assert.ok(url.href.startsWith(dist.href), `External asset: ${path}`)
  return readFile(url)
}

test('production uses MV3 and only the expected extension permissions', () => {
  assert.equal(manifest.manifest_version, 3)
  assert.equal(manifest.version, pkg.version)
  assert.equal(manifest.background.type, 'module')
  assert.deepEqual(new Set(manifest.permissions), new Set([
    'tabs', 'tabGroups', 'storage', 'sidePanel', 'contextMenus', 'favicon', 'alarms',
  ]))
  for (const key of ['host_permissions', 'optional_host_permissions', 'content_scripts', 'web_accessible_resources']) {
    assert.deepEqual(manifest[key] ?? [], [], key)
  }
})

test('the worker, popup, panel and options use bundled modules, with no dev server', async () => {
  const worker = (await asset(manifest.background.service_worker)).toString()
  assert.doesNotMatch(worker, /localhost|@vite|@crx/)
  for (const [, path] of worker.matchAll(/import\s*['"]([^'"]+)['"]/g)) {
    await asset(path)
  }
  assert.equal(manifest.options_ui.open_in_tab, true)
  for (const path of [manifest.action.default_popup, manifest.side_panel.default_path, manifest.options_ui.page]) {
    const html = (await asset(path)).toString()
    assert.doesNotMatch(html, /localhost|@vite|@crx|\.tsx?["']/)
    assert.match(html, /<script [^>]*type="module"[^>]*src=/)
    assert.match(html, /rel="stylesheet"/)
    for (const [, source] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      assert.ok((await asset(source)).length > 0, source)
    }
  }
})

test('all declared icons are PNGs with their advertised dimensions', async () => {
  for (const icons of [manifest.icons, manifest.action.default_icon]) {
    for (const [size, path] of Object.entries(icons)) {
      const data = await asset(path)
      assert.equal(data.toString('hex', 0, 8), '89504e470d0a1a0a')
      assert.equal(data.readUInt32BE(16), Number(size))
      assert.equal(data.readUInt32BE(20), Number(size))
    }
  }
})

test('the four workspace commands include the requested switcher keys', () => {
  assert.deepEqual(Object.keys(manifest.commands).sort(), [
    'create-workspace', 'move-tab', 'open-switcher', 'switch-previous', 'toggle-side-panel',
  ])
  assert.deepEqual(manifest.commands['open-switcher'].suggested_key, {
    default: 'Ctrl+Shift+K',
    mac: 'Command+Shift+K',
  })
})

test('the extension ships its local font and notices, without test fixtures', async () => {
  const html = (await asset(manifest.action.default_popup)).toString()
  const css = (await asset(html.match(/href="([^"]+\.css)"/)[1])).toString()
  const font = css.match(/url\(["']?([^)"']+\.woff2)["']?\)/)[1]
  assert.equal((await asset(font)).toString('ascii',0,4),'wOF2')
  assert.match((await asset('Inter-OFL.txt')).toString(),/SIL OPEN FONT LICENSE/)
  assert.match((await asset('THIRD-PARTY-NOTICES.txt')).toString(),/Lucide/)
  assert.equal(manifest.incognito, 'not_allowed')
  assert.ok(manifest.description.length <= 132)
  const {readdir} = await import('node:fs/promises')
  for (const name of await readdir(dist,{recursive:true})) {
    assert.doesNotMatch(name,/browser-double|\.test\.|node_modules/)
    if (name.endsWith('.js')) assert.doesNotMatch((await asset(name)).toString(),/extension\.test|learn\.test/)
  }
})
