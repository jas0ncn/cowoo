# Cowoo Connectors & Feishu Integration Guide

Cowoo's **Connectors** platform lets you collaborate with your local Cowoo workspace from remote chat channels while keeping source code, agent sessions, and credentials strictly on your machine. **Feishu / Lark** is the first supported provider.

---

## 1. Quick Start & Onboarding

### Official QR Scan (Recommended)

1. Open **Settings → Integrations → Connectors → Feishu / Lark**.
2. In the two-step **Setup Guide**, select **Scan QR**, or use **Create Chief Bot via QR** in the bot list.
3. Scan the QR code with the Feishu or Lark mobile app and confirm.
   * In one step, Cowoo registers or binds the bot, enables bot capabilities and event delivery, detects **Feishu CN** vs. **Lark Global**, verifies granted permissions, and adds your account to the **Owner Allowlist**.
4. The guide updates in place after the scan and shows the Chief Bot’s Feishu name. Project topic groups and standalone thread groups become available in the second step. You can add an Agent Bot before or after connecting the Chief Bot. **Setup Guide** toggles visibility. Dismissal persists for the current state, and connecting a new Chief Bot or disconnecting it opens the guide again.

### Manual Fallback (IT-Provisioned Apps)

For enterprise environments with pre-provisioned bots, expand **Manual credentials** to store your App ID and App Secret locally, then authorize your account via **Add via Pair Code** (send the generated 6-digit code in a direct message to your Chief Bot within 5 minutes) or by entering your user identifier manually.

---

## 2. Two-Tier Feishu Permission Model

| Tier | Scope Coverage | Purpose |
| :--- | :--- | :--- |
| **Required Core** | Messaging, direct messages, group `@Bot` mentions, group creation & updates, bot invitations, and file/image attachments | Powers direct chats, group `@Bot` replies, synced project/thread groups, multi-bot invites, live-updating response cards, and image/file sharing. |
| **Optional Enhanced** | All group messages (mention-free) and basic user profile lookup | Enables mention-free replies in synced groups (a sensitive permission that may require workspace admin approval) and immediate owner display-name resolution on QR scan (without it, Cowoo automatically links your identity on your first inbound message). |

If verification detects any missing required permissions, Cowoo displays a **Missing Permissions** banner showing only the missing items, a **Copy Batch JSON** helper for the developer console, an **Open Platform** link, and a **Re-check** action.

---

## 3. Bots and Synced Groups

Cowoo uses role badges for Chief Bot and Agent Bot and shows each bot’s Feishu display name as its title. The setup and project instructions use the connected Chief Bot’s display name in Feishu mentions. Cowoo checks for name or bot ID changes in the background at daemon startup and when you open Connector settings, at most once a minute per bot.

- **Chief Bot** is the entry point for synced groups and handles 6-digit pairing codes. Ordinary authorized direct messages get a guide to connected groups and Agent Bots. Direct conversation is reserved for the future Chief Agent.
- **Agent Bot** gives one Cowoo agent a direct Feishu chat and a dedicated identity in synced project groups. Create or manage it in **Settings → Connectors → All Bots** or the agent’s **Connectors** tab. A global agent uses its **Default Direct-Chat Project**. Agent Bots automatically join active project groups up to the 15-bot limit.
- **Project Topic Group** can be created in **Settings → Connectors → Project Topic Groups** or **Project settings → Feishu Topic Group**. Each Feishu topic maps to one Cowoo Task Thread. Mention the Chief Bot by its Feishu display name in a new topic to route to the project Lead. Follow-up messages continue with the previously addressed agent unless an agent is explicitly mentioned.
- **Standalone Task Thread Group** syncs one existing Task Thread with a dedicated Feishu group. Choose **Create Feishu Group** from the thread menu or sidebar right-click menu. An unlinked thread can have a standalone group even when its project has a topic group. A linked thread shows a **Feishu** header pill and a **Feishu Group** sidebar action for its existing binding.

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
