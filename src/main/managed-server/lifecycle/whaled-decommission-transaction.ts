// Only process-exited may commit; dispatched phases nest under prepared for released readers.
import {
  serializeWhaledActivationRecord,
  withDeactivatedVersion,
  withDeactivatedVersionCommitted,
  type WhaledActivationRecord
} from '../activation/whaled-activation-record'
import { WHALED_ACTIVATION_TRANSACTION_SCHEMA_VERSION } from '../activation/whaled-activation-transaction-schema'
import type { WhaledManagedStopRequest } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-stop-request'

export type WhaledDecommissionTransaction = {
  schemaVersion: typeof WHALED_ACTIVATION_TRANSACTION_SCHEMA_VERSION
  transactionId: string
  operation: 'decommission'
  phase: 'prepared' | 'stop-dispatched' | 'process-exited'
  startedAt: string
  updatedAt: string
  activeVersion: string
  recordBefore: WhaledActivationRecord
  recordAfter: WhaledActivationRecord
  request: WhaledManagedStopRequest | null
}

/** Released desktops drop this field. */
type WhaledDecommissionDispatch = {
  phase: 'stop-dispatched' | 'process-exited'
  request: WhaledManagedStopRequest
}

type WhaledDecommissionJournal = Omit<WhaledDecommissionTransaction, 'phase' | 'request'> & {
  phase: 'prepared'
  request: null
  dispatched?: WhaledDecommissionDispatch
}

export type WhaledDecommissionRecoveryPlan =
  | { action: 'confirm-decommissioned'; version: string; record: WhaledActivationRecord | null }
  /** Completion or cancellation must settle a possibly delivered request. */
  | { action: 'resume-stop'; request: WhaledManagedStopRequest; record: WhaledActivationRecord }
  | { action: 'keep-serving'; version: string }

export function createWhaledDecommissionTransaction(options: {
  transactionId: string
  recordBefore: WhaledActivationRecord & { active: string }
  now: Date
}): WhaledDecommissionTransaction {
  const timestamp = options.now.toISOString()
  return {
    schemaVersion: WHALED_ACTIVATION_TRANSACTION_SCHEMA_VERSION,
    transactionId: options.transactionId,
    operation: 'decommission',
    phase: 'prepared',
    startedAt: timestamp,
    updatedAt: timestamp,
    activeVersion: options.recordBefore.active,
    recordBefore: options.recordBefore,
    recordAfter: withDeactivatedVersion(options.recordBefore),
    request: null
  }
}

export function withWhaledDecommissionStopDispatched(
  transaction: WhaledDecommissionTransaction,
  request: WhaledManagedStopRequest,
  now: Date
): WhaledDecommissionTransaction {
  return { ...transaction, phase: 'stop-dispatched', updatedAt: now.toISOString(), request }
}

export function withWhaledDecommissionProcessExited(
  transaction: WhaledDecommissionTransaction,
  now: Date
): WhaledDecommissionTransaction {
  return { ...transaction, phase: 'process-exited', updatedAt: now.toISOString() }
}

/** Keep top-level prepared so released readers relaunch the recorded build instead of downgrading.
 * Their parser drops dispatched; their completed-stop path loses activeAppVersion protection. */
export function whaledDecommissionJournal(
  transaction: WhaledDecommissionTransaction
): WhaledDecommissionJournal {
  const { phase, request, ...rest } = transaction
  return phase === 'prepared' || !request
    ? { ...rest, phase: 'prepared', request: null }
    : { ...rest, phase: 'prepared', request: null, dispatched: { phase, request } }
}

export function whaledDecommissionTransactionDefect(
  transaction: WhaledDecommissionTransaction
): string | null {
  if (transaction.recordBefore.active !== transaction.activeVersion) {
    return 'decommission version does not match recordBefore'
  }
  if (
    serializeWhaledActivationRecord(transaction.recordAfter) !==
    serializeWhaledActivationRecord(withDeactivatedVersion(transaction.recordBefore))
  ) {
    return 'recordAfter is not the deactivated recordBefore'
  }
  if (transaction.request && transaction.request.version !== transaction.activeVersion) {
    return 'stop request names another version'
  }
  return null
}

export function planWhaledDecommissionRecovery(
  transaction: WhaledDecommissionTransaction,
  committed: boolean
): WhaledDecommissionRecoveryPlan {
  if (committed) {
    return { action: 'confirm-decommissioned', version: transaction.activeVersion, record: null }
  }
  if (transaction.phase === 'process-exited') {
    return {
      action: 'confirm-decommissioned',
      version: transaction.activeVersion,
      record: committedWhaledDecommissionRecord(transaction)
    }
  }
  if (transaction.phase === 'stop-dispatched' && transaction.request) {
    return {
      action: 'resume-stop',
      request: transaction.request,
      record: committedWhaledDecommissionRecord(transaction)
    }
  }
  return { action: 'keep-serving', version: transaction.activeVersion }
}

/** Preserve advisory fields alongside the journaled recordAfter. */
export function committedWhaledDecommissionRecord(
  transaction: WhaledDecommissionTransaction
): WhaledActivationRecord {
  return withDeactivatedVersionCommitted(transaction.recordBefore)
}
