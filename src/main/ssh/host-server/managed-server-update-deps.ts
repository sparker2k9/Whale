import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { ManagedServerUpdateDeps } from './managed-server-update-check'
import { requireManagedWhaledTargetStore } from '../../managed-server/lifecycle/whaled-managed-runtime-context'
import {
  whaledUpdateFailedThisLaunch,
  recordWhaledUpdateFailedThisLaunch
} from '../../managed-server/lifecycle/whaled-managed-update-failure-memory'

export function managedServerUpdateDeps(userDataPath: string): ManagedServerUpdateDeps {
  const registry = requireManagedWhaledTargetStore()
  const appVersion = getAppEnvironment().getVersion()
  return {
    // Only managed whaled hosts update; keep the deploy/install stack out of eager main.
    autoUpdate: async (environmentId, options) => {
      const { autoUpdateManagedWhaledEnvironment } =
        await import('../../managed-server/lifecycle/whaled-managed-auto-update')
      return await autoUpdateManagedWhaledEnvironment(userDataPath, {
        environmentId,
        appVersion,
        ...options
      })
    },
    // Re-read the store: caller snapshots may predate an overlapping check's failure.
    recordedUpdateFailure: (target) => {
      const failure = (registry.getTarget(target.id) ?? target).managedServerUpdateFailure
      return failure?.appVersion === appVersion ? failure.reason : null
    },
    // Only attempted failures suppress retry; keep launch-only state out of peer-published SshTarget.
    failedThisLaunch: (target) => whaledUpdateFailedThisLaunch({ kind: 'ssh', id: target.id }),
    recordUpdateFailure: (target, reason) => {
      recordWhaledUpdateFailedThisLaunch(
        { kind: 'ssh', id: target.id },
        { code: 'whaled_update_failed', reason }
      )
      registry.updateTarget(target.id, { managedServerUpdateFailure: { reason, appVersion } })
    },
    clearUpdateFailure: (target) => {
      registry.updateTarget(target.id, { managedServerUpdateFailure: undefined })
    }
  }
}
