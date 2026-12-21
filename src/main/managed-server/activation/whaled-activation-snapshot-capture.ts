/** Capture runs only after the incumbent's confirmed exit: a live SQLite WAL is not a backup boundary. */
import { execWhaledStateMutationOr } from '../host-state/whaled-state-mutation-exec'
import { whaledSnapshotsRoot } from '../host-state/whaled-snapshot-room'
import {
  captureWhaledStateSnapshotCommand,
  parseWhaledSnapshotCapture
} from '../host-state/whaled-state-snapshot'
import { whaledSnapshotFailureReason } from '../host-state/whaled-state-snapshot-space'
import { whaledRemoteBaseDir } from '../install/whaled-remote-windows-node'
import type { WhaledActivationRecord, WhaledStateSnapshot } from './whaled-activation-record'
import type { WhaledActivateTransaction } from './whaled-activation-transaction'
import { whaledSnapshotPath } from './whaled-incumbent-recovery'
import type { WhaledSlotOptions } from './whaled-recovery-slot'

export type WhaledActivationSnapshotCapture =
  | { state: 'captured' | 'empty'; snapshot: WhaledStateSnapshot | null }
  | { state: 'failed'; reason: string | null }

export async function captureWhaledActivationSnapshot(
  options: WhaledSlotOptions,
  transaction: Pick<WhaledActivateTransaction, 'snapshot' | 'candidateVersion' | 'startedAt'>,
  recordBefore: WhaledActivationRecord
): Promise<WhaledActivationSnapshotCapture> {
  const { dirName } = transaction.snapshot
  const output = await execWhaledStateMutationOr(
    options,
    captureWhaledStateSnapshotCommand(
      options.host,
      options.userDataDir,
      whaledSnapshotPath(options, dirName),
      whaledRemoteBaseDir(options.host, options.remoteHome),
      {
        snapshotsRoot: whaledSnapshotsRoot(options),
        keep: [dirName, ...(recordBefore.snapshot ? [recordBefore.snapshot.dirName] : [])]
      }
    ),
    'FAILED'
  )
  const state = parseWhaledSnapshotCapture(output)
  if (state === 'failed') {
    return { state, reason: whaledSnapshotFailureReason(output) }
  }
  return {
    state,
    snapshot:
      state === 'captured'
        ? {
            dirName,
            takenBeforeVersion: transaction.candidateVersion,
            readableByVersion: recordBefore.active,
            takenAt: transaction.startedAt
          }
        : null
  }
}
