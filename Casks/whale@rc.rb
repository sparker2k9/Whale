cask "whale@rc" do
  arch arm: "arm64", intel: "x64"

  version "1.4.36-rc.3"
  sha256 arm:   "563b6b14323fc9d5489299c82442d514bc12cabffc9d06d3964ed572af4b3955",
         intel: "457088c7021f07de1a419197f7b2bd00092741ad4727d4fef3d86af38a6831e7"

  url "https://github.com/sparker2k9/Whale/releases/download/v#{version}/whale-macos-#{arch}.dmg"
  name "Whale RC"
  desc "IDE for orchestrating AI coding agents across terminals and worktrees"
  homepage "https://whale.dev/"

  livecheck do
    url "https://github.com/sparker2k9/Whale"
    regex(/^v?(\d+(?:\.\d+)+-rc\.\d+)$/i)
    strategy :github_releases do |json, regex|
      json.map do |release|
        next if release["draft"]
        next unless release["prerelease"]

        match = release["tag_name"]&.match(regex)
        next if match.blank?

        match[1]
      end
    end
  end

  # Use Whale’s prerelease-aware updater between frequent RCs.
  auto_updates true
  conflicts_with cask: "whale"
  depends_on macos: :ventura

  app "Whale.app"

  # Expose the symlink-resolving bundled CLI on PATH so headless hosts can use whale serve without the in-app installer.
  binary "#{appdir}/Whale.app/Contents/Resources/bin/whale"

  # depends_on can't say 13.4, and Homebrew upgrades auto_updates casks past the in-app updater's macOS gate.
  preflight_steps do
    run "/bin/sh", args: [
      "-c",
      'case "$(/usr/bin/sw_vers -productVersion)" in 13|13.[0-3]|13.[0-3].*) ' \
      'echo "Whale needs macOS 13.4 or later. Update macOS to upgrade Whale." >&2; exit 1;; esac',
    ]
  end

  # Zap app-created ~/.whale and Electron userData for a clean uninstall.
  zap trash: [
    "~/.whale",
    "~/Library/Application Support/Whale",
    "~/Library/Caches/com.sparker2k9.whale",
    "~/Library/Caches/com.sparker2k9.whale.ShipIt",
    "~/Library/HTTPStorages/com.sparker2k9.whale",
    "~/Library/Preferences/com.sparker2k9.whale.plist",
    "~/Library/Saved Application State/com.sparker2k9.whale.savedState",
  ]
end
