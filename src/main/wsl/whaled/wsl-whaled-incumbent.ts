/** E1: open a temporary bridge for incumbent census before activation. Unproven state is unverifiable, never zero; WSL has no standing deploy tunnel. */
import { pairedRuntimeConnectionFromOffer } from '../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { parsePairingCode } from '../../../shared/remote-runtime/pairing/pairing'
import type { PairingOffer } from '../../../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { WHALED_MANAGED_REMOTE_PORT } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import {
  type WhaledTerminalCensus,
  UNVERIFIABLE_WHALED_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-terminal-census'
import type { ServeReadiness } from '../../server/serve-readiness'
import { probeActiveWhaledReadiness } from '../../managed-server/activation/whaled-active-readiness'
import { whaledBoundPort } from '../../managed-server/lifecycle/whaled-managed-bound-port'
import { managedWhaledInstallDir } from '../../managed-server/lifecycle/whaled-managed-runtime-context'
import { wakeStoppedManagedWhaled } from '../../managed-server/lifecycle/whaled-managed-wake'
import type { WhaledRemoteContext } from '../../managed-server/install/whaled-remote-context'
import {
  slotProvenStopped,
  type WhaledSlotOptions
} from '../../managed-server/activation/whaled-recovery-slot'
import { errorMessage } from '../../../shared/errors/error-message'
import { readRemoteWhaledBuildHash } from '../../managed-server/install/whaled-remote-build-hash'
import {
  requestWhaledTerminalCensus,
  type WhaledTerminalCensusRequestOptions
} from '../../managed-server/lifecycle/whaled-terminal-census-client'
import { updateTerminalCounts } from '../../managed-server/activation/whaled-fenced-stop'
import { tunneledWhaledPairingCode } from '../../managed-server/lifecycle/whaled-tunneled-pairing'
import type { StartedPortForward } from '../../ssh/port-forwarding/ssh-port-forward-provider'
import type { WhaledHostTransport } from '../../managed-server/install/whaled-host-transport'
import type { WslWhaledHostTarget } from './wsl-whaled-host-target'
import { listenWslWhaledStdioBridge } from './wsl-whaled-stdio-bridge'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import {
  whaledLaunchBlockedCause,
  type WhaledLaunchBlockedError
} from '../../managed-server/activation/whaled-launch-blocked'

export type WslWhaledIncumbent = {
  census: WhaledTerminalCensus
  /** The incumbent's proven readiness; null when it could not be started or proven. */
  readiness: ServeReadiness | null
  /** Recount without wake and close terminal admission before activation stops the incumbent; unreadable never means zero. */
  recount: (admissionFenceId?: string) => Promise<WhaledTerminalCensus>
  /** Reopens the admission `recount` closed, when the incumbent keeps running. */
  releaseAdmission: (admissionFenceId?: string) => Promise<void>
  /** The slot guard refused to start the incumbent; an update deferred over it carries this. */
  launchBlocked?: WhaledLaunchBlockedError
}

type IncumbentArgs = {
  context: WhaledRemoteContext<WslWhaledHostTarget>
  slot: WhaledSlotOptions
  /** This desktop's enrolled pairing; null before its first pairing. */
  paired?: PairingOffer | null
  /** The staged candidate, whose runtime can read owner records if the incumbent's broke (#52171). */
  candidateVersion?: string
}

const UNREADABLE: WslWhaledIncumbent = {
  census: UNVERIFIABLE_WHALED_TERMINAL_CENSUS,
  readiness: null,
  recount: async () => UNVERIFIABLE_WHALED_TERMINAL_CENSUS,
  releaseAdmission: async () => {}
}

/** An incumbent never woken has no daemon to ask; say which check stopped it, not that the daemon was silent. */
function unreadableBecause(
  because: string,
  launchBlocked?: WhaledLaunchBlockedError
): WslWhaledIncumbent {
  const census = {
    ...UNVERIFIABLE_WHALED_TERMINAL_CENSUS,
    unansweredBecause: because
  }
  return {
    ...UNREADABLE,
    census,
    recount: async () => census,
    ...(launchBlocked ? { launchBlocked } : {})
  }
}

function wakeBlockedReason(
  wake: Awaited<ReturnType<typeof wakeStoppedManagedWhaled>>,
  version: string
): string | null {
  if (wake.outcome === 'unverifiable') {
    return (
      `Whale could not tell whether whaled ${version} is still running on the host: its PID ` +
      'check was inconclusive, or another process still runs that build.'
    )
  }
  if (wake.outcome === 'fenced') {
    return 'Another launch or update holds the activation lock on the host.'
  }
  return wake.outcome === 'recovery-refused' ? wake.reason : null
}

export type WslWhaledIncumbentDependencies = {
  wake: typeof wakeStoppedManagedWhaled
  probe: typeof probeActiveWhaledReadiness
  readBuildHash: typeof readRemoteWhaledBuildHash
  listen: (
    transport: WhaledHostTransport,
    remotePort: number,
    target: WslWhaledHostTarget
  ) => Promise<StartedPortForward>
  census: typeof requestWhaledTerminalCensus
  provenStopped: typeof slotProvenStopped
}

const DEFAULT_DEPENDENCIES: WslWhaledIncumbentDependencies = {
  wake: wakeStoppedManagedWhaled,
  probe: probeActiveWhaledReadiness,
  readBuildHash: readRemoteWhaledBuildHash,
  listen: (transport, remotePort, target) =>
    listenWslWhaledStdioBridge(transport, {
      environmentId: target.id,
      distro: target.distro,
      remotePort,
      localPort: 0,
      label: `Whale server in WSL: ${target.label} (update check)`
    }),
  census: requestWhaledTerminalCensus,
  provenStopped: slotProvenStopped
}

/** Wake reboot/idle-stopped incumbent, census its daemon, then close the temporary bridge before returning. */
export async function readWslWhaledIncumbent(
  args: IncumbentArgs,
  dependencies: WslWhaledIncumbentDependencies = DEFAULT_DEPENDENCIES
): Promise<WslWhaledIncumbent> {
  const record = args.context.activationRecord
  const activatedAt = record.activatedAt ? Date.parse(record.activatedAt) : Number.NaN
  if (!record.active || !Number.isFinite(activatedAt) || activatedAt < 0) {
    return UNREADABLE
  }
  let readiness: ServeReadiness
  try {
    const wake = await dependencies.wake(args.slot)
    if (wake.outcome === 'started') {
      readiness = wake.readiness
    } else if (wake.outcome === 'serving') {
      const remoteInstallDir = managedWhaledInstallDir(args.context, record.active)
      readiness = await dependencies.probe(
        { ...args.slot, remoteInstallDir },
        {
          buildHash: await dependencies.readBuildHash(args.slot, remoteInstallDir),
          fullVersion: record.active
        }
      )
    } else {
      const because = wakeBlockedReason(wake, record.active)
      const launchBlocked = wake.outcome === 'recovery-refused' ? wake.launchBlocked : undefined
      return because ? unreadableBecause(because, launchBlocked) : UNREADABLE
    }
  } catch (error) {
    return await stoppedIncumbent(args, record.active, error, dependencies)
  }
  const counts = updateTerminalCounts((options) =>
    countIncumbentTerminals(args, readiness, activatedAt, dependencies, options)
  )
  return {
    census: await counts.countFirst(),
    readiness,
    recount: counts.recountCensus,
    releaseAdmission: counts.releaseIncumbentAdmission
  }
}

/** A failed wake may leave the incumbent proven dead (#52171); then only daemons, which the candidate probes, can hold terminals. */
async function stoppedIncumbent(
  args: IncumbentArgs,
  version: string,
  error: unknown,
  dependencies: WslWhaledIncumbentDependencies
): Promise<WslWhaledIncumbent> {
  const remoteDir = managedWhaledInstallDir(args.context, version)
  // A live data-root owner (e.g. whaled_instance_lock_held) means the incumbent survived its PID record.
  const fallback = args.candidateVersion
    ? [managedWhaledInstallDir(args.context, args.candidateVersion)]
    : []
  const provenStopped = (): Promise<boolean> =>
    dependencies.provenStopped(args.slot, remoteDir, fallback)
  // A guard refusal already says the server did not start, and why, in full. Kept even when the
  // slot can't be proven stopped (another uid's server on the data root), so the deferral holds.
  const launchBlocked = whaledLaunchBlockedCause(error)
  const unproven = launchBlocked
    ? unreadableBecause(launchBlocked.message, launchBlocked)
    : UNREADABLE
  try {
    if (!(await provenStopped())) {
      return unproven
    }
  } catch {
    return unproven
  }
  const census: WhaledTerminalCensus = {
    ...UNVERIFIABLE_WHALED_TERMINAL_CENSUS,
    inProcessSessions: 0,
    incumbentStopped: true,
    unansweredBecause: launchBlocked
      ? launchBlocked.message
      : `whaled ${version} is not running and could not be started: ${launchFailureSummary(error)}`
  }
  return {
    census,
    ...(launchBlocked ? { launchBlocked } : {}),
    readiness: null,
    // The activation recounts under its fence; another client may have started the slot since.
    recount: async () =>
      (await provenStopped().catch(() => false)) ? census : UNVERIFIABLE_WHALED_TERMINAL_CENSUS,
    releaseAdmission: async () => {}
  }
}

const LAUNCH_FAILURE_SUMMARY_MAX_CHARS = 240

/** The deferral reason reaches the UI; keep the first line, never the appended whaled.log tail. */
export function launchFailureSummary(error: unknown): string {
  const first = errorMessage(error).split(/\r?\n/u)[0]?.trim() ?? ''
  return first.length > LAUNCH_FAILURE_SUMMARY_MAX_CHARS
    ? `${sliceAtCodeUnitLimit(first, LAUNCH_FAILURE_SUMMARY_MAX_CHARS - 1)}…`
    : first
}

async function countIncumbentTerminals(
  args: IncumbentArgs,
  readiness: ServeReadiness,
  activatedAt: number,
  dependencies: WslWhaledIncumbentDependencies,
  options: WhaledTerminalCensusRequestOptions
): Promise<WhaledTerminalCensus> {
  let forward: StartedPortForward | null = null
  try {
    forward = await dependencies.listen(
      args.slot.conn,
      whaledBoundPort(readiness) ?? WHALED_MANAGED_REMOTE_PORT,
      args.context.target
    )
    // Use enrolled grants; startup offers would enroll a fresh device on every census.
    const offer = parsePairingCode(
      tunneledWhaledPairingCode(readiness, forward.entry.localPort, args.paired)
    )
    if (!offer) {
      return UNVERIFIABLE_WHALED_TERMINAL_CENSUS
    }
    return await dependencies.census(
      pairedRuntimeConnectionFromOffer(offer),
      activatedAt,
      undefined,
      options
    )
  } catch {
    return UNVERIFIABLE_WHALED_TERMINAL_CENSUS
  } finally {
    await forward?.close().catch(() => {})
  }
}
