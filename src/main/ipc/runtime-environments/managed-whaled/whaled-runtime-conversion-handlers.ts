import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import type {
  WhaledManagedConversionResult,
  WhaledManagedPendingMigrationRow
} from '../../../../shared/remote-runtime/whaled-lifecycle/whaled-managed-runtime'
import { listPendingManagedWhaledMigrations } from '../../../managed-server/lifecycle/whaled-managed-migration-status'
import { convertSshTargetToManagedWhaled } from '../../../managed-server/lifecycle/whaled-runtime-conversion'
import { conversionCollaborators } from '../../../managed-server/lifecycle/whaled-runtime-conversion-wiring'
import { requiredString } from './whaled-runtime-lifecycle-handlers'

export function registerWhaledRuntimeConversionHandlers(
  getUserDataPath: () => string,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle(
    'runtimeEnvironments:convertSshHostToManagedWhaled',
    (
      _event,
      args: { sshTargetId: string; name: string }
    ): Promise<WhaledManagedConversionResult> => {
      return convertSshTargetToManagedWhaled(getUserDataPath(), {
        sshTargetId: requiredString(args?.sshTargetId, 'SSH target'),
        name: requiredString(args?.name, 'Server name'),
        ...conversionCollaborators()
      })
    }
  )
  ipc.handle(
    'runtimeEnvironments:listPendingWhaledMigrations',
    (): WhaledManagedPendingMigrationRow[] => listPendingManagedWhaledMigrations(getUserDataPath())
  )
}
