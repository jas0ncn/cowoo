# Cowoo Embedded Browser Design

This document defines the product design, user workflows, settings experience, and safety boundaries for Cowoo's embedded browser.

---

## 1. Product Goals & Confirmed Decisions

Cowoo's embedded browser lets developers and builders preview local applications, read documentation, and inspect live web UI side-by-side with their Project Threads—without context-switching to external windows.

1. **Multi-Tab Right Sidebar**: The right sidebar supports multiple concurrent browser tabs alongside the **Files** and **Changes** tabs.
2. **Element Picker → Direct Composer Insertion**: Selecting an element on a page captures its structured UI context and a cropped screenshot directly into the active Thread's Composer.
3. **Cookies-Only Chrome Import**: Users can list local Chrome profiles and import **Cookies only** to stay signed into web tools. Password import and sync are intentionally excluded for security.
4. **Unified Site Permissions**: A `Default` policy plus custom host/pattern rules govern browsing, downloads, and web capabilities across both interactive browsing and agent browser tools.

---

## 2. User Flow & Safety Boundaries

```mermaid
flowchart LR
  Link["Click Link or Enter URL"] --> Route{"Target Setting"}
  Route -->|System Browser| External["Open in Default OS Browser"]
  Route -->|Cowoo Browser| Tab["Open / Focus Browser Tab"]
  Tab --> Perm{"Site Permission Rule"}
  Perm -->|Deny| Block["Block Navigation / Download"]
  Perm -->|Ask| Prompt["Prompt User"]
  Perm -->|Allow| View["Render Live Page"]
  View --> Pick["Element Picker / Screenshot"]
  Pick --> Composer["Insert Context + Image into Thread Composer"]
```

### Safety & Trust Boundaries

* **Isolated Browser Profile**: Browsing cookies, cache, and site storage are stored in an isolated Cowoo browser session, separate from external browsers.
* **Unified Permission Enforcement**: Site rules for browsing, downloading, and device capabilities (`Allow` / `Ask` / `Deny`) are persisted centrally and enforced consistently for both interactive user tabs and agent browser tools.
* **Clean Visual Layering**: When in-app menus, floating file trees, settings views, or modal dialogs open over the browser area, the embedded viewport yields cleanly so overlays never suffer from visual bleed-through.
* **No Credential Harvesting**: Chrome password import is never offered; only session cookies can be imported with explicit OS authorization.

---

## 3. Multi-Tab Right Sidebar & Browser Controls

### 3.1 Tab Lifecycle & Home Entry

* **Quick URL Entry**: The right sidebar's home panel includes a URL bar. Entering an address normalizes common inputs automatically (for example, `localhost:3000` becomes `http://localhost:3000`, and a bare domain becomes `https://...`) and opens a new browser tab.
* **Concurrent Tabs**: Users can open multiple browser tabs alongside **Files** and **Changes** tabs. Only the active tab is displayed at a time, and closing a tab immediately ends its page session.
* **Keyboard Tab Closing**: Pressing `Cmd+W` (macOS) or `Ctrl+W` (Windows/Linux)—or selecting **Window → Close Tab**—closes the active right-sidebar tab from any focus context, including embedded browser pages and inputs. Closing an active browser tab stops any active Element Picker first and returns keyboard focus to the main window; when the sidebar is collapsed or on Home, the shortcut is a safe no-op and never closes the main window.

### 3.2 Unified Link Routing

Clicking links across Cowoo respects independent user preferences for local and external addresses:

* **Local URLs** (`localhost`, `127.0.0.1`, `::1`, `*.local`) open according to the **Local URL open target** setting.
* **External Web URLs** open according to the **Web URL open target** setting.
* **One-Click Override**: `Shift`-clicking a public web link opens it in the alternate browser for that click only.

### 3.3 Address Bar

* **Navigation Controls**: Back, Forward, and Reload (which switches to Stop while a page is loading).
* **Element Picker Toggle**: Highlights while active; exits on `Escape` or a second click.
* **Address Pill**:
  * **Unfocused**: Centered display showing a security indicator (green lock for HTTPS, muted warning for HTTP or certificate issues) and a concise host label (preserving the port for `localhost`).
  * **Focused**: Expands to a full-width editable URL field with text pre-selected (`Enter` navigates; `Escape` reverts and blurs).
* **Overflow Menu (`...`)**: Quick access to page utilities, browsing data, and settings.

### 3.4 Overflow Menu Actions

| Group | Action | Behavior |
| :--- | :--- | :--- |
| **Page** | **Find in page** | Opens an inline find bar to search text on the current page |
| | **Print** | Opens the system print dialog for the current page |
| | **Zoom** (`- \| 100% \| +` + reset) | Adjusts page zoom between 25% and 300% |
| | **Device toolbar** | Switches viewport presets: **Desktop** (responsive), **Mobile** (390×844), and **Tablet** (768×1024) |
| | **Capture screenshot** | Captures the visible page and attaches it to the active Thread's Composer |
| **Data & Tools** | **Import cookies...** | Opens the Chrome profile picker and cookie import dialog |
| | **Downloads** | Opens the downloads manager (progress, cancel, open file, reveal in file manager) |
| | **History** | Opens the searchable, paginated browsing history dialog |
| | **Clear browsing data** | Opens the selective data-clearing dialog |
| **Settings** | **Browser settings** | Navigates directly to **Settings → Integrations → Browser** |

---

## 4. Element Picker (Direct Composer Insertion)

The Element Picker bridges live rendered UI with AI agents in a single click:

1. **Hover Inspection**: Activating the Element Picker highlights hovered elements with a bounding-box overlay and a compact dimension/tag badge (`<tag>#id.class (W×H)`). Pressing `Escape` or clicking the toggle button again cancels inspection.
2. **Capture on Click**: Clicking an element suppresses the page's normal click action and captures:
   * Concise selector, tag name, bounding dimensions, key computed styles, and truncated HTML and visible text snippets.
   * Framework component or source hints when available (such as React or Vue component metadata).
   * A cropped screenshot of the selected element with padding.
3. **Composer Insertion**: The cropped screenshot attaches as a draft image and a structured element reference is inserted into the active Thread's Composer, ready for a prompt to an agent.

---

## 5. Settings: Integrations → Browser

Browser preferences live under **Settings → Integrations → Browser** and are localized across all supported languages.

### 5.1 General

* **Web URL open target**: Choose **Cowoo** or **Default browser**.
* **Local URL open target**: Choose **Cowoo** or **Default browser**.
* **View history**: Opens a searchable, paginated history dialog (30 items per page) where users can reopen pages in Cowoo or delete individual entries.
* **Clear data**: Allows selectively clearing **Browsing history**, **Cookies**, **Cache**, and **Site storage**.

### 5.2 Cookies & Passkeys

* **Import Chrome Cookies (macOS)**:
  1. Lists available local Chrome profiles (showing display name and account email).
  2. Prompts for standard macOS Keychain authorization when reading Chrome's encrypted cookie store.
  3. Imports decrypted cookies into Cowoo's browser session, displays imported and skipped counts, and cleans up any temporary working copies immediately.
  4. Never imports saved passwords.
* **Passkeys (macOS)**:
  * Signed desktop builds support Touch ID passkeys, USB security keys, and phone QR passkeys across websites.
  * *Platform boundary*: iCloud Keychain passkeys require domain ownership verification or Apple's restricted web-browser entitlement, so third-party websites cannot invoke iCloud Keychain passkeys inside an embedded desktop browser.

### 5.3 Downloads

* **Download location**: Displays the current target folder alongside **Change** (folder picker) and **Reset** (restore OS default Downloads folder).
* **Ask where to save before downloading**: Toggle switch controlling save-as prompts.
* Every download checks the site's `Download` permission first (`Deny` cancels, `Ask` prompts, `Allow` proceeds).

### 5.4 Site Permissions

* **Permission Matrix**: Displays `Site or pattern` alongside two visible capability columns at a time with pagination controls:
  * Page 1: **Browse**, **Download**
  * Page 2: **Clipboard**, **Notifications**
  * Page 3: **Camera**, **Microphone**
  * Page 4: **Location**
* **Tri-State Decisions**: Every capability supports **Allow**, **Ask**, or **Deny**.
* **Default Rule**: A fixed `Default` row sits at the top (defaulting to **Browse: Ask** and **Download: Ask**).
* **Custom Rules (`+ Add`)**: Users can add rules for exact hosts (`github.com`), wildcard subdomains (`*.internal.dev`), or local port patterns (`localhost:*`). Only sites with custom rules appear below `Default`.
* **Precedence**: Exact host matches take priority over wildcard or port patterns, which take priority over `Default`.
