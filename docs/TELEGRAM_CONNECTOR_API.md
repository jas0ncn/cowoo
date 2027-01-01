# Telegram connector local API

The Desktop client uses the authenticated daemon API at `/api/connectors/telegram`. Its REST operations require the local master credential. Agent-turn credentials cannot read this overview, change configuration, or make decisions. Bot tokens are accepted only as input to create or update a bot. Telegram errors are mapped to safe Cowoo codes and messages. Responses, events, and logs exclude bot tokens and credential storage fields.

## Configuration and decisions

Paths in the table are relative to `/api/connectors/telegram`. A successful mutation returns `{ "overview": … }`. Creating a bot, pairing, or binding request returns `201`. Other successes return `200`. Empty requests can omit their body.

| Method and path | Input and result |
| --- | --- |
| `GET /` | Returns the full overview. |
| `POST /bots` | `{role:"woo", token}` or `{role:"agent", agentId, token, defaultProjectId?}`. Verifies the bot before registration. |
| `PATCH /bots/:botId` | `{token?, enabled?, defaultProjectId?}`. A replacement token must identify the same bot. Woo Bot updates still accept the legacy `privateChatEnabled` input and ignore its value. Project agents use their home project. Global agents require an explicit default project that includes them. |
| `DELETE /bots/:botId` | Disconnects and removes this bot. |
| `POST /bots/:botId/switch-to-polling` | Call after the user explicitly confirms removing an existing webhook. Preserves pending updates. |
| `POST /pairings` | `{botId}`. Also returns `pairingId` and `startUrl`. Open it in Telegram. |
| `POST /pairings/:pairingId/confirm` | Confirms the candidate shown in the overview. |
| `DELETE /pairings/:pairingId` | Cancels the outstanding pairing. |
| `DELETE /owner` | Revokes the paired account. |
| `POST /binding-requests` | `{projectId, botId, fallbackAgentId?}`. Also returns `requestId`, `startGroupUrl`, and `bindCommand`. |
| `DELETE /binding-requests/:requestId` | Cancels the outstanding binding request. |
| `PATCH /bindings/:bindingId` | `{expectedRevision, projectId?, confirmRebind?, fallbackAgentId?}`. Changing projects requires `confirmRebind: true`. |
| `DELETE /bindings/:bindingId?expectedRevision=1` | Unbinds the specified location or the legacy group default. |
| `PUT /bindings/:bindingId/bots/:botId` | `{expectedRevision, enabled}`. Enables a bot for the binding after checking its project membership and Telegram membership. |
| `POST /join-requests/:requestId/decision` | `{decision:"approve"}` or `{decision:"deny"}`. Approving grants access to this binding's enabled bots. |
| `DELETE /bindings/:bindingId/grants/:userId` | Revokes this person's group access. |
| `POST /full-access-requests/:requestId/decision` | `{decision:"approve"}` or `{decision:"deny"}` for an existing pending request from before automatic owner authorization. Approval applies to the exact task and agent in the request. |
| `GET /deliveries?threadId=…` | Returns `{deliveries:[]}` for the thread, including the Woo main thread. |

## Overview and events

The shared Zod schemas live in `packages/shared/src/domain/telegram-connector-schema.ts` and are exported by `@cowoo/shared`. All IDs are strings. Times are Unix milliseconds. `bots[].id`, binding IDs, and request IDs are Cowoo identifiers. `bots[].telegramBotId`, `userId`, `chatId`, `messageId`, and `messageThreadId` are Telegram identifiers.

For the Woo Bot, `bots[].privateChatEnabled` reflects whether there is a confirmed paired account and the bot is enabled and eligible to poll. Read `status` for the current connection state. A legacy update containing only `privateChatEnabled` returns the current overview without restarting the bot. Existing databases use the same policy regardless of the saved Woo Bot private chat flag.

`bindings` is keyed by `id`. Different topics can share the same `chatId` and belong to different projects. Topic titles identify their locations in the project settings. `threadLinks` contains `{threadId, bindingId, url}` entries for current bindings to active Cowoo threads. Forum URLs open the topic directly. A basic group or a private non-forum group can have a mapping with `url: null`. Older snapshots without `threadLinks` parse as an empty list.

`telegram_connector_updated` carries the full `{kind, overview}` snapshot. Apply newer overview revisions from either REST or WebSocket. Re-fetch on reconnect. `telegram_delivery_updated` carries `{kind, delivery}`. Upsert by `delivery.responseMessageId`, comparing `updatedAt`, and re-fetch the thread's deliveries on reconnect. Several replies can share a `requestMessageId`. Each published reply has its own delivery record. The usual `message_created` and `message_updated` events carry Telegram source metadata in `message.origin.telegram`. `topic` distinguishes a regular chat, General, and a named topic even when the Telegram thread ID is absent. The source URL is nullable. Build links only from the supplied URL or the bot's username.

An overview after bot registration may look like this:

```json
{
  "overview": {
    "provider": "telegram",
    "revision": 1,
    "bots": [{
      "id": "bot-woo", "telegramBotId": "123456", "role": "woo", "agentId": null,
      "defaultProjectId": null, "username": "ExampleWooBot", "displayName": "Example Woo",
      "canJoinGroups": true, "enabled": true, "privateChatEnabled": false,
      "status": "connecting", "issue": null
    }],
    "owner": null, "pairing": null, "bindings": [], "threadLinks": [], "bindingRequests": [],
    "joinRequests": [], "grants": [], "fullAccessRequests": []
  }
}
```

- **Pairing.** The create response also has `"pairingId":"pair-1"` and `"startUrl":"https://t.me/ExampleWooBot?start=EXAMPLE_CODE"`. After the user presses Start, the next snapshot has `pairing.status: "awaiting_confirmation"` and `pairing.candidate: {"userId":"1234","username":"example","displayName":"Example Owner"}`. Confirming changes `owner` and marks the pairing `confirmed`. The paired account can send private tasks to the enabled Woo Bot once it connects. Woo runs tasks with its configured engine.
- **Project settings default.** The create response has `"requestId":"bind-1"`, `"startGroupUrl":"https://t.me/ExampleWooBot?startgroup=EXAMPLE_CODE"` and `"bindCommand":"/bind@ExampleWooBot EXAMPLE_CODE"`. An authenticated group selection or bind command changes the request status to `bound` and includes its `bindingId` in the same snapshot. The default handles locations without an exact binding. A conflict preserves the existing binding, sets `status: "conflict"`, includes its ID, and sets `issue.code: "already_bound"`. Rebinding uses the revision-checked mutation.
- **Link an existing thread.** The paired owner sends `/bind@ExampleWooBot <Cowoo thread link>` where the bot is already a member. Desktop can share the link on the first line and the addressed command on the second. A regular group binds as one unit. In a forum, each topic, including General, binds separately. The active task thread determines the project. The new `threadLinks` entry is available immediately. An existing Telegram mapping, standalone Feishu group binding, or Feishu topic link makes the thread ineligible for a new Telegram binding. The daemon reports `already_bound` and preserves the existing mapping. A project-level Feishu group alone leaves unlinked threads eligible.
- **Link from a Telegram prompt.** In an unused group or topic, the paired owner can mention the bot or send `/bind@ExampleWooBot` without arguments. Reply to the returned prompt with only the copied Cowoo thread link, or send `@ExampleWooBot <Cowoo thread link>` using a Telegram mention followed by the complete link. The bot accepts `cowoo://threads/<threadId>` and `cowoo-thread:<projectId>/<threadId>`. A prompt belongs to its exact chat or topic, issuing bot, and current pairing. After linking, the prompt is consumed. A fresh prompt replaces an earlier one for that bot at that location. A bare mention can request a prompt at a location that uses the legacy default. A valid task there still creates a thread under that default. For privacy-mode groups, use the addressed command and reply to the prompt. [Telegram Bots FAQ](https://core.telegram.org/bots/faq#what-messages-will-my-bot-get)
- **Bind a project before the first task.** The paired owner sends `/bind@ExampleWooBot project:<project name or ID>` in the target group or topic. Names must match exactly. Use the ID when more than one active project has the name. The binding stores the project and bot. On the first valid mention or `/cowoo` task, the daemon creates and links one thread. Each exact binding keeps its own bot settings and member grants. An unavailable or disconnected exact binding blocks that location from falling through to the group default.
- **Share a project from Desktop.** The project menu's **Connect Telegram** shares `cowoo://projects/<projectId>` on the first line and `/bind@ExampleWooBot project:<projectId>` on the second. Both lines must identify the same active project by ID. The paired owner sends the share in the target group or topic. The share uses the same deferred thread creation as the single-line project command.
- **Group access requests.** When Telegram delivers a valid mention of an enabled bot in a bound group or topic, an unapproved member can submit a `joinRequests` row by sending `@ExampleWooBot`, with or without task text. The daemon keeps one pending request per member and binding and retains the original message as the approval reference. The bot may acknowledge the first request in the original conversation. Send `/join@ExampleWooBot` when Telegram's Group Privacy limits delivery of plain mentions. [Telegram bot message delivery](https://core.telegram.org/bots/faq#what-messages-will-my-bot-get)
- **Group access decisions.** The confirmed paired account can approve a request by replying to its original mention or `/join` message in the same group and topic with `/approve@ExampleWooBot` and no arguments. The daemon matches the reply's `reply_to_message.message_id`, chat, binding revision, and receiving bot to the pending request. Approval from either Telegram or Desktop updates the request and adds a `grants` row in the same snapshot. The member must send a new message to run a task in Ask mode. Revocation removes the grant. Private chats remain available to the paired account. [Telegram Bot API](https://core.telegram.org/bots/api#message)
- **Paired account tasks.** New tasks from the confirmed Telegram account use the receiving agent's highest engine permission mode for the original turn in an enabled, bound group or enabled private chat. A same-thread handoff inherits the grant when its publication traces back to that task. A newer user message ends inheritance for the previous task. Collaborators and Woo cross-thread dispatches use Ask. The daemon rechecks the account and route before starting each engine. `/fullaccess@ExampleWooBot <task>` is a task alias. Cowoo API calls use the turn's scoped credentials and route policy.
- **Existing approvals.** `fullAccessRequests` continues to report pending and historical approvals. New tasks leave this array untouched. A valid pending approval runs only after an explicit Desktop decision. Approval advances the row to `approved`, and the daemon advances it to `consumed` at engine start. Denial, expiry, or invalidation prevents execution.
- **Read receipt.** An enabled bot attempts a 🫡 reaction on each accepted addressed group message. Telegram group settings can restrict reactions. Reaction errors are recorded independently of task delivery. [Telegram Bot API](https://core.telegram.org/bots/api#setmessagereaction)
- **Completion replies.** The first public reply goes back to the original Telegram message. A discussion pins its Telegram request when it starts, including when it starts from a same-thread handoff. `cowoo discussion close` publishes the summary to the original topic even if a later Desktop turn closes it. A successful turn can also send its last public reply there by explicitly setting `reply_to` to the original Telegram user message in the same thread. Handoffs, private discussion messages, intermediate explicit replies and unrelated Desktop publications stay in Cowoo. The daemon checks the original route at delivery and deduplicates each published reply by its message ID.
- **Replies.** `pending` and `sending` indicate unfinished delivery. `rate_limited` includes an `issue.retryAt`. `failed`, `uncertain`, and `cancelled` retain a safe reason and the count and IDs of accepted parts. An uncertain result requires inspection in Telegram before a human resends. Replies have their own delivery states.

Example error when a binding has changed since the user opened the dialog:

```json
{
  "error": {
    "code": "binding_changed",
    "message": "The Telegram group binding changed. Reload it and try again."
  }
}
```

Invalid input and bot credentials return `400`. Stale revisions, existing bindings, and conflicting roles return `409`. Missing records return `404`. A rate limit returns `429` and may include `retryAt`; a transient provider failure returns `502`. Daemon authentication can reject before the Telegram route runs, including `401` for a missing credential and `403` for an agent-turn credential. Existing webhook configuration is represented by `bot.status: "webhook_conflict"` and an issue in a successful bot overview. The setup links and bind command are returned only when the user starts the corresponding request.

## Local verification

Run from the repository root:

```sh
pnpm test packages/daemon/src/server/daemon-telegram.test.ts --testTimeout 15000
```

The test starts the daemon on loopback with a temporary Cowoo home, two fixture bots, and a mocked Telegram Bot API transport. It uses the real daemon REST and WebSocket paths and the real Cowoo agent publication route. The fixture covers independent bot credentials, owner confirmation, group selection, topic routing, private chats, group access approval by reply, exact-turn approval, and reply recovery without real tokens. Use Desktop to configure real bots for verification of Telegram's group selector and General topic behavior.
