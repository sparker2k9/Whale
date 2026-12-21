import type { FolderWorkspace } from '../folder-workspaces/folder-workspace-types'
import type { Automation } from '../automations/automation-definition'
import type { AutomationRun } from '../automations/history/automation-run'
import type { WhaledMigrationManifestVersion } from './whaled-migration-manifest-validation'
import type { ProjectGroup } from '../project/groups/project-group-types'
import type { Repo } from '../repository/repo-types'
import type { SparsePreset } from '../worktree/create-types'
import type { WorkspaceLineage, WorktreeLineage } from '../worktree/lineage-types'
import type { WorktreeMeta } from '../worktree/meta-types'
import type { RetiredNameRegistry } from '../worktree/naming/retired-name-registry'
import type { WorkspaceSessionState } from '../workspace-session/workspace-session-state-types'
import type { WhaledMigrationClientStatePayload } from './whaled-migration-client-state'
import type {
  WhaledMigrationSnapshotUploadState,
  WhaledMigrationTerminalScrollbackSnapshot
} from './whaled-migration-scrollback'
import type { WhaledMigrationBlobUploadState } from './whaled-migration-blob-transfer'

import { isRecord } from './whaled-migration-manifest-fields'

/** The relay-era SSH source: on the wire it never carries `kind` (see whaled-migration-source-kind). */
export type WhaledMigrationSshManifestSource = {
  sshTargetId: string
  sshTargetGeneration: number | null
  targetLabel: string
}

/** Explicit desktop WSL project scope prevents destination path inference; generation orders delta moves. */
export type WhaledMigrationLocalWslManifestSource = {
  kind: 'local-wsl'
  distro: string
  /** The distro's registry id, when known: a re-registered distro of the same name is another one. */
  distroGuid?: string
  scopeRepoIds: string[]
  scopeFolderWorkspaceIds: string[]
  generation: number
}

export type WhaledMigrationManifestSource =
  | WhaledMigrationSshManifestSource
  | WhaledMigrationLocalWslManifestSource

export type WhaledMigrationCatalogPayload = {
  repositories: Repo[]
  projectGroups: ProjectGroup[]
  folderWorkspaces: FolderWorkspace[]
  dormantState?: WhaledMigrationDormantStatePayload
}

export type WhaledMigrationDormantWorktreeMeta = {
  sourceKey: string
  worktreeId: string
  meta: WorktreeMeta
}

export type WhaledMigrationDormantWorktreeLineage = {
  sourceKey: string
  worktreeId: string
  lineage: WorktreeLineage
}

export type WhaledMigrationDormantWorkspaceLineage = {
  sourceKey: string
  childWorkspaceKey: string
  lineage: WorkspaceLineage
}

export type WhaledMigrationDormantRetiredNames = {
  repoId: string
  registry: RetiredNameRegistry
}

export type WhaledMigrationDormantRetirementNamespace = {
  sourceNamespaceKeys: string[]
  namespaceKey: string
  registry: RetiredNameRegistry
}

export type WhaledMigrationAutomationRunHistoryRef = {
  sha256: string
  byteLength: number
}

export type WhaledMigrationDormantStatePayload = {
  version: 1
  worktreeMeta: WhaledMigrationDormantWorktreeMeta[]
  worktreeLineage: WhaledMigrationDormantWorktreeLineage[]
  workspaceLineage: WhaledMigrationDormantWorkspaceLineage[]
  sparsePresets: SparsePreset[]
  retiredWorktreeNames: WhaledMigrationDormantRetiredNames[]
  retiredWorktreeNamespaces: WhaledMigrationDormantRetirementNamespace[]
  workspaceSession?: WorkspaceSessionState
  terminalScrollbackSnapshots?: WhaledMigrationTerminalScrollbackSnapshot[]
  automations?: Automation[]
  /** Inline runs, as older desktops send them; never alongside `automationRunHistory`. */
  automationRuns?: AutomationRun[]
  /** Digest of the runs sent as an `automation-run-history` blob, so history never bounds the manifest. */
  automationRunHistory?: WhaledMigrationAutomationRunHistoryRef
  /** Client-owned durable intent projected to the destination authority. */
  clientState?: WhaledMigrationClientStatePayload
}

export type WhaledMigrationManifest = {
  version: WhaledMigrationManifestVersion
  migrationId: string
  createdAt: string
  source: WhaledMigrationManifestSource
  payload: WhaledMigrationCatalogPayload
  /** Destination runtime identity used to re-key desktop routing after commit. */
  destinationEnvironmentId?: string
  manifestSha256: string
}

export type WhaledMigrationImportReceipt = {
  version: WhaledMigrationManifestVersion
  migrationId: string
  manifestSha256: string
  source: WhaledMigrationManifestSource
  importedAt: string
  repositoryIds: string[]
  projectGroupIds: string[]
  folderWorkspaceIds: string[]
}

export type WhaledMigrationStagedCatalog = {
  version: WhaledMigrationManifestVersion
  manifest: WhaledMigrationManifest
  stagedAt: string
}

export type WhaledMigrationCatalogState =
  | {
      state: 'absent'
      migrationId: string
      manifestSha256: string
    }
  | {
      state: 'staged'
      migrationId: string
      manifestSha256: string
      stagedAt: string
      snapshotUploads?: WhaledMigrationSnapshotUploadState[]
      /** Blobs staged so far; absent from hosts without the blob channel. */
      blobUploads?: WhaledMigrationBlobUploadState[]
    }
  | {
      state: 'committed'
      migrationId: string
      manifestSha256: string
      receipt: WhaledMigrationImportReceipt
    }

export type WhaledMigrationCatalogAbortResult = WhaledMigrationCatalogState & {
  aborted: boolean
  durableAbsent?: true
}

export type WhaledMigrationCatalogReference = Pick<
  WhaledMigrationManifest,
  'migrationId' | 'manifestSha256'
>

/** An abort by reference: no receipt, since an evicted one is rebuilt only from the manifest. */
export type WhaledMigrationCatalogReferenceAbortResult = WhaledMigrationCatalogReference & {
  state: 'absent' | 'committed'
  aborted: boolean
  durableAbsent?: true
  /** The receipt was flushed before this answer; older hosts never send it. */
  durableCommitted?: true
}

export function whaledMigrationManifestHashInput(
  manifest: Omit<WhaledMigrationManifest, 'manifestSha256'>
): string {
  return serializeWhaledMigrationValue(manifest)
}

export function serializeWhaledMigrationValue(value: unknown): string {
  return JSON.stringify(canonicalizeJsonValue(value))
}

function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeJsonValue)
  }
  if (!isRecord(value)) {
    return value
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => [key, canonicalizeJsonValue(entry)])
  )
}
