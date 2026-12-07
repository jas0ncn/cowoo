# Cowoo Embedded Browser Design

> **Scope**: `packages/shared`, `packages/daemon`, `apps/desktop` (Electron `>= 45`, Node `>= 24`)

This document defines the architecture, data contracts, UI behavior, and security boundaries for Cowoo's embedded browser.

---

## 1. Confirmed Product Decisions

1. **Multi-Tab Right Sidebar**: The right sidebar supports multiple concurrent browser tabs alongside the `file` and `changes` tabs.
2. **Element Picker -> Direct Composer Insertion**: Selecting an element on a page immediately inserts its structured DOM/style context and cropped screenshot into the active Thread's Composer.
3. **Chrome Import Scope**: Support listing local Chrome profiles and importing **Cookies only**. Password import/sync is intentionally excluded due to security risk.
4. **Codex-Style Site Permissions**: Provide a `default` row plus custom host/pattern exception rules, with paginated permission columns (`browse` and `download` on the first page, followed by standard Web permissions) and tri-state decisions (`allow` / `ask` / `deny`).

---

## 2. Architecture & Layer Boundaries

```mermaid
flowchart LR
  subgraph Renderer["apps/desktop Renderer (React)"]
    Home["WorkspaceToolsHome\n(URL Address Input)"]
    RightBar["WorkspaceRightSidebar\n(Multi-Tab Browser Views)"]
    BrowserPanel["BrowserPanel\n(Toolbar / Find Bar / Device Bar / Menu)"]
    Composer["ThreadComposer\n(Picked Element Context + Screenshot)"]
    Settings["Settings -> Integrations -> Browser\n(General / Passwords & Cookies / Downloads / Permissions)"]
  end

  subgraph Main["apps/desktop Main (Electron 45)"]
    ViewMgr["BrowserViewManager\n(Multi-Tab WebContentsView + Bounds Sync)"]
    Picker["ElementPickerController\n(Isolated World Injection + Cropped Capture)"]
    ChromeImp["ChromeCookieImporter\n(Local State + Keychain + node:sqlite)"]
    DlPerm["Download & Permission Bridge\n(will-download / setPermissionRequestHandler)"]
    WebAuthn["WebAuthn Setup\n(app.configureWebAuthn touchID)"]
  end

  subgraph Daemon["packages/daemon (Pure Node 24)"]
    SettingsStore["browser-settings-store.ts\n(General / Downloads / Site Permissions)"]
    HistoryStore["browser-history-store.ts\n(Paginated History / Search / Clear)"]
    SQLite["cowoo.sqlite\n(browser_settings / browser_site_permissions / browser_history)"]
  end

  Home --> RightBar
  RightBar --> BrowserPanel
  BrowserPanel <-->|IPC| ViewMgr
  BrowserPanel <-->|IPC| Picker
  Picker -->|Context + PNG| Composer
  Settings <-->|HTTP / WS| SettingsStore
  Settings <-->|HTTP| HistoryStore
  Settings <-->|IPC| ChromeImp
  ViewMgr --> DlPerm
  DlPerm <-->|Rules & History| Daemon
  SettingsStore --> SQLite
  HistoryStore --> SQLite
```

### Hard Invariant Alignment (`AGENTS.md`)

* **Pure Electron `WebContentsView`**: Use an isolated persistent partition `session.fromPartition('persist:cowoo-browser')` instead of deprecated `<webview>` tags.
* **Zero C++ Native Addons**: Parse Chrome's `Cookies` SQLite file using Node's built-in `node:sqlite` (`DatabaseSync`) and decrypt `v10` values with `node:crypto` + macOS `security` CLI.
* **Strict Daemon / Electron Decoupling**:
  * `apps/desktop/src/main/browser/` owns `WebContentsView` instances, bounds tracking, session events, downloads, Keychain decryption, and WebAuthn configuration.
  * `packages/daemon` owns persisted browser settings, site permission rules, and browsing history in SQLite, serving as the single source of truth (and enabling Cowoo MCP browser tools to share the same permission rules).
  * `packages/shared` owns all Zod schemas and TypeScript contracts.
* **Native View Occlusion Handling**: Because `WebContentsView` renders above DOM layers, whenever an overlay (`...` overflow menu, FloatingFileTree, Settings view, or any modal Dialog) occludes the browser viewport, the renderer notifies Main (`browser:set-overlay-occluded`), which captures a static frame for a placeholder `<img>` and temporarily hides the native `WebContentsView` until the overlay closes.

---

## 3. Shared Schemas & Daemon Persistence

### 3.1 Shared Domain Contracts (`packages/shared/src/domain/browser-schema.ts`)

```ts
export type BrowserUrlOpenTarget = 'cowoo' | 'system'
export type BrowserPermissionDecision = 'allow' | 'ask' | 'deny'

export type BrowserPermissionType =
  | 'browse'        // Page 1 (aligned with Codex, shared with Agent browser tools)
  | 'download'      // Page 1
  | 'clipboard'     // Page 2
  | 'notifications' // Page 2
  | 'camera'        // Page 3
  | 'microphone'    // Page 3
  | 'geolocation'   // Page 4

export interface BrowserSitePermissionRule {
  id: string
  pattern: string // 'default' | 'github.com' | '*.example.com' | 'localhost:*'
  permissions: Partial<Record<BrowserPermissionType, BrowserPermissionDecision>>
  updatedAt: string
}

export interface BrowserSettings {
  webUrlOpenTarget: BrowserUrlOpenTarget
  localUrlOpenTarget: BrowserUrlOpenTarget
  downloadDir: string | null // null => OS default Downloads directory
  askBeforeDownload: boolean
}

export interface BrowserHistoryEntry {
  id: string
  url: string
  title: string
  faviconUrl: string | null
  visitedAt: string
}

export interface PickedBrowserElement {
  pageUrl: string
  pageTitle: string
  selector: string
  tagName: string
  textSnippet: string
  outerHtmlSnippet: string
  boundingRect: { x: number; y: number; width: number; height: number }
  computedStyles: Record<string, string>
  sourceHint?: { filePath: string; line?: number; componentName?: string }
  screenshotDataUrl?: string
}
```

### 3.2 SQLite Schema Additions (`packages/daemon/src/db/cowoo-database.ts`)

* `browser_settings`: Single-row JSON settings record (`webUrlOpenTarget`, `localUrlOpenTarget`, `downloadDir`, `askBeforeDownload`).
* `browser_site_permissions`: `id`, `pattern` (`UNIQUE`), `permissions_json`, `updated_at`. Seeded with `pattern = 'default'` (`browse: 'ask'`, `download: 'ask'`).
* `browser_history`: `id`, `url`, `title`, `favicon_url`, `visited_at`, indexed on `visited_at DESC` and `url` for fast pagination and search.

### 3.3 Daemon HTTP Endpoints (`packages/daemon/src/server/daemon-browser-routes.ts`)

* `GET /api/browser/settings` / `PATCH /api/browser/settings`
* `GET /api/browser/permissions` / `PUT /api/browser/permissions` / `DELETE /api/browser/permissions/:id`
* `GET /api/browser/history?page=1&pageSize=30&q=...`
* `POST /api/browser/history` / `DELETE /api/browser/history/:id` / `DELETE /api/browser/history`

---

## 4. Multi-Tab Right Sidebar & Browser Chrome

### 4.1 Tab State Extension (`workspace-tool-tabs.ts`)

```ts
export type WorkspaceBrowserTab = {
  kind: 'browser'
  tabId: string
  url: string
  title?: string
  faviconUrl?: string
}
```

* **Welcome Page Entry (`WorkspaceToolsHome.tsx`)**: Add a URL input bar at the top of the right-sidebar home panel. Pressing Enter normalizes input (`localhost:3000` -> `http://localhost:3000`, bare host -> `https://...`) and opens a new `WorkspaceBrowserTab`.
* **Multi-Tab Lifecycle**: `BrowserViewManager` maps `tabId -> WebContentsView`. Only the active visible browser tab is attached and sized via `ResizeObserver`; closing a tab immediately destroys its `WebContentsView`.
* **Unified URL Routing (`WorkspaceLink.tsx`)**: Shift-clicking a public web link uses the alternate browser for that click. Route ordinary HTTP/HTTPS clicks according to `browserSettings`:
  * Local URLs (`localhost`, `127.0.0.1`, `::1`, `*.local`) follow `localUrlOpenTarget`.
  * External web URLs follow `webUrlOpenTarget`.

### 4.2 Address Bar (`BrowserToolbar.tsx`)

* **Left Pill**: Back / Forward | Reload (switches to Stop while loading).
* **Element Picker Button**: Circular toggle button; highlights when active; exits on `Escape` or second click.
* **Center Address Pill**:
  * **Unfocused**: Centered display showing a green HTTPS lock icon (`Lock` in `text-emerald-600`) plus the domain (`hostname`, keeping port for `localhost`). HTTP or certificate errors show a muted warning indicator.
  * **Focused**: Switches to a full-width `<input>` displaying the complete URL with text selected; `Enter` navigates, `Escape` reverts and blurs.
* **Right Button**: Circular `...` overflow menu button.

### 4.3 Overflow Menu (`BrowserOverflowMenu.tsx`)

| Group | Action | Implementation |
| :--- | :--- | :--- |
| Page | **Find in page** | Toggles inline `BrowserFindBar` backed by `webContents.findInPage()` / `stopFindInPage()` |
| | **Print** | Calls `webContents.print()` |
| | **Zoom** (`- \| 100% \| +` + reset) | Calls `webContents.setZoomFactor()` (25%–300%) |
| | **Device toolbar `>`** | Presets: Desktop (responsive), Mobile (390×844), Tablet (768×1024), via viewport bounds / CDP `Emulation.setDeviceMetricsOverride` |
| | **Capture screenshot** | Calls `webContents.capturePage()` (insert into Composer or copy to clipboard) |
| Data & Tools | **Import cookies...** | Opens Chrome profile picker & cookie import dialog |
| | **Downloads** | Opens downloads dialog (progress, cancel, reveal in Finder, open) |
| | **History** | Opens paginated history dialog (shared with Settings) |
| | **Clear browsing data** | Opens clear-data dialog (shared with Settings) |
| Settings | **Browser settings** | Navigates to Settings -> Integrations -> Browser |

---

## 5. Element Picker (Direct Composer Insertion)

1. **Isolated World Injection**: When activated, Main executes a self-contained inspector script via `webContents.executeJavaScriptInIsolatedWorld(1001, ...)` rendering its hover highlight box and tag/dimension badge inside a closed Shadow DOM.
2. **Capture Flow**:
   * `mousemove`: Updates bounding-box overlay and tooltip (`<tag>#id.class (W×H)`).
   * `click` (capture phase with `preventDefault` + `stopPropagation`): Extracts `PickedBrowserElement` (concise CSS selector, truncated `outerHTML` <= 1500 chars, `innerText` <= 300 chars, key computed styles, plus React `__reactFiber$` `_debugSource` / Vue `__file` hint when available).
   * `keydown(Escape)`: Cancels picker and tears down overlay.
3. **Cropped Screenshot**: Main calls `webContents.capturePage(paddedClampedRect)` to produce a PNG data URL.
4. **Composer Insertion**:
   * Attaches the cropped PNG via the existing draft image pipeline (`composer-draft-images.ts`).
   * Inserts a concise structured element reference into the active Thread's Composer and focuses the input so the user can immediately type instructions for `@Agent`.

---

## 6. Settings: Integrations -> Browser

Add a new top-level `Integrations` navigation group in `SettingsSidebar.tsx` (sibling to `Workspace`) with a `Browser` section (`SettingsSectionId` adds `'browser'`), updating every locale catalog in lockstep.

### 6.1 General
* **Web URL open target**: `Cowoo` | `Default browser`
* **Local URL open target**: `Cowoo` | `Default browser`
* **View history**: Opens paginated history dialog (30 items/page, search, open in browser, delete item).
* **Clear data**: Opens dialog with checkboxes for Browsing history, Cookies, Cache, and Site storage.

### 6.2 Passwords & Cookies
* **Import Chrome Cookies (macOS)**:
  1. Read `~/Library/Application Support/Google/Chrome/Local State` (`profile.info_cache`) to list local profiles (display name, account email, profile directory).
  2. Copy the selected profile's `Cookies` (plus `-wal`/`-shm` if present) to a temporary directory and read with `node:sqlite`.
  3. Retrieve the macOS Keychain secret via `security find-generic-password -s "Chrome Safe Storage" -w` (triggers standard macOS Keychain authorization prompt).
  4. Derive the 16-byte AES key with `node:crypto` PBKDF2-HMAC-SHA1 (`saltysalt`, 1003 iterations), decrypt `v10` blobs with AES-128-CBC (IV = 16 spaces), and strip the 32-byte `SHA256(host_key)` prefix when SQLite `meta.version >= 24` (Chrome 130+).
  5. Inject decrypted cookies into `persist:cowoo-browser` via `session.cookies.set()`, report imported/skipped counts, and immediately remove temporary files.
* **macOS Passkey Support**:
  * Configure `app.configureWebAuthn({ touchID: { keychainAccessGroup } })` before `app.whenReady()` (enabled when signed with `keychain-access-groups` entitlement; gracefully skipped in unsigned local dev builds) and handle `select-webauthn-account`.
  * Enables Touch ID (Secure Enclave), USB FIDO2 keys, and hybrid/caBLE phone QR passkeys across arbitrary websites.
  * *Platform boundary note*: Apple's `ASAuthorizationController` (`platformPasskeys: true` for iCloud Keychain) strictly requires Associated Domains + AASA files on domains owned by the app; third-party websites (e.g., `github.com`) cannot invoke iCloud Keychain passkeys without Apple's restricted browser entitlement (`com.apple.developer.web-browser.public-key-credential`).

### 6.3 Downloads
* **Download location**: Display current path + `Change` (native folder picker) + `Reset` (OS default Downloads).
* **Ask where to save before downloading**: Toggle switch.
* Enforced in `browserSession.on('will-download')` after checking site `download` permission (`deny` cancels, `ask` prompts, `allow` proceeds).

### 6.4 Site Permissions (Codex-Aligned)
* Table header: `Site or pattern` | 2 visible permission columns with `< >` pagination (`Browse`, `Download` on Page 1; `Clipboard`, `Notifications` on Page 2; `Camera`, `Microphone` on Page 3; `Location` on Page 4).
* Fixed `Default` row at the top (defaults: `Browse: Ask`, `Download: Ask`).
* `+ Add` button opens a dialog to add a custom site/pattern rule (`github.com`, `*.internal.dev`, `localhost:*`); table displays only sites with custom rules plus `Default`.
* Precedence: exact host > wildcard/port pattern > `default`. Enforced via `setPermissionRequestHandler` / `setPermissionCheckHandler`, `will-download`, and persisted in the daemon for Agent browser tools.

