// Journal instance-bound stop under the activation fence; refuse live/unknown terminal census and deactivate only after proven exit.
import { randomUUID } from 'node:crypto'
import type { WhaledActivationRecord } from '../activation/whaled-activation-record'
import {
  readWhaledActivationRecord,
  writeWhaledActivationRecord
} from '../activation/whaled-activation-record-store'
import { sameWhaledActivationRecord } from '../activation/whaled-activation-transaction'
import { writeWhaledActivationTransaction } from '../activation/whaled-activation-transaction-store'
import { withWhaledActivationLock } from '../activation/whaled-activation-lock'
import { whaledActivationFenceRefusal } from '../activation/whaled-activation-fence-hold'
import { runFencedStop } from '../activation/whaled-fenced-stop'
import {
  committedWhaledDecommissionRecord,
  createWhaledDecommissionTransaction,
  withWhaledDecommissionProcessExited,
  withWhaledDecommissionStopDispatched
} from '../lifecycle/whaled-decommission-transaction'
import {
  createWhaledManagedStopRequest,
  readRemoteWhaledManagedStopTarget
} from '../lifecycle/whaled-managed-remote-stop'
import { settleWhaledDecommissionStop } from '../lifecycle/whaled-decommission-stop'
import type { WhaledSlotOptions } from '../activation/whaled-recovery-slot'
import type { WhaledDecommissionResult } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-decommission'
import {
  describeWhaledLiveWork,
  WHALED_UPDATE_ADMISSION_FENCE_MS,
  type WhaledTerminalCensus
} from '../../../shared/remote-runtime/whaled-lifecycle/whaled-terminal-census'
import type { WhaledTerminalCensusRequestOptions } from '../lifecycle/whaled-terminal-census-client'

type WhaledDecommissionOptions = WhaledSlotOptions & {
  /** Refuse if the host record changed since caller review. */
  record: WhaledActivationRecord
  /** Fresh census must prove no live or uncounted terminals. */
  census: WhaledTerminalCensus
  fencedCensus?: (options: WhaledTerminalCensusRequestOptions) => Promise<WhaledTerminalCensus>
  now?: () => Date
}

type Refusal = Extract<WhaledDecommissionResult, { outcome: 'refused' }>

function refuse(verdict: Refusal['verdict'], code: string, reason: string): Refusal {
  return { outcome: 'refused', verdict, code, reason }
}

function censusRefusal(census: WhaledTerminalCensus): Refusal | null {
  if (census.liveSessions === null) {
    return refuse(
      'unverifiable',
      'whaled_decommission_census_unavailable',
      'The terminal daemon did not answer a session count, so decommissioning could end ' +
        'running work. Retry when the host answers.'
    )
  }
  if (census.liveSessions > 0) {
    return refuse(
      'live',
      'whaled_decommission_terminals_running',
      `This host still has ${describeWhaledLiveWork(census.liveSessions, census.liveRelays)}. ` +
        'Close them before decommissioning the server.'
    )
  }
  return null
}

export async function decommissionRemoteWhaled(
  options: WhaledDecommissionOptions
): Promise<WhaledDecommissionResult> {
  const now = options.now ?? ((): Date => new Date())
  return withWhaledActivationLock(
    options,
    async (lock) => {
      const record = await readWhaledActivationRecord(options)
      if (!sameWhaledActivationRecord(record, options.record)) {
        return refuse(
          'unverifiable',
          'whaled_decommission_record_changed',
          'The host activation record changed since it was reviewed. Refresh and try again.'
        )
      }
      const activeVersion = record.active
      if (!activeVersion) {
        return refuse(
          'unverifiable',
          'whaled_decommission_nothing_active',
          'No whaled version is active on this host, so there is nothing to decommission.'
        )
      }
      const census = censusRefusal(options.census)
      if (census) {
        return census
      }
      const target = await readRemoteWhaledManagedStopTarget(options, activeVersion)
      if (target.state === 'refused') {
        return refuse(target.verdict, target.code, target.reason)
      }

      let transaction = createWhaledDecommissionTransaction({
        transactionId: randomUUID(),
        recordBefore: { ...record, active: activeVersion },
        now: now()
      })
      const prepared = transaction
      const prepare = () => writeWhaledActivationTransaction(options, prepared)
      const stale = (): Refusal =>
        refuse(
          'unverifiable',
          'whaled_decommission_census_stale',
          'The terminal count may have gone stale before stopping the server. Retry when ready.'
        )
      const dispatch = async (admissionDeadline?: number, stillFenced?: () => boolean) => {
        lock.retainOnError()
        const stopRequest = createWhaledManagedStopRequest(
          target.context,
          transaction.transactionId,
          admissionDeadline
        )
        // Persist the exact request before the command may deliver it.
        transaction = withWhaledDecommissionStopDispatched(prepared, stopRequest, now())
        await writeWhaledActivationTransaction(options, transaction)
        if (stillFenced && !stillFenced()) {
          await prepare()
          return { state: 'stale' as const }
        }
        return settleWhaledDecommissionStop(options, stopRequest, stillFenced)
      }
      let settlement: Awaited<ReturnType<typeof dispatch>>
      const count = options.fencedCensus
      if (target.fencedManagedStop && count) {
        const fenced = await runFencedStop({
          admissionFenceId: transaction.transactionId,
          recountCensus: (admissionFenceId) =>
            count({ admissionFenceId, closeAdmissionForMs: WHALED_UPDATE_ADMISSION_FENCE_MS }),
          releaseIncumbentAdmission: async (admissionFenceId) => {
            await count({ admissionFenceId, closeAdmissionForMs: 0 })
          },
          now: () => now().getTime(),
          refuse: (recount) => censusRefusal(recount) ?? fencedCensusRefusal(recount),
          prepare,
          stale,
          stop: (stillFenced, deadline) => dispatch(deadline, stillFenced),
          stopMayHaveBeenSent: (result) => result.state === 'unsettled' || result.state === 'exited'
        })
        if ('refused' in fenced) {
          return fenced.refused
        }
        settlement = fenced.stopped
      } else {
        await prepare()
        settlement = await dispatch()
      }
      if (settlement.state === 'stale') {
        return stale()
      }
      if (settlement.state === 'withdrawn') {
        return refuse(settlement.verdict, 'whaled_decommission_stop_withdrawn', settlement.reason)
      }
      if (settlement.state === 'unsettled') {
        lock.retain()
        return refuse(settlement.verdict, 'whaled_decommission_stop_unsettled', settlement.reason)
      }
      transaction = withWhaledDecommissionProcessExited(transaction, now())
      await writeWhaledActivationTransaction(options, transaction)
      await writeWhaledActivationRecord(options, committedWhaledDecommissionRecord(transaction))
      return {
        outcome: 'decommissioned',
        version: activeVersion,
        retirement: settlement.retirement
      }
    },
    async () => {
      const refusal = await whaledActivationFenceRefusal(options, 'stop')
      return refuse('unverifiable', refusal.code, refusal.reason)
    }
  )
}

function fencedCensusRefusal(census: WhaledTerminalCensus): Refusal | null {
  if (!census.admissionClosedUntil || census.chatSessions == null) {
    return refuse(
      'unverifiable',
      'whaled_decommission_census_unavailable',
      'The server could not fence new launches and count live work. Retry when the host answers.'
    )
  }
  if (census.chatSessions > 0) {
    return refuse(
      'live',
      'whaled_decommission_chats_running',
      'Chats are still running on this host. Close them before decommissioning the server.'
    )
  }
  return null
}
