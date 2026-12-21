import { endWhaledLaunchBlockStreaksOn } from './whaled-launch-blocked'
import {
  evaluateWhaledActivation,
  type WhaledActivationExpectation
} from './whaled-activation-gate'
import {
  whaledLivenessProbeCommand,
  parseWhaledLiveness,
  type WhaledLaunchSpec,
  type WhaledReadinessParse
} from '../install/whaled-remote-launch'
import {
  execWhaledRemote,
  launchWhaledAndAwaitReadiness,
  type WhaledRemoteExecTarget
} from '../install/whaled-remote-runtime-control'
import {
  parseWhaledReadinessWaitOutput,
  readWhaledReadinessNowCommand
} from '../install/whaled-remote-readiness-wait'
import type { ServeReadiness } from '../../server/serve-readiness'
import { withWhaledLogTail } from '../install/whaled-remote-log-tail'
import type { RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

type WhaledReadinessFailureVerdict = 'exited' | 'unverifiable' | 'rejected'

export class WhaledActiveReadinessError extends Error {
  constructor(
    readonly verdict: WhaledReadinessFailureVerdict,
    message: string
  ) {
    super(message)
    this.name = 'WhaledActiveReadinessError'
  }
}

/** A launched whaled that did not publish acceptable readiness; inspection failures stay the base error. */
export class WhaledLaunchReadinessError extends WhaledActiveReadinessError {
  constructor(
    verdict: WhaledReadinessFailureVerdict,
    message: string,
    /** A setup deferral code, when the host proved why the launch failed. */
    readonly code?: string
  ) {
    super(verdict, message)
    this.name = 'WhaledLaunchReadinessError'
  }
}

function gatedReadiness(
  parsed: WhaledReadinessParse,
  expectation: WhaledActivationExpectation,
  label: string
): ServeReadiness {
  const readiness = parsed.state === 'ready' ? parsed.readiness : null
  const verdict = evaluateWhaledActivation(readiness, expectation)
  if (verdict.decision === 'reject') {
    throw new WhaledActiveReadinessError(
      'rejected',
      `${label} failed its readiness check: ${verdict.reason}`
    )
  }
  if (!readiness) {
    throw new WhaledActiveReadinessError(
      'rejected',
      `${label} passed activation without a readiness payload.`
    )
  }
  const coverage = whaledDaemonCoverageRefusal(readiness)
  if (coverage) {
    throw new WhaledActiveReadinessError('rejected', `${label} ${coverage}`)
  }
  return readiness
}

/** Require PTY self-test coverage, or handshake on platforms that cannot spawn-probe. Older slots without coverage metadata retain the identity-only gate. */
function whaledDaemonCoverageRefusal(readiness: ServeReadiness): string | null {
  const health = readiness.health
  const coverage = health?.terminalDaemon?.selfTest?.coverage
  if (!health || coverage === undefined || coverage === 'pty-spawn') {
    return null
  }
  if (coverage === 'handshake' && health.platform === 'win32') {
    return null
  }
  return (
    `reported terminal-daemon coverage '${String(coverage)}', which does not prove a PTY can ` +
    `be created on ${health.platform}.`
  )
}

export async function probeActiveWhaledReadiness(
  target: WhaledRemoteExecTarget & { remoteInstallDir: string },
  expectation: WhaledActivationExpectation
): Promise<ServeReadiness> {
  assertActiveWhaledLive(
    await execWhaledRemote(
      target,
      whaledLivenessProbeCommand(target.host, target.remoteInstallDir)
    ),
    expectation
  )
  const readiness = activeWhaledReadinessFromOutput(
    target.host,
    await execWhaledRemote(
      target,
      readWhaledReadinessNowCommand(target.host, target.remoteInstallDir)
    ),
    expectation
  )
  // The active slot is live and ready: an earlier run of launch refusals on this host is over.
  endWhaledLaunchBlockStreaksOn(target.conn)
  return readiness
}

/** Throws unless the liveness probe's answer proves the active slot's process is running. */
export function assertActiveWhaledLive(
  livenessOutput: string,
  expectation: WhaledActivationExpectation
): void {
  const liveness = parseWhaledLiveness(livenessOutput)
  if (liveness === 'DEAD') {
    throw new WhaledActiveReadinessError(
      'exited',
      `whaled ${expectation.fullVersion} is recorded active but its process has exited.`
    )
  }
  if (liveness === 'NEVER_LAUNCHED') {
    throw new WhaledActiveReadinessError(
      'exited',
      `whaled ${expectation.fullVersion} is recorded active but was never started from its install directory.`
    )
  }
  if (liveness !== 'LIVE') {
    throw new WhaledActiveReadinessError(
      'unverifiable',
      `whaled ${expectation.fullVersion} process state is unverifiable.`
    )
  }
}

export function activeWhaledReadinessFromOutput(
  host: RemoteHostPlatform,
  readinessOutput: string,
  expectation: WhaledActivationExpectation
): ServeReadiness {
  return gatedReadiness(
    parseWhaledReadinessWaitOutput(host, readinessOutput),
    expectation,
    'The active whaled'
  )
}

/** Accept recovery/rollback launches only when they prove the expected build. */
export async function launchWhaledSlotAndAwaitReadiness(
  target: WhaledRemoteExecTarget & {
    readinessTimeoutMs?: number
    sleep?: (ms: number) => Promise<void>
  },
  spec: WhaledLaunchSpec,
  expectation: WhaledActivationExpectation
): Promise<ServeReadiness> {
  const parsed = await launchWhaledAndAwaitReadiness(target, spec)
  try {
    return gatedReadiness(parsed, expectation, `whaled ${spec.fullVersion}`)
  } catch (error) {
    if (!(error instanceof WhaledActiveReadinessError)) {
      throw error
    }
    const message = await withWhaledLogTail(target, spec.remoteInstallDir, error.message)
    throw new WhaledLaunchReadinessError(error.verdict, message)
  }
}
