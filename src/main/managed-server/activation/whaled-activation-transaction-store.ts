import {
  whaledActivationTransactionPath,
  parseWhaledActivationTransaction,
  serializeWhaledActivationTransaction,
  type WhaledActivationTransaction
} from './whaled-activation-transaction'
import {
  readBoundedWhaledRemoteRecord,
  writeAtomicWhaledRemoteRecord
} from '../install/whaled-remote-record-file'
import type { WhaledRemoteExecTarget } from '../install/whaled-remote-runtime-control'
import { currentWhaledFence } from './whaled-activation-fence-scope'

const WHALED_ACTIVATION_TRANSACTION_MAX_BYTES = 64 * 1024

type WhaledActivationTransactionStoreOptions = WhaledRemoteExecTarget & { remoteHome: string }

/** Only verified absence returns null; unreadable journals retain the fence. */
export async function readWhaledActivationTransaction(
  options: WhaledActivationTransactionStoreOptions
): Promise<WhaledActivationTransaction | null> {
  const read = await readBoundedWhaledRemoteRecord(
    options,
    whaledActivationTransactionPath(options.host, options.remoteHome),
    WHALED_ACTIVATION_TRANSACTION_MAX_BYTES
  )
  const parsed = parseWhaledActivationTransaction(read.state === 'present' ? read.raw : null)
  if (parsed.state === 'unreadable') {
    throw new Error(`Cannot read this host's whaled activation transaction: ${parsed.reason}`)
  }
  return parsed.state === 'ok' ? parsed.transaction : null
}

/** Stamp each write with its fence generation so release cannot delete another holder's journal. */
export function writeWhaledActivationTransaction(
  options: WhaledActivationTransactionStoreOptions,
  transaction: WhaledActivationTransaction
): Promise<void> {
  const fenceToken = currentWhaledFence()?.token
  return writeAtomicWhaledRemoteRecord(
    options,
    whaledActivationTransactionPath(options.host, options.remoteHome),
    serializeWhaledActivationTransaction(fenceToken ? { ...transaction, fenceToken } : transaction)
  )
}
