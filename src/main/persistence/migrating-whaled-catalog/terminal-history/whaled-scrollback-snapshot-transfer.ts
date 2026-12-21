import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { WhaledMigrationManifest } from '../../../../shared/whaled-migration/whaled-migration-manifest'
import {
  decodeWhaledMigrationSnapshotChunk,
  type WhaledMigrationSnapshotChunkRequest,
  type WhaledMigrationSnapshotChunkResult,
  type WhaledMigrationSnapshotUploadState,
  type WhaledMigrationTerminalScrollbackSnapshot
} from '../../../../shared/whaled-migration/whaled-migration-scrollback'
import { syncDirectoryDurablySync } from '../../../filesystem/durable-file-write'
import {
  getTerminalScrollbackSnapshotPath,
  getTerminalScrollbackSnapshotRoot,
  type TerminalScrollbackSnapshotStorage
} from '../../../pty/scrollback/terminal-scrollback-snapshots'
import {
  appendWhaledMigrationStagedChunk,
  ensureWhaledMigrationDirectory,
  inspectWhaledMigrationFinalFile,
  linkWhaledMigrationStagedFile,
  whaledMigrationFileMatches,
  whaledMigrationStagedFileSize,
  whaledMigrationStagingDirectory,
  pruneWhaledMigrationStagingDirectories,
  removeWhaledMigrationStagingDirectory,
  requireStagedWhaledMigrationManifest
} from '../blob-transfer/whaled-migration-staged-file'

/** Only the staged manifest's snapshots may receive chunks; retried ranges must match. */
export function stageWhaledMigrationSnapshotChunk(args: {
  stagedManifest: WhaledMigrationManifest | null
  storage: TerminalScrollbackSnapshotStorage
  request: WhaledMigrationSnapshotChunkRequest
}): WhaledMigrationSnapshotChunkResult {
  const manifest = requireStagedWhaledMigrationManifest(
    args.stagedManifest,
    args.request,
    'whaled_migration_snapshot_catalog_not_staged'
  )
  const descriptor = requireDescriptor(manifest, args.request.ref)
  const bytes = decodeWhaledMigrationSnapshotChunk(args.request.bytesBase64)
  ensureWhaledMigrationDirectory(stagingDirectory(args.storage, manifest))
  const acknowledgedOffset = appendWhaledMigrationStagedChunk({
    channel: 'snapshot',
    path: stagedSnapshotPath(args.storage, manifest, descriptor),
    offset: args.request.offset,
    bytes,
    byteLength: descriptor.byteLength
  })
  return {
    migrationId: args.request.migrationId,
    manifestSha256: args.request.manifestSha256,
    ref: args.request.ref,
    acknowledgedOffset
  }
}

export function inspectWhaledMigrationSnapshotUploads(
  manifest: WhaledMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): WhaledMigrationSnapshotUploadState[] | undefined {
  const snapshots = manifest.payload.dormantState?.terminalScrollbackSnapshots ?? []
  if (snapshots.length === 0) {
    return undefined
  }
  return snapshots.map((descriptor) => ({
    ...descriptor,
    receivedBytes:
      inspectFinalSnapshot(storage, descriptor) === 'matching'
        ? descriptor.byteLength
        : whaledMigrationStagedFileSize(
            stagedSnapshotPath(storage, manifest, descriptor),
            descriptor.byteLength
          )
  }))
}

export function assertWhaledMigrationSnapshotsReady(
  manifest: WhaledMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): void {
  for (const upload of inspectWhaledMigrationSnapshotUploads(manifest, storage) ?? []) {
    const finalStatus = inspectFinalSnapshot(storage, upload)
    if (finalStatus === 'conflict') {
      throw new Error(`whaled_migration_snapshot_destination_conflict:${upload.ref}`)
    }
    if (upload.receivedBytes !== upload.byteLength) {
      throw new Error(`whaled_migration_snapshot_incomplete:${upload.ref}`)
    }
    const path =
      finalStatus === 'matching'
        ? getTerminalScrollbackSnapshotPath(upload.ref, storage)
        : stagedSnapshotPath(storage, manifest, upload)
    if (!path || !whaledMigrationFileMatches(path, upload)) {
      throw new Error(`whaled_migration_snapshot_digest_mismatch:${upload.ref}`)
    }
  }
}

export function commitWhaledMigrationSnapshots(
  manifest: WhaledMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): void {
  const snapshots = manifest.payload.dormantState?.terminalScrollbackSnapshots ?? []
  assertWhaledMigrationSnapshotsReady(manifest, storage)
  const root = getTerminalScrollbackSnapshotRoot(storage)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  for (const descriptor of snapshots) {
    const finalPath = getTerminalScrollbackSnapshotPath(descriptor.ref, storage)
    if (!finalPath) {
      throw new Error('whaled_migration_snapshot_ref_invalid')
    }
    linkWhaledMigrationStagedFile({
      stagedPath: stagedSnapshotPath(storage, manifest, descriptor),
      finalPath,
      expected: descriptor,
      conflictError: `whaled_migration_snapshot_destination_conflict:${descriptor.ref}`
    })
  }
  syncDirectoryDurablySync(root)
  removeWhaledMigrationStagingDirectory(root, manifest)
}

export function abortWhaledMigrationSnapshots(
  manifest: WhaledMigrationManifest,
  storage: TerminalScrollbackSnapshotStorage
): void {
  removeWhaledMigrationStagingDirectory(getTerminalScrollbackSnapshotRoot(storage), manifest)
}

export function pruneWhaledMigrationSnapshotStaging(
  stagedManifests: readonly WhaledMigrationManifest[],
  storage: TerminalScrollbackSnapshotStorage
): void {
  pruneWhaledMigrationStagingDirectories(
    getTerminalScrollbackSnapshotRoot(storage),
    stagedManifests
  )
}

function requireDescriptor(
  manifest: WhaledMigrationManifest,
  ref: string
): WhaledMigrationTerminalScrollbackSnapshot {
  const descriptor = manifest.payload.dormantState?.terminalScrollbackSnapshots?.find(
    (entry) => entry.ref === ref
  )
  if (!descriptor) {
    throw new Error('whaled_migration_snapshot_unknown')
  }
  return descriptor
}

function inspectFinalSnapshot(
  storage: TerminalScrollbackSnapshotStorage,
  descriptor: WhaledMigrationTerminalScrollbackSnapshot
): 'absent' | 'matching' | 'conflict' {
  return inspectWhaledMigrationFinalFile(
    getTerminalScrollbackSnapshotPath(descriptor.ref, storage),
    descriptor
  )
}

function stagingDirectory(
  storage: TerminalScrollbackSnapshotStorage,
  manifest: WhaledMigrationManifest
): string {
  return whaledMigrationStagingDirectory(getTerminalScrollbackSnapshotRoot(storage), manifest)
}

function stagedSnapshotPath(
  storage: TerminalScrollbackSnapshotStorage,
  manifest: WhaledMigrationManifest,
  descriptor: WhaledMigrationTerminalScrollbackSnapshot
): string {
  return join(stagingDirectory(storage, manifest), `${descriptor.ref}.${descriptor.sha256}.part`)
}
