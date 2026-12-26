// download names are public: old links, the cask and the release notes all spell them out
const SUFFIXES = {
  linux: ["linux-x86_64.AppImage", "linux-arm64.AppImage", "linux-amd64.deb", "linux-arm64.deb"],
  darwin: ["mac-arm64.dmg", "mac-x64.dmg", "mac-arm64.zip", "mac-x64.zip"],
  win32: [
    "win-x64-setup.exe",
    "win-arm64-setup.exe",
    "win-x64-portable.exe",
    "win-arm64-portable.exe",
  ],
}

export function assetNames(version, platforms = Object.keys(SUFFIXES)) {
  return platforms.flatMap((platform) =>
    SUFFIXES[platform].map((suffix) => `NetDash-Toolkit-${version}-${suffix}`)
  )
}

export function fail(message) {
  console.error(process.env.GITHUB_ACTIONS ? `::error::${message}` : message)
  process.exit(1)
}

// checksums.txt is sha256sum output: "<digest>  <name>", or " *<name>" in binary mode
export function parseChecksums(text) {
  const entries = [...text.matchAll(/^([a-f0-9]{64}) [ *](.+)$/gm)]
  return new Map(entries.map(([, digest, name]) => [name.trim(), digest]))
}
