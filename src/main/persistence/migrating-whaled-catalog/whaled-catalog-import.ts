import { MAX_WHALED_MIGRATION_STAGED_CATALOGS } from '../../../shared/whaled-migration/whaled-migration-staged-catalog-validation'
import { WHALED_CATALOG_COMMIT_DOMAINS } from './catalog-commit/whaled-catalog-commit-domains'
import { WHALED_MIGRATION_MANIFEST_VERSION } from '../../../shared/whaled-migration/whaled-migration-manifest-validation'
import type {
  WhaledMigrationCatalogAbortResult,
  WhaledMigrationCatalogReference,
  WhaledMigrationCatalogReferenceAbortResult,
  WhaledMigrationCatalogState,
  WhaledMigrationImportReceipt,
  WhaledMigrationManifest
} from '../../../shared/whaled-migration/whaled-migration-manifest'
import type {
  WhaledMigrationSnapshotChunkRequest,
  WhaledMigrationSnapshotChunkResult
} from '../../../shared/whaled-migration/whaled-migration-scrollback'
import type {
  WhaledMigrationBlobChunkRequest,
  WhaledMigrationBlobChunkResult,
  WhaledMigrationBlobDescriptor
} from '../../../shared/whaled-migration/whaled-migration-blob-transfer'
import type { RepoLifecycleOperations } from '../loading-store/project-catalog/repo-lifecycle-operations'
import type { StoreRuntimeState } from '../loading-store/store-runtime-state'

import { scheduleSave } from '../loading-store/profile-writing/write-scheduling'
import type { WriteSchedulingOperations } from '../loading-store/profile-writing/write-scheduling'
import {
  applyPreparedWhaledMigrationCatalog,
  assertWhaledMigrationReceiptMatchesManifest,
  assertSameWhaledMigrationManifest,
  prepareWhaledMigrationCatalog,
  type PreparedWhaledMigrationCatalog
} from './catalog-commit/whaled-catalog-records'
import {
  expireWhaledMigrationStages,
  findWhaledMigrationImportReceipt,
  isLiveWhaledMigrationStage,
  recordWhaledMigrationCommitWriteGeneration,
  recordWhaledMigrationImportReceipt,
  type WhaledMigrationCommitGenerationRuntime
} from './catalog-commit/whaled-catalog-receipt-ledger'
import {
  abortWhaledMigrationSnapshots,
  assertWhaledMigrationSnapshotsReady,
  commitWhaledMigrationSnapshots,
  inspectWhaledMigrationSnapshotUploads,
  pruneWhaledMigrationSnapshotStaging,
  stageWhaledMigrationSnapshotChunk
} from './terminal-history/whaled-scrollback-snapshot-transfer'
import {
  abortWhaledMigrationBlobs,
  assertWhaledMigrationBlobSetMatches,
  assertWhaledMigrationBlobsReady,
  commitWhaledMigrationBlobs,
  inspectWhaledMigrationBlobUploads,
  pruneWhaledMigrationBlobStaging,
  stageWhaledMigrationBlobChunk
} from './blob-transfer/whaled-migration-blob-staging'
import { withStagedAutomationRunHistory } from './catalog-commit/whaled-staged-automation-run-history'
import { assertWhaledMigrationBlobContentsValid } from './blob-transfer/whaled-migration-blob-installers'
import {
  abortWhaledMigrationCatalogByReference,
  committedMigrations,
  stagedManifests
} from './catalog-commit/whaled-catalog-reference-abort'

type WhaledCatalogImportRuntime = WhaledMigrationCommitGenerationRuntime &
  Pick<StoreRuntimeState, 'state' | 'terminalScrollbackSnapshotStorage' | 'whaledMigrationBlobRoot'>

const whaledCatalogImportContext = Symbol('WhaledCatalogImportPersistence')
type WhaledCatalogImportContext = {
  runtime: WhaledCatalogImportRuntime
  repos: RepoLifecycleOperations
  scheduling: WriteSchedulingOperations
}

// Manifests arrive parsed; the RPC boundary verified the digest over the bytes as sent.

export class WhaledCatalogImportPersistence {
  readonly [whaledCatalogImportContext]: WhaledCatalogImportContext

  constructor(
    runtime: WhaledCatalogImportRuntime,
    repos: RepoLifecycleOperations,
    scheduling: WriteSchedulingOperations
  ) {
    this[whaledCatalogImportContext] = { runtime, repos, scheduling }
  }

  stageWhaledMigrationCatalog(
    manifest: WhaledMigrationManifest,
    options: { now?: () => Date } = {}
  ): WhaledMigrationCatalogState {
    const context = this[whaledCatalogImportContext]
    const now = options.now ?? (() => new Date())
    if (expireWhaledMigrationStages(context.runtime.state, now().getTime())) {
      scheduleSave(context.scheduling, ['whaledMigrationStagedCatalogs'])
    }
    pruneWhaledMigrationSnapshotStaging(
      stagedManifests(context.runtime.state),
      context.runtime.terminalScrollbackSnapshotStorage
    )
    pruneWhaledMigrationBlobStaging(
      stagedManifests(context.runtime.state),
      committedMigrations(context.runtime.state),
      context.runtime.whaledMigrationBlobRoot
    )
    const current = migrationCatalogState(context.runtime, manifest)
    if (current.state === 'committed') {
      return current
    }
    prepareWhaledMigrationCatalog(manifest, context.runtime.state)
    if (current.state === 'staged') {
      return current
    }
    const staged = context.runtime.state.whaledMigrationStagedCatalogs ?? []
    if (staged.length >= MAX_WHALED_MIGRATION_STAGED_CATALOGS) {
      throw new Error('whaled_migration_staging_capacity_exceeded')
    }
    const stagedAt = now().toISOString()
    context.runtime.state.whaledMigrationStagedCatalogs = [
      ...staged,
      {
        version: WHALED_MIGRATION_MANIFEST_VERSION,
        manifest: structuredClone(manifest),
        stagedAt
      }
    ]
    scheduleSave(context.scheduling, ['whaledMigrationStagedCatalogs'])
    return stagedCatalogState(manifest, stagedAt, context.runtime)
  }

  stageWhaledMigrationSnapshotChunk(
    request: WhaledMigrationSnapshotChunkRequest
  ): WhaledMigrationSnapshotChunkResult {
    const context = this[whaledCatalogImportContext]
    return stageWhaledMigrationSnapshotChunk({
      stagedManifest:
        stagedManifests(context.runtime.state).find(
          (manifest) => manifest.migrationId === request.migrationId
        ) ?? null,
      storage: context.runtime.terminalScrollbackSnapshotStorage,
      request
    })
  }

  stageWhaledMigrationBlobChunk(
    request: WhaledMigrationBlobChunkRequest
  ): WhaledMigrationBlobChunkResult {
    const context = this[whaledCatalogImportContext]
    return stageWhaledMigrationBlobChunk({
      stagedManifest:
        stagedManifests(context.runtime.state).find(
          (manifest) => manifest.migrationId === request.migrationId
        ) ?? null,
      root: context.runtime.whaledMigrationBlobRoot,
      request
    })
  }

  /** Omitted expectedBlobs preserves older senders' commit behavior. */
  commitStagedWhaledMigrationCatalog(
    manifest: WhaledMigrationManifest,
    options: { now?: () => Date; expectedBlobs?: readonly WhaledMigrationBlobDescriptor[] } = {}
  ): WhaledMigrationCatalogState {
    const context = this[whaledCatalogImportContext]
    const current = migrationCatalogState(context.runtime, manifest)
    if (current.state === 'committed') {
      return current
    }
    if (current.state !== 'staged') {
      throw new Error('whaled_migration_catalog_not_staged')
    }
    const blobRoot = context.runtime.whaledMigrationBlobRoot
    assertWhaledMigrationSnapshotsReady(manifest, context.runtime.terminalScrollbackSnapshotStorage)
    if (options.expectedBlobs) {
      assertWhaledMigrationBlobSetMatches(manifest, blobRoot, options.expectedBlobs)
    }
    assertWhaledMigrationBlobsReady(manifest, blobRoot)
    assertWhaledMigrationBlobContentsValid(manifest, blobRoot)
    const prepared = prepareWhaledMigrationCatalog(
      withStagedAutomationRunHistory(manifest, blobRoot),
      context.runtime.state
    )
    commitWhaledMigrationSnapshots(manifest, context.runtime.terminalScrollbackSnapshotStorage)
    commitWhaledMigrationBlobs(manifest, blobRoot)
    const receipt = commitPreparedCatalog(context, manifest, prepared, options.now)
    const generationBefore = context.runtime.writeGeneration
    scheduleSave(context.scheduling, WHALED_CATALOG_COMMIT_DOMAINS)
    recordWhaledMigrationCommitWriteGeneration(context.runtime, manifest, generationBefore)
    return committedCatalogState(receipt)
  }

  abortStagedWhaledMigrationCatalog(
    manifest: WhaledMigrationManifest
  ): WhaledMigrationCatalogAbortResult {
    const context = this[whaledCatalogImportContext]
    const current = migrationCatalogState(context.runtime, manifest)
    if (current.state === 'committed' || current.state === 'absent') {
      return { ...current, aborted: false }
    }
    // Staged rows are dormant and unreferenced outside this stage.
    context.runtime.state.whaledMigrationStagedCatalogs = (
      context.runtime.state.whaledMigrationStagedCatalogs ?? []
    ).filter((entry) => entry.manifest.migrationId !== manifest.migrationId)
    abortWhaledMigrationSnapshots(manifest, context.runtime.terminalScrollbackSnapshotStorage)
    abortWhaledMigrationBlobs(manifest, context.runtime.whaledMigrationBlobRoot)
    scheduleSave(context.scheduling, ['whaledMigrationStagedCatalogs'])
    return { ...absentCatalogState(manifest), aborted: true }
  }

  /** Use the stored manifest when the source cannot send one. */
  abortStagedWhaledMigrationCatalogByReference(
    reference: WhaledMigrationCatalogReference
  ): WhaledMigrationCatalogReferenceAbortResult {
    return abortWhaledMigrationCatalogByReference(
      this[whaledCatalogImportContext].runtime.state,
      reference,
      (manifest) => this.abortStagedWhaledMigrationCatalog(manifest)
    )
  }

  getWhaledMigrationCatalogState(manifest: WhaledMigrationManifest): WhaledMigrationCatalogState {
    const context = this[whaledCatalogImportContext]
    return migrationCatalogState(context.runtime, manifest)
  }

  hasStagedWhaledMigrationCatalog(now: number = Date.now()): boolean {
    return (
      this[whaledCatalogImportContext].runtime.state.whaledMigrationStagedCatalogs ?? []
    ).some((entry) => isLiveWhaledMigrationStage(entry.stagedAt, now))
  }
}

function commitPreparedCatalog(
  context: WhaledCatalogImportContext,
  manifest: WhaledMigrationManifest,
  prepared: PreparedWhaledMigrationCatalog,
  now?: () => Date
): WhaledMigrationImportReceipt {
  applyPreparedWhaledMigrationCatalog(prepared, context.runtime.state, context.repos)
  const receipt: WhaledMigrationImportReceipt = {
    version: WHALED_MIGRATION_MANIFEST_VERSION,
    migrationId: manifest.migrationId,
    manifestSha256: manifest.manifestSha256,
    source: structuredClone(manifest.source),
    importedAt: (now ?? (() => new Date()))().toISOString(),
    repositoryIds: prepared.repositories.map((repo) => repo.id),
    projectGroupIds: prepared.projectGroups.map((group) => group.id),
    folderWorkspaceIds: prepared.folderWorkspaces.map((workspace) => workspace.id)
  }
  context.runtime.state.whaledMigrationStagedCatalogs = (
    context.runtime.state.whaledMigrationStagedCatalogs ?? []
  ).filter((entry) => entry.manifest.migrationId !== manifest.migrationId)
  recordWhaledMigrationImportReceipt(context.runtime.state, receipt)
  return receipt
}

function migrationCatalogState(
  runtime: WhaledCatalogImportRuntime,
  manifest: WhaledMigrationManifest
): WhaledMigrationCatalogState {
  const { state } = runtime
  const receipt = findWhaledMigrationImportReceipt(state, manifest)
  if (receipt) {
    assertCommittedReceipt(receipt, manifest)
    return committedCatalogState(receipt)
  }
  const staged = state.whaledMigrationStagedCatalogs?.find(
    (entry) => entry.manifest.migrationId === manifest.migrationId
  )
  if (!staged) {
    return absentCatalogState(manifest)
  }
  assertSameWhaledMigrationManifest(staged.manifest, manifest)
  return stagedCatalogState(manifest, staged.stagedAt, runtime)
}

// A committed receipt stays authoritative even after live rows and snapshots change.
function assertCommittedReceipt(
  receipt: WhaledMigrationImportReceipt,
  manifest: WhaledMigrationManifest
): void {
  if (receipt.manifestSha256 !== manifest.manifestSha256) {
    throw new Error('whaled_migration_id_reused_with_different_manifest')
  }
  assertWhaledMigrationReceiptMatchesManifest(receipt, manifest)
}

function absentCatalogState(manifest: WhaledMigrationManifest): WhaledMigrationCatalogState {
  return {
    state: 'absent',
    migrationId: manifest.migrationId,
    manifestSha256: manifest.manifestSha256
  }
}

function stagedCatalogState(
  manifest: WhaledMigrationManifest,
  stagedAt: string,
  runtime: WhaledCatalogImportRuntime
): WhaledMigrationCatalogState {
  const snapshotUploads = inspectWhaledMigrationSnapshotUploads(
    manifest,
    runtime.terminalScrollbackSnapshotStorage
  )
  // Omit absent uploads to preserve older hosts' response shape.
  const blobUploads = inspectWhaledMigrationBlobUploads(manifest, runtime.whaledMigrationBlobRoot)
  return {
    state: 'staged',
    migrationId: manifest.migrationId,
    manifestSha256: manifest.manifestSha256,
    stagedAt,
    ...(snapshotUploads ? { snapshotUploads } : {}),
    ...(blobUploads ? { blobUploads } : {})
  }
}

function committedCatalogState(receipt: WhaledMigrationImportReceipt): WhaledMigrationCatalogState {
  return {
    state: 'committed',
    migrationId: receipt.migrationId,
    manifestSha256: receipt.manifestSha256,
    receipt: structuredClone(receipt)
  }
}
