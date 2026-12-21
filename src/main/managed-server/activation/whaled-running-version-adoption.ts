/** Pair with an already-running foreign build before considering update; an unpaired first deploy cannot census its terminals. */
import { whaledRecoveryRefusalError } from './whaled-launch-blocked'
import type { ServeReadiness } from '../../server/serve-readiness'
import type { WhaledManagedDeferral } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import { whaledActivationFenceRefusal } from './whaled-activation-fence-hold'
import { WhaledActiveReadinessError, probeActiveWhaledReadiness } from './whaled-active-readiness'
import type { WhaledActivationRecord } from './whaled-activation-record'
import { readWhaledActivationRecord } from './whaled-activation-record-store'
import { wakeStoppedManagedWhaled } from '../lifecycle/whaled-managed-wake'
import { refreshManagedWhaledSshAuthSock } from '../install/whaled-ssh-auth-sock'
import { resolveWhaledSlotIdentity, type WhaledSlotOptions } from './whaled-recovery-slot'

export type WhaledRunningAdoption = {
  version: string
  readiness: ServeReadiness
  /** Reads the adopted slot's readiness again, e.g. after it rebinds its port. */
  reprobe: () => Promise<ServeReadiness>
}

/** No foreign activation returns null for normal deploy. A held peer fence defers: deploying without pairing would only fail census (#28833). */
export async function adoptRunningWhaledVersion(
  slot: WhaledSlotOptions,
  record: WhaledActivationRecord,
  localVersion: string,
  retryClearedFence = true
): Promise<WhaledRunningAdoption | WhaledManagedDeferral | null> {
  if (!record.active || record.active === localVersion) {
    return null
  }
  // Wake only on proven server exit; idle stops leave daemon terminals alive.
  const wake = await wakeStoppedManagedWhaled(slot)
  switch (wake.outcome) {
    // Another desktop stopped it meanwhile; the deploy's own gates decide.
    case 'not-activated':
      return null
    case 'fenced': {
      // E.g. another desktop starting it after a reboot; a later connect pairs with it.
      const { cleared, ...refusal } = await whaledActivationFenceRefusal(slot, 'server start')
      if (cleared && retryClearedFence) {
        return adoptRunningWhaledVersion(slot, record, localVersion, false)
      }
      return { outcome: 'deferred', candidateVersion: localVersion, ...refusal, forceable: false }
    }
    case 'unverifiable':
      throw new WhaledActiveReadinessError(
        'unverifiable',
        `Whale ${record.active} runs this host's server, but its process state is unverifiable, ` +
          'so it was left as it is. Try connecting again.'
      )
    case 'recovery-refused':
      throw whaledRecoveryRefusalError(wake)
    case 'serving':
      await refreshManagedWhaledSshAuthSock({
        connection: slot.conn,
        host: slot.host,
        userDataDir: slot.userDataDir,
        signal: slot.signal
      })
      break
    case 'started':
      break
  }
  // Re-read activation because wake follows peer changes to the current record.
  const active = (await readWhaledActivationRecord(slot)).active
  if (!active || active === localVersion) {
    return null
  }
  const identity = await resolveWhaledSlotIdentity(slot, active)
  const reprobe = () =>
    probeActiveWhaledReadiness(
      { ...slot, remoteInstallDir: identity.remoteDir },
      { buildHash: identity.buildHash, fullVersion: identity.version }
    )
  return { version: active, readiness: await reprobe(), reprobe }
}
