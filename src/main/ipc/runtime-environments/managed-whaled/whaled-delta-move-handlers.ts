import { ipcMain } from 'electron'
/** IPC for a host an older build changed after conversion: move its newer projects, or keep the server's. */
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type {
  WhaledDeltaMovePreview,
  WhaledDeltaMoveResult
} from '../../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import { listEnvironments } from '../../../../shared/remote-runtime/host-store/runtime-environment-store'
import { requireManagedWhaledInfrastructure } from '../../../managed-server/lifecycle/whaled-managed-runtime-context'
import { ensureWhaledManagedTunnel } from '../../../managed-server/lifecycle/whaled-managed-tunnel'
import {
  keepWhaledServerVersion,
  runWhaledDeltaMove
} from '../../../managed-server/migration/cutover/whaled-migration-delta-move'
import { planWhaledDeltaMove } from '../../../managed-server/migration/cutover/whaled-migration-delta-plan'
import { censusHostRelayTerminalsFor } from '../../../ssh/legacy-relay/endpoints/ssh-host-relay-census-for-target'
import {
  whaledMigrationDestinationFor,
  whaledServerAutomationEnablerFor
} from '../../../managed-server/lifecycle/whaled-runtime-conversion-wiring'
import { enableMovedWhaledAutomationsForTarget } from '../../../persistence/migrating-whaled-catalog/retained-source/whaled-migration-moved-automations'
import { requiredString } from './whaled-runtime-lifecycle-handlers'
import { publishResolvedChangedHostStatus } from './runtime-environment-managed-tunnel'
import { runTargetLifecycle } from '../../ssh/ssh-target-lifecycle-queue'

export function registerWhaledDeltaMoveHandlers(
  getUserDataPath: () => string,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'runtimeEnvironments:previewWhaledDeltaMove',
    (_event, args: { sshTargetId: string }): WhaledDeltaMovePreview => {
      const { store, target } = requireChangedHost(args)
      const plan = planWhaledDeltaMove(getUserDataPath(), store, target)
      const { sshTargetId, environmentId, added, notReflected, blockers } = plan
      return { sshTargetId, environmentId, added, notReflected, blockers }
    }
  )
  ipc.handle(
    'runtimeEnvironments:moveWhaledDelta',
    async (_event, args: { sshTargetId: string }): Promise<WhaledDeltaMoveResult> => {
      const userDataPath = getUserDataPath()
      const { store, claims, target } = requireChangedHost(args)
      const environment = (await listEnvironments(userDataPath)).find(
        (entry) => entry.id === target.whaledFence?.environmentId
      )
      if (!environment) {
        throw new Error('This host’s Whale server is no longer registered.')
      }
      const result = await runWhaledDeltaMove({
        userDataPath,
        store,
        claims,
        target,
        environment,
        connectDestination: async () =>
          whaledMigrationDestinationFor(
            await ensureWhaledManagedTunnel(userDataPath, environment.id)
          ),
        censusHost: censusHostRelayTerminalsFor(target),
        runTargetLifecycle
      })
      if (result.outcome === 'moved') {
        // Tunnel repair may have re-paired the server; read its current credentials.
        const paired = (await listEnvironments(userDataPath)).find(
          (entry) => entry.id === environment.id
        )
        const automationsLeftDisabled = await enableMovedWhaledAutomationsForTarget(
          userDataPath,
          target.id,
          whaledServerAutomationEnablerFor(paired ?? environment)
        ).catch((error: unknown) => {
          console.warn('[ssh] Could not re-enable moved automations:', error)
          return 0
        })
        publishResolvedChangedHostStatus(target, environment.id, automationsLeftDisabled)
      }
      return result
    }
  )
  ipc.handle(
    'runtimeEnvironments:keepWhaledServerVersion',
    async (_event, args: { sshTargetId: string }): Promise<void> => {
      const { store, claims, target, environmentId } = requireChangedHost(args)
      await runTargetLifecycle(target.id, () =>
        keepWhaledServerVersion({ userDataPath: getUserDataPath(), store, claims, target })
      )
      publishResolvedChangedHostStatus(target, environmentId)
    }
  )
}

function requireChangedHost(args: { sshTargetId: string } | undefined) {
  const sshTargetId = requiredString(args?.sshTargetId, 'SSH target')
  const { targetStore, claims } = requireManagedWhaledInfrastructure()
  const store = targetStore.getWhaledMigrationSource()
  const target = store.getSshTarget(sshTargetId)
  if (!target?.whaledFence?.sourceChangedAt) {
    throw new Error('This SSH host has no changes from an older Whale to resolve.')
  }
  return { store, claims, target, environmentId: target.whaledFence.environmentId }
}
