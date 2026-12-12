// Use the same form and validations for keyboard and toolbar creation. Restrict
// the temporary deep link to the invoking tab, so other windows keep their list.
async function launch(command: string, tab: chrome.tabs.Tab) {
  const path = chrome.runtime.getManifest().action!.default_popup!
  const create = command === 'create-workspace'
  const popup = create ? path + '#create' : path
  const { id: tabId, windowId } = tab
  try {
    if (create && tabId !== undefined) await chrome.action.setPopup({ tabId, popup })
    await chrome.action.openPopup({ windowId })
  } catch {
    // Older Chrome versions can restrict programmatic toolbar popups.
    await chrome.tabs.create({ windowId, url: chrome.runtime.getURL(popup) })
  } finally {
    if (create && tabId !== undefined) await chrome.action.setPopup({ tabId, popup: path })
  }
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (!tab || (command !== 'create-workspace' && command !== 'open-switcher')) return
  launch(command, tab).catch(console.error)
})
