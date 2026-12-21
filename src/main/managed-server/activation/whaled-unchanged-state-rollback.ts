/** Unchanged state makes restoring the snapshot a no-op, so rollback is one atomic record write. Any doubt keeps record and snapshot. */
import { execWhaledRemote } from '../install/whaled-remote-runtime-control'
import { whaledRemoteBaseDir } from '../install/whaled-remote-windows-node'
import {
  compareWhaledStateSnapshotCommand,
  whaledSnapshotIsUnchanged
} from '../host-state/whaled-state-snapshot'
import { WHALED_RECOVERY_CHANGED_STATE_CODE } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import { errorMessage } from '../../../shared/errors/error-message'
import { withWhaledActivationLock } from './whaled-activation-lock'
import { withRolledBackVersion, type WhaledActivationRecord } from './whaled-activation-record'
import {
  readWhaledActivationRecordStrict,
  writeWhaledActivationRecord
} from './whaled-activation-record-store'
import { readWhaledActivationTransaction } from './whaled-activation-transaction-store'
import {
  initialWhaledActivationAdmissionCommand,
  parseInitialWhaledActivationAdmission
} from './whaled-initial-activation-admission'
import { whaledSnapshotPath } from './whaled-incumbent-recovery'
import type { WhaledSlotOptions } from './whaled-recovery-slot'

export type WhaledUnchangedStateRollback =
  | { outcome: 'rolled-back'; record: WhaledActivationRecord }
  /** `retry` marks a refusal another run or a later boot may clear by itself. */
  | { outcome: 'refused'; code: string; retry: boolean; reason: string }

export async function rollBackUnchangedWhaledActivation(
  options: WhaledSlotOptions,
  input: {
    /** The unusable active slot; a record that moved on is not this caller's to roll back. */
    activeVersion: string
    /** Proves the exact predecessor and names a slot dir whose runtime can run the owner probe. */
    provePredecessor: (
      record: WhaledActivationRecord
    ) => Promise<{ runtimeDir: string } | { refusal: string }>
    now?: () => Date
  }
): Promise<WhaledUnchangedStateRollback> {
  const refuse = (code: string, reason: string, retry = false): WhaledUnchangedStateRollback => ({
    outcome: 'refused',
    code,
    retry,
    reason
  })
  try {
    return await withWhaledActivationLock<WhaledUnchangedStateRollback>(
      options,
      async () => {
        if (await readWhaledActivationTransaction(options)) {
          return refuse(
            'whaled_boot_rollback_transaction_pending',
            'An interrupted activation must be reconciled first.',
            true
          )
        }
        const record = await readWhaledActivationRecordStrict(options)
        if (record.active !== input.activeVersion) {
          return refuse(
            'whaled_boot_rollback_record_changed',
            'Another run changed the activation record.',
            true
          )
        }
        if (!record.snapshot) {
          return refuse(
            'whaled_boot_rollback_snapshot_missing',
            'The activation record names no pre-activation snapshot.'
          )
        }
        const predecessor = await input.provePredecessor(record)
        if ('refusal' in predecessor) {
          return refuse('whaled_boot_rollback_no_safe_predecessor', predecessor.refusal)
        }
        const owner = parseInitialWhaledActivationAdmission(
          await execWhaledRemote(
            options,
            initialWhaledActivationAdmissionCommand(
              options.host,
              options.userDataDir,
              predecessor.runtimeDir,
              options.nodePath
            )
          )
        )
        if (owner.decision !== 'proceed') {
          return refuse(owner.code, owner.reason, true)
        }
        const snapshotDir = whaledSnapshotPath(options, record.snapshot.dirName)
        const comparison = await execWhaledRemote(
          options,
          compareWhaledStateSnapshotCommand(
            options.host,
            options.userDataDir,
            snapshotDir,
            whaledRemoteBaseDir(options.host, options.remoteHome)
          )
        ).catch(() => '')
        if (!whaledSnapshotIsUnchanged(comparison)) {
          return refuse(
            WHALED_RECOVERY_CHANGED_STATE_CODE,
            `Profile state changed since the snapshot at ${snapshotDir} (or the comparison ` +
              'could not be made), so the previous build was not started against it. The ' +
              'snapshot is retained.'
          )
        }
        const rolledBack = withRolledBackVersion(record, (input.now ?? (() => new Date()))())
        await writeWhaledActivationRecord(options, rolledBack)
        return { outcome: 'rolled-back', record: rolledBack }
      },
      () =>
        refuse('whaled_boot_rollback_fence_held', 'Another run holds the activation fence.', true)
    )
  } catch (error) {
    return refuse(
      'whaled_boot_rollback_unverifiable',
      `The rollback preconditions could not be verified: ${errorMessage(error)}`
    )
  }
}
