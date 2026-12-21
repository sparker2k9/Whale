/** Retry live fences later, clear abandoned bare fences, and require recovery for interrupted journaled state. */
import {
  whaledActivationFenceExists,
  withStaleWhaledActivationRecoveryLock,
  type WhaledActivationLockOptions
} from './whaled-activation-lock'
import { readWhaledActivationTransaction } from './whaled-activation-transaction-store'
import { whaledActivationFenceLockDir } from './whaled-activation-transaction'
import { isRelayInstallLockStale } from '../install/remote-install-lock'
import { findExitedOwnLockToken } from './whaled-exited-own-lock'
import { whaledRemoteBaseDir } from '../install/whaled-remote-windows-node'

export const WHALED_ACTIVATION_FENCE_BUSY_CODE = 'whaled_activation_fence_busy'
const WHALED_ACTIVATION_RECOVERY_REQUIRED_CODE = 'whaled_activation_recovery_required'

type WhaledActivationFenceRefusal = {
  code: string
  reason: string
  /** Bare stale fence cleared; the caller may retry immediately. */
  cleared?: true
}

export async function whaledActivationFenceRefusal(
  options: WhaledActivationLockOptions,
  attempt: string
): Promise<WhaledActivationFenceRefusal> {
  const lockDir = whaledActivationFenceLockDir(options.host, options.remoteHome)
  const journal = (await readWhaledActivationTransaction(options).catch(() => null)) !== null
  const baseDir = whaledRemoteBaseDir(options.host, options.remoteHome)
  const stale =
    (await findExitedOwnLockToken(options, lockDir, { baseDir, guardsStateMutation: true })) !==
      null || (await isRelayInstallLockStale(options.conn, lockDir, options.host))
  if (stale && !journal && (await clearAbandonedFence(options))) {
    return {
      code: WHALED_ACTIVATION_FENCE_BUSY_CODE,
      reason: `An abandoned fence held this host and was cleared; the ${attempt} is retried.`,
      cleared: true
    }
  }
  const stuck =
    stale || (journal && !(await whaledActivationFenceExists(options).catch(() => true)))
  return stuck
    ? {
        code: WHALED_ACTIVATION_RECOVERY_REQUIRED_CODE,
        reason: `An interrupted update or stop holds this host, so the ${attempt} did not start. Recover it first.`
      }
    : {
        code: WHALED_ACTIVATION_FENCE_BUSY_CODE,
        reason: `Another run is changing this host’s Whale server, so the ${attempt} did not start. It is retried on a later connect.`
      }
}

/** Drop a stale fence only after rechecking under takeover that no journal appeared. */
async function clearAbandonedFence(options: WhaledActivationLockOptions): Promise<boolean> {
  try {
    return await withStaleWhaledActivationRecoveryLock(options, async (lock) => {
      if (await readWhaledActivationTransaction(options)) {
        lock.retain()
        return false
      }
      return true
    })
  } catch {
    // Failed takeover leaves the fence intact for normal refusal classification.
    return false
  }
}
