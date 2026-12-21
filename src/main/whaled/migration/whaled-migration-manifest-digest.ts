import { createHash } from 'node:crypto'
import {
  whaledMigrationManifestHashInput,
  serializeWhaledMigrationValue,
  type WhaledMigrationManifest
} from '../../../shared/whaled-migration/whaled-migration-manifest'

export function computeWhaledMigrationManifestSha256(
  manifest: Omit<WhaledMigrationManifest, 'manifestSha256'>
): string {
  return createHash('sha256').update(whaledMigrationManifestHashInput(manifest)).digest('hex')
}

/** Hash the received manifest: unknown fields from newer peers are part of its signature. */
export function assertWhaledMigrationManifestDigest(manifest: unknown): void {
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
    throw new Error('whaled_migration_manifest_invalid')
  }
  const unsigned = Object.fromEntries(
    Object.entries(manifest).filter(([key]) => key !== 'manifestSha256')
  )
  const digest = createHash('sha256').update(serializeWhaledMigrationValue(unsigned)).digest('hex')
  if (!('manifestSha256' in manifest) || digest !== manifest.manifestSha256) {
    throw new Error('whaled_migration_manifest_digest_mismatch')
  }
}
