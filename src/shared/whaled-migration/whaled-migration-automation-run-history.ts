/** Finished automation runs travel as one blob; the signed manifest carries only its digest, so run
 * history never bounds the manifest. Format changes require a new capability. */
import type { AutomationRun } from '../automations/history/automation-run'
import type { WhaledMigrationBlobDescriptor } from './whaled-migration-blob-transfer'
import {
  serializeWhaledMigrationValue,
  type WhaledMigrationAutomationRunHistoryRef,
  type WhaledMigrationManifest
} from './whaled-migration-manifest'
import { parseWhaledMigrationCatalogPayload } from './whaled-migration-manifest-validation'
import { requiredRecord } from './whaled-migration-dormant-value-validation'

const WHALED_MIGRATION_AUTOMATION_RUN_HISTORY_VERSION = 1

/** Canonical, so a re-export of an unchanged source reproduces the journaled digest. */
export function serializeWhaledMigrationAutomationRunHistory(
  runs: readonly AutomationRun[]
): string {
  return serializeWhaledMigrationValue({
    version: WHALED_MIGRATION_AUTOMATION_RUN_HISTORY_VERSION,
    runs
  })
}

export function whaledMigrationAutomationRunHistoryBlob(
  ref: WhaledMigrationAutomationRunHistoryRef
): WhaledMigrationBlobDescriptor {
  return { blobKind: 'automation-run-history', key: 'migration', ...ref }
}

/** Blobs the manifest itself names; its commit is refused until they are staged. */
export function whaledMigrationManifestBlobs(
  manifest: Pick<WhaledMigrationManifest, 'payload'>
): WhaledMigrationBlobDescriptor[] {
  const ref = manifest.payload.dormantState?.automationRunHistory
  return ref ? [whaledMigrationAutomationRunHistoryBlob(ref)] : []
}

/** The manifest with its runs inline, validated against its own catalog as inline runs would be. */
export function withWhaledMigrationAutomationRunHistory<
  T extends Pick<WhaledMigrationManifest, 'payload'>
>(manifest: T, text: string): T {
  let document: unknown
  try {
    document = JSON.parse(text)
  } catch {
    throw new Error('whaled_migration_automation_run_history_invalid')
  }
  const record = requiredRecord(document, 'whaled_migration_automation_run_history_invalid')
  if (record.version !== WHALED_MIGRATION_AUTOMATION_RUN_HISTORY_VERSION) {
    throw new Error('whaled_migration_automation_run_history_version_unsupported')
  }
  const { automationRunHistory: _ref, ...dormantState } = manifest.payload.dormantState ?? {}
  return {
    ...manifest,
    payload: parseWhaledMigrationCatalogPayload({
      ...manifest.payload,
      dormantState: { ...dormantState, automationRuns: record.runs }
    })
  }
}
