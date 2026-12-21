import type { WhaledActivationRecord } from './whaled-activation-record'
import { WHALED_ACTIVATION_TRANSACTION_SCHEMA_VERSION } from './whaled-activation-transaction-schema'
import type { WhaledCandidateProcess } from './whaled-foreground-candidate-process'
import type {
  WhaledActivateTransaction,
  WhaledRollbackTransaction
} from './whaled-activation-transaction'

export function createWhaledActivationTransaction(options: {
  transactionId: string
  candidateVersion: string
  appVersion?: string
  recordBefore: WhaledActivationRecord
  snapshotDirName: string
  now: Date
}): WhaledActivateTransaction {
  const timestamp = options.now.toISOString()
  return {
    schemaVersion: WHALED_ACTIVATION_TRANSACTION_SCHEMA_VERSION,
    transactionId: options.transactionId,
    operation: 'activate',
    phase: 'prepared',
    startedAt: timestamp,
    updatedAt: timestamp,
    candidateVersion: options.candidateVersion,
    candidateAppVersion: options.appVersion ?? null,
    recordBefore: options.recordBefore,
    recordAfter: null,
    snapshot: { dirName: options.snapshotDirName, state: 'pending' }
  }
}

export function withWhaledActivationIncumbentStopped(
  transaction: WhaledActivateTransaction,
  now: Date
): WhaledActivateTransaction {
  return {
    ...transaction,
    phase: 'incumbent-stopped',
    updatedAt: now.toISOString()
  }
}

export function withWhaledActivationSnapshot(
  transaction: WhaledActivateTransaction,
  state: 'captured' | 'empty',
  now: Date
): WhaledActivateTransaction {
  return {
    ...transaction,
    phase: 'snapshot-captured',
    updatedAt: now.toISOString(),
    snapshot: { dirName: transaction.snapshot.dirName, state }
  }
}

export function withWhaledActivationCandidateProcess(
  transaction: WhaledActivateTransaction,
  candidateProcess: WhaledCandidateProcess,
  now: Date
): WhaledActivateTransaction {
  return { ...transaction, updatedAt: now.toISOString(), candidateProcess }
}

export function withWhaledActivationCandidateReady(
  transaction: WhaledActivateTransaction,
  recordAfter: WhaledActivationRecord,
  now: Date
): WhaledActivateTransaction {
  return {
    ...transaction,
    phase: 'candidate-ready',
    updatedAt: now.toISOString(),
    recordAfter
  }
}

export function createWhaledRollbackTransaction(options: {
  transactionId: string
  incumbentVersion: string
  targetVersion: string
  recordBefore: WhaledActivationRecord
  recordAfter: WhaledActivationRecord
  rescueDirName: string
  now: Date
}): WhaledRollbackTransaction {
  const timestamp = options.now.toISOString()
  return {
    schemaVersion: WHALED_ACTIVATION_TRANSACTION_SCHEMA_VERSION,
    transactionId: options.transactionId,
    operation: 'rollback',
    phase: 'prepared',
    startedAt: timestamp,
    updatedAt: timestamp,
    incumbentVersion: options.incumbentVersion,
    targetVersion: options.targetVersion,
    recordBefore: options.recordBefore,
    recordAfter: options.recordAfter,
    rescue: { dirName: options.rescueDirName, state: 'pending' }
  }
}

export function withWhaledRollbackPhase(
  { stopRequest: _stopRequest, ...transaction }: WhaledRollbackTransaction,
  phase: 'incumbent-stopped' | 'rollback-state-restored' | 'target-ready',
  now: Date
): WhaledRollbackTransaction {
  return { ...transaction, phase, updatedAt: now.toISOString() }
}

export function withWhaledRollbackRescue(
  transaction: WhaledRollbackTransaction,
  state: 'captured' | 'empty',
  now: Date
): WhaledRollbackTransaction {
  return {
    ...transaction,
    phase: 'rescue-captured',
    updatedAt: now.toISOString(),
    rescue: { dirName: transaction.rescue.dirName, state }
  }
}
