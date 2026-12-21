/**
 * A same-version WSL connect takes one activation fence instead of two: the deploy confirms the
 * slot is installed and skips its own fence, then the wake's fence re-reads the record and starts
 * the slot if it stopped. A fence the snapshot saw held, another version active by then, or a busy
 * fence all run the full deploy and wake, as before.
 */
import { whaledRecoveryRefusalError } from '../../managed-server/activation/whaled-launch-blocked'
import type { WhaledActivationRecord } from '../../managed-server/activation/whaled-activation-record'
import { wakeExpectedWhaledUnderOneFence } from '../../managed-server/lifecycle/whaled-managed-wake'
import type {
  WhaledDeployOptions,
  WhaledDeployResult
} from '../../managed-server/install/whaled-remote-deploy'
import type { WhaledSlotOptions } from '../../managed-server/activation/whaled-recovery-slot'

type DeployExtra = Pick<WhaledDeployOptions, 'preRead' | 'sameVersionFencedByCaller'>

export async function deployWslWhaledWithOneFence(
  slot: WhaledSlotOptions,
  deploy: (extra: DeployExtra) => Promise<WhaledDeployResult>,
  hinted: { preRead?: { record: WhaledActivationRecord; fenceOpen: boolean } }
): Promise<{ deployed: WhaledDeployResult; woken: boolean }> {
  if (!hinted.preRead?.fenceOpen) {
    return { deployed: await deploy(hinted), woken: false }
  }
  const first = await deploy({ ...hinted, sameVersionFencedByCaller: true })
  if (first.outcome !== 'already-active') {
    return { deployed: first, woken: false }
  }
  const wake = await wakeExpectedWhaledUnderOneFence(slot, first.fullVersion)
  if (wake.outcome === 'replan' || wake.outcome === 'fenced') {
    // The host moved since the snapshot, so this deploy takes no hints.
    return { deployed: await deploy({}), woken: false }
  }
  if (wake.outcome === 'recovery-refused') {
    throw whaledRecoveryRefusalError(wake)
  }
  return { deployed: first, woken: true }
}
