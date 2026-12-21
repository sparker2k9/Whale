import { whaledRemoteBaseDir } from '../install/whaled-remote-windows-node'
import { randomUUID } from 'node:crypto'
import type { WhaledRollbackOptions, WhaledRollbackResult } from '../install/whaled-remote-rollback'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import { withRolledBackVersion } from '../activation/whaled-activation-record'
import { writeWhaledActivationRecord } from '../activation/whaled-activation-record-store'
import { launchAndJudgeWhaledSlot } from '../activation/whaled-candidate-launch-verdict'
import { assessWhaledRollback } from './whaled-rollback-safety'
import { WHALED_LOG_FILENAME } from '../install/whaled-remote-host-support'
import {
  captureWhaledStateSnapshotCommand,
  whaledRollbackRescueDirName,
  parseWhaledSnapshotCapture,
  parseWhaledSnapshotPresence,
  parseWhaledSnapshotRestore,
  probeWhaledStateSnapshotCommand,
  restoreWhaledStateSnapshotCommand
} from '../host-state/whaled-state-snapshot'
import {
  newestStateMtimeCommand,
  parseNewestStateMtimeSeconds
} from '../host-state/whaled-state-newest-mtime'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import type { WhaledActivationLockControl } from '../activation/whaled-activation-lock'
import {
  rollbackStartingState,
  type WhaledRollbackTransaction
} from '../activation/whaled-activation-transaction'
import {
  createWhaledRollbackTransaction,
  withWhaledRollbackPhase,
  withWhaledRollbackRescue
} from '../activation/whaled-activation-transaction-transitions'
import { writeWhaledActivationTransaction } from '../activation/whaled-activation-transaction-store'
import {
  ROLLBACK_STALE_COUNT,
  rollbackLiveChatRefusal,
  rollbackRecountRefusal
} from './whaled-rollback-admission'
import { createWhaledManagedStopRequest } from './whaled-managed-remote-stop'
import { runFencedStop } from '../activation/whaled-fenced-stop'
import { execWhaledRemoteOr, withoutAbortSignal } from '../install/whaled-remote-runtime-control'
import { execWhaledStateMutationOr } from '../host-state/whaled-state-mutation-exec'
import {
  whaledSlotDir,
  resolveWhaledSlotIdentity,
  type WhaledSlotIdentity
} from '../activation/whaled-recovery-slot'
import { whaledSnapshotPath } from '../activation/whaled-incumbent-recovery'
import {
  putTransactionIncumbentBack,
  restoreAfterRejectedCandidate
} from '../activation/whaled-transaction-incumbent'
import {
  readWhaledRollbackBarrierTarget,
  rollbackBarrierRefusal,
  stopIncumbentBehindTerminalBarrier
} from './whaled-rollback-terminal-barrier'
import { withWhaledLogTail } from '../install/whaled-remote-log-tail'
import { errorMessage } from '../../../shared/errors/error-message'

async function stateWritesSinceActivation(options: WhaledRollbackOptions): Promise<boolean | null> {
  const activatedAtSeconds = Math.floor(Date.parse(options.record.activatedAt ?? '') / 1000)
  if (!Number.isFinite(activatedAtSeconds)) {
    return null
  }
  const newest = parseNewestStateMtimeSeconds(
    await execWhaledRemoteOr(
      options,
      newestStateMtimeCommand(
        options.host,
        options.userDataDir,
        whaledRemoteBaseDir(options.host, options.remoteHome)
      )
    )
  )
  return newest === null ? null : newest >= activatedAtSeconds
}

export async function rollbackWhaledLocked(
  options: WhaledRollbackOptions,
  lock: WhaledActivationLockControl
): Promise<WhaledRollbackResult> {
  const liveChats = rollbackLiveChatRefusal(options.census)
  if (liveChats) {
    return liveChats
  }
  const now = options.now ?? ((): Date => new Date())
  const snapshot = options.record.snapshot
  const presence = snapshot
    ? parseWhaledSnapshotPresence(
        await execWhaledRemoteOr(
          options,
          probeWhaledStateSnapshotCommand(
            options.host,
            whaledSnapshotPath(options, snapshot.dirName),
            whaledRemoteBaseDir(options.host, options.remoteHome)
          )
        )
      )
    : 'absent'
  const safety = assessWhaledRollback({
    record: options.record,
    snapshotPresent: presence === 'unverifiable' ? null : presence === 'present',
    census: options.census,
    targetDaemonProtocol: options.targetDaemonProtocol,
    stateWritesSinceActivation: await stateWritesSinceActivation(options)
  })
  if (safety.safety === 'unsafe') {
    return { outcome: 'refused', code: safety.code, reason: safety.reason }
  }
  if (!snapshot || !options.record.active) {
    return {
      outcome: 'refused',
      code: 'whaled_rollback_no_active',
      reason: 'No whaled version is active on this host, so there is nothing to roll back from.'
    }
  }
  let incumbent: WhaledSlotIdentity
  try {
    incumbent = await resolveWhaledSlotIdentity(options, options.record.active)
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return {
      outcome: 'refused',
      code: 'whaled_rollback_active_identity_unverifiable',
      reason: `The active whaled identity could not be verified: ${errorMessage(error)} Nothing was changed.`
    }
  }

  const barrierTarget = await readWhaledRollbackBarrierTarget(options, incumbent.version)
  if (barrierTarget.state === 'refused') {
    return { outcome: 'refused', code: barrierTarget.code, reason: barrierTarget.reason }
  }
  const startedAt = now()
  let transaction: WhaledRollbackTransaction = createWhaledRollbackTransaction({
    transactionId: randomUUID(),
    incumbentVersion: incumbent.version,
    targetVersion: safety.target,
    recordBefore: options.record,
    recordAfter: withRolledBackVersion(options.record, startedAt),
    rescueDirName: whaledRollbackRescueDirName(incumbent.version, startedAt.getTime()),
    now: startedAt
  })
  const fenced = await runFencedStop({
    admissionFenceId: barrierTarget.fencedManagedStop ? transaction.transactionId : undefined,
    recountCensus: options.recountCensus,
    releaseIncumbentAdmission: options.releaseIncumbentAdmission,
    now: () => now().getTime(),
    refuse: (census) => rollbackRecountRefusal(census, barrierTarget.fencedManagedStop),
    prepare: (deadline) => {
      if (deadline !== undefined) {
        lock.retainOnError()
        transaction = {
          ...transaction,
          stopRequest: createWhaledManagedStopRequest(
            barrierTarget.context,
            transaction.transactionId,
            deadline
          )
        }
      }
      return writeWhaledActivationTransaction(options, transaction)
    },
    stale: () => ROLLBACK_STALE_COUNT,
    stop: (stillFenced) => {
      lock.retainOnError()
      // Cancellation after mutation could strand a stopped host; finish or recover instead.
      options = withoutAbortSignal(options)
      // Pre-lock census can go stale; the fenced stop supplies the terminal-safety proof.
      return stopIncumbentBehindTerminalBarrier(
        options,
        transaction.stopRequest ??
          createWhaledManagedStopRequest(barrierTarget.context, transaction.transactionId),
        stillFenced
      )
    },
    // Withdrawn stops leave the incumbent serving and needing admission reopened.
    stopMayHaveBeenSent: (barrier) => barrier.state !== 'withdrawn'
  })
  if ('refused' in fenced) {
    return fenced.refused
  }
  const blocked = rollbackBarrierRefusal(fenced.stopped)
  if (blocked) {
    if (blocked.retainFence) {
      lock.retain()
    }
    const recovered = blocked.restartIncumbent
      ? ` ${await putIncumbentBack(options, lock, transaction, incumbent)}`
      : ''
    return { outcome: blocked.outcome, code: blocked.code, reason: blocked.reason + recovered }
  }
  transaction = withWhaledRollbackPhase(transaction, 'incumbent-stopped', now())
  await writeWhaledActivationTransaction(options, transaction)

  const rescue = parseWhaledSnapshotCapture(
    await execWhaledStateMutationOr(
      options,
      captureWhaledStateSnapshotCommand(
        options.host,
        options.userDataDir,
        whaledSnapshotPath(options, transaction.rescue.dirName),
        whaledRemoteBaseDir(options.host, options.remoteHome)
      )
    )
  )
  if (rescue === 'failed') {
    const recovered = await putIncumbentBack(options, lock, transaction, incumbent)
    return {
      outcome: 'failed',
      code: 'whaled_rollback_rescue_snapshot_failed',
      reason:
        'The current state could not be preserved in a rescue snapshot, so the data root was ' +
        `not replaced. ${recovered}`
    }
  }
  transaction = withWhaledRollbackRescue(transaction, rescue, now())
  await writeWhaledActivationTransaction(options, transaction)

  // Restore before launching: older builds must never load newer state.
  const restored = parseWhaledSnapshotRestore(
    await execWhaledStateMutationOr(
      options,
      restoreWhaledStateSnapshotCommand(
        options.host,
        options.userDataDir,
        whaledSnapshotPath(options, snapshot.dirName),
        whaledRemoteBaseDir(options.host, options.remoteHome)
      )
    )
  )
  if (restored !== 'restored') {
    const recovered = await putIncumbentBack(options, lock, transaction, incumbent)
    return {
      outcome: 'failed',
      code: 'whaled_rollback_restore_failed',
      reason: `The pre-activation snapshot could not be restored (${restored}). ${recovered}`
    }
  }
  transaction = withWhaledRollbackPhase(transaction, 'rollback-state-restored', now())
  await writeWhaledActivationTransaction(options, transaction)

  const targetDir = whaledSlotDir(options, safety.target)
  const { verdict, launchError, launchOwnership, launchSpawnedPid } =
    await launchAndJudgeWhaledSlot(options, {
      remoteInstallDir: targetDir,
      fullVersion: safety.target,
      buildHash: options.targetBuildHash
    })
  if (verdict.decision === 'reject') {
    const reason =
      launchError === undefined
        ? verdict.reason
        : `It failed while starting: ${errorMessage(launchError)}`
    const recovered = await restoreAfterRejectedCandidate(options, lock, {
      launchedDir: targetDir,
      launchedVersion: safety.target,
      transactionStartedAt: transaction.startedAt,
      incumbent,
      restoreState: rescueVerdict(transaction),
      launchedFromState: rollbackStartingState(transaction),
      launchOwnership,
      launchSpawnedPid
    })
    return {
      outcome: 'failed',
      code: launchError === undefined ? verdict.code : 'whaled_rollback_target_launch_failed',
      reason: await withWhaledLogTail(
        options,
        targetDir,
        `The rollback target ${safety.target} did not come up healthy: ${reason} ${recovered} ` +
          `Its stderr is at ${joinRemotePath(options.host, targetDir, WHALED_LOG_FILENAME)}.`
      )
    }
  }

  // Until target readiness is proven, active must still identify the recoverable incumbent.
  transaction = withWhaledRollbackPhase(transaction, 'target-ready', now())
  await writeWhaledActivationTransaction(options, transaction)
  await writeWhaledActivationRecord(options, transaction.recordAfter)
  return {
    outcome: 'rolled-back',
    target: safety.target,
    discarded: safety.safety === 'lossy' ? safety.discards : [],
    verdict
  }
}

type RestoreState = Parameters<typeof putTransactionIncumbentBack>[2]['restoreState']

function rescueVerdict(transaction: WhaledRollbackTransaction): RestoreState {
  return transaction.rescue.state === 'pending' ? null : transaction.rescue
}

async function putIncumbentBack(
  options: WhaledRollbackOptions,
  lock: WhaledActivationLockControl,
  transaction: WhaledRollbackTransaction,
  incumbent: WhaledSlotIdentity
): Promise<string> {
  const failure = await putTransactionIncumbentBack(options, lock, {
    transactionStartedAt: transaction.startedAt,
    launchedVersion: null,
    incumbent,
    restoreState: rescueVerdict(transaction)
  })
  return failure ?? `whaled ${incumbent.version} was restored and is serving again.`
}
