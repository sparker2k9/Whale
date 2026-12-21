import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { TERMINAL_SCROLLBACK_STORE_BYTE_LIMIT } from '../terminal/replay/terminal-scrollback-limits'
import type { WorkspaceSessionState } from '../workspace-session/workspace-session-state-types'
import {
  assertUnique,
  boundedArray,
  requiredRecord,
  requiredString
} from './whaled-migration-dormant-value-validation'

export const MAX_WHALED_MIGRATION_SCROLLBACK_SNAPSHOTS = 512
export const MAX_WHALED_MIGRATION_SCROLLBACK_TOTAL_BYTES = 256 * 1024 * 1024
export const WHALED_MIGRATION_SCROLLBACK_CHUNK_BYTES = 128 * 1024

export const WhaledMigrationIdentitySchema = lazyZodSchema(() => z.string().min(1).max(256))
export const WhaledMigrationDigestSchema = lazyZodSchema(() => z.string().regex(/^[a-f0-9]{64}$/))
const SnapshotRef = lazyZodSchema(() => z.string().regex(/^v1-[a-f0-9]{32}$/))
export const WhaledMigrationChunkBase64Schema = lazyZodSchema(() =>
  z
    .string()
    .max(Math.ceil(WHALED_MIGRATION_SCROLLBACK_CHUNK_BYTES / 3) * 4)
    .refine((value) => {
      try {
        return value.length > 0 && Buffer.from(value, 'base64').toString('base64') === value
      } catch {
        return false
      }
    })
)

export type WhaledMigrationTerminalScrollbackSnapshot = {
  tabId: string
  leafId: string
  ref: string
  sha256: string
  byteLength: number
}

// Not strict: an older host must ignore optional fields a newer client adds.
export const WhaledMigrationSnapshotChunkRequestSchema = lazyZodSchema(() =>
  z.object({
    migrationId: WhaledMigrationIdentitySchema,
    manifestSha256: WhaledMigrationDigestSchema,
    ref: SnapshotRef,
    offset: z.number().int().nonnegative().max(MAX_WHALED_MIGRATION_SCROLLBACK_TOTAL_BYTES),
    bytesBase64: WhaledMigrationChunkBase64Schema
  })
)

export type WhaledMigrationSnapshotChunkRequest = z.infer<
  typeof WhaledMigrationSnapshotChunkRequestSchema
>

export type WhaledMigrationSnapshotChunkResult = {
  migrationId: string
  manifestSha256: string
  ref: string
  acknowledgedOffset: number
}

export type WhaledMigrationSnapshotUploadState = WhaledMigrationTerminalScrollbackSnapshot & {
  receivedBytes: number
}

export function parseWhaledMigrationSnapshotUploadStates(
  value: unknown,
  snapshots: readonly WhaledMigrationTerminalScrollbackSnapshot[]
): WhaledMigrationSnapshotUploadState[] | undefined {
  if (snapshots.length === 0) {
    return undefined
  }
  if (!Array.isArray(value) || value.length !== snapshots.length) {
    throw new Error('whaled_migration_snapshot_transfer_unsupported')
  }
  return snapshots.map((expected, index) => {
    const record = requiredRecord(value[index], 'whaled_migration_snapshot_state_invalid')
    if (
      record.tabId !== expected.tabId ||
      record.leafId !== expected.leafId ||
      record.ref !== expected.ref ||
      record.sha256 !== expected.sha256 ||
      record.byteLength !== expected.byteLength ||
      !Number.isSafeInteger(record.receivedBytes) ||
      Number(record.receivedBytes) < 0 ||
      Number(record.receivedBytes) > expected.byteLength
    ) {
      throw new Error('whaled_migration_snapshot_state_invalid')
    }
    return { ...expected, receivedBytes: Number(record.receivedBytes) }
  })
}

export function parseWhaledMigrationSnapshotChunkResult(
  value: unknown,
  request: WhaledMigrationSnapshotChunkRequest
): WhaledMigrationSnapshotChunkResult {
  const record = requiredRecord(value, 'whaled_migration_snapshot_chunk_result_invalid')
  const acknowledgedOffset =
    request.offset + decodeWhaledMigrationSnapshotChunk(request.bytesBase64).length
  if (
    record.migrationId !== request.migrationId ||
    record.manifestSha256 !== request.manifestSha256 ||
    record.ref !== request.ref ||
    !Number.isSafeInteger(record.acknowledgedOffset) ||
    Number(record.acknowledgedOffset) !== acknowledgedOffset
  ) {
    throw new Error('whaled_migration_snapshot_chunk_result_invalid')
  }
  return {
    migrationId: request.migrationId,
    manifestSha256: request.manifestSha256,
    ref: request.ref,
    acknowledgedOffset
  }
}

export function parseWhaledMigrationTerminalScrollbackSnapshots(
  value: unknown
): WhaledMigrationTerminalScrollbackSnapshot[] {
  const snapshots = boundedArray(
    value,
    parseSnapshot,
    'scrollback_snapshots',
    MAX_WHALED_MIGRATION_SCROLLBACK_SNAPSHOTS
  )
  assertUnique(snapshots, (entry) => entry.ref, 'scrollback_snapshot_ref')
  assertUnique(snapshots, (entry) => `${entry.tabId}\0${entry.leafId}`, 'scrollback_snapshot_leaf')
  if (
    snapshots.reduce((total, entry) => total + entry.byteLength, 0) >
    MAX_WHALED_MIGRATION_SCROLLBACK_TOTAL_BYTES
  ) {
    throw new Error('whaled_migration_dormant_scrollback_snapshots_too_large')
  }
  return snapshots
}

export function assertWhaledMigrationScrollbackReferences(
  session: WorkspaceSessionState | undefined,
  snapshots: readonly WhaledMigrationTerminalScrollbackSnapshot[]
): void {
  const expected = new Map(snapshots.map((entry) => [`${entry.tabId}\0${entry.leafId}`, entry]))
  let referenceCount = 0
  for (const [tabId, layout] of Object.entries(session?.terminalLayoutsByTabId ?? {})) {
    for (const [leafId, ref] of Object.entries(layout.scrollbackRefsByLeafId ?? {})) {
      const descriptor = expected.get(`${tabId}\0${leafId}`)
      if (!descriptor || descriptor.ref !== ref) {
        throw new Error('whaled_migration_dormant_scrollback_reference_invalid')
      }
      referenceCount += 1
    }
  }
  if (referenceCount !== snapshots.length) {
    throw new Error('whaled_migration_dormant_scrollback_reference_invalid')
  }
}

export function decodeWhaledMigrationSnapshotChunk(bytesBase64: string): Buffer {
  return decodeWhaledMigrationChunk(bytesBase64, 'whaled_migration_snapshot_chunk_invalid')
}

/** One canonical, non-empty chunk of at most the shared transfer size; `error` names the channel. */
export function decodeWhaledMigrationChunk(bytesBase64: string, error: string): Buffer {
  const bytes = Buffer.from(bytesBase64, 'base64')
  if (
    bytes.length === 0 ||
    bytes.length > WHALED_MIGRATION_SCROLLBACK_CHUNK_BYTES ||
    bytes.toString('base64') !== bytesBase64
  ) {
    throw new Error(error)
  }
  return bytes
}

function parseSnapshot(value: unknown): WhaledMigrationTerminalScrollbackSnapshot {
  const record = requiredRecord(value, 'whaled_migration_dormant_scrollback_snapshot_invalid')
  const ref = requiredString(record.ref, 'whaled_migration_dormant_scrollback_ref_invalid')
  const sha256 = requiredString(record.sha256, 'whaled_migration_dormant_scrollback_digest_invalid')
  if (
    !SnapshotRef.safeParse(ref).success ||
    !WhaledMigrationDigestSchema.safeParse(sha256).success
  ) {
    throw new Error('whaled_migration_dormant_scrollback_identity_invalid')
  }
  if (
    !Number.isSafeInteger(record.byteLength) ||
    Number(record.byteLength) < 1 ||
    Number(record.byteLength) > TERMINAL_SCROLLBACK_STORE_BYTE_LIMIT
  ) {
    throw new Error('whaled_migration_dormant_scrollback_size_invalid')
  }
  return {
    tabId: requiredString(record.tabId, 'whaled_migration_dormant_scrollback_tab_invalid'),
    leafId: requiredString(record.leafId, 'whaled_migration_dormant_scrollback_leaf_invalid'),
    ref,
    sha256,
    byteLength: Number(record.byteLength)
  }
}
