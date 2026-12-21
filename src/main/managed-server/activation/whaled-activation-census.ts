/** Which census an activation may plan on, and when it asks the candidate which daemons are alive. */
import type { WhaledDeployOptions } from '../install/whaled-remote-deploy'
import type { WhaledActivationRecord } from './whaled-activation-record'
import { planWhaledUpdate, type WhaledUpdateForce } from './whaled-update-plan'
import {
  isAnsweredWhaledTerminalCensus,
  type WhaledTerminalCensus,
  UNVERIFIABLE_WHALED_TERMINAL_CENSUS
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-terminal-census'
import {
  censusNeedsHostDaemonProtocols,
  CURRENT_WHALED_DAEMON_PROTOCOL
} from './whaled-daemon-protocol-crossing'

export type WhaledUpdatePlan = ReturnType<typeof planWhaledUpdate>

export function countedLockedRecord(
  options: Pick<WhaledDeployOptions, 'censusRecord'>,
  record: WhaledActivationRecord
): boolean {
  const counted = options.censusRecord
  return (
    !counted || (counted.active === record.active && counted.activatedAt === record.activatedAt)
  )
}

/** A census of another incumbent cannot authorize stopping this one. */
export function censusForLockedRecord(
  options: Pick<WhaledDeployOptions, 'censusRecord' | 'census'>,
  record: WhaledActivationRecord
): WhaledTerminalCensus {
  return countedLockedRecord(options, record) ? options.census : UNVERIFIABLE_WHALED_TERMINAL_CENSUS
}

/** Old hosts cannot name mixed generations, nor a dead daemon count sessions; the candidate can. */
export function asksCandidateForLiveDaemons(
  census: WhaledTerminalCensus,
  force: WhaledUpdateForce | undefined
): boolean {
  // Only full force probes an uncounted census: a failed probe must not mark a deferred host incompatible.
  return (
    censusNeedsHostDaemonProtocols(census) ||
    // A stopped incumbent leaves only daemons to rule out, and only the candidate can (#52171).
    census.incumbentStopped === true ||
    (force === true && census.liveSessions === null && isAnsweredWhaledTerminalCensus(census))
  )
}

/** Whether a deferral may still clear once the candidate names the live daemons. */
export function awaitsCandidateDaemonProbe(
  census: WhaledTerminalCensus,
  plan: WhaledUpdatePlan,
  asksCandidate: boolean
): boolean {
  return (
    asksCandidate &&
    plan.action === 'defer' &&
    (plan.code === 'whaled_update_daemon_protocol_unverifiable' || census.incumbentStopped === true)
  )
}

export function whaledUpdatePlanner(
  record: WhaledActivationRecord,
  candidateVersion: string,
  force: WhaledUpdateForce | undefined
): (census: WhaledTerminalCensus, hostDaemonProtocols?: readonly number[]) => WhaledUpdatePlan {
  return (census, hostDaemonProtocols) =>
    planWhaledUpdate({
      record,
      candidateVersion,
      census,
      candidateDaemonProtocol: CURRENT_WHALED_DAEMON_PROTOCOL,
      ...(hostDaemonProtocols ? { hostDaemonProtocols } : {}),
      ...(force !== undefined ? { force } : {})
    })
}
