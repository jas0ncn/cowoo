# Windows Release

Windows 10 and Windows 11 x64 use the NSIS installer. `pnpm dist:win` builds an internal installer. The [Release Windows workflow](../.github/workflows/release-windows.yml) also builds internal installers when dispatched without publication. Internal installers leave application updates disabled.

## Install and upgrade

On a first installation for the current user, setup lets the user choose the application location and the data location separately. The data directory defaults to `D:\.cowoo` when D: is a ready fixed drive and to `%LOCALAPPDATA%\.cowoo` otherwise. Setup uses the selected folder directly if it is named `.cowoo`, or creates a `.cowoo` subdirectory. Desktop preferences go under `desktop` and the database, projects, conversations, and managed engines go under `daemon`. `COWOO_HOME` overrides only the daemon data path.

Upgrades retain the existing program and data locations. App startup also recognizes existing data in the legacy `%LOCALAPPDATA%\Cowoo` directory.

## Signing and verification

Signing is disabled by default while the certificate is pending. To enable signing for a new release, configure `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` as repository CI signing secrets, set the `COWOO_WINDOWS_UPDATE_SIGNERS` CI variable to the comma separated SHA-256 fingerprints of trusted signer certificates, and set `COWOO_WINDOWS_SIGNING` to `1`. With signing enabled, the workflow embeds the fingerprints in the Windows application, requires the signing configuration, and verifies Authenticode and the configured fingerprints on both the application executable and the installer. All releases require PowerShell 7 and AWS CLI v2 and verify that `latest-Windows.yml` matches the installer bytes.

Windows verifies Authenticode and the signing certificate fingerprint before marking a downloaded or cached installer ready. A verified update installs on quit when automatic updates are enabled. For certificate renewal, first release a bridge build signed by the current certificate with both fingerprints embedded. Users who miss that build must manually install a release signed by the new certificate.

## R2 distribution

Release Windows publishes stable `vX.Y.Z` tags to the existing R2 bucket and public download domain. Configure `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `CLOUDFLARE_ACCOUNT_ID` as CI secrets. Set `R2_BUCKET` if the bucket differs from `cowoo-downloads`. The release script accepts the R2 credentials through the standard `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` environment variables.

Release artifacts use the shared name `Cowoo-{version}-{platform}-{arch}.{suffix}`. The Windows installer is `Cowoo-<version>-Windows-x64.exe`. Its block map is only used for differential updates in R2 and is not uploaded to the GitHub release. The GitHub release publishes installers for manually downloading Cowoo; update manifests and block maps stay on R2.

The installer and its block map are immutable versioned objects under `windows/`. The stable download is `latest/Cowoo-Windows-x64.exe`. Every release publishes `windows/latest-Windows.yml` and `windows/releases/<tag>/latest-Windows.yml` after the referenced artifacts are publicly reachable. Unsigned releases remain manual-install only because their clients carry no signer allowlist, while signed releases enable verified application updates from this feed. Conditional writes prevent an older release from advancing either the download alias or feed. Retry an interrupted publication with the original artifacts. To recover from a bad release, publish a corrected build under a new, higher version.

After publishing, the release workflow prunes the versioned macOS and Windows objects of every version older than the newest three (`scripts/prune-r2-releases.mjs`). The `latest/` aliases, both update feeds, and the `windows/preview/` builds are never pruned.

The [Windows preview download page](https://cowoo.dev/windows/) links to an unsigned installer under `windows/preview/` and lists its SHA-256 checksum and source commit. Preview users install new releases manually.

## Uninstall and data

Application upgrades and silent uninstalls keep all current user data. An interactive per-user uninstall separately offers to remove Cowoo data from the selected data directory, with preservation selected by default. Cleanup verifies the private data roots and their ownership markers, unlinks junctions without entering their targets, and preserves nested Git repositories or worktrees and their parent directories. The uninstaller tells the user when it retained repositories or worktrees. A separate `COWOO_HOME` and earlier experimental data locations stay outside automatic cleanup.

## Before releasing

1. On disposable Windows 10 and 11 x64 systems, test as a standard user. Check first install with and without D:, a custom data location, launch, upgrade with existing data, uninstall that keeps data, and explicit data removal that preserves Git repositories and worktrees.
2. Verify a signed staging release end to end. Check the public download and update feed, signature verification, update opt-out, and installation of a verified update on quit.
3. Validate recovery from an interrupted application replacement, including disk-full and locked-file cases. The current NSIS flow removes the previous application files before extracting the replacement, so an interruption can leave no launchable version. Recovery remains a release requirement.
