# 04. Engine settings

Connect settings to the daemon's install preview and operation status. Open a confirmation dialog before submitting an installation. Explain the source, any runtime, where files go, engine selection, sign-in when required, and background behavior. Add managed version selection, manual update and uninstall controls. Use shared primitives and update every supported locale together.

**Acceptance:** Cancelling the dialog submits no install request. Confirming starts one operation. The workspace remains usable during installation. Reopening settings restores the latest operation status or outcome. Available actions distinguish an external CLI from a Cowoo-managed version.

**Progress:** Delivered by `settings`. The coordinator accepted the code and automated checks.

- Opening the dialog loads the preview. Confirm submits the operation, and closing the dialog aborts only the preview read. Polling lives in the app shell, so navigation does not stop the daemon's work or discard the result.
- The coordinator reran all 40 desktop store and catalog tests, passed renderer typecheck, and verified management keys and placeholders in all nine locales. Agent lint passed. The packaged interaction is still unverified.
- The update hint for a managed version now uses the managed update response and appears beside its controls. The existing hint tracks the selected external version. The coordinator reran renderer typecheck and all 40 desktop store and catalog tests after this change.
