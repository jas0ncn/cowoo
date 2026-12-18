# Cowoo UI Style Guide

This document defines Cowoo's visual language, semantic color roles, typography scale, window chrome, and interaction rules. Canonical CSS token values live in [`apps/desktop/src/renderer/src/styles/app.css`](../apps/desktop/src/renderer/src/styles/app.css); this guide documents *roles and rules*.

---

## 1. Visual Identity

Cowoo is **quiet and neutral, with a royal blue accent**:
* **Brand Accent**: Blue (`#2b59ff`) is the default. Users can select blue, violet, teal, or rose for primary actions, focus rings, and mentions. Status colors keep their semantic meaning.
* **Neutral Surfaces**: Use a white canvas and pearl-gray sidebar in light mode. In dark mode, use a graphite canvas with a darker sidebar and lighter raised surfaces. Use neutral gray ink and low-contrast dividers in both themes.
* **State Color Restraint**: Non-brand colors are reserved strictly for semantic states (ready/success, agent working, attention/guard/approval, destructive/error, git diff added/removed). Never use raw palette colors for decoration.

---

## 2. Color Tokens & Roles

Never hardcode hex or raw Tailwind palette classes (`bg-zinc-900`, `text-blue-500`) in component code. Always use semantic tokens exposed via `@theme inline` in `app.css`.

| Token | Role |
| :--- | :--- |
| `background` / `foreground` | Primary workspace canvas and body copy |
| `sidebar` / `sidebar-foreground` / `sidebar-accent` | Shared workspace backdrop, navigation, headers and status bar |
| `card` / `card-foreground` | Lifted surfaces (composer box, engine cards, settings modal) |
| `muted` / `muted-foreground` | Secondary badges, captions, timestamps, placeholders, inactive icons |
| `accent` / `accent-foreground` | Hover/active background for ghost icon buttons and list rows |
| `primary` / `primary-foreground` | Single affirmative CTA (`#2b59ff` with crisp white text in both Light and Dark modes) |
| `brand-soft` / `brand-text` | Translucent accent tint and high-contrast ink for active links and subtle brand highlights |
| `border` / `ring` | `1px` hairlines and `focus-visible` outlines |
| `status-ready` | Engine installed, daemon connected, turn succeeded, diff added |
| `status-working` | Active agent turn or background command running |
| `status-attention` | Permission request, sliding-window handoff guard pause, warnings |
| `destructive` | Irreversible delete/discard actions and fatal errors (never Cancel or Close) |

---

## 3. Typography Scale

General settings accept separate interface and code font family lists and independent interface, message, and code sizes. The defaults are 16px, 16px, and 14px on Windows, and 14px, 15px, and 12px on other platforms. Empty font input uses the system font. Keep window controls at native size and code monospace. macOS users can choose native font smoothing.

System UI sans (`-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', sans-serif`) for chrome and prose; monospace (`SF Mono, ui-monospace, Menlo, Consolas, monospace`) strictly for code, file paths, branch names, and command output.

| Step | Size | Usage |
| :--- | :--- | :--- |
| Heading | `18px` (`text-lg`) | Empty-state and dialog titles (`font-semibold tracking-tight`) |
| Navigation | `14px` | Primary sidebar rows inherit the configured UI size. |
| Chat | `15px` | Composer and messages use the configured content size with 1.65 line height. |
| Controls | `13px` | Buttons and text inputs |
| Secondary / Code | `12px` | Section headings, descriptions, timestamps and default code on macOS |
| Meta | `11px` | Pills and compact counters |
| Micro Badge | `10px` | Engine tags |

UI text utilities scale by the configured interface size divided by 14. Message and code sizes remain independent. Preserve saved preferences across upgrades.

Use 36px minimum project and thread rows, 30px inputs and selects, 32px default buttons and 20px default dialog padding. Conversation gutters scale with pane width from 16px to 64px.

## 4. Window Chrome & Workspace Panels

* **Titlebar Height**: `38px` (`--app-header-height`), `-webkit-app-region: drag`, with interactive controls explicitly marked `titlebar-no-drag`.
* **macOS Traffic Lights**: `titleBarStyle: 'hiddenInset'` with `trafficLightPosition` centered vertically inside the `38px` header; reserve an `84px` `.traffic-light-pad` clear of all hit targets.
* **Top-Left Chrome**: Immediately to the right of the traffic-light gutter, display the **Cowoo** title (no colored dot next to traffic lights) and the **Collapse/Expand Sidebar** icon button (`⌘B`). When the sidebar is collapsed, those same controls appear seamlessly in the main workspace header so toggling back is always one click away.
* Workspace and Settings sidebars use `sidebar-foreground` for primary navigation and `muted-foreground` for section headings.
* **Resizable Left Sidebar**: Default `256px` (clamped `220px–380px`), with an invisible resize handle and no vertical divider.
* **Workspace Panels**: Place navigation, titlebars, tool tabs and the borderless status bar on the shared sidebar backdrop. Group the conversation and composer in one rounded background panel. Give each right-hand tab a matching panel with an 8px radius and an 8px gutter. Use a soft shadow instead of a perimeter line. The invisible right resize target fills the gutter.
* **Native System Menu**: Always register the platform application menu with `Settings...` (`⌘,` on macOS / `Ctrl+,` elsewhere), `Toggle Sidebar` (`⌘B`), standard `Edit` clipboard roles, and `Window` controls.

---

## 5. Radius, Elevation & Group-Chat Primitives

* **Radii**: Use the shared 12px, 14px, and 16px radii (`rounded-md`, `rounded-lg`, `rounded-xl`) for controls, rounded rows, and panels respectively. Switches and pills use `rounded-full`. Use a subtle fill with a transparent border on form fields. Keep visible focus rings and validation borders. Use matching secondary buttons for peer actions on contact cards.
* **Elevation (Max 3 Tiers)**:
  1. Use spacing and surface color to group workspace regions. Reserve hairlines for data boundaries and controls that need them.
  2. `border + shadow-xs` for controls and embedded cards, with a wider `shadow-md` for the composer and interaction dock.
  3. `shadow-floating` — floating popovers (`@mention` picker, dropdown menus, Settings modal).
* **Message bubbles**. Use a neutral muted surface for each agent publication and a soft brand tint for user messages. Keep identity color on the agent name. Place a single-line source preview above the body with a left accent and a jump action. Keep timestamps and per-message actions outside the bubble.
* **Execution Trace Fold**. Group active agents in one card above the composer. Give each agent a compact row with their identity, live activity, timer, and Stop control together. Expand trace details beneath that row. Collapse completed activity into one compact summary outside the message body.
* **Agent identity**: Align the jelly avatar with the sender name. Inline mentions use a small avatar and the agent name in its identity color on the surrounding text baseline. Keep mention backgrounds transparent.
* **Activity**: In the live turn dock, show a thinking pose until a tool runs, a keyboard during execution, and an amber outline when the turn needs a response. Keep the text summary visible and respect reduced motion.
* **Mention confirmations**: Task-thread messages show inline approval and cancellation at mentions paused by the frequency guard. Live execution may expand while a turn runs. The finished activity summary remains one line and ends with elapsed time.
* **Quiet Back-Out Path**: `Cancel`, `Close`, and `Dismiss` always use neutral ghost/secondary styling—never red `destructive`.
* **Text Selection**: Keep desktop controls and navigation unselectable. Allow selection in editable fields, message bodies, code, and copyable paths. Use `select-text` on the content itself.
* **Pointer Cursor Rule (Mandatory)**: Every interactive control (`button`, `[role="button"]`, `select`, `a[href]`, `summary`, clickable rows, toggles, and `label[for]`) MUST use `cursor: pointer` (enforced globally in `app.css`); disabled controls use `cursor: not-allowed`.
* **Settings Copy**: Use group titles, control labels, and visible state to explain settings. Add helper text only when users need it to make a decision, such as granting tool permissions.
* **Full-Window Settings**: Settings open full-window inside the app (never as a cramped modal overlay), with a dedicated left navigation sidebar (`Back` button to the right of macOS traffic lights, `Esc` to exit) and a centered content column (`max-w-[740px]`) inside the same scrollable `workspace-panel` used for conversations. Keep the titlebar and navigation on the shared backdrop.
* **Modal Positioning**: Anchor dialogs at a fixed distance from the top of the viewport (`top-[12vh]`, horizontally centered with `left-1/2 -translate-x-1/2`, bounded by `max-h-[calc(88vh-3rem)]`) rather than vertically centering them at `top-1/2 -translate-y-1/2`, so headers do not jump as content height changes.

---

## 6. Component Architecture & File-Size Discipline

Frontend code MUST be modular, composable, and strictly bounded in size (mechanically enforced by `oxlint` `max-lines`):

* **File Line Budget (`oxlint` error)**: Every renderer component/module under `apps/desktop/src/renderer/` MUST stay **<= 220 non-blank, non-comment lines**. `App.tsx` is strictly a thin shell composer (~50–80 lines) — never embed sidebar lists, headers, modals, or resize handlers directly inside `App.tsx`.
* **UI Primitives (`src/renderer/src/components/ui/`)**:
  * All reusable primitives (`Button`, `Badge`, `Card`, `SectionLabel`, etc.) live in `components/ui/` using `class-variance-authority` (CVA) for variants, `cn()` (`clsx` + `tailwind-merge`) with caller `className` passed last, and a `data-slot="<name>"` root attribute.
  * Feature components MUST reach for `components/ui/` primitives before writing raw styled `<button>` / badge markup.
  * **Button Variants**: `default` (single affirmative CTA in royal blue `primary`), `secondary` (lower-emphasis sibling), `outline` (standalone/toolbar), `ghost` (icon buttons & row triggers), `destructive` (irreversible delete only—never Cancel/Close). Match `size` (`default`, `sm`, `xs`, `icon`, `icon-sm`, `icon-xs`) to surrounding row height.
* **Feature-Folder Decomposition**:
  * `src/renderer/src/app-shell/` — app-level lifecycle hooks (`use-document-theme.ts`, `use-desktop-menu-events.ts`, `use-sidebar-resize.ts`).
  * `src/renderer/src/components/sidebar/` — split by responsibility (`WorkspaceSidebar`, `SidebarHeader`, `SidebarProjectList`, `SidebarThreadList`, `SidebarAgentList`, `SidebarFooter`).
  * `src/renderer/src/components/thread/` — split by responsibility (`ThreadWorkspace`, `WorkspaceHeader`, `ThreadComposer`, `EngineProbeCard`).
  * `src/renderer/src/components/settings/` — split by layout & section (`SettingsPage`, `SettingsSidebar`, `SettingsGroup`, `GeneralSettingsSection`, `EnginesSettingsSection`).
* **Single Responsibility per Component**: One component file owns one visual region or stateful concern; extract custom hooks (`use-*.ts`) when DOM listeners, persistence, or IPC wiring appear.

---

## 7. React Rendering & Streaming Performance Rules

Because multiple coding agents stream tokens and tool traces concurrently, renderer code MUST prevent unnecessary re-renders by construction:

* **Atomic Zustand Selectors Only**: Never call `useStore()` without a selector, and never subscribe a container to an entire hot map (e.g., `messagesByThread`). Always select the narrowest slice or keyed entry needed (`useThreadMessagesStore((s) => s.messagesByThread[threadId] ?? EMPTY_MESSAGES)`).
* **Stable Fallback References**: Never write inline `?? []` or `?? {}` inside selectors or props passed to memoized children; use module-level frozen constants (`EMPTY_MESSAGES`, `EMPTY_AGENTS`).
* **Isolate Streaming Hot Paths with `React.memo`**: Wrap list items (`MessageItem`, sidebar rows, `WorkspaceSidebar`, `ThreadComposer`) in `memo()` so streaming tokens in the active turn never re-render or re-parse Markdown for historical messages or unrelated panels.
* **Frame-Batched Stream Updates**: Coalesce burst `message_delta` / `thinking_delta` WebSocket events per animation frame (`requestAnimationFrame`) so store updates run at most once per 16ms display frame.
* **Keep Local Input State Local**: Composer draft text and popover state live inside `ThreadComposer`, never in global stores that would re-render the message timeline on every keystroke.

---

## 8. Internationalization (i18n) Rules

* **English Source of Truth**: Every user-visible string in both Electron Main (menus, native dialogs) and Renderer passes through `i18next` with a stable dotted key and an inline English default (`t('sidebar.projects', 'Projects')`), mirrored in the canonical English catalog (`en.json`).
* **Catalog Updates**: Add, update, or remove matching keys in all supported locale catalogs together. Preserve interpolation placeholders across languages and include any additional plural forms the locale requires.
* **Lazy Non-English Catalogs**: Non-English locale JSON files are loaded lazily on demand and live strictly as data catalogs under the desktop `i18n/locales/` directory—never hardcoded inside TypeScript components.
* **Platform Shortcuts**: Always format modifier keys dynamically (`⌘` on macOS, `Ctrl+` on Windows/Linux).
