# Windows Release

Windows 10 and Windows 11 x64 use the NSIS installer. `pnpm dist:win` builds an internal installer. The Build Windows workflow also builds internal installers when dispatched without publication. Internal installers leave application updates disabled.

## Signing and verification

Configure `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` as repository CI signing secrets. Set the `COWOO_WINDOWS_UPDATE_SIGNERS` CI variable to the comma separated SHA-256 fingerprints of trusted signer certificates. The workflow embeds the fingerprints in the Windows application and fails production packaging without signing configuration. A Windows release requires PowerShell 7 and AWS CLI v2. Before publication, the workflow verifies Authenticode on the installed executable and the installer, compares both signers with the configured fingerprints, and checks that `latest.yml` describes the signed installer bytes.

Windows verifies Authenticode and the signing certificate fingerprint before marking a downloaded or cached installer ready. A verified update installs on quit when automatic updates are enabled. For certificate renewal, first release a bridge build signed by the current certificate with both fingerprints embedded. Users who miss that build must manually install a release signed by the new certificate.

## R2 distribution

Build Windows publishes stable `vX.Y.Z` tags to the existing R2 bucket and public download domain. Configure `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `CLOUDFLARE_ACCOUNT_ID` as CI secrets. Set `R2_BUCKET` if the bucket differs from `cowoo-downloads`. The release script accepts the R2 credentials through the standard `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` environment variables.

The installer and its block map are immutable versioned objects under `windows/`. The stable download is `latest/Cowoo-Windows-x64-Setup.exe`. The updater reads `windows/latest.yml` after the referenced artifacts are publicly reachable. Conditional writes prevent an older release from advancing either the download alias or feed. Retry an interrupted publication with the original signed artifacts. To recover from a bad release, publish a corrected build under a new, higher version.

## Uninstall and data

Application upgrades and silent uninstalls keep all current user data. Interactive uninstall separately offers to remove the default Windows user data with preservation selected by default. Cleanup verifies the private data roots and their ownership markers before deleting any of the selected data. It unlinks junctions without entering their targets. It preserves nested Git repositories or worktrees, their parent directories, and the retained data root's ownership marker while removing the remaining Cowoo data. The uninstaller tells the user when it retained worktrees or repositories. A custom `COWOO_HOME` and the earlier experimental data locations stay outside automatic cleanup.
