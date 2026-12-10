# Complete provider sign-in and sign-out

Agent Engines settings should offer a direct way to sign in for engines that require authentication. Antigravity is the reported example of a provider flow that opens its sign-in page and returns a token to complete authentication.

Opening a terminal for every provider creates an extra step for native browser flows. Settings also needs a sign-out action for providers whose CLI can clear the selected profile's saved authentication.

## Acceptance criteria

- Show a **Sign in** action for engines that require authentication and have a supported provider sign-in flow.
- Start supported background browser flows directly. For Antigravity, confirm **Open Terminal** before launching the selected native CLI for either sign-in or sign-out. Show provider-specific guidance for flows that require a choice, a prompt, or a manually pasted authorization code.
- For Antigravity, follow the native CLI's Google sign-in instructions and enter any browser-issued authorization code in the same terminal when prompted.
- Show **Sign out** only where a native command can clear the selected CLI profile. Refresh the actual provider status after the command and report timeout, conflicts, and failures.
- Use the resulting provider authentication state for engine requests and refresh the sign-in status when the engine can report it.
- Keep API tokens and OAuth credentials under the provider CLI's control. Cowoo consumes the CLI's authentication state, as defined by the [technical design](../../../WINDOWS_AND_AGENT_INSTALLATION_TD.md#6-agent-engine-lifecycle).

| Provider | Sign in | Sign out from Cowoo |
| --- | --- | --- |
| Codex | `codex login` opens the browser from a background process. | `codex logout` |
| Claude Code | `claude auth login` opens the browser from a background process. | `claude auth logout` |
| Cursor CLI | `agent login` opens the browser from a background process. Setting `NO_OPEN_BROWSER` selects the terminal flow. | `agent logout` |
| Antigravity | **Sign in** asks for confirmation and opens the selected interactive `agy`. If Google displays an authorization code, enter it at the original CLI prompt. | **Sign out** asks for confirmation and opens the CLI for `/logout`. Both terminal actions are unavailable for custom ACP profile directories because the interactive CLI cannot select them. Read-only ACP status uses the configured profile. [Google authentication instructions](https://antigravity.google/docs/install/?tab=cli) |
| Pi | Open the CLI and enter `/login` to choose a provider. | Pi requires a provider in `pi auth logout <provider>`. Settings currently has no provider selector for sign-out. |
| OpenCode | `opencode auth login` requires a provider selection and may prompt for input. | OpenCode requires provider or account selection to log out. |
| CodeBuddy Code | Open the interactive CLI, choose a login method, and follow its browser prompts. | Use the provider's interactive `/logout` command. |
| DeepSeek Harness and custom ACP | Settings currently has no built-in login flow for these engines. | Settings currently has no built-in sign-out flow for these engines. |

## Verification

- The previous build let a mode-less POST inherit the terminal mode. This reproduced with an older Antigravity sign-in and with Antigravity sign-out. Each terminal-only endpoint now returns `409 terminal-required` for a background request. An explicit terminal request returns `202` only after launching the selected CLI.
- Antigravity's previous ACP browser flow could open the browser but left users without an interactive input when Google required a code. Cowoo now starts plain `agy` in a terminal only on an explicit request. The managed 1.5.28 CLI lists the custom directory flags under `agy acp --help`. Its top-level interactive help does not list those flags.
- The macOS arm64 test build used an isolated Antigravity CLI fixture. Cancel sent no sign-in request. **Open Terminal** made one request, launched the selected CLI with a TTY, and displayed the authorization-code instructions. Settings then read the simulated signed-in state. A custom ACP directory kept read-only status and rejected native authentication.
- The real CLI's help advertised no dedicated logout subcommand. An isolated `--print /logout` attempt exited during initialization, so a non-interactive logout could not be verified. Google's published logout flow uses `/logout` in the CLI prompt. The probe left live account authorization untouched. [Antigravity ACP](https://antigravity.google/docs/ide/extensions/acp/#authentication) [Antigravity logout](https://antigravity.google/docs/install/?tab=cli#managing-your-session-logging-out)
- The macOS arm64 test build started its bundled daemon with an isolated data directory. CLI fixtures exercised browser sign-in startup, the native terminal fallback, a simulated browser callback, and direct sign-out. The Antigravity fixture verified that Settings kept the current status while waiting for `/logout` and refreshed after the CLI reported signed out.
- With an isolated credential store, the real Codex CLI reported signed in to Cowoo. The daemon rejected an unauthenticated sign-out request, ran `codex logout` for an authenticated request, and confirmed the signed-out state.
- Live Google account authorization and Windows terminal execution remain pending.
