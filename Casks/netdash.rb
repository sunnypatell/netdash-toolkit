cask "netdash" do
  version "4.0.1"

  on_arm do
    sha256 "3f72c68df1c222af149e34648326753d1670309f9c9bc1d0748097566500faf5"
    url "https://github.com/sunnypatell/netdash-toolkit/releases/download/v#{version}/NetDash-Toolkit-#{version}-mac-arm64.dmg"
  end

  on_intel do
    sha256 "d1c386541bf015752e95db2fa55ce471c65dac7beb5e72393a90a9aee1efb42a"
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
