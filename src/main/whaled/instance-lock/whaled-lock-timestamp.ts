import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { readNodeFileHandleWithinLimit } from '../../../shared/file-content/node-bounded-file-reader'
import { MAX_WHALED_LOCK_BYTES } from './whaled-instance-lock-reclaim'
import { parseWhaledInstanceLockRecord, type WhaledLockRecord } from './whaled-instance-lock-record'

const refreshing = new WeakSet<WhaledLockRecord>()

export function refreshWhaledLockTimestamp(
  path: string,
  owner: WhaledLockRecord,
  isHeld: () => boolean = () => true
): void {
  if (!isHeld() || refreshing.has(owner)) {
    return
  }
  refreshing.add(owner)
  void touchOwnedLock(path, owner, isHeld)
    .catch((error: unknown) => {
      if (isHeld()) {
        // A stalled heartbeat lets a machine sharing this machine-id take the lock.
        console.warn('[whaled] could not refresh the instance lock heartbeat:', error)
      }
    })
    .finally(() => refreshing.delete(owner))
}

async function touchOwnedLock(
  path: string,
  owner: WhaledLockRecord,
  isHeld: () => boolean
): Promise<void> {
  // Windows requires write access to set timestamps through a handle.
  const flags =
    process.platform === 'win32' ? constants.O_RDWR : constants.O_RDONLY | constants.O_NONBLOCK
  const file = await open(path, flags)
  try {
    if (!isHeld()) {
      return
    }
    // Release or takeover can replace the path while open or utimes is pending.
    const { buffer } = await readNodeFileHandleWithinLimit(file, MAX_WHALED_LOCK_BYTES, {
      regularFileOnly: true
    })
    if (isHeld() && parseWhaledInstanceLockRecord(buffer.toString('utf8'))?.nonce === owner.nonce) {
      const now = new Date()
      await file.utimes(now, now)
    }
  } finally {
    await file.close()
  }
}
