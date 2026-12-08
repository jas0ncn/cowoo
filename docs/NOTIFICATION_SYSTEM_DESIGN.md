# Cowoo Notification System Design

> **Scope**: `packages/shared`, `packages/daemon`, `apps/desktop` (Electron Main + Renderer)

This document defines the event sources, delivery pipeline, settings model, suppression rules, and data contracts for Cowoo's desktop notification system.

---

## 1. Goals & Non-Goals

**Goals**

1. Surface background agent activity through native OS notifications so users can leave the app while a turn, automation, or approval wait is in progress.
2. Give users a master switch, per-type sub-switches, and an independent sound switch.
3. Keep notification policy in one place and the OS presentation layer thin.

**Non-Goals**

1. No external chat/issue integrations (Slack, Discord, Linear, GitHub). Notifications stay local to the desktop app.
2. No in-app notification inbox or message center. The Thread timeline remains the single history.
3. No remote push, mobile companion, or multi-device fan-out.
4. No notification scheduling unrelated to a concrete domain event.

---

## 2. Architecture & Layer Boundaries

The daemon already broadcasts every domain change over the WebSocket event bus (`DaemonWsEvent`). The notification system is a **consumer** of that stream, not a new event producer.

```mermaid
flowchart LR
  subgraph Daemon["packages/daemon (Pure Node 24)"]
    WS["WebSocket event bus\nDaemonWsEvent"]
  end

  subgraph Renderer["apps/desktop Renderer (React)"]
    Sync["DaemonSyncBridge\n(event fan-out)"]
    Dispatcher["NotificationDispatcher\n(policy: settings / focus / dedupe)"]
    Store["notification-settings-store\n(localStorage)"]
    SettingsUI["Settings -> General -> Notifications"]
  end

  subgraph Main["apps/desktop Main (Electron)"]
    Bridge["notification bridge\n(IPC handler)"]
    OS["Electron Notification\n(native OS surface)"]
  end

  WS --> Sync --> Dispatcher
  Store --> Dispatcher
  SettingsUI --> Store
  Dispatcher -->|"cowoo:show-notification"| Bridge --> OS
  OS -->|"cowoo:notification-clicked"| Bridge --> Sync
```

**Boundary rules**

* The **daemon produces events only**. It never knows whether a notification was shown and never imports `electron`.
* The **renderer owns notification policy**: reading settings, applying suppression/dedupe, composing localized title/body text, and deciding whether to notify.
* The **Electron Main process is presentation only**: it receives a fully composed payload over IPC, creates the OS `Notification`, and routes a click back to the renderer. It performs no policy or localization.

This preserves the daemon/Electron decoupling invariant while keeping notification decisions where the WebSocket stream, settings, and focus state already live.

---

## 3. Notification Event Catalog

Each notification is derived from an existing `DaemonWsEvent` or renderer-known state. No new daemon events are required.

Each type is independently configurable with a three-state delivery mode: **Off**, **When Unfocused**, or **Always**. The `Default mode` column below is the initial value before the user changes it.

| # | Notification type | Trigger source (existing) | Condition | Default mode |
| :-- | :-- | :-- | :-- | :-- |
| 1 | **Turn Completed** | `message_updated` | `senderType === 'agent'` && `status === 'done'` && `completedAt` set | When Unfocused |
| 2 | **Approval Required** | `interaction_requested` | `kind === 'approval'` | When Unfocused |
| 3 | **Question Asked** | `interaction_requested` | `kind === 'ask_user'` | When Unfocused |
| 4 | **Handoff Needs Confirmation** | `handoff_updated` | `guardReason` present (sliding-window guard tripped) | When Unfocused |
| 5 | **Turn Failed** | `message_updated` | `senderType === 'agent'` && `status === 'error'` | When Unfocused |
| 6 | **Automation Finished** | `automation_run_updated` | `run.status === 'done' \| 'error'` (terminal transition) | When Unfocused |

These six points cover the cases where the user must (a) know a background task finished, (b) act on a blocked agent, or (c) learn that something failed. They map directly onto existing contract fields, so the catalog stays a pure consumer of the current event bus.

### 3.1 Grouping for Settings

The six types collapse into three settings groups so the settings page stays readable. Each type still carries its own three-state delivery mode control.

| Group | Types |
| :-- | :-- |
| **Task activity** | Turn Completed, Automation Finished |
| **Needs your attention** | Approval Required, Question Asked, Handoff Needs Confirmation |
| **Failures** | Turn Failed |

---

## 4. Delivery Pipeline

### 4.1 Dispatch (renderer)

`NotificationDispatcher` runs inside the renderer, fed by the same event stream as `DaemonSyncBridge`. For each candidate event it:

1. Looks up the type's delivery mode and the master switch. If the master switch is off or the type's mode is `off`, it stops.
2. Resolves context (project name, thread title, agent name) from the workspace store.
3. Applies suppression (§5).
4. Applies dedupe/coalescing (§5.3).
5. Builds a localized `title` and `body`.
6. Calls `window.cowooDesktop.showNotification(payload)`.

### 4.2 Presentation (main)

The IPC handler validates the payload against the shared Zod schema, then creates an Electron `Notification`:

* `silent` is set from the payload's `sound` field (see §6.2).
* On `click`, Main focuses/restores the window, then emits `cowoo:notification-clicked` with the routing identifiers back to the renderer.
* Main never reads settings and never composes text.

### 4.3 Click routing (renderer)

The renderer listens for `cowoo:notification-clicked`, selects the target project and thread (or the Automations view for automation notifications), and focuses the relevant pane so the user lands on the exact context that fired the notification.

### 4.4 Notification text

The OS surface uses the **thread title as the notification title** and a **truncated detail as the body**, so a glance tells the user which conversation fired and what it is about.

| Type | Title | Body (detail) |
| :-- | :-- | :-- |
| Turn Completed | Thread title | The agent's reply text |
| Turn Failed | Thread title | The agent's error text |
| Approval Required | Thread title | The approval title/action (e.g. `Run command · Bash`) |
| Question Asked | Thread title | The question text |
| Handoff Confirmation | Thread title | The handoff content |
| Automation Finished | Automation name | The run output (error message on failure) |

Rules:

* **Truncation:** whitespace (including newlines) collapses to single spaces, then the body is cut to about 180 characters with a trailing ellipsis. Titles are not truncated in code; the OS decides how to elide them.
* **Automation exception:** automations have no thread, so their title is the automation name.
* **Fallbacks:** an unresolved thread falls back to "a conversation"; empty reply/error/question/handoff/automation detail falls back to a short localized phrase (`{{agent}} finished`, `{{agent}} failed`, `{{agent}} asked a question`, or "Open Cowoo to see the details.").
* **Coalescing:** when several Turn Completed events collapse in one thread, the body is prefixed with a reply count (`N replies · <latest detail>`) while the title stays the thread title.

---

## 5. Delivery Modes, Suppression & Dedupe Policy

### 5.1 Delivery modes

Each notification type is independently set to one of three modes. The mode fully determines focus behavior for that type; there is no hidden per-type special case beyond these three.

| Mode | Behavior |
| :-- | :-- |
| **Off** | Never notify for this type, regardless of window state. |
| **When Unfocused** | Notify only while the app window is unfocused, minimized, or hidden. While the window is focused and visible, this type stays silent. |
| **Always** | Notify whenever the event fires, even if the window is focused. The in-app inline card or trace may also be on screen; dedupe (§5.3) prevents repeats. |

Every type defaults to **When Unfocused** (see §3), so out of the box Cowoo never interrupts while the user is actively in the app. Users can raise any type to **Always** if they want action or failure events even while focused, or set it to **Off** to silence it entirely.

### 5.2 Master gate

When the master switch is off, the dispatcher performs no policy work and no IPC calls. It overrides every per-type mode. The sound switch is independent of per-type modes but subordinate to the master switch.

### 5.3 Dedupe & coalescing

To avoid notification storms during multi-agent or queued turns:

* **Per-thread coalescing window (~3s):** multiple `Turn Completed` events in the same thread collapse into one notification whose body reports the count (e.g., "2 replies in {thread}").
* **Type-level rate cap:** a soft cap of a handful of notifications per minute across all types; excess events are merged into the pending per-thread notification rather than dropped silently.
* **Terminal-only automations:** only the transition into `done`/`error` notifies; the `running` transition is ignored.
* **Idempotent ids:** each notification carries a stable dedupe key (`type + threadId + messageId/runId`); the dispatcher ignores a key it has already surfaced within the window.

---

## 6. Settings Model

Settings live in the renderer under a dedicated `notification-settings-store`, persisted to `localStorage` alongside existing UI preferences (language, compact sidebar). They are validated with a shared Zod schema so the persisted shape stays stable.

### 6.1 Settings hierarchy

```text
Notifications (master)                [总开关]
├── Sound                             [声音开关]   (independent of per-type modes)
├── Task activity
│   ├── Turn Completed                [Off | When Unfocused | Always]
│   └── Automation Finished           [Off | When Unfocused | Always]
├── Needs your attention
│   ├── Approval Required             [Off | When Unfocused | Always]
│   ├── Question Asked                [Off | When Unfocused | Always]
│   └── Handoff Needs Confirmation    [Off | When Unfocused | Always]
└── Failures
    └── Turn Failed                   [Off | When Unfocused | Always]
```

Characteristics:

* **Master switch defaults to on**; every per-type mode defaults to `when_unfocused`.
* **Master off** disables everything, including sound, and overrides all per-type modes.
* **Per-type mode** is a three-way choice (`off` / `when_unfocused` / `always`), not a boolean. Setting one type to `off` does not affect other types.
* **Sound switch** toggles whether eligible notifications play a sound. It does not gate which notifications appear.
* Turning a type `off` does not affect the in-app trace, timeline entries, or inline approval/question cards; those remain the source of truth.

### 6.2 Sound

Sound is delivered as part of the OS notification: when the sound switch is on, the IPC payload sets `sound: true` and Main creates the notification with `silent: false`, letting the OS play its default notification sound. When off, Main uses `silent: true`. This avoids bundling an audio runtime or a native audio dependency and keeps behavior consistent with each OS's Do-Not-Disturb and sound settings. Platform sound support follows each OS's native `Notification` capability; where the OS ignores the flag, the OS default applies.

### 6.3 UI placement

A new **Notifications** item appears in Settings under the **General** group, immediately after **Appearance**. The page contains the master switch, the sound switch, and the three grouped type sections. Each type renders a compact three-way selector (`Off` / `When Unfocused` / `Always`) rather than a toggle. Toggling the master greys out (but does not reset) the per-type selectors so users do not lose their choices.

### 6.4 Onboarding permissions page

The welcome guide's final **Recommended permissions** page (`components/welcome/WelcomePermissions.tsx`) gains a **Desktop Notifications** row alongside the existing OS-permission rows and the usage-statistics row. The row:

* Binds directly to the notification settings store's `enabled` flag (the same master switch as Settings). Its initial state reflects the default `enabled = true`.
* Shows the OS permission status (`Granted` / `Not granted` / `Unsupported`) using the same status treatment as the Full Disk Access row, so users see when the OS itself blocks notifications.
* When toggled on, persists `enabled = true` and triggers the OS notification prompt on platforms that require one; when toggled off, persists `enabled = false`. A **Check again** control re-reads the OS status after the user changes it in system settings.
* Remains optional: the user can continue without enabling notifications, exactly like the other recommended permissions.

Because notifications are cross-platform, the welcome guide's page gating (`guidePages` in `components/welcome/WelcomeGuide.tsx`, currently `isMac || usage.available`) also includes the permissions step whenever notifications are supported, so non-macOS users without usage statistics still see it.

---

## 7. Data Contracts (`packages/shared`)

A new `packages/shared/src/domain/notification-schema.ts` declares the single source of truth for notification types, settings, and IPC payloads. The daemon does not consume these; they exist for renderer↔main IPC validation and for the settings store.

```ts
NotificationTypeSchema = z.enum([
  'turn_completed',
  'approval_required',
  'question_asked',
  'handoff_confirmation',
  'turn_failed',
  'automation_finished'
])

NotificationDeliveryModeSchema = z.enum(['off', 'when_unfocused', 'always'])

NotificationTypeSettingsSchema = z.object({
  turnCompleted: NotificationDeliveryModeSchema.default('when_unfocused'),
  approvalRequired: NotificationDeliveryModeSchema.default('when_unfocused'),
  questionAsked: NotificationDeliveryModeSchema.default('when_unfocused'),
  handoffConfirmation: NotificationDeliveryModeSchema.default('when_unfocused'),
  turnFailed: NotificationDeliveryModeSchema.default('when_unfocused'),
  automationFinished: NotificationDeliveryModeSchema.default('when_unfocused')
})

NotificationSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  sound: z.boolean().default(true),
  types: NotificationTypeSettingsSchema
})

NotificationPermissionStatusSchema = z.enum([
  'granted',
  'denied',
  'undetermined',
  'unsupported'
])

DesktopNotificationPayloadSchema = z.object({
  dedupeKey: z.string().min(1),
  type: NotificationTypeSchema,
  title: z.string().min(1),
  body: z.string().min(1),
  sound: z.boolean(),
  projectId: z.string().min(1).nullable(),
  threadId: z.string().min(1).nullable(),
  automationId: z.string().min(1).nullable()
})

NotificationClickSchema = z.object({
  projectId: z.string().min(1).nullable(),
  threadId: z.string().min(1).nullable(),
  automationId: z.string().min(1).nullable()
})
```

### 7.1 Preload bridge additions (`apps/desktop/src/preload/index.ts`)

```ts
showNotification(payload: DesktopNotificationPayload): Promise<void>
onNotificationClicked(listener: (payload: NotificationClick) => void): () => void
getNotificationPermission(): Promise<NotificationPermissionStatus>
requestNotificationPermission(): Promise<NotificationPermissionStatus>
```

`showNotification` uses `ipcRenderer.invoke('cowoo:show-notification', payload)`; the Main handler validates the payload and rejects `senderFrame` mismatches, matching the existing IPC hardening pattern. Settings are not exposed to Main because they are renderer-owned.

`getNotificationPermission` and `requestNotificationPermission` back the onboarding row and the Settings page. Main derives the coarse status from the platform (`Notification.isSupported()` plus `systemPreferences.getNotificationSettings()` on macOS, with `unsupported` where the OS exposes no notification surface or status). `requestNotificationPermission` triggers the OS prompt on platforms that require one (typically by presenting a notification) and returns the resulting status. No prompt is shown when the OS already reports `granted` or `denied`.

---

## 8. Localization

Titles and bodies are composed in the renderer through i18n, so Main receives final strings and needs no locale awareness. New keys are added to every catalog under `apps/desktop/src/shared/i18n/locales/` (`en`, `zh-CN`, `zh-TW` at minimum, plus the other configured locales), using matching keys and interpolation placeholders. Thread titles and detail text are user data, so they are injected as values rather than translated; only the fallback phrases and the reply-count prefix use `notifications.*` keys (`agentFinished`, `agentFailed`, `questionFallback`, `detailFallback`, `turnCompletedBatchCount`, plus `someThread`/`anAgent`/`anAutomation`).

---

## 9. Edge Cases

* **Window closed vs minimized:** minimized/hidden windows still receive WebSocket events; notifications remain eligible. A closed/quit app produces no notifications because the renderer and daemon connection are gone.
* **Active-turn echo:** a type left at **When Unfocused** stays silent while the user watches its thread, so they are not pinged for what is on screen. Setting that type to **Always** intentionally notifies even while focused.
* **Guard-tripped handoffs:** surfaced once per guarded handoff; resolving or cancelling the card does not re-notify.
* **Missing context:** if a project/thread title cannot be resolved (e.g., deleted mid-flight), fall back to a generic body and still deliver the notification.
* **Automation without a thread:** automation notifications route to the Automations view on click and dedupe on `automationId + runId`.
* **Permission-denied OS:** if the OS blocks notifications (user OS setting), the Electron `Notification` silently no-ops; the app does not crash or retry. In-app inline cards and traces remain unaffected.
