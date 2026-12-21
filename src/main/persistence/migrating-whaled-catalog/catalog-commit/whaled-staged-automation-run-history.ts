import {
  whaledMigrationAutomationRunHistoryBlob,
  withWhaledMigrationAutomationRunHistory
} from '../../../../shared/whaled-migration/whaled-migration-automation-run-history'
import type { WhaledMigrationManifest } from '../../../../shared/whaled-migration/whaled-migration-manifest'
import { readWhaledMigrationBlob } from '../blob-transfer/whaled-migration-blob-staging'

/** The manifest signs the history's digest, so its rows import with the catalog or not at all. */
export function withStagedAutomationRunHistory(
  manifest: WhaledMigrationManifest,
  blobRoot: string
): WhaledMigrationManifest {
  const ref = manifest.payload.dormantState?.automationRunHistory
  if (!ref) {
    return manifest
  }
  const descriptor = whaledMigrationAutomationRunHistoryBlob(ref)
  return withWhaledMigrationAutomationRunHistory(
    manifest,
    readWhaledMigrationBlob(manifest, blobRoot, descriptor).toString('utf8')
  )
}
