import { parseWhaledMigrationSnapshotChunkResult } from '../../../../shared/whaled-migration/whaled-migration-scrollback'
import type {
  WhaledMigrationSnapshotChunkRequest,
  WhaledMigrationSnapshotChunkResult
} from '../../../../shared/whaled-migration/whaled-migration-scrollback'

import {
  findUnsupportedMigrationBlobKind,
  whaledMigrationBlobKindUnsupportedBlocker,
  parseWhaledMigrationBlobChunkResult
} from '../../../../shared/whaled-migration/whaled-migration-blob-transfer'

import type {
  WhaledMigrationBlobChunkRequest,
  WhaledMigrationBlobChunkResult
} from '../../../../shared/whaled-migration/whaled-migration-blob-transfer'

import { parsePairingCode } from '../../../../shared/remote-runtime/pairing/pairing'
import type { CatalogRequestOptions } from '../catalog/whaled-migration-request'
import { sendSupportedMigrationRequest } from '../catalog/whaled-migration-request'

export async function stageRemoteWhaledMigrationSnapshotChunk(
  pairingCode: string,
  request: WhaledMigrationSnapshotChunkRequest,
  options: CatalogRequestOptions = {}
): Promise<WhaledMigrationSnapshotChunkResult> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('whaled_migration_pairing_code_invalid')
  }
  const response = await sendSupportedMigrationRequest(
    pairing,
    'whaled.migration.stageSnapshotChunk',
    request,
    options
  )
  if (!response.ok) {
    throw new Error(`whaled_migration_snapshot_failed:${response.error.message}`)
  }
  return parseWhaledMigrationSnapshotChunkResult(response.result, request)
}

export async function stageRemoteWhaledMigrationBlobChunk(
  pairingCode: string,
  request: WhaledMigrationBlobChunkRequest,
  options: CatalogRequestOptions = {}
): Promise<WhaledMigrationBlobChunkResult> {
  const pairing = parsePairingCode(pairingCode)
  if (!pairing) {
    throw new Error('whaled_migration_pairing_code_invalid')
  }
  const response = await sendSupportedMigrationRequest(
    pairing,
    'whaled.migration.stageBlobChunk',
    request,
    options,
    false,
    null,
    // Recheck every request so a downgraded destination cannot stage an unsupported blob kind.
    (capabilities) => {
      const unsupported = findUnsupportedMigrationBlobKind([request.blob], capabilities)
      if (unsupported) {
        throw new Error(whaledMigrationBlobKindUnsupportedBlocker(unsupported))
      }
    }
  )
  if (!response.ok) {
    throw new Error(`whaled_migration_blob_failed:${response.error.message}`)
  }
  return parseWhaledMigrationBlobChunkResult(response.result, request)
}
