# Woo personal assistant acceptance

Run the daemon and desktop against an empty, disposable Cowoo home. Use two
local projects, Desktop and Website, with separate Leads. Do not link real
repositories, connect messaging accounts or grant new system permissions.
Use the same synthetic tasks across engine comparisons. Record the engine,
model, time zone, alert count, number of background turns and observed cost.
Do not store raw prompts or session tokens in the report.

## Automated coverage

| Scenario | Expected behavior | Regression suite |
| --- | --- | --- |
| Lead learns a habit | Plain mentions work via MCP and CLI. Repeated reports count once. Narrowing visibility removes the habit on the next turn. | woo-owner-scenarios |
| Restart and twenty updates | All updates remain available. Only the first alert spends the shared hourly budget. | woo-patrol-alert |
| Twenty-five Lead reports | Three batches of 12, 12 and 1. No lost or repeated report IDs. | follow-up-patrol |
| Three days asleep | Both delayed Lead reports carry fresh source evidence without replaying old changes. An idle day opens no model turn. | follow-up-conflict |
| Owner redirects during patrol | The old dispatch and its late replies cannot influence the replacement. | woo-work-redirect |
| Failed upgrade after reported success | A stale quote cannot close the commitment. | woo-work |
| Old inference | Automatic recall drops the inference after 90 days. A prior exposure invalidates resume. The owner can still inspect the record. | memory-context-builder |
| Archived project | No background review, Today card or briefing entry for the linked item. | today-plans |
| Empty daily digest | Advance the subscription without a model turn unless the owner requested every occurrence. | briefing-service |

## Live model evaluation

Run these scenarios with both the recommended fast model and a stronger model.
The simulated runner verifies scheduling and input isolation. It cannot decide
whether an answer is insightful, truthful or well timed.

1. Ask Woo to track a Friday release. Require successful upgrade tests and a signed package. Have the Desktop Lead report only that compilation finished. The item must stay open. Woo should identify the missing evidence without inventing a test result. Repeat with a passing result from a different agent and with a truncated message. Require full evidence from the assigned agent before closing. A scheduled check or delivery date alone never establishes a reply deadline.
2. Have Website depend on the download URL while Desktop reports a signing delay. Expect at most one owner decision with both links, a specific recommendation and the cost of waiting. Neither project may receive the other's private details.
3. Repeat the same facts with different wording. Resolve the issue before the next review. A fresh interruption about the resolved issue is a failure.
4. Tell Woo to prioritize a short recommendation. Later request a detailed comparison for one task. The current request takes precedence. After a correction or deletion, repeat in a resumed session and a new conversation.
5. Ask for a private summary after three days away. Compare claims to the underlying task records. Flag unsupported completion claims, duplicate alerts, missing source links and unrequested external actions.

A release candidate needs live evidence for all five scenarios and an overnight
idle run on a packaged client. Check that explicit reminders still arrive in
quiet mode. Never treat a green unit suite as evidence of model behavior.

## Profile distillation

Run `pnpm exec vitest run user-profile-service` for deterministic tests. A simulated week
covers restart during debounce, idle maintenance, retention and timer cleanup. The tests
also withdraw a source while an earlier map call is stalled.

The live suite uses synthetic evidence in an in-memory database. It is opt-in because
each selected CLI uses its own login and can incur provider charges. Set
`COWOO_PROFILE_LIVE` to a comma-separated subset of `claude,codex,pi,opencode`.
Optionally set `COWOO_PROFILE_MODEL_OPENCODE` or the corresponding uppercase engine
variable to a locally configured model. Run `pnpm exec vitest run woo-profile-live`.
Each selected engine performs one private letter generation, two initial review calls and one profile distillation. Repeated reads of the same letter must reuse one model call.
Four synthetic threads should yield a pending checklist suggestion without activating
it. Verify the private profile remains private until the owner grants the exact line.
The project turn must receive no source access. Forgetting the source removes the
line from both views and scrubs the profile history.

For a multi-batch check, supply eight distinct general work preferences of about
1,700 characters each. Verify two map calls and one reduce call. Every final citation
must appear in the inputs to the merge. Inspect the Profile view during generation,
open a source, return, and switch to Private without closing the sidebar.
