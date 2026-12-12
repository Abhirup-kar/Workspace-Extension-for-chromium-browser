# Workspaces

Use the toolbar popup or the Workspaces side panel to organize web tabs into named, color-coded workspaces. Workspaces live in this Chrome profile. No account or server is required.

## Create and manage workspaces

1. Open **Workspaces** and select **Create workspace**. Enter a name and choose a color.
2. Choose **This window** to save its web tabs or **New window** to start fresh. Each window can belong to one workspace. If this window is already linked, the new workspace starts in another window.
3. Select **Create workspace**. Changes to web tabs, pinned tabs and tab groups save automatically while the window is linked. Chrome pages, extension pages, local files and URLs with embedded credentials are excluded.
4. Select a workspace to focus its open window or reopen its saved tabs in a new window. After restarting Chrome or reloading the extension, reopen the workspace from the list to resume saving.
5. Use **…** beside a workspace to change its name or color, unlink its window, or delete it. Unlinking stops automatic saves. Deleting removes the saved workspace after confirmation. Both leave open tabs alone.

Open **Options** from the popup, side panel or Chrome’s extension menu. Choose the default window for creation, list order and appearance. Preferences save automatically.

## Load the extension

Use Node.js 24 and npm. A fresh checkout needs the following commands.

```sh
npm ci
npm run build
```

Open `chrome://extensions`, enable **Developer mode**, select **Load unpacked**, and choose **dist/**. If you already loaded this folder, click **Reload** on the extension card after rebuilding. Pin **Workspaces** for quick access to the popup.

The root [manifest.json](./manifest.json) points at source files. CRXJS rewrites those paths in `dist/manifest.json`. Load the generated directory.

For development, run `npm run dev` and load **dist-dev/** while Vite is running on localhost port 5173. Use a separate test profile to avoid shortcut conflicts with the production build. CRXJS adds development resources to this directory. Only distribute **dist/**.

## Project structure

npm creates `node_modules/` and Vite generates the two output directories.

```text
.
├── .gitignore
├── README.md
├── manifest.json
├── package.json
├── package-lock.json
├── tsconfig.json
├── vite.config.ts
├── public/
│   └── icons/
│       ├── 16.png
│       ├── 32.png
│       ├── 48.png
│       └── 128.png
├── src/
│   ├── background/
│   │   ├── background.ts
│   │   ├── commands.ts
│   │   └── tabs.ts
│   ├── options/
│   │   ├── index.html
│   │   └── main.tsx
│   ├── popup/
│   │   ├── index.html
│   │   └── main.tsx
│   ├── shared/
│   │   ├── types.ts
│   │   └── workspaces.ts
│   ├── sidepanel/
│   │   ├── index.html
│   │   └── main.tsx
│   └── ui/
│       ├── Options.tsx
│       ├── WorkspaceForm.tsx
│       ├── WorkspaceShell.tsx
│       └── styles.css
└── tests/
    ├── browser.test.mjs
    └── build.test.mjs
```

### Planned modules

Future work can extend the local workspace manager with these modules.

| Phase | Paths | Responsibility |
| --- | --- | --- |
| 2 | `src/background/{locks,recovery}.ts` | Reconcile restored windows on browser startup and recover interrupted operations. |
| 2 | `src/shared/{messages,urls}.ts` | Validate extension messages and classify URLs before capture or restoration. |
| 3 | `src/popup/Popup.tsx`, `src/sidepanel/SidePanel.tsx`, `src/ui/components/` | Add search and per-tab controls. |
| 3 | `src/background/badges.ts` | Update tab badges for each workspace window. |
| 4 | `src/background/{bookmarks,menus,suspension,history,backup}.ts` | Mirror bookmarks, transfer tabs, discard inactive tabs, and handle recovery and imports. |
| 4 | `src/content/bookmarks-bar.tsx` | Show the optional bookmarks bar on sites the user permits. |
| 5 | `src/sync/{SyncProvider,local,supabase,operations,presence}.ts`, `supabase/migrations/` | Add opt-in collaboration, access control, presence, and reconciliation. |

## Data boundaries

[types.ts](./src/shared/types.ts) defines the contracts. The background worker serializes writes from UI requests and browser events. [MV3 workers can stop between events](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle), so the design keeps state in [Chrome storage](https://developer.chrome.com/docs/extensions/reference/api/storage).

| Storage area | Record | Lifetime and contents |
| --- | --- | --- |
| `local` | `WorkspaceRecord` | A versioned record per workspace with tab and group IDs, URLs, titles, pins, active tab and a startup recovery hint. |
| `session` | `WindowBinding` | Live window, tab and group IDs for the current browser session. |
| `sync` | `WorkspaceSettings` | Preferences including default window, list order and theme. Tab data stays local. |

- **Window identity.** Dedicated windows separate sets of tabs inside one browser profile and share that profile’s sign-in state. A restored window must match a saved URL fingerprint unambiguously before rebinding. Never guess from a recycled numeric ID.
- **Future recovery.** If adding persistent leases, serialize changes per window. Write the session lease before programmatic tab operations, reconcile the final layout once, and release only the matching token. A restarted worker must check for expired leases. Storage reads and writes alone do not provide mutual exclusion.
- **Privacy.** The future sender must construct a fresh `SharedContent` payload from allowed fields. TypeScript types alone cannot strip extra properties. Validate inbound data, reject unsafe URLs, and keep history, credentials, local storage, form contents, favicons, and native IDs off the wire. Collaborators see shared URLs and titles, which can themselves contain sensitive information.

## Browser support and commands

The manifest targets Chromium 116+ for [opening the side panel from a user gesture](https://developer.chrome.com/docs/extensions/reference/api/sidePanel#method-open). Native closing arrived in [Chrome 141](https://developer.chrome.com/docs/extensions/reference/api/sidePanel#method-close). Phase 3 should check available methods at runtime and let the user close the panel manually where needed. Brave, Arc, and Edge still need individual compatibility checks.

The production manifest requests seven extension permissions and no host access. Incognito access is disabled. The [Windows API](https://developer.chrome.com/docs/extensions/reference/api/windows#permissions) uses `tabs` for URL and title access. There is no separate `windows` permission. Future page injection and Supabase access should request only the required origins when enabled.

| Command | Windows and Linux | macOS |
| --- | --- | --- |
| Switch workspaces | Ctrl+Shift+K | Cmd+Shift+K |
| Create from this window | Alt+Shift+K | Option+Shift+K |
| Move current tab (planned) | Alt+Shift+M | Option+Shift+M |
| Toggle side panel (planned) | Alt+Shift+S | Option+Shift+S |

These are [suggested shortcuts](https://developer.chrome.com/docs/extensions/reference/api/commands). If another extension or the browser reserves one, check `chrome://extensions/shortcuts`.

## Verification

```sh
npm test
npx playwright install chromium --no-shell
npm run test:browser
```

The first command type-checks, builds, and checks the production manifest, commands, icons, and bundled assets. The browser test uses Playwright’s Chromium with a temporary profile, takes it offline, checks the native popup and panel, exercises workspace creation and restoration, and verifies that preferences persist across views. The browser download is a one-time setup for this test.

Two development dependencies deserve attention during upgrades. The scoped npm override for CRXJS uses `node-html-parser` 9 to pull in the patched `css-what` dependency. The serve-only transform in [vite.config.ts](./vite.config.ts) handles a CRXJS 3.0.0 URL conversion that failed in Chromium 160. After upgrading CRXJS, retest all three pages by editing `WorkspaceShell.tsx` with Vite running and checking that the edit appears without reloading.
