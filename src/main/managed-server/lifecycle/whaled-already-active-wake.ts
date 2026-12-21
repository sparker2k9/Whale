import { whaledRecoveryRefusalError } from '../activation/whaled-launch-blocked'
import {
  WhaledCrashLoopError,
  wakeManagedWhaledUnlessCrashLooping
} from './whaled-managed-crash-loop'
import { wakeStoppedManagedWhaled } from './whaled-managed-wake'
import type { WhaledSlotOptions } from '../activation/whaled-recovery-slot'
import { refreshManagedWhaledSshAuthSock } from '../install/whaled-ssh-auth-sock'

/** Already-active deploys launch nothing; wake that slot only on proven exit, including after reboot. Return whether it was started. */
export async function wakeAlreadyActiveWhaled(
  options: WhaledSlotOptions,
  /** SSH-managed hosts share the crash-loop brake with every other automatic wake. */
  managed?: { environmentId: string; hostLabel: string }
): Promise<boolean> {
  const wake = managed
    ? await wakeManagedWhaledUnlessCrashLooping(managed.environmentId, managed.hostLabel, options)
    : await wakeStoppedManagedWhaled(options)
  if (wake.outcome === 'crash-loop') {
    throw new WhaledCrashLoopError(wake.detail)
  }
  if (wake.outcome === 'recovery-refused') {
    throw whaledRecoveryRefusalError(wake)
  }
  if (wake.outcome === 'serving') {
    await refreshManagedWhaledSshAuthSock({
      connection: options.conn,
      host: options.host,
      userDataDir: options.userDataDir,
      signal: options.signal
    })
  }
  return wake.outcome === 'started'
}
