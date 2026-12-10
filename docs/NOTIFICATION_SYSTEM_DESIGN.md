# Cowoo Notification System Design

This document defines the product goals, event catalog, delivery behavior, suppression rules, and settings experience for Cowoo's desktop notification system.

---

## 1. Goals & Non-Goals

**Goals**

1. Surface background agent activity through native OS notifications so users can step away from the app while a turn, automation, or approval request is in progress.
2. Give users clear controls: a master switch, per-type delivery modes, and an independent sound switch.
3. Route notification clicks directly back to the exact Project, Thread, or Automation that triggered the alert.

**Non-Goals**

1. No external chat or issue-tracker integrations (such as Slack, Discord, Linear, or GitHub). Desktop notifications stay local to the desktop app.
2. No in-app notification inbox or message center. The Thread timeline remains the single conversation history.
3. No remote push, mobile companion, or multi-device notification fan-out.
4. No arbitrary notification scheduling unrelated to a domain event.

---

## 2. Product Flow & Boundaries

```mermaid
flowchart LR
  Event["Agent / Automation Activity"] --> Gate{"Master Switch On?"}
  Gate -->|No| Drop["Suppress OS Notification"]
  Gate -->|Yes| Mode{"Per-Type Mode & Window Focus"}
  Mode -->|Suppressed| Drop
  Mode -->|Eligible| Dedupe["Coalescing & Dedupe Check"]
  Dedupe --> OS["Native OS Notification"]
  OS -->|User Clicks| Focus["Bring Cowoo to Foreground & Open Target"]
```

**Product Boundaries**

* **Timeline remains source of truth**: Turning off a notification type or silencing sound never hides or alters in-app timeline messages, execution traces, or inline approval and question cards.
* **OS-native presentation**: Desktop notifications honor the operating system's native notification permissions, sound behavior, and Do Not Disturb settings.

---

## 3. Notification Event Catalog

Each notification maps directly to a meaningful agent or automation milestone where the user needs to know that background work finished, requires input, or failed.

Each notification type supports an independent three-state delivery mode: **Off**, **When Unfocused**, or **Always**.

| # | Notification Type | When It Triggers | Default Mode |
| :-- | :-- | :-- | :-- |
| 1 | **Turn Completed** | An agent finishes replying in a thread or direct chat | When Unfocused |
| 2 | **Approval Required** | An agent pauses and requests explicit user approval before continuing | When Unfocused |
| 3 | **Question Asked** | An agent asks the user a clarifying question and waits for an answer | When Unfocused |
| 4 | **Handoff Needs Confirmation** | An automatic multi-agent handoff trips the safety guard and pauses for confirmation | When Unfocused |
| 5 | **Turn Failed** | An agent turn ends with an error | When Unfocused |
| 6 | **Automation Finished** | A background automation run reaches completion or failure | When Unfocused |

### 3.1 Settings Grouping

To keep Settings clean and scannable, the six notification types are organized into three groups while retaining individual three-state controls:

| Group | Notification Types |
| :--- | :--- |
| **Task activity** | Turn Completed, Automation Finished |
| **Needs your attention** | Approval Required, Question Asked, Handoff Needs Confirmation |
| **Failures** | Turn Failed |

---

## 4. Content & Click Navigation

### 4.1 Notification Text

Native notifications display the **thread title as the title** and a **concise detail preview as the body**, allowing users to tell at a glance which conversation fired and what happened.

| Type | Title | Body |
| :--- | :--- | :--- |
| **Turn Completed** | Thread title | Agent's reply text |
| **Turn Failed** | Thread title | Agent's error message |
| **Approval Required** | Thread title | Approval action summary (e.g., `Run command · Bash`) |
| **Question Asked** | Thread title | Question text |
| **Handoff Needs Confirmation** | Thread title | Handoff summary |
| **Automation Finished** | Automation name | Run summary (or error message on failure) |

**Formatting Rules**

* **Whitespace & truncation**: Line breaks and extra whitespace collapse to single spaces, and body text truncates cleanly around 180 characters with a trailing ellipsis. Titles rely on the OS for elision.
* **Automation exception**: Automations have no thread, so their title uses the automation name.
* **Graceful fallbacks**: If a thread cannot be resolved, the title falls back to a generic conversation label. If detail text is empty, the body falls back to a concise localized phrase (for example, `<Agent> finished`, `<Agent> failed`, `<Agent> asked a question`, or `Open Cowoo to see the details.`).
* **Coalesced replies**: When multiple replies in the same thread collapse into one alert, the body is prefixed with the reply count (for example, `2 replies · <latest detail>`).

### 4.2 Click Routing

Clicking any desktop notification restores and focuses the Cowoo window and navigates directly to the originating Project and Thread (or to the Automations view for automation alerts), placing focus on the relevant pane.

---

## 5. Delivery Modes, Suppression & Deduplication

### 5.1 Delivery Modes

Every notification type is governed by one of three explicit modes:

| Mode | Behavior |
| :--- | :--- |
| **Off** | Never show a desktop notification for this type, regardless of window state. |
| **When Unfocused** | Notify only while the Cowoo window is unfocused, minimized, or hidden. Stay silent while the user is actively viewing the app. |
| **Always** | Notify whenever the event occurs, even while the Cowoo window is focused and visible. |

All six types default to **When Unfocused**, so Cowoo never interrupts users while they are already looking at the app, while still alerting them when working elsewhere.

### 5.2 Master Gate

When the master **Notifications** switch is turned off, all desktop notifications and sounds are suppressed regardless of individual type settings. Toggling the master switch off greys out—but preserves—each per-type choice so users never lose their configuration.

### 5.3 Deduplication & Coalescing

To prevent notification storms during multi-agent collaboration or queued turns:

* **Per-thread coalescing (~3 seconds)**: Multiple **Turn Completed** events in the same thread within a short window merge into a single notification showing the reply count and latest detail.
* **Rate cap**: A soft cap limits notifications per minute across all types; excess events merge into pending per-thread notifications rather than flooding the desktop.
* **Terminal-only automations**: Automations notify only when finishing or failing—starting a run never triggers an alert.
* **Idempotent deduplication**: Each message, interaction request, handoff confirmation, or automation run is deduplicated so the same event does not alert twice within the active window.

---

## 6. Settings & Onboarding Experience

### 6.1 Settings Hierarchy

```text
Notifications (master switch)
├── Sound (independent of per-type modes)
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

* **Defaults**: The master switch and sound switch default to **On**; every per-type mode defaults to **When Unfocused**.
* **Independent sound control**: Turning sound off mutes eligible notifications without suppressing visual alerts. Sound respects each OS's native notification settings and Do Not Disturb mode.
* **Settings placement**: Located under **Settings → General → Notifications**, immediately following **Appearance**.

### 6.2 Onboarding Permissions Step

The welcome guide's **Recommended permissions** page includes a **Desktop Notifications** row alongside other system permissions:

* Bound directly to the master **Notifications** preference (defaulting to enabled).
* Displays current OS permission status (**Granted**, **Not granted**, or **Unsupported**) so users immediately see if the OS is blocking alerts.
* Enabling the toggle on platforms that require OS authorization triggers the native permission prompt, accompanied by a **Check again** action after adjusting system settings.
* Remains completely optional so users can proceed without enabling notifications, and is shown on all platforms where desktop notifications are supported.

---

## 7. Localization

All notification labels, fallback phrases, and reply-count prefixes are localized across all supported languages (English, Simplified Chinese, Traditional Chinese, and other configured locales). User-authored content—such as thread titles, automation names, and agent reply snippets—is inserted verbatim without translation.

---

## 8. Edge Cases

* **Minimized vs. quit**: Minimized or hidden windows continue to deliver eligible desktop notifications; closing/quitting Cowoo stops notifications because the app is no longer running.
* **Active-turn echo**: Types set to **When Unfocused** stay silent while the user watches the active thread; setting a type to **Always** intentionally notifies even while focused.
* **Guarded handoffs**: A paused handoff notifies once when the guard trips; approving or cancelling it does not re-notify.
* **Deleted context**: If a project or thread is deleted mid-flight, the notification falls back to generic labels and still alerts the user.
* **Automations without threads**: Automation notifications route to the Automations view on click and deduplicate per run.
* **OS-blocked notifications**: If the user denies notifications in system settings, Cowoo skips OS alerts gracefully without errors or retries while keeping in-app cards and timelines fully functional.
