import type { WhaledMigrationManifest } from '../../../../shared/whaled-migration/whaled-migration-manifest'
import {
  REMOTE_RUNTIME_MAX_INBOUND_REQUEST_JSON_BYTES,
  REMOTE_RUNTIME_REQUEST_ENVELOPE_RESERVE_BYTES
} from '../../../../shared/remote-runtime/remote-runtime-memory-limits'
import { describeOversizedWhaledMigrationPayload } from './whaled-migration-payload-capacity'

/** The largest catalog-request params that still fit the host's sealed inbound frame. */
export const WHALED_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES =
  REMOTE_RUNTIME_MAX_INBOUND_REQUEST_JSON_BYTES - REMOTE_RUNTIME_REQUEST_ENVELOPE_RESERVE_BYTES

/** Reject oversized manifest requests before fencing: stage/state/full abort would all exceed the sealed frame and close its socket. */
export function assertWhaledMigrationRequestFits(params: {
  manifest: WhaledMigrationManifest
}): void {
  if (!whaledMigrationRequestFits(params)) {
    throw new Error(
      describeOversizedWhaledMigrationPayload(
        params.manifest.payload,
        WHALED_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES
      )
    )
  }
}

export function whaledMigrationRequestFits(params: { manifest: WhaledMigrationManifest }): boolean {
  return (
    Buffer.byteLength(JSON.stringify(params), 'utf8') <=
    WHALED_MIGRATION_REQUEST_PARAMS_BUDGET_BYTES
  )
}
