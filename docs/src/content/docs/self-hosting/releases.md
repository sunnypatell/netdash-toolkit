---
title: Install and check a release
description: Install the desktop app on Windows, macOS and Linux, get past the first warning, and check that a download is genuine.
---

Every version is on the [releases page](https://github.com/sunnypatell/netdash-toolkit/releases). The files are not signed by Apple or Microsoft, because both charge for it, so your system warns you the first time. The macOS app has an ad-hoc signature, which lets it run on Apple silicon, but it is not notarized.

## Install

**Windows.** Take the `win-x64` or `win-arm64` file: `setup` installs the app, and `portable` runs without installing. When SmartScreen says "Windows protected your PC", choose **More info**, then **Run anyway**. If Smart App Control is on, it may block the app with no way around it.

**macOS 13 or later.** Take `mac-arm64` for Apple silicon or `mac-x64` for Intel. When macOS says it could not verify the app, open **System Settings > Privacy & Security**, scroll down and choose **Open Anyway**. Or run:

```bash
xattr -cr "/Applications/NetDash Toolkit.app"
```

With Homebrew, the same step applies after installing:

```bash
brew tap sunnypatell/netdash https://github.com/sunnypatell/netdash-toolkit
brew install --cask sunnypatell/netdash/netdash
```

**Linux.** Take the `x86_64` or `amd64` file, or `arm64`. Make the AppImage executable and run it, or install the package:

```bash
chmod +x NetDash-Toolkit-*.AppImage && ./NetDash-Toolkit-*.AppImage
sudo apt install ./NetDash-Toolkit-*.deb
```

The arm64 files for Windows and Linux are built on x64 machines and have not been tried on arm64 hardware yet.

The app does not update itself. **Check for Updates** in its menu asks GitHub whether there is a newer version.

## Check a download

Each release has `checksums.txt`. This confirms that the file arrived whole:

```bash
sha256sum -c checksums.txt --ignore-missing
# macOS
shasum -a 256 -c checksums.txt --ignore-missing
```

To confirm that it was built from this repository, use the [GitHub CLI](https://cli.github.com):

```bash
gh attestation verify <file> --repo sunnypatell/netdash-toolkit
```

That proves which repository, commit and workflow built the file. It does not prove that the code has no faults. The release also has a provenance file for [slsa-verifier](https://github.com/slsa-framework/slsa-verifier) and a list of every dependency (a CycloneDX SBOM). The notes of each release have both commands filled in.

## Make a release

This is for the maintainer or a fork: [RELEASING.md](https://github.com/sunnypatell/netdash-toolkit/blob/main/RELEASING.md) has the steps.
