import type { WhaledMigrationManifest } from '../../../../../shared/whaled-migration/whaled-migration-manifest'
import type { PersistedState } from '../../../../../shared/whale-profiles/persisted-state-types'
import { subtractWhaledSourceWorktreeMetadata } from '../worktrees/whaled-source-worktree-metadata'
import { subtractWhaledMigrationSourceAutomationState } from '../automations/whaled-source-automation-subtraction'
import { subtractWhaledMigrationSourceWorkspaceSession } from '../sessions/whaled-source-workspace-session-subtraction'
import { subtractWhaledMigrationClientState } from '../clients/whaled-source-client-subtraction'

/** Mutate a delta-view copy only. */
export function subtractWhaledMigrationSourceDormantState(
  state: PersistedState,
  manifest: WhaledMigrationManifest
): void {
  // Include state a downgraded build added even when the manifest had none.
  subtractWhaledSourceWorktreeMetadata(state, manifest)
  subtractWhaledMigrationSourceAutomationState(state, manifest)
  const dormant = manifest.payload.dormantState
  if (!dormant) {
    return
  }
  dormant.worktreeLineage.forEach((entry) => delete state.worktreeLineageById[entry.sourceKey])
  dormant.workspaceLineage.forEach(
    (entry) => delete state.workspaceLineageByChildKey[entry.sourceKey]
  )
  for (const preset of dormant.sparsePresets) {
    const remaining = (state.sparsePresetsByRepo[preset.repoId] ?? []).filter(
      (entry) => entry.id !== preset.id
    )
    if (remaining.length > 0) {
      state.sparsePresetsByRepo[preset.repoId] = remaining
    } else {
      delete state.sparsePresetsByRepo[preset.repoId]
    }
  }
  for (const entry of dormant.retiredWorktreeNames) {
    delete state.retiredWorktreeNamesByRepo?.[entry.repoId]
  }
  subtractWhaledMigrationSourceWorkspaceSession(state, manifest)
  subtractWhaledMigrationClientState(state, manifest)
  // Retain snapshot files: the prior durable profile and rollback evidence can still reference them.
}
