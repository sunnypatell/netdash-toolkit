cask "netdash" do
  version "3.0.1"

  on_arm do
    sha256 "c37f0394db2442d112f83c5db0929756b8fcd9c69863e416ea0f3120fb39c844"
    url "https://github.com/sunnypatell/netdash-toolkit/releases/download/v#{version}/NetDash-Toolkit-#{version}-mac-arm64.dmg"
  end

  on_intel do
    sha256 "a094da923ecc86d1f5cd0c004d8bbb3bffefa965528bb652ca1be66403cd7c32"
    url "https://github.com/sunnypatell/netdash-toolkit/releases/download/v#{version}/NetDash-Toolkit-#{version}-mac-x64.dmg"
  end

  name "NetDash Toolkit"
  desc "Network and OSINT tools with native ping, traceroute and port scanning"
  homepage "https://github.com/sunnypatell/netdash-toolkit"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: :ventura

  app "NetDash Toolkit.app"

  zap trash: [
    "~/Library/Application Support/netdash-toolkit",
    "~/Library/Preferences/com.sunnypatell.netdash-toolkit.plist",
    "~/Library/Saved Application State/com.sunnypatell.netdash-toolkit.savedState",
  ]

  caveats <<~CAVEATS
    #{token} is not notarized, because Apple charges for that. macOS blocks the
    first launch until you allow it. Either open System Settings > Privacy &
    Security and choose Open Anyway, or run:
      xattr -cr "#{appdir}/NetDash Toolkit.app"
  CAVEATS
end
