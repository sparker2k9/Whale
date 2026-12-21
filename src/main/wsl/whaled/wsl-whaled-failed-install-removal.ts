/** A slot this connect uploaded whose candidate then failed its start check is deleted, so the next connect re-uploads it instead of relaunching the same broken bytes. */
import { readWhaledActivationRecord } from '../../managed-server/activation/whaled-activation-record-store'
import { whaledGcPinnedDirNames } from '../../managed-server/activation/whaled-activation-record'
import {
  probeWhaledSlotReadiness,
  provenLiveDaemonVersion
} from '../../managed-server/lifecycle/whaled-managed-version-gc'
import { withWhaledActivationLock } from '../../managed-server/activation/whaled-activation-lock'
import { removeRemoteInstallVersionDir } from '../../managed-server/install/remote-install-gc'
import {
  WHALED_INSTALL_MODEL,
  remoteInstallDirName
} from '../../managed-server/install/remote-install-model'
import { readWhaledGcTransactionPins } from '../../managed-server/activation/whaled-gc-transaction-pins'
import {
  whaledSlotDir,
  type WhaledSlotOptions
} from '../../managed-server/activation/whaled-recovery-slot'
import type { WhaledDeployResult } from '../../managed-server/install/whaled-remote-deploy'
import { isWslWhaledSlotInUse } from './wsl-whaled-slot-process-probe'

export async function removeFailedFreshWslWhaledInstall(
  slot: WhaledSlotOptions,
  deployed: WhaledDeployResult
): Promise<void> {
  if (
    deployed.outcome !== 'installed-not-activated' ||
    !deployed.startCheckFailed ||
    !deployed.freshlyInstalled
  ) {
    return
  }
  const version = deployed.fullVersion
  try {
    // Under the activation fence, so no activator can preflight or launch this slot meanwhile.
    const outcome = await withWhaledActivationLock(
      slot,
      async () => {
        if (!(await mayRemove(slot, version))) {
          return 'pinned'
        }
        const removed = await removeRemoteInstallVersionDir(
          slot.conn,
          WHALED_INSTALL_MODEL,
          whaledSlotDir(slot, version),
          slot.host,
          { isDirLive: (dir) => isWslWhaledSlotInUse(slot, dir) }
        )
        return removed ? 'removed' : 'in-use'
      },
      () => 'fenced'
    )
    console.warn(
      outcome === 'removed'
        ? `[wsl-whaled] Removed whaled ${version}, which failed its start check after install.`
        : `[wsl-whaled] Kept failed whaled ${version} (${outcome}): it may still be in use.`
    )
  } catch (error) {
    // The connect already failed; a cleanup error must not replace its reason.
    console.warn(`[wsl-whaled] Could not remove failed whaled ${version}:`, error)
  }
}

/** The GC's pins: active, rollback target, the active daemon's build and any journaled slot. */
async function mayRemove(slot: WhaledSlotOptions, version: string): Promise<boolean> {
  const dirName = remoteInstallDirName(WHALED_INSTALL_MODEL, version)
  const record = await readWhaledActivationRecord(slot)
  // Nothing active serves terminals; a daemon the rejected candidate left here is caught by the process probe.
  const liveDaemonVersion = record.active
    ? provenLiveDaemonVersion(await probeWhaledSlotReadiness(slot, record.active))
    : null
  if (liveDaemonVersion === undefined) {
    return false
  }
  if (whaledGcPinnedDirNames(record, liveDaemonVersion).includes(dirName)) {
    return false
  }
  const transaction = await readWhaledGcTransactionPins(slot, { callerHoldsFence: true })
  return transaction.state === 'pinned' && !transaction.dirNames.includes(dirName)
}
