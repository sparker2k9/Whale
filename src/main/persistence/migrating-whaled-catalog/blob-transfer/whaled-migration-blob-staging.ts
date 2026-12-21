// The manifest omits blobs; descriptor filenames make staged uploads resumable after restart.
import { readFileSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  WHALED_MIGRATION_BLOB_KINDS,
  assertWhaledMigrationBlobSet,
  decodeWhaledMigrationBlobChunk,
  whaledMigrationBlobIdentity,
  parseWhaledMigrationBlobDescriptor,
  sameWhaledMigrationBlob,
  type WhaledMigrationBlobChunkRequest,
  type WhaledMigrationBlobChunkResult,
  type WhaledMigrationBlobDescriptor,
  type WhaledMigrationBlobKind,
  type WhaledMigrationBlobUploadState
} from '../../../../shared/whaled-migration/whaled-migration-blob-transfer'
import type { WhaledMigrationManifest } from '../../../../shared/whaled-migration/whaled-migration-manifest'
import { syncDirectoryDurablySync } from '../../../filesystem/durable-file-write'
import {
  appendWhaledMigrationStagedChunk,
  ensureWhaledMigrationDirectory,
  inspectWhaledMigrationFinalFile,
  linkWhaledMigrationStagedFile,
  whaledMigrationFileMatches,
  whaledMigrationStagedFileSize,
  whaledMigrationStagingDirectory,
  whaledMigrationStagingKey,
  pruneWhaledMigrationKeyedDirectories,
  pruneWhaledMigrationStagingDirectories,
  removeWhaledMigrationStagingDirectory,
  requireStagedWhaledMigrationManifest,
  type WhaledMigrationRequestIdentity
} from './whaled-migration-staged-file'

const RECEIVED_DIRECTORY = 'received'
const STAGED_BLOB_NAME = /^([^.]+)\.([a-f0-9]{64})\.([1-9][0-9]*)\.part$/

type WhaledMigrationBlobName = Pick<WhaledMigrationBlobDescriptor, 'blobKind' | 'key'>

type ReceivedBlobPathResolver = (
  root: string,
  manifest: WhaledMigrationRequestIdentity,
  descriptor: WhaledMigrationBlobName
) => string

const receivedDirectoryPath: ReceivedBlobPathResolver = (root, manifest, descriptor) =>
  join(receivedBlobsDirectory(root, manifest), descriptor.blobKind, descriptor.key)

const RECEIVED_BLOB_DESTINATIONS: Record<WhaledMigrationBlobKind, ReceivedBlobPathResolver> = {
  'terminal-restore-hints': receivedDirectoryPath,
  'shell-history': receivedDirectoryPath,
  'agent-session-records': receivedDirectoryPath,
  'terminal-history': receivedDirectoryPath,
  'automation-run-history': receivedDirectoryPath
}

export function getWhaledMigrationReceivedBlobPath(
  root: string,
  manifest: WhaledMigrationRequestIdentity,
  descriptor: WhaledMigrationBlobName
): string {
  return RECEIVED_BLOB_DESTINATIONS[descriptor.blobKind](root, manifest, descriptor)
}

export function listWhaledMigrationReceivedBlobNames(
  root: string,
  manifest: WhaledMigrationRequestIdentity,
  blobKind: WhaledMigrationBlobKind
): string[] {
  return readDirectory(join(receivedBlobsDirectory(root, manifest), blobKind))
}

export type WhaledMigrationBlobChunkStaging = {
  stagedManifest: WhaledMigrationManifest | null
  root: string
  request: WhaledMigrationBlobChunkRequest
}

export function stageWhaledMigrationBlobChunk(
  args: WhaledMigrationBlobChunkStaging
): WhaledMigrationBlobChunkResult {
  const manifest = requireStagedWhaledMigrationManifest(
    args.stagedManifest,
    args.request,
    'whaled_migration_blob_catalog_not_staged'
  )
  const descriptor = parseWhaledMigrationBlobDescriptor(args.request.blob)
  const bytes = decodeWhaledMigrationBlobChunk(args.request.bytesBase64)
  const staged = stagedBlobDescriptors(args.root, manifest)
  const existing = staged.find(
    (entry) => whaledMigrationBlobIdentity(entry) === whaledMigrationBlobIdentity(descriptor)
  )
  if (existing && !sameWhaledMigrationBlob(existing, descriptor)) {
    // Replacing staged bytes requires abort and restage.
    throw new Error(`whaled_migration_blob_descriptor_conflict:${descriptor.blobKind}`)
  }
  if (!existing) {
    assertWhaledMigrationBlobSet([...staged, descriptor])
  }
  const path = stagedBlobPath(args.root, manifest, descriptor)
  ensureWhaledMigrationDirectory(dirname(path))
  const receivedBytes = appendWhaledMigrationStagedChunk({
    channel: 'blob',
    path,
    offset: args.request.offset,
    bytes,
    byteLength: descriptor.byteLength
  })
  return {
    migrationId: args.request.migrationId,
    manifestSha256: args.request.manifestSha256,
    blobKind: descriptor.blobKind,
    key: descriptor.key,
    receivedBytes
  }
}

export function inspectWhaledMigrationBlobUploads(
  manifest: WhaledMigrationManifest,
  root: string
): WhaledMigrationBlobUploadState[] | undefined {
  const uploads = stagedBlobDescriptors(root, manifest).map((descriptor) => ({
    ...descriptor,
    receivedBytes:
      inspectReceivedBlob(root, manifest, descriptor) === 'matching'
        ? descriptor.byteLength
        : whaledMigrationStagedFileSize(
            stagedBlobPath(root, manifest, descriptor),
            descriptor.byteLength
          )
  }))
  return uploads.length > 0 ? uploads : undefined
}

export function assertWhaledMigrationBlobsReady(
  manifest: WhaledMigrationManifest,
  root: string
): void {
  for (const upload of inspectWhaledMigrationBlobUploads(manifest, root) ?? []) {
    const label = `${upload.blobKind}:${upload.key}`
    const finalStatus = inspectReceivedBlob(root, manifest, upload)
    if (finalStatus === 'conflict') {
      throw new Error(`whaled_migration_blob_destination_conflict:${label}`)
    }
    if (upload.receivedBytes !== upload.byteLength) {
      throw new Error(`whaled_migration_blob_incomplete:${label}`)
    }
    if (
      finalStatus !== 'matching' &&
      !whaledMigrationFileMatches(stagedBlobPath(root, manifest, upload), upload)
    ) {
      throw new Error(`whaled_migration_blob_digest_mismatch:${label}`)
    }
  }
}

/** Verified staged files; call after assertWhaledMigrationBlobsReady in the same synchronous turn. */
export function stagedWhaledMigrationBlobFiles(
  manifest: WhaledMigrationManifest,
  root: string
): { descriptor: WhaledMigrationBlobDescriptor; path: string }[] {
  return stagedBlobDescriptors(root, manifest).map((descriptor) => ({
    descriptor,
    path: stagedBlobPath(root, manifest, descriptor)
  }))
}

/** A blob's verified bytes, staged or already moved to received by an earlier commit attempt. */
export function readWhaledMigrationBlob(
  manifest: WhaledMigrationManifest,
  root: string,
  descriptor: WhaledMigrationBlobDescriptor
): Buffer {
  for (const path of [
    stagedBlobPath(root, manifest, descriptor),
    getWhaledMigrationReceivedBlobPath(root, manifest, descriptor)
  ]) {
    if (whaledMigrationFileMatches(path, descriptor)) {
      return readFileSync(path)
    }
  }
  throw new Error(`whaled_migration_blob_incomplete:${descriptor.blobKind}:${descriptor.key}`)
}

/** Reject missing or extra blobs, including leftovers from another capture. */
export function assertWhaledMigrationBlobSetMatches(
  manifest: WhaledMigrationManifest,
  root: string,
  expected: readonly WhaledMigrationBlobDescriptor[]
): void {
  assertWhaledMigrationBlobSet(expected)
  const wanted = new Map(expected.map((entry) => [whaledMigrationBlobIdentity(entry), entry]))
  const staged = stagedBlobDescriptors(root, manifest)
  const stagedIds = new Set(staged.map(whaledMigrationBlobIdentity))
  for (const descriptor of staged) {
    const match = wanted.get(whaledMigrationBlobIdentity(descriptor))
    if (!match || !sameWhaledMigrationBlob(match, descriptor)) {
      throw blobSetMismatch(descriptor)
    }
  }
  for (const identity of receivedBlobIdentities(root, manifest)) {
    if (!wanted.has(identity)) {
      throw new Error('whaled_migration_blob_set_mismatch')
    }
  }
  for (const descriptor of expected) {
    // Previous commit attempts may have moved these bytes to received.
    if (
      !stagedIds.has(whaledMigrationBlobIdentity(descriptor)) &&
      inspectReceivedBlob(root, manifest, descriptor) !== 'matching'
    ) {
      throw blobSetMismatch(descriptor)
    }
  }
}

/** Call assertWhaledMigrationBlobsReady in the same synchronous turn so no chunk can change verified bytes. */
export function commitWhaledMigrationBlobs(manifest: WhaledMigrationManifest, root: string): void {
  const directories = new Set<string>()
  for (const descriptor of stagedBlobDescriptors(root, manifest)) {
    const finalPath = getWhaledMigrationReceivedBlobPath(root, manifest, descriptor)
    ensureWhaledMigrationDirectory(dirname(finalPath))
    linkWhaledMigrationStagedFile({
      stagedPath: stagedBlobPath(root, manifest, descriptor),
      finalPath,
      expected: descriptor,
      conflictError: `whaled_migration_blob_destination_conflict:${descriptor.blobKind}:${descriptor.key}`
    })
    directories.add(dirname(finalPath))
  }
  for (const directory of directories) {
    syncDirectoryDurablySync(directory)
  }
  removeWhaledMigrationStagingDirectory(root, manifest)
}

/** Also remove blobs moved by a commit that never landed. */
export function abortWhaledMigrationBlobs(manifest: WhaledMigrationManifest, root: string): void {
  removeWhaledMigrationStagingDirectory(root, manifest)
  rmSync(receivedBlobsDirectory(root, manifest), { recursive: true, force: true })
}

export function pruneWhaledMigrationBlobStaging(
  stagedManifests: readonly WhaledMigrationManifest[],
  committedMigrations: readonly WhaledMigrationRequestIdentity[],
  root: string
): void {
  pruneWhaledMigrationStagingDirectories(root, stagedManifests)
  pruneWhaledMigrationKeyedDirectories(join(root, RECEIVED_DIRECTORY), [
    ...stagedManifests,
    ...committedMigrations
  ])
}

function blobSetMismatch(descriptor: WhaledMigrationBlobDescriptor): Error {
  return new Error(`whaled_migration_blob_set_mismatch:${descriptor.blobKind}:${descriptor.key}`)
}

function receivedBlobIdentities(root: string, manifest: WhaledMigrationManifest): string[] {
  const received = receivedBlobsDirectory(root, manifest)
  return WHALED_MIGRATION_BLOB_KINDS.flatMap((blobKind) =>
    readDirectory(join(received, blobKind)).map((key) =>
      whaledMigrationBlobIdentity({ blobKind, key })
    )
  )
}

function stagedBlobDescriptors(
  root: string,
  manifest: WhaledMigrationManifest
): WhaledMigrationBlobDescriptor[] {
  const staging = whaledMigrationStagingDirectory(root, manifest)
  const descriptors: WhaledMigrationBlobDescriptor[] = []
  for (const blobKind of WHALED_MIGRATION_BLOB_KINDS) {
    for (const name of readDirectory(join(staging, blobKind))) {
      const match = STAGED_BLOB_NAME.exec(name)
      if (!match) {
        continue
      }
      try {
        descriptors.push(
          parseWhaledMigrationBlobDescriptor({
            blobKind,
            key: match[1],
            sha256: match[2],
            byteLength: Number(match[3])
          })
        )
      } catch {
        // Foreign names cannot belong to the staged set.
      }
    }
  }
  return descriptors
}

function readDirectory(path: string): string[] {
  try {
    return readdirSync(path).sort()
  } catch {
    return []
  }
}

function inspectReceivedBlob(
  root: string,
  manifest: WhaledMigrationManifest,
  descriptor: WhaledMigrationBlobDescriptor
): 'absent' | 'matching' | 'conflict' {
  return inspectWhaledMigrationFinalFile(
    getWhaledMigrationReceivedBlobPath(root, manifest, descriptor),
    descriptor
  )
}

function receivedBlobsDirectory(root: string, manifest: WhaledMigrationRequestIdentity): string {
  return join(root, RECEIVED_DIRECTORY, whaledMigrationStagingKey(manifest))
}

function stagedBlobPath(
  root: string,
  manifest: WhaledMigrationManifest,
  descriptor: WhaledMigrationBlobDescriptor
): string {
  return join(
    whaledMigrationStagingDirectory(root, manifest),
    descriptor.blobKind,
    `${descriptor.key}.${descriptor.sha256}.${descriptor.byteLength}.part`
  )
}
