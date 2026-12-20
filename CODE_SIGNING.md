# Code signing policy

Docsafe's Windows releases are signed so that Windows can verify they come from this project and
haven't been tampered with.

Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

> **Status:** application to SignPath Foundation in progress. Releases are unsigned until it is approved,
> and this notice will be updated when signing goes live.

## What gets signed

Only files built by this repository's [GitHub Actions workflow](.github/workflows/build.yml) from the
source code in this repository:

- `Docsafe.exe`, the application itself
- `Docsafe-<version>-win-x64-setup.exe`, the installer
- `Docsafe-<version>-win-x64-portable.exe`, the portable app

The `.zip` download contains the signed `Docsafe.exe`.

Every signing request is started by the release workflow on GitHub-hosted runners and must be
**manually approved** by an approver before it is signed. Nothing built on a personal computer is ever signed.

## Team roles

| Role | Members |
| --- | --- |
| Committers and reviewers | [JunK4i](https://github.com/JunK4i) |
| Approvers | [JunK4i](https://github.com/JunK4i) |

Changes from anyone outside this list are reviewed by a reviewer before they are merged.
All team members use multi-factor authentication for GitHub and SignPath.

## Privacy policy

This program will not transfer any information to other networked systems unless specifically
requested by the user or the person installing or operating it.

In detail:

- Docsafe processes every file locally. All network requests from the app's windows are blocked in code.
- There is no telemetry, analytics, crash reporting or automatic update check.
- The only time anything goes online is when **you** click a link in the app, such as "Open source on GitHub",
  "Download LibreOffice" or an official passport-rules page. That link opens in your own web browser.
- Docsafe can optionally use a copy of LibreOffice already installed on your computer. It runs LibreOffice
  locally in the background and doesn't send it anywhere.

## Malware scanning

Every release is also scanned by [VirusTotal](https://www.virustotal.com/), and links to the reports are added
to the release notes automatically.

## Reporting a problem

If you think a signed Docsafe file has been misused or wasn't built from this repository, please
[open an issue](https://github.com/JunK4i/docsafe/issues).
