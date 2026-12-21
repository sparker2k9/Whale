/** Keep source authority until durable destination commit. Verify the fenced export before stage/commit; resolve lost replies by catalog reads and persist journal transitions before returning. Never release a committed destination. */
import type {
  WhaledMigrationCatalogAbortResult,
  WhaledMigrationCatalogReference,
  WhaledMigrationCatalogReferenceAbortResult,
  WhaledMigrationCatalogState,
  WhaledMigrationManifest
} from '../../../../shared/whaled-migration/whaled-migration-manifest'
import type {
  WhaledMigrationSnapshotChunkRequest,
  WhaledMigrationSnapshotChunkResult
} from '../../../../shared/whaled-migration/whaled-migration-scrollback'
import type {
  WhaledMigrationBlobChunkRequest,
  WhaledMigrationBlobChunkResult
} from '../../../../shared/whaled-migration/whaled-migration-blob-transfer'
import type {
  WhaledMigrationSourceCutover,
  WhaledMigrationSourceCutoverPhase
} from '../../../../shared/whaled-migration/whaled-migration-source-cutover'
import { resolveDurableWhaledCatalogMutation } from './whaled-catalog-durable-mutation'
import { WHALED_MIGRATION_DESTINATION_UNSUPPORTED } from '../catalog/whaled-migration-request'
import { whaledMigrationRequestFits } from '../catalog/whaled-migration-request-budget'
import { computeWhaledMigrationManifestSha256 } from '../../../whaled/migration/whaled-migration-manifest-digest'
import {
  listWhaledMigrationSourceCutovers,
  writeWhaledMigrationSourceCutover
} from '../../../persistence/migrating-whaled-catalog/cutover-journals/whaled-migration-cutover-journal'
import type { WhaledMigrationSourceCutoverPort } from './whaled-migration-source'
import {
  transferWhaledMigrationSnapshots,
  type WhaledMigrationSnapshotSource
} from '../transfers/whaled-migration-snapshot-coordinator'
import {
  exportedWhaledMigrationBlobSource,
  transferWhaledMigrationBlobs
} from '../transfers/whaled-migration-blob-coordinator'
import type { WhaledMigrationExportedBlob } from '../../../persistence/migrating-whaled-catalog/source/catalog/whaled-migration-manifest-export'
import type { WhaledMigrationPreflightStore } from '../../../ssh/targets/ssh-target-whaled-preflight'
import { sshRelayMigrationCutoverPort } from '../../../ssh/migration-source/whaled-migration-ssh-relay-source'
import type { SshTargetWhaledClaims } from '../../../ssh/targets/ssh-target-whaled-claims'

export type WhaledMigrationDestinationCatalog = {
  readState: (manifest: WhaledMigrationManifest) => Promise<WhaledMigrationCatalogState>
  stage: (manifest: WhaledMigrationManifest) => Promise<WhaledMigrationCatalogState>
  commit: (manifest: WhaledMigrationManifest) => Promise<WhaledMigrationCatalogState>
  abort: (manifest: WhaledMigrationManifest) => Promise<WhaledMigrationCatalogAbortResult>
  /** Use identity-only abort when the journal's full manifest cannot fit a request. */
  abortByReference: (
    manifest: WhaledMigrationCatalogReference
  ) => Promise<WhaledMigrationCatalogReferenceAbortResult>
  stageChunk: (
    request: WhaledMigrationSnapshotChunkRequest
  ) => Promise<WhaledMigrationSnapshotChunkResult>
  /** Read fresh before blobs are sent: each blob kind needs its own capability. */
  readCapabilities: () => Promise<readonly string[]>
  stageBlobChunk: (
    request: WhaledMigrationBlobChunkRequest
  ) => Promise<WhaledMigrationBlobChunkResult>
}

export type WhaledMigrationCutoverContext = {
  userDataPath: string
  store: WhaledMigrationPreflightStore & WhaledMigrationSnapshotSource
  claims: SshTargetWhaledClaims
  destination: WhaledMigrationDestinationCatalog
  /** Rebuild copied stores for each check so concurrent edits remain visible. */
  freshSource?: () => WhaledMigrationPreflightStore
  /** The fenced source; defaults to the relay-era SSH target the journal names. */
  source?: WhaledMigrationSourceCutoverPort
  now?: () => Date
}

function cutoverSource(context: WhaledMigrationCutoverContext): WhaledMigrationSourceCutoverPort {
  return context.source ?? sshRelayMigrationCutoverPort(context)
}

export async function stageWhaledMigrationDestination(
  context: WhaledMigrationCutoverContext,
  migrationId: string
): Promise<WhaledMigrationSourceCutover> {
  let cutover = requireCutover(context.userDataPath, migrationId)
  if (cutover.phase === 'destination-committed' || cutover.phase === 'source-retired') {
    return cutover
  }
  const blobs = assertSourceUnchanged(context, cutover)
  const { destination } = context
  const read = await destination.readState(cutover.manifest)
  const state =
    read.state === 'committed'
      ? await confirmDurableCommit(destination, cutover.manifest)
      : await resolveDurableWhaledCatalogMutation(
          () => destination.stage(cutover.manifest),
          () => destination.readState(cutover.manifest),
          (observed) => observed.state !== 'absent'
        )
  cutover = recordObservedState(context, cutover, state)
  if (state.state === 'staged') {
    await transferWhaledMigrationSnapshots({
      source: context.store,
      manifest: cutover.manifest,
      state,
      destination: { readState: destination.readState, stageChunk: destination.stageChunk }
    })
    await transferWhaledMigrationBlobs({
      source: exportedWhaledMigrationBlobSource(blobs),
      manifest: cutover.manifest,
      blobs: blobs.map((blob) => blob.descriptor),
      destination: {
        readCapabilities: destination.readCapabilities,
        readState: destination.readState,
        stageChunk: destination.stageBlobChunk
      }
    })
  }
  return cutover
}

export async function commitWhaledMigrationDestination(
  context: WhaledMigrationCutoverContext,
  migrationId: string
): Promise<WhaledMigrationSourceCutover> {
  const staged = await stageWhaledMigrationDestination(context, migrationId)
  if (staged.phase !== 'destination-staged') {
    return staged
  }
  assertSourceUnchanged(context, staged)
  const { destination } = context
  // A lost commit reply may hide success; catalog read decides the next step.
  const state = await resolveDurableWhaledCatalogMutation(
    () => destination.commit(staged.manifest),
    () => destination.readState(staged.manifest),
    (observed) => observed.state === 'committed'
  )
  if (state.state !== 'committed') {
    throw new Error(`whaled_migration_commit_not_committed:${state.state}`)
  }
  return recordObservedState(context, staged, state)
}

export type WhaledMigrationAbortResult =
  | { outcome: 'released'; evidence: 'catalog-absent' | 'destination-unsupported' }
  | { outcome: 'refused'; code: string; reason: string }

/** Release only on proven destination absence; default drops journal/fence, while delta moves retain the fence. */
export async function abortWhaledMigrationCutover(
  context: WhaledMigrationCutoverContext,
  migrationId: string,
  release: (cutover: WhaledMigrationSourceCutover) => Promise<void> = (cutover) =>
    cutoverSource(context).releaseFence(cutover)
): Promise<WhaledMigrationAbortResult> {
  const cutover = requireCutover(context.userDataPath, migrationId)
  if (cutover.phase === 'destination-committed' || cutover.phase === 'source-retired') {
    return committedRefusal()
  }
  const { destination } = context
  // Older journals can hold oversized manifests, and rolled-back builds drop unknown fields from newer manifests;
  // identity-only abort must still release them.
  if (
    !whaledMigrationRequestFits({ manifest: cutover.manifest }) ||
    !manifestDigestMatches(cutover.manifest)
  ) {
    const aborted = await destination.abortByReference(cutover.manifest)
    if (aborted.state === 'committed') {
      return committedRefusal()
    }
    await release(cutover)
    return { outcome: 'released', evidence: 'catalog-absent' }
  }
  let state: WhaledMigrationCatalogState
  try {
    state = await destination.readState(cutover.manifest)
  } catch (error) {
    // Unsupported proves absence only before any stage could have landed.
    if (isDestinationUnsupported(error) && cutover.phase === 'source-fenced') {
      await release(cutover)
      return { outcome: 'released', evidence: 'destination-unsupported' }
    }
    throw error
  }
  if (state.state !== 'committed') {
    state = await abortWithRecovery(destination, cutover.manifest)
  }
  if (state.state === 'committed') {
    recordObservedState(context, cutover, await confirmDurableCommit(destination, cutover.manifest))
    return committedRefusal()
  }
  if (state.state !== 'absent') {
    throw new Error(`whaled_migration_abort_not_absent:${state.state}`)
  }
  await release(cutover)
  return { outcome: 'released', evidence: 'catalog-absent' }
}

/** Committed reads may be unflushed memory; require the idempotent commit acknowledgement to prove durability. */
export async function confirmDurableCommit(
  destination: WhaledMigrationDestinationCatalog,
  manifest: WhaledMigrationManifest
): Promise<WhaledMigrationCatalogState> {
  const state = await destination.commit(manifest)
  if (state.state !== 'committed') {
    throw new Error(`whaled_migration_commit_not_committed:${state.state}`)
  }
  return state
}

function assertSourceUnchanged(
  context: WhaledMigrationCutoverContext,
  cutover: WhaledMigrationSourceCutover
): WhaledMigrationExportedBlob[] {
  return cutoverSource(context).verifyFence(cutover)
}

/** Persist observed state before returning. */
function recordObservedState(
  context: WhaledMigrationCutoverContext,
  cutover: WhaledMigrationSourceCutover,
  state: WhaledMigrationCatalogState
): WhaledMigrationSourceCutover {
  if (state.state === 'absent') {
    throw new Error('whaled_migration_destination_catalog_absent')
  }
  if (
    state.migrationId !== cutover.migrationId ||
    state.manifestSha256 !== cutover.manifestSha256
  ) {
    throw new Error('whaled_migration_destination_state_mismatch')
  }
  if (
    state.state === 'committed' &&
    (state.receipt.migrationId !== cutover.migrationId ||
      state.receipt.manifestSha256 !== cutover.manifestSha256)
  ) {
    throw new Error('whaled_migration_destination_receipt_mismatch')
  }
  const phase: WhaledMigrationSourceCutoverPhase =
    state.state === 'committed' ? 'destination-committed' : 'destination-staged'
  if (phase === cutover.phase) {
    return cutover
  }
  if (cutover.phase === 'destination-committed' || cutover.phase === 'source-retired') {
    // Never regress a proven commit.
    return cutover
  }
  const next: WhaledMigrationSourceCutover = {
    ...cutover,
    phase,
    updatedAt: (context.now ?? (() => new Date()))().toISOString()
  }
  writeWhaledMigrationSourceCutover(context.userDataPath, next)
  return next
}

/** Aborts staging; a failed abort is decided by a re-read, never assumed. */
export async function abortWithRecovery(
  destination: WhaledMigrationDestinationCatalog,
  manifest: WhaledMigrationManifest
): Promise<WhaledMigrationCatalogState> {
  try {
    return await destination.abort(manifest)
  } catch (abortError) {
    try {
      const observed = await destination.readState(manifest)
      if (observed.state === 'committed') {
        return observed
      }
      if (observed.state === 'absent') {
        // Absent reads may predate flush; repeat abort to prove durable absence.
        return await destination.abort(manifest)
      }
    } catch {
      // Keep the original failure and fence while abort remains unverifiable.
    }
    throw abortError
  }
}

function requireCutover(userDataPath: string, migrationId: string): WhaledMigrationSourceCutover {
  const cutover = listWhaledMigrationSourceCutovers(userDataPath).find(
    (entry) => entry.migrationId === migrationId
  )
  if (!cutover) {
    throw new Error('whaled_migration_source_cutover_not_found')
  }
  return cutover
}

function committedRefusal(): WhaledMigrationAbortResult {
  return {
    outcome: 'refused',
    code: 'whaled_migration_committed_source_cannot_be_released',
    reason: 'This host’s Whale server already holds this migration; it can only move forward.'
  }
}

function manifestDigestMatches(manifest: WhaledMigrationManifest): boolean {
  const { manifestSha256, ...unsigned } = manifest
  return computeWhaledMigrationManifestSha256(unsigned) === manifestSha256
}

function isDestinationUnsupported(error: unknown): boolean {
  return error instanceof Error && error.message === WHALED_MIGRATION_DESTINATION_UNSUPPORTED
}
