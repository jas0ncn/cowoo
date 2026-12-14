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
| **Optional Enhanced** | Group history and basic user profile lookup | Enables on-demand native group history, optional mention-free replies in synced groups, and owner display-name resolution during QR setup. Workspace admins may need to approve the group permission. |

If verification detects any missing required permissions, Cowoo displays a **Missing Permissions** banner showing only the missing items, a **Copy Batch JSON** helper for the developer console, an **Open Platform** link, and a **Re-check** action.

---

## 3. Bots and Synced Groups

Cowoo uses role badges for Chief Bot and Agent Bot and shows each bot’s Feishu display name as its title. The setup and project instructions use the connected Chief Bot’s display name in Feishu mentions. Cowoo checks for name or bot ID changes in the background at daemon startup and when you open Connector settings, at most once a minute per bot.

- **Chief Bot** is the entry point for synced groups and handles 6-digit pairing codes. Deployments with Chief direct chat enabled share the Chief conversation with the Feishu account selected in Cowoo Desktop. That account must be verified through QR setup or a pairing code. Pairing codes are handled before direct chat. With Chief direct chat disabled, authorized direct messages get the guide to connected groups and Agent Bots.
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
* **Fail-Closed Owner Allowlist**: Direct chats and Cowoo-synced groups require an identity in the Owner Allowlist. Native groups start in Owner only mode.
* **Desktop-Only Approval for Changes**: Agents can inspect connector status and setup guidance as read-only context, but configuring bots, starting pairing, connecting channels, or managing bindings always requires explicit one-time approval in Cowoo Desktop (`Allow once` / `Deny`).
* **Chief Direct Chat**: In **Settings → Chief Agent → Feishu**, select your account and save. The list contains accounts verified by QR setup or a pairing code with the current Chief Bot. If an older allowlist entry does not appear, verify it again with that bot. Select **No account selected** and save to disconnect Chief direct chat. Cowoo retains the Feishu message relationship for replies and keeps the full Chief conversation in Desktop. Replies to Feishu requests return to the same direct chat. Chief approvals, profile material, internal coordination, and ordinary Desktop chat stay in Cowoo. When a quoted message cannot be identified, the bot asks for the relevant context.
* **No Plaintext Secrets & Remote Lockout**: Agent tools reject plaintext App Secrets and instead present a Desktop-local QR authorization card (with a collapsed local-only manual fallback). Turns triggered by inbound remote chat messages cannot invoke credential, pairing, or disconnect actions.


## 6. Native Feishu Group Collaboration

Invite a dedicated Agent Bot into an existing Feishu or Lark group and mention the bot to start a turn. A message that mentions multiple dedicated bots can start one turn for each bot. Each bot uses its own project workspace and keeps separate hidden Owner and collaborator conversations per group or topic. Global Agents use the default project selected in Agent Connectors.

In **Settings → Integrations → Connectors → Feishu / Lark → Native Group Collaboration**, **Owner only** restricts turn initiation to the Owner Allowlist. **Approve per request** sends an access request to the Owner's private bot chat and Desktop settings. An access request expires after 10 minutes. The Owner can allow the message once, authorize the sender for 24 hours, authorize the group, or deny the request. Revoke ongoing grants from Settings or use `/revoke <grant-id>` in the Owner DM. The DM accepts `/allow-once`, `/allow-user`, `/allow-group`, and `/deny` for pending access requests.

Collaborator turns run in Ask mode with browser access disabled. Codex can run commands within its read-only sandbox without prompting. Writes, network access, and other actions that require leaving the sandbox pause for Owner approval. Cowoo blocks administrative commands and mutating memory, identity, automation, workspace, and connector tools in those turns. Each sender can run one collaborator turn per bot at a time and start up to 10 turns per hour. Tool approvals appear in the Owner DM and Desktop settings. The group sees a waiting status while a turn is paused. Answer secret questions in Desktop settings.

The Owner can use `/status`, `/stop`, and `/clear` on the current bot conversation. `/clear` clears the Owner and collaborator engine resume handles for the current bot conversation. Feishu keeps the messages already sent to the group.

**Enhanced Group Context** lists the group history permission for each bot. QR setup requests the tenant scope `im:message.group_msg` and verification treats it as optional. If it is missing, copy the batch import JSON from Settings, grant the permission on Feishu Open Platform, publish the app, and re-check. Agents can then use `cowoo channel history`, `cowoo channel message <id>`, and `cowoo channel search` in the current group, with topic scope as the default where applicable. Feishu may restrict pre-join history, confidential groups, and external groups. Triggering messages, quotes, and supported forwards remain available through their existing permissions.

## WeChat Remote Connector (ClawBot / iLink)

WeChat (`provider: 'weixin'`) is a personal 1v1 remote entry powered by Tencent's official WeChat ClawBot + iLink Bot API (`https://ilinkai.weixin.qq.com`) using outbound HTTPS long-polling with zero public callbacks.

- **Security & Auth**: QR scan (`POST /ilink/bot/get_bot_qrcode?bot_type=3` + `GET /ilink/bot/get_qrcode_status`) supports `scaned_but_redirect` host switching, `need_verifycode` numeric PIN entry, `verify_code_blocked` / `expired` auto-refresh (up to 3 times), `confirmed`, and `binded_redirect`. Credentials (`bot_token` and recent tokens) are encrypted via `ConnectorSecretStore` and stored in SQLite migration v52 (`weixin_connector_account` and `weixin_connector_sessions`). `ilink_user_id` is locked as the sole Fail-Closed Owner; non-owner messages are dropped silently. `/api/connectors/weixin/*` routes are excluded from `AGENT_ROUTE_POLICIES` (`403 Forbidden` for `agent_turn` principals).
- **Session & Quota Safety**: `get_updates_buf` and `context_token` persist across daemon restarts. Receiving `ret === -14` or `errcode === -14` immediately halts polling and outbound delivery for 1 hour (`paused_reauth`) until re-scanned. Proactive replies enforce a 24-hour `context_token` TTL, a soft cap of 8 consecutive outbound messages, and a non-retrying `ret === -2` circuit breaker until the next inbound WeChat message.
- **1v1 Routing & Interactions**: Configure a Default Project and Default Agent in `Settings -> Integrations -> Connectors -> WeChat`, or switch context from WeChat with `/projects`, `/use <num|name>`, `/threads`, `/threads <num>` (`/thread <num>`), `/new [title]`, `/agents`, `@AgentName [msg]`, `/status`, `/stop`, and `/help`. Approvals, handoff guards, and sequential `AskUser` prompts work in plain text (`/allow`, `/allow-session`, `/deny`, option numbers, `/dismiss`; `isSecret` prompts remain Desktop-only). Inbound images and files decrypt via AES-128-ECB into Cowoo thread attachments; transcribed voice (`voice_item.text`) routes directly as text.
- **Local Testing Overrides**: `COWOO_WEIXIN_BASE_URL`, `COWOO_WEIXIN_CDN_BASE_URL`, `COWOO_WEIXIN_POLL_TIMEOUT_MS`, and `COWOO_WEIXIN_RETRY_DELAY_MS` allow pointing the daemon at a local mock iLink server (`packages/connector/src/providers/weixin/__fixtures__/mock-ilink-server.ts`) under isolated `pnpm dev:web`.
