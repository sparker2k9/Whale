// Commit receipts remain authoritative indefinitely; abandoned stages expire.
import { MAX_WHALED_MIGRATION_IMPORT_RECEIPTS } from '../../../../shared/whaled-migration/whaled-migration-manifest-validation'
import type {
  WhaledMigrationImportReceipt,
  WhaledMigrationManifest
} from '../../../../shared/whaled-migration/whaled-migration-manifest'
import { MAX_WHALED_MIGRATION_EVICTED_RECEIPTS } from '../../../../shared/whaled-migration/whaled-migration-evicted-receipts'
import type { PersistedState } from '../../../../shared/whale-profiles/persisted-state-types'
import type { StoreRuntimeState } from '../../loading-store/store-runtime-state'
import {
  whaledMigrationStagingKey,
  type WhaledMigrationRequestIdentity
} from '../blob-transfer/whaled-migration-staged-file'

// Allow a week for clients that went offline mid-move.
export const WHALED_MIGRATION_STAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000

export function findWhaledMigrationImportReceipt(
  state: PersistedState,
  manifest: WhaledMigrationManifest
): WhaledMigrationImportReceipt | undefined {
  const receipt = state.whaledMigrationImportReceipts?.find(
    (entry) => entry.migrationId === manifest.migrationId
  )
  if (receipt) {
    return receipt
  }
  const evicted = state.whaledMigrationEvictedReceipts?.find(
    (entry) => entry.migrationId === manifest.migrationId
  )
  // Rebuild the remaining receipt fields from the manifest.
  return evicted
    ? {
        version: manifest.version,
        migrationId: evicted.migrationId,
        manifestSha256: evicted.manifestSha256,
        source: structuredClone(manifest.source),
        importedAt: evicted.importedAt,
        repositoryIds: manifest.payload.repositories.map((repo) => repo.id),
        projectGroupIds: manifest.payload.projectGroups.map((group) => group.id),
        folderWorkspaceIds: manifest.payload.folderWorkspaces.map((workspace) => workspace.id)
      }
    : undefined
}

/** Compact evicted receipts without losing proof of commit. */
export function recordWhaledMigrationImportReceipt(
  state: PersistedState,
  receipt: WhaledMigrationImportReceipt
): void {
  const receipts = [...(state.whaledMigrationImportReceipts ?? []), receipt]
  const overflow = receipts.length - MAX_WHALED_MIGRATION_IMPORT_RECEIPTS
  if (overflow > 0) {
    state.whaledMigrationEvictedReceipts = [
      ...(state.whaledMigrationEvictedReceipts ?? []),
      ...receipts.slice(0, overflow).map(({ migrationId, manifestSha256, importedAt }) => ({
        migrationId,
        manifestSha256,
        importedAt
      }))
    ].slice(-MAX_WHALED_MIGRATION_EVICTED_RECEIPTS)
  }
  state.whaledMigrationImportReceipts = receipts.slice(-MAX_WHALED_MIGRATION_IMPORT_RECEIPTS)
}

export function isLiveWhaledMigrationStage(stagedAt: string, now: number): boolean {
  return now - Date.parse(stagedAt) < WHALED_MIGRATION_STAGE_TTL_MS
}

export function expireWhaledMigrationStages(state: PersistedState, now: number): boolean {
  const staged = state.whaledMigrationStagedCatalogs ?? []
  const live = staged.filter((entry) => isLiveWhaledMigrationStage(entry.stagedAt, now))
  if (live.length === staged.length) {
    return false
  }
  state.whaledMigrationStagedCatalogs = live
  return true
}

export type WhaledMigrationCommitGenerationRuntime = Pick<
  StoreRuntimeState,
  'writeGeneration' | 'lastDurableWriteGeneration' | 'whaledMigrationCommitWriteGenerations'
>

/** Call right after the commit's `scheduleSave`; `generationBefore` is read just before it. */
export function recordWhaledMigrationCommitWriteGeneration(
  runtime: WhaledMigrationCommitGenerationRuntime,
  migration: WhaledMigrationRequestIdentity,
  generationBefore: number
): void {
  // Suppressed saves never advance generation; only a disk-loaded receipt can prove durability.
  runtime.whaledMigrationCommitWriteGenerations.set(
    whaledMigrationStagingKey(migration),
    runtime.writeGeneration > generationBefore ? runtime.writeGeneration : Number.POSITIVE_INFINITY
  )
}

/** Require disk durability before consuming blobs a restart might need to retry. */
export function isWhaledMigrationCommitDurable(
  runtime: WhaledMigrationCommitGenerationRuntime,
  migration: WhaledMigrationRequestIdentity
): boolean {
  const key = whaledMigrationStagingKey(migration)
  const required = runtime.whaledMigrationCommitWriteGenerations.get(key)
  if (required === undefined) {
    return true
  }
  if (runtime.lastDurableWriteGeneration < required) {
    return false
  }
  runtime.whaledMigrationCommitWriteGenerations.delete(key)
  return true
}
