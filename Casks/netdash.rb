cask "netdash" do
  version "4.0.0"

  on_arm do
    sha256 "4529eca644e7fae404ec13c79f77923f30f48bc03c3e6be8cd8b39015ec44a07"
    url "https://github.com/sunnypatell/netdash-toolkit/releases/download/v#{version}/NetDash-Toolkit-#{version}-mac-arm64.dmg"
  end

  on_intel do
    sha256 "3d2750503448ea5ebfa500ecd143bf3f9d770035b3e2603619be807e1f7e123d"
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
