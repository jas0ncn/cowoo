# Cowoo Connectors & Feishu Integration Guide

Cowoo's **Connectors** platform lets you collaborate with your local Cowoo workspace from remote chat channels while keeping source code, agent sessions, and credentials strictly on your machine. **Feishu / Lark** is the first supported provider.

---

## 1. Quick Start & Onboarding

### Official QR Scan (Recommended)

1. Open **Settings → Integrations → Connectors → Feishu / Lark**.
2. Click **Connect with Feishu QR**.
3. Scan the QR code with the Feishu or Lark mobile app and confirm.
   * In one step, Cowoo registers or binds the bot, enables bot capabilities and event delivery, detects **Feishu CN** vs. **Lark Global**, verifies granted permissions, and adds your account to the **Owner Allowlist**.

### Manual Fallback (IT-Provisioned Apps)

For enterprise environments with pre-provisioned bots, expand **Advanced: Enter App ID & Secret manually** to store your App ID and App Secret locally, then authorize your account via **Add via Pair Code** (send the generated 6-digit code in a direct message to your default bot within 5 minutes) or by entering your user identifier manually.

---

## 2. Two-Tier Feishu Permission Model

| Tier | Scope Coverage | Purpose |
| :--- | :--- | :--- |
| **Required Core** | Messaging, direct messages, group `@Bot` mentions, group creation & updates, bot invitations, and file/image attachments | Powers direct chats, group `@Bot` replies, synced project/thread groups, multi-bot invites, live-updating response cards, and image/file sharing. |
| **Optional Enhanced** | All group messages (mention-free) and basic user profile lookup | Enables mention-free replies in synced groups (a sensitive permission that may require workspace admin approval) and immediate owner display-name resolution on QR scan (without it, Cowoo automatically links your identity on your first inbound message). |

If verification detects any missing required permissions, Cowoo displays a **Missing Permissions** banner showing only the missing items, a **Copy Batch JSON** helper for the developer console, an **Open Platform** link, and a **Re-check** action.

---

## 3. Three Connection Levels

1. **Global Default Bot**: Configured in **Settings → Connectors**. Serves as the fallback speaker for synced groups and handles 6-digit pairing direct messages.
2. **Dedicated Agent Bot (Optional)**: Configured in the **Connectors** section inside an Agent's profile dialog. Enables 1:1 direct messaging with that specific agent from Feishu or Lark (Global Agents require selecting a **Default Direct-Chat Project**) and automatically joins active synced project groups (up to 15 bots per group).
3. **Project & Task Thread Channels**:
   * **Project Topic-Message Group** (Project settings → **Connectors**): Creates a private Feishu/Lark topic group for the project. Each new root topic starts a new Cowoo Task Thread, and replies inside that topic continue the thread.
   * **Standalone Task Thread Group** (Thread menu or sidebar right-click → **Sync to channel...**): Creates a private standard chat group synced to a single Task Thread. Disabled when the project already has a Project Topic-Message Group to prevent duplicate routing.

---

## 4. Remote Commands, Interactions & Sync Behavior

```mermaid
flowchart LR
  Msg["Inbound Feishu / Lark Message"] --> Allow{"In Owner Allowlist?"}
  Allow -->|No| Ignore["Silently Ignore"]
  Allow -->|Yes| Paused{"Channel Paused?"}
  Paused -->|Yes| Notice["Reply 'Sync is paused' (Allow /status)"]
  Paused -->|No| Route["Route to Target Thread or Direct Chat"]
  Route --> Turn["Run Agent Turn & Stream Card Updates"]
  Turn --> Long{"Exceeds Card Limit?"}
  Long -->|No| Done["Show Complete Reply in Card"]
  Long -->|Yes| File["Truncate Card & Attach Full .md File"]
```

* **Slash Commands**: `/stop` (abort active turns), `/status` (compact sync and thread status), `/agents` (project roster), and `/learn [focus]` (trigger agent learning).
* **Approvals & Handoff Guards**: Reply `/allow`, `/allow-session` (when offered), or `/deny` directly in chat to resolve paused approvals or guarded handoffs.
* **Agent Questions**: Multi-question prompts are sent sequentially one question at a time (`[1/N]`). Reply with option numbers (`1`, `1,3`), free text (when allowed), or `/dismiss`. Questions marked as secret are never sent over remote chat and direct you to answer in Cowoo Desktop.
* **Pause vs. Disconnect**:
  * **Pause** keeps the channel binding, stops outbound syncing, and ignores inbound turns after sending one *"Sync is paused in Cowoo."* notice (`/status` remains functional, and missed messages are not backfilled on resume).
  * **Disconnect** removes the binding, leaves the Feishu/Lark group and its message history intact, and removes Cowoo bots from the group on a best-effort basis (dedicated agent bots first, creating bot last).
* **Long Outputs**: Replies stream in place via periodic card updates within Feishu's card size and edit-window limits. Responses exceeding the card budget truncate cleanly and attach the complete Markdown reply as a `.md` file.

---

## 5. Security & Agent Guardrails

* **Local Secret Protection**: Bot App Secrets are encrypted locally using the system Keychain (with a restricted local key fallback) and never appear in chat transcripts, UI summaries, or diagnostic logs.
* **Fail-Closed Owner Allowlist**: Inbound messages from anyone outside the Owner Allowlist are silently ignored with zero saved records and zero AI usage.
* **Desktop-Only Approval for Changes**: Agents can inspect connector status and setup guidance as read-only context, but configuring bots, starting pairing, connecting channels, or managing bindings always requires explicit one-time approval in Cowoo Desktop (`Allow once` / `Deny`).
* **No Plaintext Secrets & Remote Lockout**: Agent tools reject plaintext App Secrets and instead present a Desktop-local QR authorization card (with a collapsed local-only manual fallback). Turns triggered by inbound remote chat messages cannot invoke credential, pairing, or disconnect actions.
