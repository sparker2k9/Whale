import type { WhaledActivationLockControl } from './whaled-activation-lock'
import type { WhaledSnapshotVerdict } from './whaled-activation-transaction'
import type { WhaledCandidateProcess } from './whaled-foreground-candidate-process'
import { whaledStopFreedTheHost } from '../install/whaled-remote-process-control'
import {
  WHALED_LAUNCHER_FILENAME,
  WHALED_SERVER_ENTRY_FILENAME
} from '../../../shared/remote-runtime/whaled-distribution/whaled-artifacts'
import { WHALED_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/whaled-distribution/whaled-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { isWindowsRemoteHost, joinRemotePath } from '../../ssh/remote-host/ssh-remote-platform'
import {
  WHALED_PID_FILENAME,
  POSIX_NO_SUCH_PROCESS_CASE,
  posixProcessArgsShellFunction
} from '../install/whaled-remote-host-support'
import {
  whaledLivenessProbeCommand,
  whaledLivenessProvenExited,
  parseWhaledLiveness
} from '../install/whaled-remote-launch'
import {
  posixSlotLivePidShellFunction,
  posixSlotServerArgsMatchShellFunction
} from '../install/whaled-remote-pid-marker'
import {
  execWhaledRemote,
  withoutAbortSignal,
  type WhaledLaunchOwnership
} from '../install/whaled-remote-runtime-control'
import {
  launchWhaledSlot,
  whaledSlotDir,
  resolveWhaledSlotIdentity,
  slotProvenStopped,
  stopWhaledSlot,
  WHALED_SLOT_STOP_WAIT_SECONDS,
  type WhaledSlotIdentity,
  type WhaledSlotOptions
} from './whaled-recovery-slot'
import {
  recoverWhaledIncumbent,
  type WhaledIncumbentRecoveryOptions
} from './whaled-incumbent-recovery'
import { errorMessage } from '../../../shared/errors/error-message'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'

/** A stopped incumbent this update never relaunches needs no build hash; an unreadable one must not block it (#52171). */
export async function resolveTransactionIncumbent(
  options: WhaledSlotOptions,
  version: string,
  leaveStopped: boolean
): Promise<WhaledSlotIdentity | { unverified: string }> {
  try {
    return await resolveWhaledSlotIdentity(options, version)
  } catch (error) {
    if (isUnconfirmedSshCommandTermination(error)) {
      throw error
    }
    return leaveStopped
      ? { version, remoteDir: whaledSlotDir(options, version), buildHash: '' }
      : { unverified: errorMessage(error) }
  }
}

const LEFT_STOPPED = (version: string): string =>
  `whaled ${version} was not running before this update and could not start, so it was left ` +
  'stopped. Whale will try the update again.'

/** Return null on proven exit; otherwise retain the fence when a delivered stop may still change the host. */
export async function stopTransactionIncumbent(
  options: WhaledSlotOptions,
  incumbent: WhaledSlotIdentity,
  lock: WhaledActivationLockControl,
  /** Called when the stop signalled a live process: that incumbent was serving and must be relaunched on rollback. */
  onSignalled?: () => void,
  /** The candidate slot, whose runtime can read owner records if the incumbent's broke. */
  candidateDir?: string
): Promise<{ reason: string; stopMayBeUnderway: boolean } | null> {
  const stopped = await stopWhaledSlot(options, incumbent.remoteDir, false)
  if (stopped === 'stopped') {
    onSignalled?.()
  }
  if (whaledStopFreedTheHost(stopped)) {
    return null
  }
  // No stop was sent: a slot that died before readiness (or exec) has no PID to agree with (#52171).
  if (
    (stopped === 'unknown' || stopped === 'no-pid') &&
    (await slotProvenStopped(options, incumbent.remoteDir, candidateDir ? [candidateDir] : []))
  ) {
    return null
  }
  // Only a stop that may have been delivered can still change the host; otherwise nothing happened.
  const stopMayBeUnderway = stopped === 'still-running' || stopped === 'unconfirmed'
  if (stopMayBeUnderway) {
    lock.retain()
  }
  return {
    reason:
      `Could not verify that whaled ${incumbent.version} exited within ` +
      `${WHALED_SLOT_STOP_WAIT_SECONDS}s (${stopped}).`,
    stopMayBeUnderway
  }
}

export async function restartAfterSnapshotFailure(
  options: WhaledSlotOptions,
  incumbent: WhaledSlotIdentity,
  lock: WhaledActivationLockControl,
  /** The incumbent was proven not running and could not start before this update (#52171). */
  leaveStopped = false
): Promise<string> {
  if (leaveStopped) {
    // Nothing changed the state and nothing ran before; relaunching a known-failing slot would only retain the fence.
    lock.recovered()
    return LEFT_STOPPED(incumbent.version)
  }
  try {
    await launchWhaledSlot(withoutAbortSignal(options), incumbent)
    lock.recovered()
    return `whaled ${incumbent.version} was restarted and is serving again.`
  } catch (error) {
    lock.retain()
    return `restarting whaled ${incumbent.version} failed: ${errorMessage(error)} This host requires recovery.`
  }
}

/** Restore changed state and incumbent only after both slots prove exit; refusal retains the fence. */
export async function putTransactionIncumbentBack(
  options: WhaledIncumbentRecoveryOptions,
  lock: WhaledActivationLockControl,
  input: {
    transactionStartedAt: string
    launchedVersion: string | null
    incumbent: WhaledSlotIdentity | null
    restoreState: WhaledSnapshotVerdict | null
    launchedFromState?: WhaledSnapshotVerdict | null
    candidateProcess?: WhaledCandidateProcess
  },
  /** False when the caller saw only its own child exit: the slots are then probed again. */
  slotsProvenExited = true
): Promise<string | null> {
  try {
    const recovery = await recoverWhaledIncumbent(withoutAbortSignal(options), {
      ...input,
      slotsProvenExited
    })
    if (recovery.outcome === 'refused') {
      lock.retain()
      return recovery.reason
    }
    lock.recovered()
    return null
  } catch (error) {
    lock.retain()
    return `Restoring the previous version failed: ${errorMessage(error)} This host requires recovery.`
  }
}

/** Stop the rejected candidate before safely restoring incumbent state. */
export async function restoreAfterRejectedCandidate(
  options: WhaledSlotOptions,
  lock: WhaledActivationLockControl,
  input: {
    launchedDir: string
    launchedVersion: string
    transactionStartedAt: string
    incumbent: WhaledSlotIdentity | null
    restoreState: WhaledSnapshotVerdict | null
    launchedFromState?: WhaledSnapshotVerdict | null
    /** See restartAfterSnapshotFailure: restore state, but do not relaunch an unstartable incumbent. */
    leaveIncumbentStopped?: boolean
    /** Distinguishes whether this attempt spawned, reused, or was blocked before spawning. */
    launchOwnership?: WhaledLaunchOwnership
    /** Spawned POSIX PID so rejection cleanup never stops a later launch in the same slot. */
    launchSpawnedPid?: number | null
  }
): Promise<string> {
  const { launchedDir, leaveIncumbentStopped, launchOwnership, launchSpawnedPid, ...restore } =
    input
  if (launchOwnership === 'reused') {
    lock.retain()
    return (
      `whaled ${input.launchedVersion} was already running before this launch attempt, so it was ` +
      'not stopped and nothing was restored over state it may own. This host requires recovery.'
    )
  }
  const blockedProbeCommand = isWindowsRemoteHost(options.host)
    ? whaledLivenessProbeCommand(options.host, launchedDir)
    : (() => {
        const lockDir = quotePosixShell(
          joinRemotePath(options.host, launchedDir, '.whaled-launch.lock.d')
        )
        const launcher = quotePosixShell(
          joinRemotePath(options.host, launchedDir, WHALED_LAUNCHER_FILENAME)
        )
        const server = quotePosixShell(
          joinRemotePath(options.host, launchedDir, WHALED_SERVER_ENTRY_FILENAME)
        )
        const standalone = quotePosixShell(
          joinRemotePath(options.host, launchedDir, WHALED_STANDALONE_POSIX_EXECUTABLE)
        )
        const pidFile = quotePosixShell(
          joinRemotePath(options.host, launchedDir, WHALED_PID_FILENAME)
        )
        const slotDir = quotePosixShell(launchedDir)
        // Require a UID-scoped slot-wide scan (safe under hidepid=1, without a self-matching subshell) plus PID marker check.
        return (
          `if [ -e ${lockDir} ]; then echo UNKNOWN; exit 0; fi; ` +
          `whaled_ldir=${slotDir}; whaled_pid=${pidFile}; whaled_launcher=${launcher}; whaled_server=${server}; whaled_standalone=${standalone}; whaled_legacy_rt=${quotePosixShell(options.nodePath ?? '')}; ` +
          `${posixProcessArgsShellFunction()} ` +
          `whaled_pid_state() { whaled_pe=$(LC_ALL=C kill -0 "$1" 2>&1) || { case "$whaled_pe" in ${POSIX_NO_SUCH_PROCESS_CASE}) return 1;; *) return 2;; esac; }; whaled_st=$(ps -o stat= -p "$1" 2>/dev/null) && [ -n "$whaled_st" ] || whaled_st=$(cat "/proc/$1/stat" 2>/dev/null) && whaled_st=\${whaled_st##*") "}; case "$whaled_st" in Z*) return 1;; esac; return 0; }; ` +
          `${posixSlotServerArgsMatchShellFunction()} ${posixSlotLivePidShellFunction()} ` +
          'whaled_slot_live_pid; case $? in 1) ;; 0) echo LIVE; exit 0 ;; *) echo UNKNOWN; exit 0 ;; esac; ' +
          'whaled_bp=$(cat "$whaled_pid" 2>/dev/null); ' +
          'case "$whaled_bp" in "" | 0* | *[!0-9]* ) echo DEAD ;; * ) ' +
          'whaled_pid_state "$whaled_bp"; case $? in 1) echo DEAD ;; 0) whaled_ma=$(whaled_args "$whaled_bp") && { whaled_matches_args "$whaled_ma" && echo LIVE || echo DEAD; } || echo UNKNOWN ;; *) echo UNKNOWN ;; esac ;; esac; ' +
          `if [ -e ${lockDir} ]; then echo UNKNOWN; fi`
        )
      })()
  const blockedSlotCleared = async (): Promise<string> => {
    const cleanOptions = withoutAbortSignal(options)
    const liveness = parseWhaledLiveness(await execWhaledRemote(cleanOptions, blockedProbeCommand))
    if (!whaledLivenessProvenExited(liveness)) {
      return liveness.toLowerCase()
    }
    const fallbackDirs = input.incumbent ? [input.incumbent.remoteDir] : []
    const cleared = await slotProvenStopped(cleanOptions, launchedDir, fallbackDirs)
    if (!cleared) {
      return 'data-root-held'
    }
    const finalLiveness = parseWhaledLiveness(
      await execWhaledRemote(cleanOptions, blockedProbeCommand)
    )
    return whaledLivenessProvenExited(finalLiveness)
      ? 'already-exited'
      : finalLiveness.toLowerCase()
  }
  const canStopVerifiedCandidate =
    launchOwnership === 'launched' &&
    (isWindowsRemoteHost(options.host) || launchSpawnedPid != null)
  const rawStopped = !canStopVerifiedCandidate
    ? await blockedSlotCleared().catch((error: unknown) => `unverifiable: ${errorMessage(error)}`)
    : await stopWhaledSlot(
        withoutAbortSignal(options),
        launchedDir,
        true,
        launchSpawnedPid ?? undefined
      ).catch((error: unknown) => `unverifiable: ${errorMessage(error)}`)
  const stopped =
    canStopVerifiedCandidate &&
    (rawStopped === 'stopped' || rawStopped === 'no-pid' || rawStopped === 'already-exited')
      ? await blockedSlotCleared().catch((error: unknown) => `unverifiable: ${errorMessage(error)}`)
      : rawStopped
  if (stopped !== 'stopped' && stopped !== 'already-exited') {
    lock.retain()
    return (
      `whaled ${input.launchedVersion} could not be confirmed stopped (${stopped}), so nothing ` +
      'was restored over state it may still own. This host requires recovery.'
    )
  }
  const failure = await putTransactionIncumbentBack(
    leaveIncumbentStopped ? { ...options, skipIncumbentLaunch: true } : options,
    lock,
    restore
  )
  return (
    failure ??
    (input.incumbent && leaveIncumbentStopped
      ? LEFT_STOPPED(input.incumbent.version)
      : input.incumbent
        ? `whaled ${input.incumbent.version} was restarted and is serving again.`
        : 'No previous version was active, so this host is now serving nothing.')
  )
}
