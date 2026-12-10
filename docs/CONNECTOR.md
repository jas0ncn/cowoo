# Cowoo Connectors & Feishu Integration Guide

Cowoo's **Connectors** platform lets you interact with your local Cowoo workspace from remote chat channels while keeping code, agent sessions, and credentials strictly on your machine. **Feishu / Lark** (`provider: 'feishu'`) is the first supported provider.

---

## 1. Quick Start (Official QR Scan)

1. Open **Settings → Integrations → Connectors → Feishu / Lark**.
2. Click **Connect with Feishu QR**.
3. Scan the QR code with Feishu or Lark mobile and confirm.
   * Cowoo uses `@larksuiteoapi/node-sdk` `registerApp()` (OAuth 2.0 Device Flow) to create or bind the Bot, enable Bot capability, request permissions, subscribe to `im.message.receive_v1`, detect `Feishu CN` vs. `Lark Global`, and pair your account's cross-app `union_id` into the **Owner Allowlist** in one step.
   * Daemon opens an outbound WebSocket connection, verifies granted permissions (`GET /open-apis/application/v6/scopes`), and enforces WebSocket event delivery (`PATCH /open-apis/application/v7/applications/:appId/config`).

### Manual Fallback (IT-Provisioned Apps)
Expand **Advanced: Enter App ID & Secret manually** to enter pre-provisioned credentials directly into Daemon's encrypted local store, then pair your account using **Add via Pair Code** (send the 6-digit code via DM to your default Bot within 5 minutes) or add your `union_id` manually.

---

## 2. Two-Tier Feishu Permission Model

| Tier | Tenant Scopes | Purpose |
| :--- | :--- | :--- |
| **Required Core** | `im:message`, `im:message:send_as_bot`, `im:message.p2p_msg:readonly`, `im:message.group_at_msg:readonly`, `im:message:readonly`, `im:message:update`, `im:chat:readonly`, `im:chat:update`, `im:chat.members:write_only`, `im:chat:create`, `im:resource` | Direct messages, group `@Bot` replies, group creation, multi-bot invites, streaming interactive cards, and image/file attachments (legacy broad `im:chat` is also accepted as satisfying the three granular chat scopes). |
| **Optional Enhanced** | `im:message.group_msg`, `contact:user.base:readonly` | `im:message.group_msg` enables mention-free group replies (high-sensitivity; may require workspace admin approval). `contact:user.base:readonly` resolves scanner display names and `union_id` immediately upon QR scan (without it, Cowoo auto-upgrades `open_id` → `union_id` on the first inbound message). |

If scope readback detects any missing required permissions, Cowoo shows a **Missing Permissions** banner with only the exact missing scopes, a **Copy Batch JSON** button (`{"scopes":{"tenant":[...],"user":[]}}`), an **Open Platform** deep link, and a **Re-check** action.

---

## 3. Triple Connect Levels

1. **Global Default Bot**: Configured in **Settings → Connectors**. Serves as the fallback speaker for synced groups and handles 6-digit pairing DMs.
2. **Dedicated Agent Bot (Optional)**: Configured in the bottom collapsed **Connectors** disclosure inside an Agent's profile dialog. Enables 1:1 DM directly to `(project_id, direct_agent_id)` (Global Agents require selecting a **Default Direct-Chat Project**) and automatically joins active synced project groups (`succeed_type=1`, batched ≤5 per call, up to 15 bots per group).
3. **Project & Task Thread Channels**:
   * **Project Topic-Message Group** (Edit Project → bottom collapsed **Connectors**): Creates a private Feishu group with `chat_mode: "group"` and `group_message_type: "thread"`. Each new root topic creates a Cowoo Task Thread; topic replies continue that thread.
   * **Standalone Task Thread Group** (Thread `···` menu or sidebar right-click → **Sync to channel...**): Creates a private Feishu group (`group_message_type: "chat"`) synced to one Task Thread. Disabled if the project already has a Topic-Message Group to avoid duplicates.

---

## 4. Remote Commands, Interactions & Sync Behavior

* **Slash Commands**: `/stop` (abort running turns), `/status` (compact sync & thread status), `/agents` (project roster), `/learn [focus]` (native Cowoo `/learn`).
* **Approvals & Handoff Guards**: Reply `/allow`, `/allow-session` (when offered), or `/deny`.
* **Questions (`ask_user`)**: Multi-question prompts ask sequentially one question at a time (`[1/N]`). Reply with option numbers (`1`, `1,3`), free text (when allowed), or `/dismiss`. Questions marked `isSecret: true` are never captured on Feishu and direct you to Cowoo Desktop.
* **Pause vs. Disconnect**:
  * **Pause** keeps the binding, stops outbound sync, ignores inbound turns after sending one *"Sync is paused in Cowoo."* notice (`/status` remains functional; no backfill on resume).
  * **Disconnect** deletes the binding, preserves the Feishu group and message history, and best-effort removes Cowoo Bot(s) from the group (other Agent Bots first, creating Bot last).
* **Long Outputs**: Streaming cards update in place every ~1.5s within Feishu's 26 KB / 13.5-day safety margins. Outputs exceeding the card budget truncate cleanly and attach the complete Markdown reply as a `.md` file.

---

## 5. Security & Agent MCP Guardrails

* **Local Secret Encryption**: Bot App Secrets are encrypted with AES-256-GCM (`node:crypto`) using a single macOS Keychain master key (`Cowoo Connector Master Key`, with `~/.cowoo/connector.key` `0o600` fallback) and never appear in API DTOs, WebSocket events, chat transcripts, or daemon logs.
* **Fail-Closed Allowlist**: Messages from senders outside the Owner Allowlist are silently ignored (zero DB writes, zero LLM tokens).
* **MCP Tool Controls**:
  * `list_connectors` and `get_connector_setup_guide` are read-only and auto-approved.
  * Mutating tools (`configure_connector_bot`, `start_connector_pairing`, `connect_project_channel`, `connect_thread_channel`, `manage_channel_binding`) are excluded from engine `autoApproveTools` and require explicit Desktop approval (`Allow once` / `Deny` only).
  * `configure_connector_bot` strictly rejects plaintext `app_secret` arguments and opens a Desktop-local QR Authorization Card (with collapsed local-only manual fallback).
  * Turns triggered by inbound remote Feishu messages cannot invoke credential, pairing, or disconnect write tools.
