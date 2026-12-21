/** Check every blob kind against destination capabilities before uploading. Resume from staged offsets and confirm lost acknowledgements by re-reading state; never assume delivery or silently omit unsupported data. */
import {
  WHALED_MIGRATION_BLOB_CHUNK_BYTES,
  type WhaledMigrationBlobChunkRequest,
  type WhaledMigrationBlobChunkResult,
  type WhaledMigrationBlobDescriptor,
  assertWhaledMigrationBlobSet,
  findUnsupportedMigrationBlobKind,
  whaledMigrationBlobIdentity,
  whaledMigrationBlobKindUnsupportedBlocker,
  sameWhaledMigrationBlob
} from '../../../../shared/whaled-migration/whaled-migration-blob-transfer'
import type {
  WhaledMigrationCatalogState,
  WhaledMigrationManifest
} from '../../../../shared/whaled-migration/whaled-migration-manifest'

export type WhaledMigrationBlobSource = {
  /** Return the descriptor's exact hashed bytes at offset, up to maxBytes. */
  readChunk: (
    descriptor: WhaledMigrationBlobDescriptor,
    offset: number,
    maxBytes: number
  ) => Promise<Buffer>
}

export type WhaledMigrationBlobDestination = {
  readCapabilities: () => Promise<readonly string[]>
  readState: (manifest: WhaledMigrationManifest) => Promise<WhaledMigrationCatalogState>
  stageChunk: (request: WhaledMigrationBlobChunkRequest) => Promise<WhaledMigrationBlobChunkResult>
}

/** Serve exported bytes, refusing any descriptor they were not exported as. */
export function exportedWhaledMigrationBlobSource(
  blobs: readonly { descriptor: WhaledMigrationBlobDescriptor; bytes: Buffer }[]
): WhaledMigrationBlobSource {
  return {
    readChunk: async (descriptor, offset, maxBytes) => {
      const blob = blobs.find((entry) => sameWhaledMigrationBlob(entry.descriptor, descriptor))
      if (!blob) {
        throw new Error(`whaled_migration_source_blob_changed:${descriptor.blobKind}`)
      }
      return blob.bytes.subarray(offset, offset + maxBytes)
    }
  }
}

type WhaledMigrationBlobTransfer = {
  source: WhaledMigrationBlobSource
  manifest: WhaledMigrationManifest
  blobs: readonly WhaledMigrationBlobDescriptor[]
  destination: WhaledMigrationBlobDestination
}

type StagedCatalogState = Extract<WhaledMigrationCatalogState, { state: 'staged' }>

export async function transferWhaledMigrationBlobs(
  transfer: WhaledMigrationBlobTransfer
): Promise<void> {
  if (transfer.blobs.length === 0) {
    return
  }
  assertWhaledMigrationBlobSet(transfer.blobs)
  const unsupported = findUnsupportedMigrationBlobKind(
    transfer.blobs,
    await transfer.destination.readCapabilities()
  )
  if (unsupported) {
    throw new Error(whaledMigrationBlobKindUnsupportedBlocker(unsupported))
  }
  const offsets = receivedOffsets(transfer, await readStagedState(transfer))
  for (const blob of transfer.blobs) {
    let offset = offsets.get(whaledMigrationBlobIdentity(blob)) ?? 0
    while (offset < blob.byteLength) {
      const bytes = await transfer.source.readChunk(
        blob,
        offset,
        Math.min(WHALED_MIGRATION_BLOB_CHUNK_BYTES, blob.byteLength - offset)
      )
      if (
        bytes.length === 0 ||
        bytes.length > WHALED_MIGRATION_BLOB_CHUNK_BYTES ||
        offset + bytes.length > blob.byteLength
      ) {
        throw new Error(`whaled_migration_source_blob_changed:${blob.blobKind}`)
      }
      const request: WhaledMigrationBlobChunkRequest = {
        migrationId: transfer.manifest.migrationId,
        manifestSha256: transfer.manifest.manifestSha256,
        blob: { ...blob },
        offset,
        bytesBase64: bytes.toString('base64')
      }
      offset = await stageChunkWithRecovery(transfer, request, offset + bytes.length)
    }
  }
  assertAllReceived(transfer, await readStagedState(transfer))
}

async function readStagedState(transfer: WhaledMigrationBlobTransfer): Promise<StagedCatalogState> {
  const state = await transfer.destination.readState(transfer.manifest)
  if (state.state !== 'staged') {
    throw new Error('whaled_migration_blob_catalog_not_staged')
  }
  return state
}

function receivedOffsets(
  transfer: WhaledMigrationBlobTransfer,
  state: StagedCatalogState
): Map<string, number> {
  const wanted = new Map(transfer.blobs.map((blob) => [whaledMigrationBlobIdentity(blob), blob]))
  const offsets = new Map<string, number>()
  for (const upload of state.blobUploads ?? []) {
    const blob = wanted.get(whaledMigrationBlobIdentity(upload))
    // A reused key with different bytes is another capture; restaging would mix them.
    if (!blob || !sameWhaledMigrationBlob(blob, upload)) {
      throw new Error(`whaled_migration_blob_descriptor_conflict:${upload.blobKind}`)
    }
    offsets.set(whaledMigrationBlobIdentity(upload), upload.receivedBytes)
  }
  return offsets
}

function assertAllReceived(transfer: WhaledMigrationBlobTransfer, state: StagedCatalogState): void {
  const received = receivedOffsets(transfer, state)
  for (const blob of transfer.blobs) {
    if (received.get(whaledMigrationBlobIdentity(blob)) !== blob.byteLength) {
      throw new Error(`whaled_migration_blob_transfer_incomplete:${blob.blobKind}`)
    }
  }
}

async function stageChunkWithRecovery(
  transfer: WhaledMigrationBlobTransfer,
  request: WhaledMigrationBlobChunkRequest,
  expectedOffset: number
): Promise<number> {
  try {
    const result = await transfer.destination.stageChunk(request)
    if (result.receivedBytes !== expectedOffset) {
      throw new Error('whaled_migration_blob_ack_invalid')
    }
    return result.receivedBytes
  } catch (error) {
    try {
      const observed = await transfer.destination.readState(transfer.manifest)
      const received =
        observed.state === 'staged'
          ? observed.blobUploads?.find(
              (entry) =>
                whaledMigrationBlobIdentity(entry) === whaledMigrationBlobIdentity(request.blob)
            )?.receivedBytes
          : undefined
      if (received === expectedOffset) {
        return received
      }
    } catch {
      // Unverifiable chunks retain the original failure.
    }
    throw error
  }
}
