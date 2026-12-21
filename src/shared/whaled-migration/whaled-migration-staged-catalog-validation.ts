import type { WhaledMigrationStagedCatalog } from './whaled-migration-manifest'
import {
  WHALED_MIGRATION_MANIFEST_VERSION,
  parseWhaledMigrationManifest
} from './whaled-migration-manifest-validation'
import { isRecord } from './whaled-migration-manifest-fields'

export const MAX_WHALED_MIGRATION_STAGED_CATALOGS = 4

export function normalizeWhaledMigrationStagedCatalogs(
  value: unknown
): WhaledMigrationStagedCatalog[] {
  if (!Array.isArray(value)) {
    return []
  }
  const staged: WhaledMigrationStagedCatalog[] = []
  const seen = new Set<string>()
  for (let index = value.length - 1; index >= 0; index--) {
    try {
      const entry = parseStagedCatalog(value[index])
      if (!seen.has(entry.manifest.migrationId)) {
        seen.add(entry.manifest.migrationId)
        staged.push(entry)
        if (staged.length === MAX_WHALED_MIGRATION_STAGED_CATALOGS) {
          break
        }
      }
    } catch {
      // Invalid staging cannot prove fencing; drop it fail-closed.
    }
  }
  // Keep the migration journal runnable in the documented Node 18 rollback slot.
  return staged.reduceRight<WhaledMigrationStagedCatalog[]>((reversed, entry) => {
    reversed.push(entry)
    return reversed
  }, [])
}

function parseStagedCatalog(value: unknown): WhaledMigrationStagedCatalog {
  if (!isRecord(value) || value.version !== WHALED_MIGRATION_MANIFEST_VERSION) {
    throw new Error('whaled_migration_staged_catalog_invalid')
  }
  const stagedAt = typeof value.stagedAt === 'string' ? value.stagedAt : ''
  if (!Number.isFinite(Date.parse(stagedAt))) {
    throw new Error('whaled_migration_staged_at_invalid')
  }
  return {
    version: WHALED_MIGRATION_MANIFEST_VERSION,
    manifest: parseWhaledMigrationManifest(value.manifest),
    stagedAt
  }
}
