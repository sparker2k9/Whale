/** Only positive host evidence proves slot exit. Unanswered probes stay unverifiable and never authorize starting a second slot. */
import type { ServeReadiness } from '../../server/serve-readiness'
import type { WhaledActivationExpectation } from './whaled-activation-gate'
import { isUnconfirmedSshCommandTermination } from '../../ssh/remote-exec/remote-exec-command'
import { WHALED_INSTALL_MODEL } from '../install/remote-install-model'
import { computeRemoteInstallDir } from '../install/remote-versioned-install'
import { readRemoteWhaledBuildHash } from '../install/whaled-remote-build-hash'
import {
  launchWhaledSlotAndAwaitReadiness,
  WhaledActiveReadinessError,
  WhaledLaunchReadinessError,
  probeActiveWhaledReadiness
} from './whaled-active-readiness'
import {
  whaledLivenessProbeCommand,
  whaledLivenessProvenExited,
  parseWhaledLiveness,
  type WhaledLiveness
} from '../install/whaled-remote-launch'
import {
  parseWhaledStopOutcome,
  stopWhaledCommand,
  type WhaledStopOutcome
} from '../install/whaled-remote-process-control'
import {
  execWhaledRemote,
  type WhaledRemoteExecTarget
} from '../install/whaled-remote-runtime-control'
import { whaledActivationTransactionRoot } from './whaled-activation-transaction'
import { heldDataRootOwnerFromWhaledLog } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-startup-failure'
import {
  initialWhaledActivationAdmissionCommand,
  parseInitialWhaledActivationAdmission,
  type WhaledInitialActivationAdmission
} from './whaled-initial-activation-admission'

export const WHALED_SLOT_STOP_WAIT_SECONDS = 20

export type WhaledSlotOptions = WhaledRemoteExecTarget & {
  remoteHome: string
  /** Host Node for legacy slots only; a slot's own runtime marker wins. */
  nodePath: string
  userDataDir: string
  bindHost: string
  port: number
  readinessTimeoutMs?: number
  sleep?: (ms: number) => Promise<void>
}

export type WhaledSlotIdentity = { version: string; remoteDir: string; buildHash: string }

function expectation(identity: WhaledSlotIdentity): WhaledActivationExpectation {
  return { buildHash: identity.buildHash, fullVersion: identity.version }
}

export function whaledSlotDir(options: WhaledSlotOptions, version: string): string {
  return computeRemoteInstallDir(WHALED_INSTALL_MODEL, options.remoteHome, version)
}

/** Hash installed bytes so readiness must prove the same build. */
export async function resolveWhaledSlotIdentity(
  options: WhaledSlotOptions,
  version: string
): Promise<WhaledSlotIdentity> {
  const remoteDir = whaledSlotDir(options, version)
  return { version, remoteDir, buildHash: await readRemoteWhaledBuildHash(options, remoteDir) }
}

export async function launchWhaledSlot(
  options: WhaledSlotOptions,
  identity: WhaledSlotIdentity
): Promise<ServeReadiness> {
  try {
    return await launchWhaledSlotAndAwaitReadiness(
      options,
      {
        remoteInstallDir: identity.remoteDir,
        nodePath: options.nodePath,
        fullVersion: identity.version,
        userDataDir: options.userDataDir,
        bindHost: options.bindHost,
        port: options.port,
        // Every SSH launch is client-managed, so every one may idle out and be woken on connect.
        activationRoot: whaledActivationTransactionRoot(options.host, options.remoteHome)
      },
      expectation(identity)
    )
  } catch (error) {
    throw await withHeldDataRootCode(options, identity, error)
  }
}

/** Proves the slot serves, starting it only on proven exit. */
export async function ensureWhaledSlotServing(
  options: WhaledSlotOptions,
  identity: WhaledSlotIdentity
): Promise<ServeReadiness> {
  const liveness = parseWhaledLiveness(
    await execWhaledRemote(options, whaledLivenessProbeCommand(options.host, identity.remoteDir))
  )
  if (liveness === 'LIVE') {
    return probeActiveWhaledReadiness(
      { ...options, remoteInstallDir: identity.remoteDir },
      expectation(identity)
    )
  }
  if (!whaledLivenessProvenExited(liveness)) {
    throw new WhaledActiveReadinessError(
      'unverifiable',
      `whaled ${identity.version} process state is unverifiable.`
    )
  }
  return await launchWhaledSlot(options, identity)
}

/** whaled refused the data root to a live owner that still holds it, so retrying cannot succeed. Usually one this app didn't start; an orphan of ours is stopped the same way. */
async function withHeldDataRootCode(
  options: WhaledSlotOptions,
  identity: WhaledSlotIdentity,
  error: unknown
): Promise<unknown> {
  if (!(error instanceof WhaledLaunchReadinessError)) {
    return error
  }
  const owner = heldDataRootOwnerFromWhaledLog(error.message)
  if (!owner) {
    return error
  }
  try {
    // whaled.log is append-only, so the refusal may predate this launch; the owner it named must still be live
    // with the same start timestamp so a recycled decimal PID cannot be misattributed.
    const admission = await dataRootOwnerAdmission(options, identity.remoteDir)
    if (admission.decision !== 'defer' || admission.livePid !== owner.pid) {
      return error
    }
    if (owner.startedAt !== null && admission.liveStartedAt !== owner.startedAt) {
      return error
    }
    return new WhaledLaunchReadinessError(error.verdict, error.message, admission.code)
  } catch {
    return error
  }
}

/** `justLaunched` only for a slot this run started; otherwise the readiness PID must agree. */
export async function stopWhaledSlot(
  options: WhaledSlotOptions,
  remoteDir: string,
  justLaunched: boolean,
  expectedPid?: number
): Promise<WhaledStopOutcome> {
  return parseWhaledStopOutcome(
    await execWhaledRemote(
      options,
      stopWhaledCommand(
        options.host,
        remoteDir,
        justLaunched
          ? {
              waitSeconds: WHALED_SLOT_STOP_WAIT_SECONDS,
              justLaunched: true,
              nodePath: options.nodePath,
              ...(expectedPid !== undefined ? { expectedPid } : {})
            }
          : { waitSeconds: WHALED_SLOT_STOP_WAIT_SECONDS, nodePath: options.nodePath }
      )
    )
  )
}

type WhaledSlotQuiescence = 'exited' | 'other-slot-serving'

/** Prove candidate exit before replacing state and rule out another running slot, unless it already serves. Missing PID files prove nothing: SSH may drop after nohup but before $! is recorded, so inspect data-root ownership. */
export async function quiesceInterruptedWhaledSlot(
  options: WhaledSlotOptions,
  /** `null` when nothing was launched, so only `otherSlot` needs ruling out. */
  version: string | null,
  otherSlot: WhaledSlotIdentity | null
): Promise<WhaledSlotQuiescence> {
  const remoteDir = version === null ? null : whaledSlotDir(options, version)
  const stopped =
    remoteDir === null ? 'already-exited' : await stopWhaledSlot(options, remoteDir, false)
  let exited = stopped === 'stopped' || stopped === 'already-exited'
  if ((stopped === 'unknown' || stopped === 'unconfirmed') && remoteDir !== null) {
    // No verified answer, e.g. the slot died before readiness; liveness decides.
    exited = whaledLivenessProvenExited(await slotLiveness(options, remoteDir))
  }
  if (otherSlot) {
    const other = await slotLiveness(options, otherSlot.remoteDir)
    if (other === 'LIVE' && (exited || stopped === 'no-pid')) {
      // The serving slot holds the instance lock, so a PID-less launch cannot own the state.
      await probeActiveWhaledReadiness(
        { ...options, remoteInstallDir: otherSlot.remoteDir },
        expectation(otherSlot)
      )
      return 'other-slot-serving'
    }
    if (!whaledLivenessProvenExited(other)) {
      throw new WhaledActiveReadinessError(
        'unverifiable',
        `whaled ${version ?? 'candidate'} (${stopped}) and ${otherSlot.version} (${other}) cannot both be ` +
          'ruled out as owners of the shared state; it was not replaced.'
      )
    }
  }
  if (!exited && stopped === 'no-pid' && remoteDir !== null) {
    exited = (await dataRootOwnerAdmission(options, remoteDir)).decision === 'proceed'
  }
  if (!exited) {
    throw new WhaledActiveReadinessError(
      'unverifiable',
      `whaled ${version ?? 'candidate'} could not be confirmed stopped (${stopped}); replacing its state would be unsafe.`
    )
  }
  return 'exited'
}

export async function dataRootOwnerAdmission(
  options: WhaledSlotOptions,
  remoteDir: string
): Promise<WhaledInitialActivationAdmission> {
  return parseInitialWhaledActivationAdmission(
    await execWhaledRemote(
      options,
      initialWhaledActivationAdmissionCommand(
        options.host,
        options.userDataDir,
        remoteDir,
        options.nodePath
      )
    )
  )
}

/** A dead `.whaled-pid` can name an older launcher's shell; the data-root owner records must be clear too. */
export async function slotProvenStopped(
  options: WhaledSlotOptions,
  remoteDir: string,
  /** Slots whose runtime may read the owner records when this slot's own runtime is what broke. */
  fallbackRuntimeDirs: readonly string[] = []
): Promise<boolean> {
  if (!whaledLivenessProvenExited(await slotLiveness(options, remoteDir))) {
    return false
  }
  for (const dir of [remoteDir, ...fallbackRuntimeDirs]) {
    const output = await execWhaledRemote(
      options,
      initialWhaledActivationAdmissionCommand(
        options.host,
        options.userDataDir,
        dir,
        options.nodePath
      )
    ).catch((error: unknown) => {
      // A runtime that exits non-zero answered nothing; a dropped SSH command proves nothing either way.
      if (isUnconfirmedSshCommandTermination(error)) {
        throw error
      }
      return ''
    })
    // Any runtime reads the same owner records; only a silent one (it could not start) tries the next.
    if (/^(CLEAR|LIVE |UNVERIFIABLE )/mu.test(output)) {
      return parseInitialWhaledActivationAdmission(output).decision === 'proceed'
    }
  }
  return false
}

export async function slotLiveness(
  options: WhaledSlotOptions,
  remoteDir: string
): Promise<WhaledLiveness> {
  return parseWhaledLiveness(
    await execWhaledRemote(options, whaledLivenessProbeCommand(options.host, remoteDir))
  )
}
