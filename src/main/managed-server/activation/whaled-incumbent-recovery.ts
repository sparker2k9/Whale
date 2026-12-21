/** Restore changed state only after proven slot exit and operator consent: a launched RPC server may have created terminals the stopped host cannot census, making the snapshot stale. Use the same rule for failure and crash recovery. */
import { execWhaledStateMutation } from '../host-state/whaled-state-mutation-exec'
import { whaledRemoteBaseDir } from '../install/whaled-remote-windows-node'
import type { ServeReadiness } from '../../server/serve-readiness'
import { RELAY_REMOTE_DIR } from '../install/remote-install-root'
import { WHALED_STATE_SNAPSHOT_DIR, type WhaledActivationRecord } from './whaled-activation-record'
import type { WhaledSnapshotVerdict } from './whaled-activation-transaction'
import type {
  WhaledCandidateProcess,
  WhaledCandidateStop
} from './whaled-foreground-candidate-process'
import {
  clearWhaledStateSnapshotMembersCommand,
  compareWhaledStateSnapshotCommand,
  whaledSnapshotIsUnchanged,
  parseWhaledSnapshotRestore,
  restoreWhaledStateSnapshotCommand
} from '../host-state/whaled-state-snapshot'
import { execWhaledRemote } from '../install/whaled-remote-runtime-control'
import {
  dataRootOwnerAdmission,
  ensureWhaledSlotServing,
  launchWhaledSlot,
  quiesceInterruptedWhaledSlot,
  type WhaledSlotIdentity,
  type WhaledSlotOptions
} from './whaled-recovery-slot'
import { joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import { WHALED_RECOVERY_CHANGED_STATE_CODE } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'

export type WhaledIncumbentRecoveryOptions = WhaledSlotOptions & {
  /** The operator accepted restoring the snapshot over state a launched build changed. */
  acceptChangedState?: boolean
  /** A foreground supervisor starts the recovered slot itself. */
  skipIncumbentLaunch?: boolean
  /** The base tarball a standalone cutover started from (including a newer manual base over an older record); resolved only when an undo needs it. */
  fallbackIncumbent?: (recordBefore: WhaledActivationRecord) => Promise<WhaledSlotIdentity | null>
  /** Stops the journaled foreground candidate, and only that process, before a transaction is reconciled. */
  stopForegroundCandidate?: (candidate: WhaledCandidateProcess) => Promise<WhaledCandidateStop>
  /** True only while that journaled foreground candidate is the last owner the state had: nothing but its start can have changed it. */
  changedOnlyByCandidate?: (candidate: WhaledCandidateProcess) => Promise<boolean>
  /** Excludes every other reader and writer of the state while it is checked and replaced. */
  holdExclusiveState?: <T>(run: () => Promise<T>) => Promise<T>
}

type WhaledIncumbentRecovery =
  | { outcome: 'restored'; readiness: ServeReadiness | null }
  | { outcome: 'refused'; verdict: 'live' | 'unverifiable'; code: string; reason: string }

export function whaledSnapshotPath(options: WhaledSlotOptions, dirName: string): string {
  return joinRemotePath(
    options.host,
    options.remoteHome,
    RELAY_REMOTE_DIR,
    WHALED_STATE_SNAPSHOT_DIR,
    dirName
  )
}

/** Unverifiable steps throw so the caller retains the fence. */
export async function recoverWhaledIncumbent(
  options: WhaledIncumbentRecoveryOptions,
  input: {
    transactionStartedAt: string
    launchedVersion: string | null
    incumbent: WhaledSlotIdentity | null
    restoreState: WhaledSnapshotVerdict | null
    /** Rollback may restore a different snapshot from the launched slot's starting state. */
    launchedFromState?: WhaledSnapshotVerdict | null
    /** This run itself proved both slots exited, so no fresh liveness probe is needed. */
    slotsProvenExited?: boolean
    candidateProcess?: WhaledCandidateProcess
  }
): Promise<WhaledIncumbentRecovery> {
  // With no state to check or replace there is nothing to exclude anyone from.
  const hold = (input.restoreState && options.holdExclusiveState) || ((run) => run())
  // The ownership probe and the replacement share one hold, so no owner can arrive between them.
  const refusal = await hold(async () => {
    const quiescence =
      input.slotsProvenExited || !input.restoreState
        ? 'exited'
        : await quiesceInterruptedWhaledSlot(options, input.launchedVersion, input.incumbent)
    // With no incumbent there is no older reader to protect; the record names nothing to serve.
    if (quiescence === 'exited' && input.restoreState && input.incumbent) {
      // Slot PID files say nothing about a foreground server, so the profile's own owner records must be clear.
      const owner = options.holdExclusiveState
        ? await dataRootOwnerAdmission(options, input.incumbent.remoteDir)
        : null
      if (owner && owner.decision !== 'proceed') {
        return {
          outcome: 'refused',
          verdict: 'live',
          code: owner.code,
          reason: owner.reason
        } as const
      }
      const decision = input.launchedVersion
        ? await decideChangedStateRestore(
            options,
            input.launchedFromState ?? input.restoreState,
            input.candidateProcess
          )
        : 'restore'
      if (decision !== 'restore' && decision !== 'unchanged') {
        return decision
      }
      // A launched slot that left its starting state untouched still sits on a root to replace.
      if (decision === 'restore' || input.launchedFromState) {
        await restoreState(options, input.restoreState)
      }
    }
    return null
  })
  if (refusal) {
    return refusal
  }
  if (!input.incumbent || options.skipIncumbentLaunch) {
    return { outcome: 'restored', readiness: null }
  }
  return {
    outcome: 'restored',
    readiness: input.slotsProvenExited
      ? await launchWhaledSlot(options, input.incumbent)
      : await ensureWhaledSlotServing(options, input.incumbent)
  }
}

async function decideChangedStateRestore(
  options: WhaledIncumbentRecoveryOptions,
  state: WhaledSnapshotVerdict,
  candidate: WhaledCandidateProcess | undefined
): Promise<'unchanged' | 'restore' | Extract<WhaledIncumbentRecovery, { outcome: 'refused' }>> {
  if (state.state === 'captured') {
    const snapshotDir = whaledSnapshotPath(options, state.dirName)
    // A lost read-only comparison can conservatively mean changed.
    const comparison = await execWhaledRemote(
      options,
      compareWhaledStateSnapshotCommand(
        options.host,
        options.userDataDir,
        snapshotDir,
        whaledRemoteBaseDir(options.host, options.remoteHome)
      )
    ).catch(() => '')
    if (whaledSnapshotIsUnchanged(comparison)) {
      return 'unchanged'
    }
  }
  // An uncommitted foreground candidate served nobody, so what it alone wrote needs no consent to discard.
  if (
    options.acceptChangedState ||
    (candidate && (await options.changedOnlyByCandidate?.(candidate)))
  ) {
    return 'restore'
  }
  const retained =
    state.state === 'captured' ? ` at ${whaledSnapshotPath(options, state.dirName)}` : ''
  return {
    outcome: 'refused',
    verdict: 'unverifiable',
    code: WHALED_RECOVERY_CHANGED_STATE_CODE,
    reason:
      'The launched build is stopped, but it changed profile state (or the change could not be ' +
      'checked), so the previous build was not restarted against it and this host serves ' +
      'nothing. Recover to restore the prelaunch snapshot' +
      `${retained} and restart the previous build; terminals the launched build started keep ` +
      'running but drop out of the restored state.'
  }
}

async function restoreState(
  options: WhaledSlotOptions,
  state: WhaledSnapshotVerdict
): Promise<void> {
  if (state.state === 'pending') {
    throw new Error('The interrupted transaction has no durable snapshot verdict.')
  }
  const command =
    state.state === 'captured'
      ? restoreWhaledStateSnapshotCommand(
          options.host,
          options.userDataDir,
          whaledSnapshotPath(options, state.dirName),
          whaledRemoteBaseDir(options.host, options.remoteHome)
        )
      : clearWhaledStateSnapshotMembersCommand(
          options.host,
          options.userDataDir,
          whaledRemoteBaseDir(options.host, options.remoteHome)
        )
  const restored = parseWhaledSnapshotRestore(await execWhaledStateMutation(options, command))
  if (restored !== 'restored') {
    throw new Error(`The prelaunch state could not be restored (${restored}).`)
  }
}
