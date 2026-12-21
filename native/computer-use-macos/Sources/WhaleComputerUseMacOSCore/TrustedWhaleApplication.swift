/// Bundle ids of the apps whose computer-use sidecar may drive this helper.
public enum TrustedWhaleApplication {
    public static func isTrusted(bundleId: String) -> Bool {
        // Why: `pnpm dev` launches as `com.sparker2k9.whale.dev` and per-worktree wrapper apps use
        // `com.sparker2k9.whale.dev.<name>`; the sidecar peer check must authorize both (#26498).
        bundleId == "com.sparker2k9.whale" ||
            bundleId == "com.sparker2k9.whale.dev" ||
            bundleId.hasPrefix("com.sparker2k9.whale.dev.") ||
            bundleId == "com.github.Electron"
    }
}

/// Decides when the helper demands that its socket peer is signed by the helper's own team.
public enum AgentPeerSigningPolicy {
    /// The Team ID a peer must carry, or nil when the helper falls back to bundle-id matching.
    public static func requiredPeerTeamIdentifier(
        helperTeamIdentifier: String?,
        helperHasHardenedRuntime: Bool
    ) -> String? {
        // Why hardened runtime and not the Team ID alone: `pnpm dev` signs the helper with any
        // local Apple Development or Developer ID identity while its Electron peer stays ad-hoc,
        // so a Team ID alone would lock every dev build out. Only release signing adds the runtime.
        guard helperHasHardenedRuntime,
              let helperTeamIdentifier,
              !helperTeamIdentifier.isEmpty
        else {
            return nil
        }
        return helperTeamIdentifier
    }
}
