// The shortcut's original tab is retained if the browser opens a fallback page.
async function launch(command: string, tab: chrome.tabs.Tab) {
  const path = chrome.runtime.getManifest().action!.default_popup!
  const { id: tabId, windowId } = tab
  const hash = command === 'create-workspace' ? '#create' :
    command === 'move-tab' ? `#move-${tabId}` : ''
  const popup = path + hash
  try {
    if (hash && tabId !== undefined) await chrome.action.setPopup({ tabId, popup })
    await chrome.action.openPopup({ windowId })
  } catch {
    await chrome.tabs.create({ windowId, url: chrome.runtime.getURL(popup) })
  } finally {
    if (hash && tabId !== undefined) await chrome.action.setPopup({ tabId, popup: path }).catch(() => {})
  }
}

async function togglePanel(tab: chrome.tabs.Tab) {
  const { windowId } = tab
  if (!chrome.sidePanel?.open) return launch('open-switcher', tab)
  if (chrome.sidePanel.close && chrome.runtime.getContexts) {
    const panels = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.SIDE_PANEL], windowIds: [windowId],
    })
    if (panels.length) return chrome.sidePanel.close({ windowId })
  }
  await chrome.sidePanel.open({ windowId })
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (!tab || tab.incognito) return
  if (command === 'toggle-side-panel') togglePanel(tab).catch(() => launch('open-switcher', tab))
  else if (['create-workspace', 'move-tab', 'open-switcher'].includes(command)) launch(command, tab).catch(console.error)
})

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll().then(() => {
    chrome.contextMenus.create({
      id: 'move-tab', title: 'Move tab to workspace…', contexts: ['page'],
      documentUrlPatterns: ['https://*/*', 'http://*/*'],
    })
  }).catch(console.error)
})
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (tab && !tab.incognito && info.menuItemId === 'move-tab') launch('move-tab', tab).catch(console.error)
})
