// Pre-stop census can go stale; only fenced idle-daemon retirement proves snapshot replacement safe.
import {
  readRemoteWhaledManagedStopTarget,
  type WhaledManagedStopTarget
} from './whaled-managed-remote-stop'
import { settleWhaledDecommissionStop } from './whaled-decommission-stop'
import type { WhaledSlotOptions } from '../activation/whaled-recovery-slot'
import type { WhaledManagedStopRequest } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-stop-request'

type WhaledRollbackBarrier =
  | { state: 'retired' }
  | { state: 'withdrawn'; reason: string }
  /** Stop underway or unconfirmed; retain the fence. */
  | { state: 'unsettled'; reason: string }
  /** Exit without proof of idle terminals requires restarting the incumbent. */
  | { state: 'unproven'; reason: string }

export async function readWhaledRollbackBarrierTarget(
  options: WhaledSlotOptions,
  version: string
): Promise<WhaledManagedStopTarget> {
  const target = await readRemoteWhaledManagedStopTarget(options, version)
  return target.state === 'ready'
    ? target
    : {
        ...target,
        code: 'whaled_rollback_terminal_barrier_unavailable',
        reason:
          `${target.reason} A rollback needs whaled to prove no terminal runs at its stop; ` +
          'nothing was changed.'
      }
}

export async function stopIncumbentBehindTerminalBarrier(
  options: WhaledSlotOptions,
  request: WhaledManagedStopRequest,
  stillFenced: () => boolean
): Promise<WhaledRollbackBarrier> {
  const settlement = await settleWhaledDecommissionStop(options, request, stillFenced)
  if (settlement.state === 'withdrawn' || settlement.state === 'unsettled') {
    return { state: settlement.state, reason: settlement.reason }
  }
  if (settlement.retirement === 'retired') {
    return { state: 'retired' }
  }
  return {
    state: 'unproven',
    reason:
      `whaled ${request.version} stopped, but its terminal daemon reported ` +
      `${settlement.retirement} work at the stop, so the older snapshot was not restored.`
  }
}

type WhaledRollbackBarrierRefusal = {
  outcome: 'refused' | 'failed'
  code: string
  reason: string
  retainFence: boolean
  restartIncumbent: boolean
}

/** Only retired daemons permit replacing current state with an older snapshot. */
export function rollbackBarrierRefusal(
  barrier: WhaledRollbackBarrier
): WhaledRollbackBarrierRefusal | null {
  switch (barrier.state) {
    case 'retired':
      return null
    case 'withdrawn':
      return {
        outcome: 'failed',
        code: 'whaled_rollback_stop_withdrawn',
        reason: barrier.reason,
        retainFence: false,
        restartIncumbent: false
      }
    case 'unsettled':
      return {
        outcome: 'failed',
        code: 'whaled_rollback_stop_incomplete',
        reason: `${barrier.reason} Nothing was restored.`,
        retainFence: true,
        restartIncumbent: false
      }
    case 'unproven':
      return {
        outcome: 'refused',
        code: 'whaled_rollback_terminals_at_stop',
        reason: barrier.reason,
        retainFence: false,
        restartIncumbent: true
      }
  }
}
