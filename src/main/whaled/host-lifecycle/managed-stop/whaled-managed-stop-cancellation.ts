import { rmSync } from 'node:fs'
import type {
  WhaledManagedStopCancellation,
  WhaledManagedStopRequest
} from '../../../../shared/remote-runtime/whaled-lifecycle/whaled-stop-request'
import { claimWhaledManagedStopDecision } from './whaled-managed-stop-decision'
import {
  whaledManagedStopRequestPath,
  readWhaledManagedStopRequest
} from './whaled-managed-stop-request'

/** Dispatched stops cannot be canceled; their completion verdict remains authoritative. */
export function cancelWhaledManagedStop(
  request: WhaledManagedStopRequest,
  standingCancellation: 'canceled' | null = null
): WhaledManagedStopCancellation['outcome'] {
  const outcome = standingCancellation ?? claimWhaledManagedStopDecision(request, 'canceled')
  if (outcome === 'canceled') {
    withdrawWhaledManagedStopRequest(request)
  }
  return outcome
}

export function withdrawWhaledManagedStopRequest(request: WhaledManagedStopRequest): void {
  const path = whaledManagedStopRequestPath(request.instance)
  try {
    if (readWhaledManagedStopRequest(path).transactionId === request.transactionId) {
      rmSync(path, { force: true })
    }
  } catch {
    // The persisted decision fences this transaction even if its request is gone.
  }
}
