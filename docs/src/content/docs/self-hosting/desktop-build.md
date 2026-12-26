---
title: Build the desktop app
description: Package the desktop app for Windows, macOS and Linux, and how its shell is locked down.
---

The desktop app is the same static site in an Electron window, with a small set of network operations added.

## Develop

```bash
pnpm electron:dev
```

This starts `next dev`, or uses the one that is running, and opens the app window on it. Pages reload as you edit. After a change in `electron/`, stop it and start again.

## Package

```bash
pnpm dist:win     # or dist:mac, dist:linux
```

The installers land in `release/`. Build on the system you build for: the release workflow uses one runner for each.

| System  | Files                         | Architectures |
| ------- | ----------------------------- | ------------- |
| Windows | Installer and portable `.exe` | x64, arm64    |
| macOS   | `.dmg` and `.zip`             | x64, arm64    |
| Linux   | `.AppImage` and `.deb`        | x64, arm64    |

For a quick check without installers, build the site once, then pack and start it:

```bash
pnpm build
pnpm electron:pack
pnpm electron:smoke
```

The last command starts the packed app and runs one network operation in it. CI does the same on x64 Windows and Linux and on Apple silicon. The arm64 builds for Windows and Linux are packaged but never started.

If you publish your own version, change the name, id and author in `electron-builder.json` and `package.json`, and `REPO_URL` in `lib/site.ts`, which the update check uses.

## How the app is put together

- **No local server.** The files are served inside the process at `app://netdash`. No port is opened, so other programs on the machine cannot reach the app.
- **A sandboxed window.** The page has no access to Node.js. It gets one object, `window.netdash`, which can start and cancel the operations listed in `types/desktop.ts`: ping, trace, port scan, DNS, HTTP, TLS, WHOIS, MTU, and reading interfaces, neighbours and open ports.
- **Checked twice.** The main process accepts a call only from the app's own page, and validates every argument. Hosts are passed to system tools such as `ping` as an argument, never through a shell.
- **One origin.** The window cannot navigate away from the app. Web and mail links open in your own programs, and any other kind is refused.
- **Few permissions.** Copying to the clipboard is the only one that is granted.
- **The same policy.** The app sends the same Content Security Policy as the website. A test compares the two.

The code is in [`electron/`](https://github.com/sunnypatell/netdash-toolkit/tree/main/electron).

## Your data

The app keeps projects and settings in its own profile folder. Uninstalling does not delete that folder.
