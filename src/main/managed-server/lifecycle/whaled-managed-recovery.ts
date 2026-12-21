import { redactRuntimeEnvironment } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { WhaledManagedRecoveryResult } from '../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import { recoverInterruptedWhaledActivation } from '../activation/whaled-activation-recovery'
import { managedWhaledSlot, resolveLinkedWhaledContext } from './whaled-managed-runtime-context'

import { refreshMaintainedWhaledPairing } from './whaled-maintenance-pairing-refresh'
import type { LifecycleArgs } from './whaled-managed-lifecycle'
import { withManagedWhaledLifecycle, followLaunchedServerPort } from './whaled-managed-lifecycle'

export async function recoverManagedWhaledEnvironment(
  userDataPath: string,
  args: LifecycleArgs & { acceptChangedState?: boolean }
): Promise<WhaledManagedRecoveryResult> {
  return await withManagedWhaledLifecycle(
    userDataPath,
    args.selector,
    async ({ environment, deployment }) => {
      const context = await resolveLinkedWhaledContext(environment, deployment, args.signal)
      const result = await recoverInterruptedWhaledActivation({
        ...managedWhaledSlot(context, deployment.remotePort, args.signal),
        acceptChangedState: args.acceptChangedState === true
      })
      if (result.outcome !== 'recovered') {
        return result
      }
      const updated = result.readiness
        ? await refreshMaintainedWhaledPairing(userDataPath, environment.id, result.readiness)
        : environment
      if (result.activeVersion) {
        await followLaunchedServerPort(userDataPath, environment.id)
      }
      return {
        outcome: 'recovered',
        resolution: result.resolution,
        activeVersion: result.activeVersion,
        environment: redactRuntimeEnvironment(updated)
      }
    }
  )
}
