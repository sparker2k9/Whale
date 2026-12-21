/** Ends a cutover on one proven slot. */
import type { WhaledPendingActivationIntent } from '../../../../shared/remote-runtime/serve-supervisor/whaled-supervised-update-handoff'
import type { WhaledActivationLockControl } from '../../../../main/managed-server/activation/whaled-activation-lock'
import type {
  WhaledActivationRecord,
  WhaledBaseIdentity,
  WhaledStateSnapshot
} from '../../../../main/managed-server/activation/whaled-activation-record'
import type { WhaledActivateTransaction } from '../../../../main/managed-server/activation/whaled-activation-transaction'
import type {
  WhaledSlotIdentity,
  WhaledSlotOptions
} from '../../../../main/managed-server/activation/whaled-recovery-slot'
import {
  putTransactionIncumbentBack,
  readRemoteWhaledBuildHash,
  resolveWhaledSlotIdentity,
  withActivatedVersion,
  withWhaledActivationCandidateReady,
  writeWhaledActivationRecord,
  writeWhaledActivationTransaction
} from '../../../../main/managed-server/whaled-serve-update-runtime'
import { baseOutranksActiveSlot } from './serve-whaled-slot-selection'
import { readSupervisedWhaledBase } from './serve-whaled-supervised-base'
import { supervisedWhaledRecoveryOptions } from './serve-whaled-recovery-options'
import {
  clearWhaledUpdateFailureNotice,
  writeWhaledUpdateFailureNotice
} from './serve-whaled-pending-intent'

/** Identifies the build to return to on rollback, matching boot selection when a newer base build outranks the record. */
export async function resolveCutoverIncumbent(options: {
  appRoot: string
  userDataPath: string
  fromVersion: string
  recordBefore: WhaledActivationRecord
  slotOpts: WhaledSlotOptions
}): Promise<{
  incumbent: WhaledSlotIdentity
  previousBase?: WhaledBaseIdentity
  effectiveRecordBefore: WhaledActivationRecord
}> {
  const { recordBefore, slotOpts } = options
  const base = await readSupervisedWhaledBase(options.appRoot, options.userDataPath)
  const incumbentIsBase = !recordBefore.active || baseOutranksActiveSlot(base, recordBefore)
  const recorded = incumbentIsBase ? base?.appVersion : recordBefore.activeAppVersion
  if (recorded !== options.fromVersion) {
    throw new Error(
      `server ${options.fromVersion} asked for the update, but the profile records ${recorded ?? 'no build'}.`
    )
  }
  if (!incumbentIsBase && recordBefore.active) {
    return {
      incumbent: await resolveWhaledSlotIdentity(slotOpts, recordBefore.active),
      effectiveRecordBefore: recordBefore
    }
  }
  if (!base) {
    throw new Error('the base build is missing.')
  }
  const { whaledVersion, dir: remoteDir } = await base.build()
  const buildHash = await readRemoteWhaledBuildHash(slotOpts, remoteDir)
  return {
    incumbent: { version: whaledVersion, remoteDir, buildHash },
    previousBase: { whaledVersion, buildHash },
    effectiveRecordBefore: { ...recordBefore, active: null, activeAppVersion: undefined }
  }
}

/** Journal first, then the record: a crash between the two is finished by recovery, never undone. */
export async function commitActivatedWhaledSlot(options: {
  slotOpts: WhaledSlotOptions
  userDataPath: string
  intent: WhaledPendingActivationIntent
  recordBefore: WhaledActivationRecord
  snapshot: WhaledStateSnapshot | null
  transaction: WhaledActivateTransaction
  /** The base build a first cutover replaces; boot rollback returns to it only against this identity. */
  previousBase: WhaledBaseIdentity | undefined
}): Promise<void> {
  const now = new Date()
  const recordAfter = withActivatedVersion(
    options.recordBefore,
    options.intent.candidateVersion,
    options.snapshot,
    now,
    options.intent.candidateAppVersion,
    options.previousBase
  )
  await writeWhaledActivationTransaction(
    options.slotOpts,
    withWhaledActivationCandidateReady(options.transaction, recordAfter, now)
  )
  await writeWhaledActivationRecord(options.slotOpts, recordAfter)
  // A notice from an earlier attempt at this version would contradict the commit.
  await clearWhaledUpdateFailureNotice(options.userDataPath).catch(() => undefined)
}

/**
 * The candidate never committed, so the snapshot is put back over anything it wrote, under the
 * profile's exclusive admission. If another owner is live or the restore cannot be done, fence,
 * journal and snapshot stay and nothing is started.
 */
export async function settleUnactivatedWhaledCandidate(options: {
  slotOpts: WhaledSlotOptions
  userDataPath: string
  intent: WhaledPendingActivationIntent
  transaction: WhaledActivateTransaction
  incumbent: WhaledSlotIdentity
  /** False while the candidate was never spawned, so there is no state to compare. */
  launched: boolean
  lock: WhaledActivationLockControl
  why: string
}): Promise<{ restored: true } | { restored: false; reason: string }> {
  const { intent, transaction } = options
  const failure = await putTransactionIncumbentBack(
    supervisedWhaledRecoveryOptions({ ...options.slotOpts, userDataPath: options.userDataPath }),
    options.lock,
    {
      transactionStartedAt: transaction.startedAt,
      launchedVersion: options.launched ? intent.candidateVersion : null,
      incumbent: options.incumbent,
      restoreState: options.launched ? transaction.snapshot : null,
      candidateProcess: transaction.candidateProcess
    },
    // This run saw only its own child exit; whether anything else owns the profile is probed afresh.
    false
  )
  const reason = failure
    ? `Update to ${intent.candidateAppVersion} failed (${options.why}) and candidate slot ` +
      `${intent.candidateVersion} is stopped, but the previous build was not restored: ${failure} ` +
      `The activation fence, journal and snapshot ${transaction.snapshot.dirName} are retained.`
    : `Update to ${intent.candidateAppVersion} failed and was rolled back to ${intent.fromVersion}: ${options.why}`
  await writeWhaledUpdateFailureNotice(options.userDataPath, intent.candidateAppVersion, reason)
  return failure ? { restored: false, reason } : { restored: true }
}
