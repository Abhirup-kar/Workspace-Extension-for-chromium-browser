# Workspaces 1.0.0

A local workspace switcher for Chromium desktop. This is a modified build of [Abhirup-kar/Workspace-Extension-for-chromium-browser](https://github.com/Abhirup-kar/Workspace-Extension-for-chromium-browser) at commit `0c6de52bafcd2ed29289a1b294aed1c4c565059e`. It retains the Manifest V3, React and TypeScript project, storage keys, original toolbar artwork and dedicated-window model.

## Install or update

If you have the install ZIP, extract it into a permanent folder. In Chrome, go to `chrome://extensions`, enable **Developer mode**, select **Load unpacked**, and choose the extracted folder containing `manifest.json`. Pin Workspaces from the extensions menu. The package includes its JavaScript, CSS, icons and font. It runs without a development server.

For the source ZIP, use Node.js 24 and npm. Run these commands from the folder containing `package.json`.

```sh
npm ci
npm run build
```

Load **dist/**. The root manifest points to uncompiled source files. Vite + CRXJS generate the loadable manifest. For local development run `npm run dev` and load **dist-dev/** in a test profile while Vite is running.

**Updating the original unpacked extension** — stay in the same profile. Keep the existing installation, back up its files, replace its built files under the same path and click **Reload** on the extension card. Verify the ID stays the same. A folder backup contains the software only. Workspace data belongs to the browser profile and extension ID. Uninstalling can erase that data. A separately installed build cannot read another extension's storage.

## Daily use

1. Select **Create workspace**. Give it a name, optional description, icon and color. **This window** follows the web tabs already open. **New window** starts blank. One workspace owns each linked window.
2. Select a name to focus an existing window or reopen its web tabs. The chevron shows individual tabs and saved links. A search covers names, descriptions, URLs, titles, tab group names and saved links. Selecting a result in a closed workspace restores its layout and focuses that tab; use the open icon on a saved tab row to open just that URL in the current window.
3. Select the move icon on a live tab, use the page context menu, or open the move shortcut. Choose an existing destination or **New workspace**. Moving opens the destination window and leaves the source group. For a closed destination, select the bookmark icon to save the tab without opening its window (optionally closing the source tab). Moving the only tab leaves a blank source window.
4. Drag tabs inside an open workspace to reorder them (within pinned or unpinned groups), or click **×** to close a live tab. Use **Duplicates** when duplicate URLs are detected to remove extras.
5. Select **…** to rename, edit the description, recolor, change the icon, star a favorite, copy URLs or Markdown, save/restore layout snapshots (up to 10, also captured automatically before tabs are removed), or manage saved links.
6. **Unlink window** stops saving and keeps the window open. **Archive** hides a workspace under **Archived** without deleting its tabs. **Delete workspace** asks for confirmation and leaves the tabs open. The last deletion can be undone in **Options** until the next deletion or the end of the browser session.
7. **Free memory** asks the browser to discard eligible loaded background tabs. Save unfinished work first. Active, pinned, audible, loading and non-discardable tabs are skipped. Selecting a sleeping tab reloads it. You can also enable timed **Auto-sleep idle tabs** and **lazy restore** (putting background tabs to sleep after reopening) in **Options**.
8. **Options → Backups & shortcuts** opens the full settings page. Export to a private JSON file (includes descriptions, archive state, saved links and snapshots while remaining compatible with `workspaces-v1`). Import creates new entries and appends numbers to duplicate names. It opens no pages. Imports are limited to 8 MiB and 1,000 workspaces, subject to available local storage.

## Shortcuts

| Action | Windows / Linux | macOS |
| --- | --- | --- |
| Switch or search | Ctrl + Shift + K | Command + Shift + K |
| Create | Alt + Shift + K | Option + Shift + K |
| Move current tab | Alt + Shift + M | Option + Shift + M |
| Side panel | Alt + Shift + S | Option + Shift + S |
| Previous workspace | Unassigned | Unassigned |

Use `chrome://extensions/shortcuts` to set unassigned shortcuts (including **Switch to the previous workspace**). In the switcher, press **/** to search, **↑** or **↓** to select a result, **Enter** to open it, and **Alt + 1–9** to jump directly to an active workspace. **Esc** clears the search or goes back when the browser passes the key through.

## Saving and recovery

- The service worker queues changes and coalesces tab updates. Closing a window retains its last saved layout. Restoring reopens HTTP and HTTPS addresses with pin state, order, native groups and active web tab. Layouts save web addresses. Page contents, scroll positions, cookies, form data and navigation history are excluded. Save work before closing a window.
- On startup and when the switcher opens, a previously open workspace can reconnect to a unique matching normal window. The ordered eligible URLs and pin states must match in both directions. Browser window IDs are only used for live session bindings. Empty or ambiguous layouts stay disconnected. If automatic recovery misses a restored window, open **… → Link this window** in an unlinked window with the same ordered web tabs and pins. Otherwise select the workspace to reopen it separately.
- Workspaces share the browser profile and sign-ins. The extension has no separate account, team collaboration, cloud workspace sync or account isolation. The popup and side panel run within extension UI. The native browser tab strip stays unchanged.
- Target is Chromium 116 or later. When programmatic popups are unavailable, shortcuts fall back to a tab. When closing a panel programmatically is unavailable, use the browser's close button. Chromium derivatives can differ in side panel support and keyboard reservations.

## Data and permissions

Tab data stays in `chrome.storage.local` under the original version 1 workspace keys. Current window mappings and the last deleted workspace use session storage. Appearance, order and default creation mode use browser preference sync. The extension skips private browsing, local files, internal pages, extension pages and URLs with embedded user names or passwords. Page titles, query strings and fragments can still contain personal information. Keep backup files private.

| Permission | Purpose |
| --- | --- |
| tabs | Read web addresses and titles, switch tabs and move them between windows |
| tabGroups | Capture and restore native groups |
| storage | Save local workspaces, session bindings and preferences |
| sidePanel | Keep the switcher open beside a page |
| contextMenus | Offer a move command on web pages |
| favicon | Render site icons using the browser's favicon endpoint |
| alarms | Run periodic checks for timed auto-sleep of idle background tabs |

The production manifest has no host permissions, injected content scripts, or access to bookmarks. The build includes Inter and open-source dependencies. See the notices in **public/** or the extracted extension.

## Tests

```sh
npm test
npx playwright install chromium
npm run test:surfaces
npm run test:browser
```

- **npm test** checks types, builds production assets, checks the manifest, icons and commands, then runs the bundled service worker against in-memory Chrome APIs.
- **test:surfaces** renders production views in headless Chromium. It routes local assets inside Playwright and provides the same simulated Chrome APIs. It covers keyboard search, moving, pin and group presentation, narrow panels, lists, themes, undo, backups and invalid files. Set HEADLESS_SHELL to use an existing standalone headless shell.
- **test:browser** requires full Chromium with extension support and a temporary persistent profile. It exercises real native surfaces and window APIs. It is separate from the simulated tests.
- To smoke-test after installing, create a workspace in a temporary profile with two web tabs. Pin one, group the other, close the window, reopen it and check both. Move a tab into another workspace, test the panel shortcut, then export and re-import a backup.
