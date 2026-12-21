// Export only additions from older builds by subtracting prior migrations from a profile copy.
import type {
  WhaledMigrationCatalogPayload,
  WhaledMigrationDormantStatePayload,
  WhaledMigrationManifest,
  WhaledMigrationManifestSource
} from '../../../../../shared/whaled-migration/whaled-migration-manifest'
import type { FolderWorkspace } from '../../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { StoreRuntimeState } from '../../../loading-store/store-runtime-state'
import { subtractWhaledSourceCatalogState } from './whaled-source-catalog-subtraction'
import {
  collectWhaledMigrationUntransferredDependencyCensus,
  type WhaledMigrationSourceDependencyCensus
} from '../sessions/whaled-source-dependency-census'
import { subtractWhaledMigrationSourceDormantState } from '../dormancy/whaled-source-dormant-subtraction'
import { collectWhaledMigrationSourceDormantState } from '../dormancy/whaled-source-dormant-state'
import { subtractWhaledMigrationScopeWorkspaceSession } from '../sessions/whaled-source-workspace-session-subtraction'

export type WhaledMigrationDeltaView = {
  getRepos: () => Repo[]
  getFolderWorkspaces: () => FolderWorkspace[]
  getProjectGroups: () => ProjectGroup[]
  collectWhaledMigrationSourceDormantState: (
    source: WhaledMigrationManifestSource,
    catalog: WhaledMigrationCatalogPayload,
    destinationEnvironmentId?: string
  ) => WhaledMigrationDormantStatePayload
  inspectWhaledMigrationUntransferredDependencies: (
    manifest: WhaledMigrationManifest
  ) => WhaledMigrationSourceDependencyCensus
}

/** moved includes today's edits to previously migrated rows. */
export function createWhaledMigrationDeltaView(
  runtime: Pick<StoreRuntimeState, 'state' | 'terminalScrollbackSnapshotStorage'>,
  moved: WhaledMigrationManifest
): WhaledMigrationDeltaView {
  const state = structuredClone(runtime.state)
  subtractWhaledSourceCatalogState(state, moved)
  subtractWhaledMigrationSourceDormantState(state, moved)
  // The server owns the moved projects' tabs now, even ones the older build left unmovable.
  subtractWhaledMigrationScopeWorkspaceSession(state, moved)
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
