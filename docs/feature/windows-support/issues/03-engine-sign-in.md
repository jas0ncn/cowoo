# Add provider sign-in actions

Agent Engines settings should offer a direct way to sign in for engines that require authentication. Antigravity is the reported example of a provider flow that opens its sign-in page and returns a token to complete authentication.

## Acceptance criteria

- Show a **Sign in** action for engines that require authentication and have a supported provider sign-in flow.
- Open the selected engine's provider-specific sign-in flow. For Antigravity, exercise the browser sign-in and token handoff end to end.
- Use the resulting provider authentication state for engine requests and refresh the sign-in status when the engine can report it.
- Keep API tokens and OAuth credentials under the provider CLI's control. Cowoo consumes the CLI's authentication state, as defined by the [technical design](../../../WINDOWS_AND_AGENT_INSTALLATION_TD.md#6-agent-engine-lifecycle).
