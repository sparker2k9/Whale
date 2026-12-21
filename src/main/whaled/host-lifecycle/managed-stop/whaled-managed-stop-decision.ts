// Exclusive hard links arbitrate stop versus cancel; cancel cannot succeed once dispatch wins.
import { linkSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { writeDurableSecureJsonFile } from '../../../../shared/secure-storage/secure-file'
import {
  WhaledManagedStopDecisionSchema,
  WhaledManagedStopRequestSchema,
  type WhaledManagedStopDecision,
  type WhaledManagedStopRequest
} from '../../../../shared/remote-runtime/whaled-lifecycle/whaled-stop-request'
import { whaledStopReceiptPath, readWhaledStopReceipt } from './whaled-completed-stop-receipt'
import { hasErrorCode } from '../../../daemon/endpoint/identity/daemon-process-inspection'

type WhaledManagedStopDecisionValue = WhaledManagedStopDecision['decision']

export function readWhaledManagedStopDecision(
  request: WhaledManagedStopRequest
): WhaledManagedStopDecisionValue | null {
  return (
    readWhaledStopReceipt(request, 'decision', WhaledManagedStopDecisionSchema)?.decision ?? null
  )
}

export function claimWhaledManagedStopDecision(
  input: WhaledManagedStopRequest,
  decision: WhaledManagedStopDecisionValue
): WhaledManagedStopDecisionValue
export function claimWhaledManagedStopDecision(
  input: WhaledManagedStopRequest,
  decision: WhaledManagedStopDecisionValue,
  mayClaim: () => boolean
): WhaledManagedStopDecisionValue | null
export function claimWhaledManagedStopDecision(
  input: WhaledManagedStopRequest,
  decision: WhaledManagedStopDecisionValue,
  mayClaim?: () => boolean
): WhaledManagedStopDecisionValue | null {
  const request = WhaledManagedStopRequestSchema.parse(input)
  const path = whaledStopReceiptPath(request, 'decision')
  const staged = `${path}.${process.pid}.${randomUUID()}.staged`
  const record: WhaledManagedStopDecision = {
    schemaVersion: 1,
    kind: 'whaled_managed_stop_decision',
    request,
    decision
  }
  if (!writeDurableSecureJsonFile(staged, record)) {
    rmSync(staged, { force: true })
    throw new Error('whaled_managed_stop_decision_permissions_unconfirmed')
  }
  try {
    const canClaim = mayClaim?.() ?? true
    if (canClaim) {
      try {
        linkSync(staged, path)
        return decision
      } catch (error) {
        if (!hasErrorCode(error, 'EEXIST')) {
          throw error
        }
      }
    }
    // Expiration prevents a new claim. A committed decision still owns the stop.
    const standing = readWhaledManagedStopDecision(request)
    if (!standing && canClaim) {
      throw new Error('whaled_managed_stop_decision_unverifiable')
    }
    return standing
  } finally {
    try {
      rmSync(staged, { force: true })
    } catch (error) {
      console.warn('[whaled] could not remove staged managed-stop decision:', error)
    }
  }
}
