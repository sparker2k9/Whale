import { lstatSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { z } from 'zod'
import { readNodeFileSyncWithinLimit } from '../../../../shared/file-content/node-bounded-file-reader'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'
import {
  WHALED_STOP_RECEIPTS_DIRNAME,
  WhaledCompletedStopReceiptSchema,
  WhaledManagedStopRequestSchema,
  WhaledDaemonRetirementRecordSchema,
  whaledManagedStopRequestKey,
  type WhaledCompletedStopReceipt,
  type WhaledDaemonRetirementRecord,
  type WhaledManagedStopRequest
} from '../../../../shared/remote-runtime/whaled-lifecycle/whaled-stop-request'

const RECEIPT_MAX_BYTES = 64 * 1024

type ReceiptKind = 'completed' | 'retirement' | 'decision'

export function whaledStopReceiptPath(
  request: WhaledManagedStopRequest,
  kind: ReceiptKind
): string {
  const { transactionId, instance } = WhaledManagedStopRequestSchema.parse(request)
  const suffix = kind === 'completed' ? '' : `.${kind}`
  return join(
    dirname(instance.lockPath),
    WHALED_STOP_RECEIPTS_DIRNAME,
    `${transactionId}${suffix}.json`
  )
}

/** Absent returns null; mismatched request receipts throw. */
export function readWhaledStopReceipt<T extends { request: WhaledManagedStopRequest }>(
  request: WhaledManagedStopRequest,
  kind: ReceiptKind,
  schema: z.ZodType<T>
): T | null {
  const path = whaledStopReceiptPath(request, kind)
  try {
    if (!lstatSync(path).isFile()) {
      throw new Error('whaled_stop_receipt_unverifiable')
    }
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return null
    }
    throw error
  }
  const receipt = schema.parse(
    JSON.parse(readNodeFileSyncWithinLimit(path, RECEIPT_MAX_BYTES).buffer.toString('utf8'))
  )
  if (whaledManagedStopRequestKey(receipt.request) !== whaledManagedStopRequestKey(request)) {
    throw new Error('whaled_stop_receipt_mismatch')
  }
  return receipt
}

function writeReceipt(
  request: WhaledManagedStopRequest,
  kind: ReceiptKind,
  receipt: unknown
): void {
  if (!writeDurableSecureJsonFile(whaledStopReceiptPath(request, kind), receipt)) {
    throw new Error('whaled_stop_receipt_permissions_unconfirmed')
  }
}

export function readWhaledCompletedStopReceipt(
  request: WhaledManagedStopRequest
): WhaledCompletedStopReceipt | null {
  return readWhaledStopReceipt(request, 'completed', WhaledCompletedStopReceiptSchema)
}

/** Persist only after proven exit and fsync even existing receipts.
 * Missing retirement records remain unverifiable. */
export function persistWhaledCompletedStopReceipt(
  request: WhaledManagedStopRequest,
  exitedAt: Date
): WhaledCompletedStopReceipt {
  const parsed = WhaledManagedStopRequestSchema.parse(request)
  const retirement = parsed.retireIdleDaemon
    ? (readWhaledDaemonRetirementRecord(parsed)?.retirement ?? 'unverifiable')
    : undefined
  const receipt = readWhaledCompletedStopReceipt(parsed) ?? {
    schemaVersion: 1 as const,
    kind: 'whaled_managed_stop_completed' as const,
    request: parsed,
    exitedAt: exitedAt.toISOString(),
    ...(retirement ? { retirement } : {})
  }
  writeReceipt(parsed, 'completed', receipt)
  return receipt
}

export function readWhaledDaemonRetirementRecord(
  request: WhaledManagedStopRequest
): WhaledDaemonRetirementRecord | null {
  return readWhaledStopReceipt(request, 'retirement', WhaledDaemonRetirementRecordSchema)
}

export function persistWhaledDaemonRetirementRecord(
  request: WhaledManagedStopRequest,
  outcome: Pick<WhaledDaemonRetirementRecord, 'retirement' | 'liveSessions' | 'reason'>
): void {
  writeReceipt(request, 'retirement', {
    schemaVersion: 1,
    kind: 'whaled_managed_stop_retirement',
    request: WhaledManagedStopRequestSchema.parse(request),
    // Name fields explicitly; extra in-process fields would fail the strict schema.
    retirement: outcome.retirement,
    liveSessions: outcome.liveSessions,
    reason: outcome.reason
  })
}
