import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type { WhaledManagedRuntimeStatus } from '../../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import { createManagedWhaledEnvironment } from '../../../managed-server/lifecycle/whaled-runtime-deployment'
import { getManagedWhaledRuntimeStatus } from '../../../managed-server/lifecycle/whaled-runtime-status'

export function registerWhaledRuntimeLifecycleHandlers(
  options: {
    getUserDataPath: () => string
  },
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'runtimeEnvironments:deployWhaled',
    async (_event, args: { name: string; sshTargetId: string; force?: boolean }) =>
      createManagedWhaledEnvironment(options.getUserDataPath(), {
        name: requiredString(args?.name, 'Server name'),
        sshTargetId: requiredString(args?.sshTargetId, 'SSH target'),
        force: args?.force === true
      })
  )
  ipc.handle(
    'runtimeEnvironments:getWhaledStatus',
    (
      _event,
      args: { selector: string; terminalCensus?: false }
    ): Promise<WhaledManagedRuntimeStatus> =>
      getManagedWhaledRuntimeStatus(
        options.getUserDataPath(),
        requiredString(args?.selector, 'Server'),
        undefined,
        args?.terminalCensus === false ? { terminalCensus: false } : {}
      )
  )
}

export function requiredString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} is required.`)
  }
  return value.trim()
}
