cask "netdash" do
  version "4.0.2"

  on_arm do
    sha256 "33b019187712beef35515f718e0faa1d7b031a86b6b98f8c7f1fa01559a7e039"
    url "https://github.com/sunnypatell/netdash-toolkit/releases/download/v#{version}/NetDash-Toolkit-#{version}-mac-arm64.dmg"
  end

  on_intel do
    sha256 "0ff91b1e044e5704d8aae115d955046ddf57d78d61486c58aa140463b1ec2198"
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
