// Offer "Move anyway" only when a consent-free preview shows it clears the blockers.
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import { collectWhaledMigrationUntransferredDependencyCensus } from '../sessions/whaled-source-dependency-census'
import { collectWhaledMigrationSourceDormantState } from '../dormancy/whaled-source-dormant-state'
import type { WhaledMigrationDeltaView } from './whaled-source-delta-view'

export function createWhaledMigrationLeaveBehindView(
  runtime: Pick<StoreRuntimeState, 'state' | 'terminalScrollbackSnapshotStorage'>,
  targetId: string
): WhaledMigrationDeltaView {
  // Read-only collectors make a shallow copy sufficient.
  const state = {
    ...runtime.state,
    sshTargets: runtime.state.sshTargets.map((target) =>
      target.id === targetId
        ? { ...target, managedServerLeaveBehind: { confirmedAt: new Date(0).toISOString() } }
        : target
    )
  }
  const storage = runtime.terminalScrollbackSnapshotStorage
  return {
    getRepos: () => state.repos,
    getFolderWorkspaces: () => state.folderWorkspaces,
    getProjectGroups: () => state.projectGroups,
    collectWhaledMigrationSourceDormantState: (source, catalog, destinationEnvironmentId) =>
      collectWhaledMigrationSourceDormantState(
        state,
        source,
        catalog,
        storage,
        destinationEnvironmentId
      ).payload,
    inspectWhaledMigrationUntransferredDependencies: (manifest) =>
      collectWhaledMigrationUntransferredDependencyCensus(state, manifest, storage)
  }
}
