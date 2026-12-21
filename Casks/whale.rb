cask "whale" do
  arch arm: "arm64", intel: "x64"

  version "1.3.24"
  sha256 arm:   "fc707f290ff3b631b7b7947bf339885b61a43d2e89475997c125b61268ed4966",
         intel: "5f677c13a08f7a5740442e29d388285a86488c8c1f7aa5f10a8721a2c6ede8e4"

  url "https://github.com/sparker2k9/Whale/releases/download/v#{version}/whale-macos-#{arch}.dmg"
  name "Whale"
  desc "IDE for orchestrating AI coding agents across terminals and worktrees"
  homepage "https://whale.dev/"

  livecheck do
    url :url
    strategy :github_latest
  end

  # Let the in-app updater own updates between brew upgrades.
  auto_updates true
  conflicts_with cask: "whale@rc"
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
