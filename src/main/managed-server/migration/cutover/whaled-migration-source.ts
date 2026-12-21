/** Expose fenced-source checks/release through the cutover port; conversion owns terminal assessment, export and fence acquisition. */
import type { WhaledMigrationSourceKind } from '../../../../shared/whaled-migration/whaled-migration-source-kind'
import type {
  WhaledMigrationCatalogPayload,
  WhaledMigrationManifest
} from '../../../../shared/whaled-migration/whaled-migration-manifest'
import type { WhaledMigrationSourceCutover } from '../../../../shared/whaled-migration/whaled-migration-source-cutover'
import type {
  WhaledMigrationExportedBlob,
  WhaledMigrationManifestExportOptions
} from '../../../persistence/migrating-whaled-catalog/source/catalog/whaled-migration-manifest-export'
import type {
  WhaledMigrationFenceResult,
  WhaledMigrationFenceState
} from '../../../ssh/migration-source/whaled-migration-source-fence'
import type { WhaledMigrationTerminalVerdict } from '../../../ssh/migration-source/whaled-migration-terminal-gate'

export type WhaledMigrationSourceCutoverPort = {
  /** Before every stage and commit; throws unless the fenced source still matches the journal.
   * Returns the bytes of the blobs its manifest names, which that match proves are the journaled ones. */
  verifyFence: (cutover: WhaledMigrationSourceCutover) => WhaledMigrationExportedBlob[]
  /** Drops the fence, then the journal; only on proof the destination holds nothing. */
  releaseFence: (cutover: WhaledMigrationSourceCutover) => Promise<void>
}

type WhaledMigrationFenceAcquireArgs = {
  destinationEnvironmentId: string
  destinationName: string
  terminalProof: WhaledMigrationTerminalVerdict
  now?: () => Date
  signal?: AbortSignal
}

export type WhaledMigrationSource = WhaledMigrationSourceCutoverPort & {
  readonly kind: WhaledMigrationSourceKind
  readonly journalKey: string
  collectCatalog: () => WhaledMigrationCatalogPayload
  /** Rewrite paths before signing; export must not mutate source. */
  exportManifest: (options?: WhaledMigrationManifestExportOptions) => WhaledMigrationManifest
  /** Before the fence. Loss of contact is `unverifiable`, never `exited`. */
  assessTerminals: () => Promise<WhaledMigrationTerminalVerdict>
  retireProvenExitedTerminals: (proof: WhaledMigrationTerminalVerdict) => void
  /** Throws when the journal cannot be read: an unreadable record keeps the source fenced. */
  resolveFence: () => WhaledMigrationFenceState
  /** Journal, then fence, then flush, then the terminal re-check under the fence. */
  acquireFence: (args: WhaledMigrationFenceAcquireArgs) => Promise<WhaledMigrationFenceResult>
}
