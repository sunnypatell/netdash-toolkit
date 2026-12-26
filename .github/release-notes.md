## install

every file is unsigned, because apple and microsoft both charge for signing and this project is free. your system will say so the first time you open the app. check the download first if you want to (below), then:

**windows** (`win-x64`, or `win-arm64` for snapdragon). smartscreen shows "windows protected your pc": choose **more info**, then **run anyway**. if smart app control is on, windows may block the app with no way past it.

**macos 13 or later** (`mac-arm64` for apple silicon, `mac-x64` for intel). macos says it could not verify the app. open **system settings > privacy & security**, scroll down and choose **open anyway**, or run:

```bash
xattr -cr "/Applications/NetDash Toolkit.app"
```

with homebrew (the `xattr` line applies here too):

```bash
brew tap sunnypatell/netdash https://github.com/sunnypatell/netdash-toolkit
brew install --cask sunnypatell/netdash/netdash
```

**linux** (`x86_64` or `amd64`, and `arm64`):

```bash
chmod +x NetDash-Toolkit-@VERSION@-linux-x86_64.AppImage && ./NetDash-Toolkit-@VERSION@-linux-x86_64.AppImage
sudo apt install ./NetDash-Toolkit-@VERSION@-linux-amd64.deb
```

## verify

built from `@TAG@` on github's own runners. each file has [slsa build l3](https://slsa.dev/spec/v1.0/levels) provenance and a [github attestation](https://github.com/sunnypatell/netdash-toolkit/attestations), and the sbom lists every dependency.

```bash
# macos: shasum -a 256 -c checksums.txt --ignore-missing
sha256sum -c checksums.txt --ignore-missing

gh attestation verify NetDash-Toolkit-@VERSION@-mac-arm64.dmg --repo sunnypatell/netdash-toolkit

slsa-verifier verify-artifact NetDash-Toolkit-@VERSION@-mac-arm64.dmg \
  --provenance-path netdash-toolkit-@TAG@.intoto.jsonl \
  --source-uri github.com/sunnypatell/netdash-toolkit --source-tag @TAG@
```

<details>
<summary>sha-256 checksums</summary>

```
@CHECKSUMS@
```

</details>
