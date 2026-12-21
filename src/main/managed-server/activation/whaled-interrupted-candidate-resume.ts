/** Resume through the original readiness gate before undoing: the candidate may already serve changed state, and stopping it could require operator consent before anything can serve again. */
import type { ServeReadiness } from '../../server/serve-readiness'
import { withActivatedVersion } from './whaled-activation-record'
import { writeWhaledActivationRecord } from './whaled-activation-record-store'
import type { WhaledActivateTransaction } from './whaled-activation-transaction'
import { writeWhaledActivationTransaction } from './whaled-activation-transaction-store'
import { withWhaledActivationCandidateReady } from './whaled-activation-transaction-transitions'
import { WhaledActiveReadinessError } from './whaled-active-readiness'
import { whaledLivenessProvenExited } from '../install/whaled-remote-launch'
import {
  WHALED_RECOVERY_CHANGED_STATE_CODE,
  type WhaledManagedRefusal
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import {
  ensureWhaledSlotServing,
  whaledSlotDir,
  resolveWhaledSlotIdentity,
  slotLiveness
} from './whaled-recovery-slot'
import type { WhaledIncumbentRecoveryOptions } from './whaled-incumbent-recovery'
import { isWhaledLaunchFailure } from './whaled-launch-failure'

/** Under the held fence, return null (or the candidate's launch failure) for undo; a refusal leaves the host untouched for an operator. */
export async function resumeInterruptedWhaledCandidate(
  options: WhaledIncumbentRecoveryOptions,
  transaction: WhaledActivateTransaction
): Promise<ServeReadiness | WhaledManagedRefusal | { launchFailure: Error } | null> {
  const snapshotState = transaction.snapshot.state
  const incumbent = transaction.recordBefore.active
  if (
    transaction.phase !== 'snapshot-captured' ||
    snapshotState === 'pending' ||
    // A serving incumbent holds the port and instance lock; undo keeps it.
    (incumbent !== null &&
      !whaledLivenessProvenExited(await slotLiveness(options, whaledSlotDir(options, incumbent))))
  ) {
    return null
  }
  const candidate = await resolveWhaledSlotIdentity(options, transaction.candidateVersion)
  const candidateLiveness = await slotLiveness(options, candidate.remoteDir)
  // Old journals lack candidate app version, so commit would drop downgrade protection; undo a possibly serving candidate only with consent.
  if (transaction.candidateAppVersion === undefined) {
    if (whaledLivenessProvenExited(candidateLiveness) || options.acceptChangedState) {
      return null
    }
    if (candidateLiveness === 'UNKNOWN') {
      throw new Error(`Could not tell whether whaled ${transaction.candidateVersion} is running.`)
    }
    return {
      outcome: 'refused',
      verdict: 'live',
      code: WHALED_RECOVERY_CHANGED_STATE_CODE,
      reason:
        `An older Whale left version ${transaction.candidateVersion} running without finishing ` +
        'its update, and did not record which app started it, so it was neither committed nor ' +
        'stopped. Recover to stop it, restore the prelaunch snapshot and restart the previous ' +
        'build; what it changed is discarded.'
    }
  }
  // Undo must rule out an unprovable candidate before starting another slot.
  if (candidateLiveness === 'UNKNOWN') {
    return null
  }
  let readiness: ServeReadiness
  try {
    readiness = await ensureWhaledSlotServing(options, candidate)
  } catch (error) {
    // Only candidate evidence permits undo; unanswered hosts retain the fence.
    if (error instanceof WhaledActiveReadinessError && error.verdict !== 'unverifiable') {
      // Undo still follows; the failed candidate launch is a failed run all the same.
      return isWhaledLaunchFailure(error) ? { launchFailure: error } : null
    }
    throw error
  }
  const now = new Date()
  const recordAfter = withActivatedVersion(
    transaction.recordBefore,
    transaction.candidateVersion,
    snapshotState === 'captured'
      ? {
          dirName: transaction.snapshot.dirName,
          takenBeforeVersion: transaction.candidateVersion,
          readableByVersion: incumbent,
          takenAt: transaction.startedAt
        }
      : null,
    now,
    transaction.candidateAppVersion ?? undefined
  )
  await writeWhaledActivationTransaction(
    options,
    withWhaledActivationCandidateReady(transaction, recordAfter, now)
  )
  await writeWhaledActivationRecord(options, recordAfter)
  return readiness
}
