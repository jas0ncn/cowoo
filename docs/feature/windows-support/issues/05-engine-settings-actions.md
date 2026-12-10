# Place engine actions next to the controls they affect

The Agent Engines settings showed a redundant Sign in action after authentication and placed Install below the row containing Models.

## Acceptance criteria

- When the provider reports that the engine is signed in, hide Sign in. When the account is signed out and the row offers a sign-in action, omit the duplicate Signed out label. When sign-out is supported, reveal Sign out with red text on a white background when the pointer hovers over Signed in or the button receives keyboard focus.
- Sign out runs the provider's sign-out operation. On failure, retain the last known status and show an error. When sign-out is unsupported, Signed in remains a status label.
- Place Install immediately before Models and keep the two controls together when the engine row wraps. Retain the existing install eligibility rules, confirmation, progress, and error feedback.
- When Antigravity opens a terminal for sign-out, guide the user to enter `/logout`. Use the provider status check to confirm that sign-out was completed. See the [Antigravity CLI authentication guide](https://antigravity.google/docs/install/?tab=cli).
- When browser sign-in is pending or fails, offer an explicit terminal fallback. Use the returned launch mode to select the next instruction.
- Label terminal-only sign-in as Sign in via terminal. Use Sign out for either logout mode. A supported background sign-out runs directly. For terminal sign-out, show a confirmation dialog, send the terminal request only after Open Terminal is selected, and dismiss the dialog on Cancel or close.
