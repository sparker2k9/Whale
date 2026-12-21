import type {
  WhaledMigrationCatalogAbortResult,
  WhaledMigrationCatalogReference,
  WhaledMigrationCatalogReferenceAbortResult,
  WhaledMigrationManifest
} from '../../../../shared/whaled-migration/whaled-migration-manifest'
import type { StoreRuntimeState } from '../../loading-store/store-runtime-state'

export function stagedManifests(state: StoreRuntimeState['state']): WhaledMigrationManifest[] {
  return (state.whaledMigrationStagedCatalogs ?? []).map((entry) => entry.manifest)
}

export function committedMigrations(
  state: StoreRuntimeState['state']
): { migrationId: string; manifestSha256: string }[] {
  return [
    ...(state.whaledMigrationImportReceipts ?? []),
    ...(state.whaledMigrationEvictedReceipts ?? [])
  ]
}

/** Use the stored manifest; an existing commit takes precedence over abort. */
export function abortWhaledMigrationCatalogByReference(
  state: StoreRuntimeState['state'],
  reference: WhaledMigrationCatalogReference,
  abortStaged: (manifest: WhaledMigrationManifest) => WhaledMigrationCatalogAbortResult
): WhaledMigrationCatalogReferenceAbortResult {
  const identity = { migrationId: reference.migrationId, manifestSha256: reference.manifestSha256 }
  const committed = committedMigrations(state).find(
    (entry) => entry.migrationId === reference.migrationId
  )
  const staged = stagedManifests(state).find(
    (manifest) => manifest.migrationId === reference.migrationId
  )
  const held = committed ?? staged
  if (held && held.manifestSha256 !== reference.manifestSha256) {
    throw new Error('whaled_migration_id_reused_with_different_manifest')
  }
  if (committed) {
    return { ...identity, state: 'committed', aborted: false }
  }
  if (!staged) {
    return { ...identity, state: 'absent', aborted: false }
  }
  const result = abortStaged(staged)
  return {
    ...identity,
    state: result.state === 'committed' ? 'committed' : 'absent',
    aborted: result.aborted
  }
}
