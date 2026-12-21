import { parseWhaledMigrationCatalogReferenceAbortResult } from '../../../../shared/whaled-migration/whaled-migration-catalog-state'
import type {
  WhaledMigrationCatalogReference,
  WhaledMigrationCatalogReferenceAbortResult
} from '../../../../shared/whaled-migration/whaled-migration-manifest'
import { WHALED_MIGRATION_CATALOG_ABORT_BY_REFERENCE_RUNTIME_CAPABILITY } from '../../../../shared/remote-runtime/protocol/whaled-runtime-capabilities'
import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import type { RuntimeRpcResponse } from '../../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import {
  WHALED_MIGRATION_DESTINATION_UNSUPPORTED,
  sendSupportedMigrationRequest,
  type CatalogRequestOptions
} from './whaled-migration-request'

/** Unlike migration-unsupported, this refusal cannot prove no earlier stage exists. */
export const WHALED_MIGRATION_DESTINATION_ABORT_BY_REFERENCE_UNSUPPORTED =
  'whaled_migration_destination_abort_by_reference_unsupported:Update Whale on this host to cancel this move.'

/** Abort by manifest identity when the full request cannot fit the sealed frame. */
export async function abortRemoteWhaledMigrationCatalogByReference(
  pairingCode: string,
  manifest: WhaledMigrationCatalogReference,
  options: CatalogRequestOptions = {}
): Promise<WhaledMigrationCatalogReferenceAbortResult> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('whaled_migration_pairing_code_invalid')
  }
  let supportsReference = false
  let response: RuntimeRpcResponse<unknown>
  try {
    response = await sendSupportedMigrationRequest(
      pairing,
      'whaled.migration.abortCatalogByReference',
      { migrationId: manifest.migrationId, manifestSha256: manifest.manifestSha256 },
      options,
      false,
      null,
      (capabilities) => {
        supportsReference = capabilities.includes(
          WHALED_MIGRATION_CATALOG_ABORT_BY_REFERENCE_RUNTIME_CAPABILITY
        )
        if (!supportsReference) {
          throw new Error(WHALED_MIGRATION_DESTINATION_ABORT_BY_REFERENCE_UNSUPPORTED)
        }
      }
    )
  } catch (error) {
    // A missing method on a host that advertised it proves nothing about what it staged.
    if (
      supportsReference &&
      error instanceof Error &&
      error.message === WHALED_MIGRATION_DESTINATION_UNSUPPORTED
    ) {
      throw new Error(WHALED_MIGRATION_DESTINATION_ABORT_BY_REFERENCE_UNSUPPORTED)
    }
    throw error
  }
  if (!response.ok) {
    throw new Error(`whaled_migration_abort_failed:${response.error.message}`)
  }
  return parseWhaledMigrationCatalogReferenceAbortResult(response.result, manifest)
}
