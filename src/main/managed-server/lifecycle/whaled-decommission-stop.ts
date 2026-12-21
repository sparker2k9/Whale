// Lost stop answers are unverifiable; only confirmed exit or cancellation releases the fence.
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import {
  cancelRemoteWhaledManagedStop,
  completeRemoteWhaledManagedStop,
  WhaledManagedStopDispatchExpiredError
} from './whaled-managed-remote-stop'
import type { WhaledSlotOptions } from '../activation/whaled-recovery-slot'
import type {
  WhaledDaemonRetirementVerdict,
  WhaledManagedStopRequest
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-stop-request'
import { errorMessage } from '../../../shared/errors/error-message'

type WhaledDecommissionStopSettlement =
  | { state: 'exited'; retirement: WhaledDaemonRetirementVerdict }
  /** Confirmed cancellation leaves the incumbent serving. */
  | { state: 'withdrawn'; verdict: 'live' | 'unverifiable'; reason: string }
  /** Stop underway or unconfirmed; retain the fence. */
  | { state: 'unsettled'; verdict: 'live' | 'unverifiable'; reason: string }

export async function settleWhaledDecommissionStop(
  options: WhaledSlotOptions,
  request: WhaledManagedStopRequest,
  stillFenced?: () => boolean
): Promise<WhaledDecommissionStopSettlement> {
  let verdict: 'live' | 'unverifiable'
  let reason: string
  try {
    const completion = await completeRemoteWhaledManagedStop(options, request, stillFenced)
    if (completion.verdict === 'exited') {
      // A completion without a recorded outcome proves exit but not retirement.
      return { state: 'exited', retirement: completion.retirement ?? 'unverifiable' }
    }
    verdict = completion.verdict
    reason = `whaled ${request.version} did not exit (${completion.verdict}).`
  } catch (error) {
    if (error instanceof WhaledManagedStopDispatchExpiredError) {
      return { state: 'withdrawn', verdict: 'unverifiable', reason: error.message }
    }
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    verdict = 'unverifiable'
    reason = `The host gave no verifiable stop verdict: ${errorMessage(error)}`
  }
  try {
    const cancellation = await cancelRemoteWhaledManagedStop(options, request)
    if (cancellation.outcome === 'canceled') {
      return {
        state: 'withdrawn',
        verdict,
        reason: `${reason} The stop request was withdrawn; whaled keeps serving.`
      }
    }
    return {
      state: 'unsettled',
      verdict: 'live',
      reason: `${reason} whaled already acted on the request and is still stopping.`
    }
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return {
      state: 'unsettled',
      verdict: 'unverifiable',
      reason: `${reason} Withdrawing the request gave no verifiable answer: ${errorMessage(error)}`
    }
  }
}

/** Completion can publish. Recovery first arbitrates with the listener over an unclaimed intent. */
export async function recoverFencedWhaledStop(
  options: WhaledSlotOptions,
  request: WhaledManagedStopRequest
): Promise<WhaledDecommissionStopSettlement> {
  const cancellation = await cancelRemoteWhaledManagedStop(options, request)
  return cancellation.outcome === 'canceled'
    ? { state: 'withdrawn', verdict: 'live', reason: 'The unclaimed stop was withdrawn.' }
    : settleWhaledDecommissionStop(options, request)
}
